// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test } from 'vitest';
import { defaultStrategyMarkdown, ensureStrategyDocument, readStrategyDocument, strategyPath, writeStrategyDocument } from '../../../src/host/trading/strategy-document.ts';
import type { FileStore } from '../../../src/host/trading/file-store.ts';
import type { Strategy } from '../../../src/shared/trading/index.ts';

function strategy(): Strategy {
  return { id: 'p1', name: 'BTC 突破', slug: 'btc-breakout', createdAt: 1, updatedAt: 1 };
}

/** 内存盘:每次写入都换一个 mtime 版本,于是 stat 身份能反映内容变化。 */
interface MemoryDisk {
  readonly files: Map<string, string>;
  version: number;
  reads: number;
}

function disk(entries: Iterable<readonly [string, string]> = []): MemoryDisk {
  return { files: new Map(entries), version: 1, reads: 0 };
}

function enoent(): Error {
  return Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
}

function store(memory: MemoryDisk): FileStore {
  return {
    async readText(path: string) {
      memory.reads += 1;
      const value = memory.files.get(path);
      if (value === undefined) throw enoent();
      return value;
    },
    async stat(path: string) {
      const value = memory.files.get(path);
      if (value === undefined) throw enoent();
      return { size: Buffer.byteLength(value, 'utf8'), mtimeMs: memory.version };
    },
    async replace(path: string, data: string | Uint8Array) {
      memory.files.set(path, String(data));
      memory.version += 1;
    },
    async append() {}, async read() { return new Uint8Array(); }, async list() { return []; }, async dirs() { return []; }, async remove() {},
  } as unknown as FileStore;
}

/** 模拟用户/Agent 从运行时之外改文件:内容与 mtime 一起变。 */
function writeExternally(memory: MemoryDisk, path: string, content: string): void {
  memory.files.set(path, content);
  memory.version += 1;
}

describe('strategy document', () => {
  test('creates a default file on first read and reuses the cached copy afterwards', async () => {
    const memory = disk();
    const files = store(memory);
    const first = await readStrategyDocument(files, strategy());
    expect(first.path).toBe('strategies/btc-breakout/strategy.md');
    expect(first.markdown).toBe(defaultStrategyMarkdown(strategy()));
    // 首次创建走 replace,不读盘。
    expect(memory.reads).toBe(0);

    const second = await readStrategyDocument(files, strategy());
    expect(second.markdown).toBe(first.markdown);
    expect(memory.reads).toBe(1);

    // stat 身份没变:第三次不再 readText。
    const third = await readStrategyDocument(files, strategy());
    expect(third.markdown).toBe(first.markdown);
    expect(memory.reads).toBe(1);
  });

  test('re-reads after the file changes and returns the new content', async () => {
    const memory = disk();
    const files = store(memory);
    await readStrategyDocument(files, strategy());
    await readStrategyDocument(files, strategy());
    expect(memory.reads).toBe(1);

    writeExternally(memory, strategyPath(strategy()), '# edited\n');
    expect((await readStrategyDocument(files, strategy())).markdown).toBe('# edited\n');
    expect(memory.reads).toBe(2);
  });

  test('drops the cached copy when the file is deleted and recreates the default', async () => {
    const memory = disk();
    const files = store(memory);
    await readStrategyDocument(files, strategy());
    await readStrategyDocument(files, strategy());

    memory.files.delete(strategyPath(strategy()));
    const fallback = await readStrategyDocument(files, strategy());
    expect(fallback.markdown).toBe(defaultStrategyMarkdown(strategy()));
    expect(memory.files.get(strategyPath(strategy()))).toBe(defaultStrategyMarkdown(strategy()));
    // 重建出来的那一份是可读的,不是把缓存里的旧值又交出来。
    expect((await readStrategyDocument(files, strategy())).markdown).toBe(fallback.markdown);
  });

  test('does not cache a failed read as an empty document', async () => {
    const memory = disk([[strategyPath(strategy()), '# keep\n']]);
    let broken = true;
    const files = {
      ...store(memory),
      async readText(path: string) {
        memory.reads += 1;
        if (broken) throw new Error('disk down');
        return memory.files.get(path) ?? '';
      },
    } as unknown as FileStore;

    await expect(readStrategyDocument(files, strategy())).rejects.toThrow('disk down');
    broken = false;
    expect((await readStrategyDocument(files, strategy())).markdown).toBe('# keep\n');
  });

  test('does not share cached documents between file stores', async () => {
    const path = strategyPath(strategy());
    const first = disk([[path, '# first workspace\n']]);
    const second = disk([[path, '# second workspace\n']]);
    expect((await readStrategyDocument(store(first), strategy())).markdown).toBe('# first workspace\n');
    expect((await readStrategyDocument(store(second), strategy())).markdown).toBe('# second workspace\n');
  });

  test('writes normalized content and rejects empty documents', async () => {
    const memory = disk();
    const written = await writeStrategyDocument(store(memory), strategy(), '# hi');
    expect(written.markdown).toBe('# hi\n');
    expect(memory.files.get(strategyPath(strategy()))).toBe('# hi\n');
    await expect(writeStrategyDocument(store(memory), strategy(), '  ')).rejects.toThrow('strategy document is empty');
  });

  test('keeps an existing trailing newline and rethrows non-missing read errors', async () => {
    const memory = disk();
    expect((await writeStrategyDocument(store(memory), strategy(), '# hi\n')).markdown).toBe('# hi\n');
    const broken = {
      ...store(memory),
      async readText() { throw new Error('disk down'); },
    } as unknown as FileStore;
    await expect(readStrategyDocument(broken, strategy())).rejects.toThrow('disk down');
    await expect(ensureStrategyDocument(broken, strategy())).rejects.toThrow('disk down');
  });

  test('ensure does not overwrite an existing document', async () => {
    const memory = disk([[strategyPath(strategy()), '# keep\n']]);
    await ensureStrategyDocument(store(memory), strategy());
    expect(memory.files.get(strategyPath(strategy()))).toBe('# keep\n');
  });
});
