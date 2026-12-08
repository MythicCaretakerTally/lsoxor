// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 自选文件的原子性、备份链与 CAS。
 *
 * 存储层是唯一会毁掉用户数据的地方,所以每条用例都在问同一个问题:
 * **失败之后,磁盘上还剩什么?**
 */

import { mkdirSync, rmSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createWatchlistStore, type WatchlistStore } from '../../../src/host/watchlist/store.ts';
import { createEmptyWatchlist } from '../../../src/host/watchlist/shape.ts';
import type { WatchlistDocument } from '../../../src/shared/watchlist.ts';

/** 临时工作区。 */
let root: string;
let file: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-wl-store-'));
  file = join(root, '.dsh', 'invest', 'watchlist.json');
});

afterEach(async () => {
  await chmod(join(root, '.dsh', 'invest'), 0o700).catch(() => undefined);
  await rm(root, { recursive: true, force: true });
});

/** 造一个 store(默认时钟可重复)。 */
function store(options: { backup?: string; limitBytes?: number } = {}): WatchlistStore {
  return createWatchlistStore({ file, now: () => 1000, ...options });
}

/** 在现有文档上追加一条 membership 的 mutator。 */
function addOne(doc: WatchlistDocument, index = 0): WatchlistDocument {
  return {
    ...doc,
    items: [...doc.items, {
      id: `i-${index}`,
      venue: 'tencent',
      ticker: `${600000 + index}`,
      groupId: doc.groups[0]!.id,
      order: index,
      addedAt: 1,
    }],
  };
}

describe('首次读取', () => {
  it('目录/文件不存在时建一份空文档并落盘', async () => {
    const read = await store().load();
    expect(read.status).toBe('ok');
    if (read.status !== 'ok') return;
    expect(read.source).toBe('default');
    expect(read.doc.items).toEqual([]);
    const text = await readFile(file, 'utf8');
    expect(JSON.parse(text)).toMatchObject({ schemaVersion: 3, revision: 0 });
  });

  it('已有的好文件直接读出来', async () => {
    await mkdir(join(root, '.dsh', 'invest'), { recursive: true });
    await writeFile(file, JSON.stringify(createEmptyWatchlist(5)), 'utf8');
    const read = await store().load();
    expect(read.status).toBe('ok');
    if (read.status === 'ok') expect(read.source).toBe('file');
  });

  it('文件是目录 → unreadable,不建默认文档', async () => {
    await mkdir(file, { recursive: true });
    const read = await store().load();
    expect(read.status).toBe('unreadable');
    const stat = await readFile(file).catch(() => undefined);
    expect(stat).toBeUndefined();
  });

  it('非法 UTF-8 → unreadable,文件原样', async () => {
    await mkdir(join(root, '.dsh', 'invest'), { recursive: true });
    const bytes = Uint8Array.from([0xff, 0xfe, 0x00]);
    await writeFile(file, bytes);
    const read = await store().load();
    expect(read.status).toBe('unreadable');
    expect(await readFile(file)).toEqual(Buffer.from(bytes));
  });

  it('文件超过字节上限 → too-large', async () => {
    await mkdir(join(root, '.dsh', 'invest'), { recursive: true });
    await writeFile(file, JSON.stringify(createEmptyWatchlist(0)), 'utf8');
    const read = await store({ limitBytes: 10 }).load();
    expect(read.status).toBe('too-large');
    if (read.status === 'too-large') expect(read.message).toContain('字节上限');
  });

  it('版本比本进程新 → not-implemented,不覆盖', async () => {
    await mkdir(join(root, '.dsh', 'invest'), { recursive: true });
    const newer = JSON.stringify({ schemaVersion: 99, revision: 1, createdAt: 0, updatedAt: 0, groups: [], items: [] });
    await writeFile(file, newer, 'utf8');
    const read = await store().load();
    expect(read.status).toBe('not-implemented');
    expect(await readFile(file, 'utf8')).toBe(newer);
  });

  it('建默认文档失败(目录不可写)→ unreadable', async () => {
    await mkdir(join(root, '.dsh', 'invest'), { recursive: true });
    await chmod(join(root, '.dsh', 'invest'), 0o500);
    try {
      const read = await store().load();
      expect(read.status).toBe('unreadable');
      if (read.status === 'unreadable') expect(read.message).toContain('建');
    } finally {
      await chmod(join(root, '.dsh', 'invest'), 0o700);
    }
  });

  it('目录建不出来 → unreadable(而不是让 load reject)', async () => {
    // 让 `.dsh` 是一个文件:投资数据根 mkdir 必然失败。
    await writeFile(join(root, '.dsh'), 'x', 'utf8');
    const read = await store().load();
    expect(read.status).toBe('unreadable');
  });
});

