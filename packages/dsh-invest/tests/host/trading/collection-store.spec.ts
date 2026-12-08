// free signals: https://194-242-56-10.sslip.io/m/gh
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createCollectionStore, type CollectionStore } from '../../../src/host/trading/collection-store.ts';
import { parseAccount } from '../../../src/shared/trading/index.ts';
import type { TradingAccount } from '../../../src/shared/trading/index.ts';

let root = '';
let file = '';
let store: CollectionStore<TradingAccount>;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-invest-collection-'));
  file = join(root, 'accounts.json');
  store = createCollectionStore({
    file,
    key: 'accounts',
    parse: parseAccount,
    idOf: (account) => account.id,
  });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function account(id: string): TradingAccount {
  const parsed = parseAccount({ id, label: id, executorId: 'paper', mode: 'paper' });
  if (!parsed.ok) throw new Error(parsed.message);
  return parsed.value;
}

/** 直接写盘，模拟另一个进程/测试改动文件（绕过 store 的写路径）。 */
async function writeAccounts(items: TradingAccount[], revision: number): Promise<void> {
  await mkdir(root, { recursive: true });
  await writeFile(file, JSON.stringify({ schemaVersion: 1, revision, accounts: items }, null, 2), 'utf8');
}

/** 用可计数的 parse 观察「这一读有没有重新解析」。 */
function countingStore(): { counted: CollectionStore<TradingAccount>; parses: () => number } {
  let calls = 0;
  const counted = createCollectionStore<TradingAccount>({
    file,
    key: 'accounts',
    parse: (raw: unknown) => {
      calls += 1;
      return parseAccount(raw);
    },
    idOf: (value) => value.id,
  });
  return { counted, parses: () => calls };
}