describe('损坏与备份', () => {
  it('主文件损坏、备份可读 → 返回备份,但拒绝提交(不覆盖现场)', async () => {
    const s = store();
    const first = await s.load();
    expect(first.status).toBe('ok');
    if (first.status !== 'ok') return;
    // 造一份备份。
    const committed = await s.commit((doc) => addOne(doc), first.doc.revision);
    expect(committed.ok).toBe(true);
    expect(await readFile(`${file}.bak`, 'utf8')).toBeTruthy();
    // 把主文件改坏。
    await writeFile(file, '{', 'utf8');
    const read = await s.load();
    expect(read.status).toBe('ok');
    if (read.status === 'ok') {
      expect(read.source).toBe('backup');
      // .bak 是**上一版**(提交前的那份),所以它是空自选。
      expect(read.doc.items).toHaveLength(0);
    }
    expect(await readFile(file, 'utf8')).toBe('{');
    const blocked = await s.commit((doc) => addOne(doc, 9), read.status === 'ok' ? read.doc.revision : 0);
    expect(blocked).toMatchObject({ ok: false, code: 'unavailable' });
  });

  it('主文件损坏、没有备份 → invalid,不建默认文档', async () => {
    await mkdir(join(root, '.dsh', 'invest'), { recursive: true });
    await writeFile(file, '{', 'utf8');
    const read = await store().load();
    expect(read.status).toBe('invalid');
    expect(await readFile(file, 'utf8')).toBe('{');
  });

  it('主文件损坏、备份版本更新 → not-implemented', async () => {
    await mkdir(join(root, '.dsh', 'invest'), { recursive: true });
    await writeFile(file, '{', 'utf8');
    await writeFile(`${file}.bak`, JSON.stringify({ schemaVersion: 99 }), 'utf8');
    expect((await store().load()).status).toBe('not-implemented');
  });

  it('主文件损坏、备份也坏 → invalid', async () => {
    await mkdir(join(root, '.dsh', 'invest'), { recursive: true });
    await writeFile(file, '{', 'utf8');
    await writeFile(`${file}.bak`, '?', 'utf8');
    expect((await store().load()).status).toBe('invalid');
  });

  it('主文件缺失、备份可读 → 从备份恢复(不建默认)', async () => {
    const s = store();
    const first = await s.load();
    if (first.status !== 'ok') return;
    await s.commit((doc) => addOne(doc), first.doc.revision);
    await rm(file);
    const read = await s.load();
    expect(read.status).toBe('ok');
    if (read.status === 'ok') {
      expect(read.source).toBe('backup');
      expect(read.doc.items).toHaveLength(0);
    }
  });

  it('主文件缺失、备份版本更新 → not-implemented', async () => {
    await mkdir(join(root, '.dsh', 'invest'), { recursive: true });
    await writeFile(`${file}.bak`, JSON.stringify({ schemaVersion: 99 }), 'utf8');
    expect((await store().load()).status).toBe('not-implemented');
  });

  it('主文件缺失、备份是坏 JSON → 建默认文档', async () => {
    await mkdir(join(root, '.dsh', 'invest'), { recursive: true });
    await writeFile(`${file}.bak`, '?', 'utf8');
    const read = await store().load();
    expect(read.status).toBe('ok');
    if (read.status === 'ok') expect(read.source).toBe('default');
  });

  it('主文件缺失、备份非 UTF-8 → 建默认文档', async () => {
    await mkdir(join(root, '.dsh', 'invest'), { recursive: true });
    await writeFile(`${file}.bak`, Uint8Array.from([0xff, 0x00]));
    const read = await store().load();
    expect(read.status).toBe('ok');
    if (read.status === 'ok') expect(read.source).toBe('default');
  });

  it('主文件缺失、备份超过字节上限 → 建默认文档', async () => {
    await mkdir(join(root, '.dsh', 'invest'), { recursive: true });
    await writeFile(`${file}.bak`, JSON.stringify(createEmptyWatchlist(0)), 'utf8');
    const read = await store({ limitBytes: 10 }).load();
    // 主文件缺失 + 备份超限 ⇒ 回落默认(而不是把超限备份当损坏)。
    expect(read.status).toBe('ok');
  });
});