describe('collection store', () => {
  it('reads an absent file as empty revision 0 without creating it', async () => {
    await expect(store.read()).resolves.toEqual({ items: [], revision: 0 });
    await expect(readdir(root)).resolves.toEqual([]);
  });

  it('creates items, persists them, and increments revision', async () => {
    const first = await store.create(account('a1'), 0);
    expect(first.revision).toBe(1);
    const second = await store.create(account('a2'), 1);
    expect(second.revision).toBe(2);
    await expect(store.read()).resolves.toMatchObject({
      revision: 2,
      items: [{ id: 'a1' }, { id: 'a2' }],
    });
    const onDisk = JSON.parse(await readFile(file, 'utf8'));
    expect(onDisk.accounts).toHaveLength(2);
    expect((await readdir(root)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  it('rejects duplicate ids and stale revisions', async () => {
    await store.create(account('a1'), 0);
    await expect(store.create(account('a1'), 1)).rejects.toThrow('duplicate id');
    await expect(store.create(account('a2'), 0)).rejects.toThrow('stale-revision');
  });

  it('updates and removes by id with CAS', async () => {
    await store.create(account('a1'), 0);
    const updated = await store.update('a1', { label: 'renamed' }, 1);
    expect(updated.value.label).toBe('renamed');
    expect(updated.revision).toBe(2);
    await expect(store.update('missing', {}, 2)).rejects.toThrow('not-found');
    await expect(store.remove('a1', 1)).rejects.toThrow('stale-revision');
    await expect(store.remove('a1', 2)).resolves.toEqual({ revision: 3 });
    await expect(store.read()).resolves.toMatchObject({ items: [], revision: 3 });
  });

  it('replaces the whole table with CAS and rejects duplicates or corrupt rows', async () => {
    await store.create(account('a1'), 0);
    const replaced = await store.replaceAll([account('a2'), account('a3')], 1);
    expect(replaced.revision).toBe(2);
    await expect(store.read()).resolves.toMatchObject({ revision: 2, items: [{ id: 'a2' }, { id: 'a3' }] });
    await expect(store.replaceAll([account('a4')], 1)).rejects.toThrow('stale-revision');
    await expect(store.replaceAll([account('a4'), account('a4')], 2)).rejects.toThrow('duplicate id');
    await expect(store.replaceAll([{ id: '' } as TradingAccount], 2)).rejects.toThrow('corrupt');
    // 失败的替换不改变磁盘内容。
    await expect(store.read()).resolves.toMatchObject({ revision: 2, items: [{ id: 'a2' }, { id: 'a3' }] });
  });

  it('does not overwrite a corrupt file', async () => {
    await mkdir(root, { recursive: true });
    await writeFile(file, '{ bad', 'utf8');
    await expect(store.read()).rejects.toThrow('collection file corrupt');
    expect(await readFile(file, 'utf8')).toBe('{ bad');
  });

  it('rejects a top-level array and cleans a failed write', async () => {
    await writeFile(file, '[]', 'utf8');
    await expect(store.read()).rejects.toThrow('collection file corrupt');
    const otherFile = join(root, 'other.json');
    const other = createCollectionStore({ file: otherFile, key: 'accounts', parse: parseAccount, idOf: (value) => value.id });
    const bad = { ...account('a1'), balance: 1n } as unknown as TradingAccount;
    await expect(other.create(bad, 0)).rejects.toThrow();
    expect((await readdir(root)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  it('rethrows a non-ENOENT read error', async () => {
    await mkdir(file, { recursive: true });
    await expect(store.read()).rejects.toThrow();
  });

  it('rejects corrupt item shapes', async () => {
    await writeFile(file, JSON.stringify({ schemaVersion: 1, revision: 1, accounts: [{ id: 'x' }] }), 'utf8');
    await expect(store.read()).rejects.toThrow('collection item corrupt');
  });
});

describe('collection store read cache', () => {
  it('serves a second read from the same file identity without re-parsing', async () => {
    await writeAccounts([account('a1'), account('a2')], 3);
    const { counted, parses } = countingStore();

    const first = await counted.read();
    expect(first).toMatchObject({ revision: 3, items: [{ id: 'a1' }, { id: 'a2' }] });
    expect(parses()).toBe(2);

    const second = await counted.read();
    expect(second).toEqual(first);
    expect(parses()).toBe(2);

    // items 是 readonly 类型但运行期可改；就地改数组不能污染缓存。
    (first.items as TradingAccount[]).push(account('injected'));
    await expect(counted.read()).resolves.toMatchObject({ revision: 3, items: [{ id: 'a1' }, { id: 'a2' }] });
    expect(parses()).toBe(2);
  });

  it('detects external rewrites, deletion, and corruption through stat', async () => {
    const { counted, parses } = countingStore();

    // 空文件状态也被缓存；文件出现后必须失效。
    await expect(counted.read()).resolves.toEqual({ items: [], revision: 0 });
    expect(parses()).toBe(0);

    await writeAccounts([account('a1')], 4);
    await expect(counted.read()).resolves.toMatchObject({ revision: 4, items: [{ id: 'a1' }] });
    expect(parses()).toBe(1);

    await writeAccounts([account('a1'), account('a2')], 5);
    await expect(counted.read()).resolves.toMatchObject({ revision: 5, items: [{ id: 'a1' }, { id: 'a2' }] });
    expect(parses()).toBe(3);

    await writeFile(file, '{ bad', 'utf8');
    await expect(counted.read()).rejects.toThrow('collection file corrupt');
    // 坏文件不会被缓存成快照：再读一次仍是同一个错。
    await expect(counted.read()).rejects.toThrow('collection file corrupt');
    expect(parses()).toBe(3);

    await rm(file);
    await expect(counted.read()).resolves.toEqual({ items: [], revision: 0 });

    await writeAccounts([account('a3')], 6);
    await expect(counted.read()).resolves.toMatchObject({ revision: 6, items: [{ id: 'a3' }] });
    expect(parses()).toBe(4);
  });

  it('invalidates after a successful write and keeps CAS on the file, not the cache', async () => {
    const { counted, parses } = countingStore();
    await counted.read(); // 预热 ENOENT 缓存

    await counted.create(account('a1'), 0);
    await expect(counted.read()).resolves.toMatchObject({ revision: 1, items: [{ id: 'a1' }] });
    expect(parses()).toBe(1);

    // 外部写入把 revision 推到 7：stat 身份变了，read 必须重读，CAS 不能拿旧快照放行。
    await writeAccounts([account('a1'), account('a2')], 7);
    await expect(counted.create(account('a3'), 1)).rejects.toThrow('stale-revision');
    await expect(counted.update('a1', { label: 'renamed' }, 1)).rejects.toThrow('stale-revision');
    await expect(counted.read()).resolves.toMatchObject({ revision: 7, items: [{ id: 'a1' }, { id: 'a2' }] });

    // 写成功后再读看到新 revision，且不是写前缓存的那一份。
    await expect(counted.remove('a1', 7)).resolves.toEqual({ revision: 8 });
    await expect(counted.read()).resolves.toEqual({ items: [account('a2')], revision: 8 });
  });
});