describe('提交', () => {
  it('revision 递增、createdAt 保留、备份是上一版', async () => {
    let clock = 100;
    const s = createWatchlistStore({ file, now: () => clock });
    const first = await s.load();
    if (first.status !== 'ok') return;
    const before = await readFile(file, 'utf8');
    clock = 200;
    const second = await s.commit((doc) => addOne(doc), 0);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.doc.revision).toBe(1);
    expect(second.doc.createdAt).toBe(100);
    expect(second.doc.updatedAt).toBe(200);
    expect(second.doc.items).toHaveLength(1);
    expect(await readFile(`${file}.bak`, 'utf8')).toBe(before);
    const disk = JSON.parse(await readFile(file, 'utf8')) as WatchlistDocument;
    expect(disk.revision).toBe(1);
    expect(disk.items).toHaveLength(1);
  });

  it('10,000 条写入后重新读取长度一致', async () => {
    const s = store();
    const first = await s.load();
    if (first.status !== 'ok') return;
    const items = Array.from({ length: 10_000 }, (_, index) => ({
      id: `i-${index}`,
      venue: 'tencent',
      ticker: `${600000 + index}`,
      groupId: first.doc.groups[0]!.id,
      order: index,
      addedAt: 1,
    }));
    const committed = await s.commit((doc) => ({ ...doc, items }), 0);
    expect(committed.ok).toBe(true);
    const reread = await store().load();
    expect(reread.status).toBe('ok');
    if (reread.status === 'ok') expect(reread.doc.items).toHaveLength(10_000);
  }, 30_000);

  it('并发提交同一个 baseRevision:恰好一个成功,另一个 stale', async () => {
    const s = store();
    const first = await s.load();
    if (first.status !== 'ok') return;
    const [a, b] = await Promise.all([
      s.commit((doc) => addOne(doc, 0), first.doc.revision),
      s.commit((doc) => addOne(doc, 1), first.doc.revision),
    ]);
    const outcomes = [a, b];
    expect(outcomes.filter((one) => one.ok)).toHaveLength(1);
    const stale = outcomes.find((one) => !one.ok);
    expect(stale).toMatchObject({ ok: false, code: 'stale-revision', revision: 1 });
  });

  it('baseRevision 过期 → stale,不合并', async () => {
    const s = store();
    await s.load();
    expect(await s.commit((doc) => addOne(doc), 5)).toMatchObject({ ok: false, code: 'stale-revision' });
  });

  it('外部进程推进了 revision → stale', async () => {
    const s = store();
    const first = await s.load();
    if (first.status !== 'ok') return;
    const external = { ...first.doc, revision: 9 };
    await writeFile(file, JSON.stringify(external), 'utf8');
    expect(await s.commit((doc) => addOne(doc), 0)).toMatchObject({ ok: false, code: 'stale-revision', revision: 9 });
  });

  it('提交前发现磁盘文件损坏 → unavailable,并把 store 降级', async () => {
    const s = store();
    const first = await s.load();
    if (first.status !== 'ok') return;
    await writeFile(file, '{', 'utf8');
    const blocked = await s.commit((doc) => addOne(doc), 0);
    expect(blocked).toMatchObject({ ok: false, code: 'unavailable' });
    expect(await readFile(file, 'utf8')).toBe('{');
    // 降级之后,后续提交仍然拒绝(不会「下一次就好了」)。
    expect(await s.commit((doc) => addOne(doc), 0)).toMatchObject({ ok: false, code: 'unavailable' });
  });

  it('提交前磁盘文件非 UTF-8 → unavailable', async () => {
    const s = store();
    const first = await s.load();
    if (first.status !== 'ok') return;
    await writeFile(file, Uint8Array.from([0xff]));
    expect(await s.commit((doc) => addOne(doc), 0)).toMatchObject({ ok: false, code: 'unavailable' });
  });

  it('提交前磁盘路径不可读(目录)→ unavailable', async () => {
    const s = store();
    const first = await s.load();
    if (first.status !== 'ok') return;
    await rm(file);
    await mkdir(file);
    expect(await s.commit((doc) => addOne(doc), 0)).toMatchObject({ ok: false, code: 'unavailable' });
  });

  it('mutator 抛错 / 产出不合格文档 → invalid,不落盘', async () => {
    const s = store();
    const first = await s.load();
    if (first.status !== 'ok') return;
    const before = await readFile(file, 'utf8');
    expect(await s.commit(() => { throw new Error('坏 mutator'); }, 0)).toMatchObject({ ok: false, code: 'invalid' });
    expect(await s.commit((doc) => ({
      ...doc,
      items: [{ id: 'x', venue: 'cn', ticker: '1', groupId: 'missing', order: 0, addedAt: 0 }],
    }), 0)).toMatchObject({ ok: false, code: 'invalid' });
    expect(await readFile(file, 'utf8')).toBe(before);
  });

  it('写入后超过字节上限 → too-large,文件不变', async () => {
    const probe = store();
    const first = await probe.load();
    if (first.status !== 'ok') return;
    const before = await readFile(file, 'utf8');
    const s = createWatchlistStore({ file, now: () => 1, limitBytes: before.length + 10 });
    const result = await s.commit((doc) => addOne(doc), 0);
    expect(result).toMatchObject({ ok: false, code: 'too-large' });
    expect(await readFile(file, 'utf8')).toBe(before);
  });

  it('备份路径是目录 → io-error,主文件不变', async () => {
    const backup = join(root, 'backup-dir');
    await mkdir(backup, { recursive: true });
    const s = createWatchlistStore({ file, backup, now: () => 1 });
    const first = await s.load();
    if (first.status !== 'ok') return;
    const before = await readFile(file, 'utf8');
    expect(await s.commit((doc) => addOne(doc), 0)).toMatchObject({ ok: false, code: 'io-error' });
    expect(await readFile(file, 'utf8')).toBe(before);
  });

  it('备份时读主文件失败(非 ENOENT)→ io-error', async () => {
    const s = store();
    const first = await s.load();
    if (first.status !== 'ok') return;
    const result = await s.commit((doc) => {
      // 在 checkDisk 之后、writeAtomic 之前把文件换成目录:备份那一步的 readFile
      // 会拿到 EISDIR(不是 ENOENT),走的是 rethrow 分支。
      rmSync(file, { force: true });
      mkdirSync(file);
      return addOne(doc);
    }, 0);
    expect(result).toMatchObject({ ok: false, code: 'io-error' });
  });

  it('主文件不可读时提交 → unavailable', async () => {
    const s = store();
    await mkdir(file, { recursive: true });
    expect(await s.commit((doc) => addOne(doc), 0)).toMatchObject({ ok: false, code: 'unavailable' });
  });

  it('内存里有文档时不再读盘(current 走内存)', async () => {
    const s = store();
    await s.load();
    // 外部把文件删掉:内存仍是权威,提交会重建文件。
    await rm(file);
    const result = await s.commit((doc) => addOne(doc), 0);
    expect(result.ok).toBe(true);
    expect((await store().load()).status).toBe('ok');
  });
});
