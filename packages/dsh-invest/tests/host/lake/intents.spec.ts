// free signals: https://194-242-56-10.sslip.io/m/gh
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createIntent,
  IntentConflictError,
  IntentsCorruptError,
  intentsPath,
  readIntents,
  writeIntents,
  type Intent,
  type IntentsFile,
} from '../../../src/host/lake/intents.ts';
import { stateDbFor, stateDbPath } from '../../../src/host/lake/state.ts';

const T0 = Date.UTC(2026, 10, 2, 0, 0, 0);
const TF = 300_000;

const roots: string[] = [];

async function tempRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'lake-intents-'));
  roots.push(root);
  return root;
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

/** 一个合法的 range + list 输入；`requestId` 命中幂等。 */
function listInput(): Omit<Intent, 'id' | 'createdAt'> {
  return {
    venue: 'binance',
    marketType: 'usdm',
    target: { kind: 'range', from: T0, to: T0 + TF },
    selector: { kind: 'list', symbols: ['BTCUSDT'], frozen: true },
    kinds: ['trade'],
    tfs: ['5m'],
    requestId: 'r1',
  };
}

function emptyFile(revision = 0): IntentsFile {
  return { version: 1, revision, intents: [] };
}

/** 直接读库里的那一行，绕开 store（用来确认「落盘的就是这份」）。 */
function readDisk(root: string): IntentsFile {
  return JSON.parse(stateDbFor(root).read('intents') as string) as IntentsFile;
}

/** 盘上一份形状合法的 Intent；`overrides` 用来单独弄坏某一处。 */
function rawIntent(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'in_1',
    venue: 'binance',
    marketType: 'usdm',
    target: { kind: 'latest', from: T0 },
    selector: { kind: 'all', symbols: [], frozen: false },
    kinds: ['trade'],
    tfs: ['5m'],
    createdAt: T0,
    ...overrides,
  };
}

/** schema 修补前落盘的 Intent：没有 venue/marketType，现在必须按损坏拒绝。 */
function legacyIntent(): Record<string, unknown> {
  const { venue: _venue, marketType: _marketType, ...legacy } = rawIntent();
  return legacy;
}

describe('readIntents', () => {
  it('缺失时返回空文件，且不创建目录', async () => {
    const root = await tempRoot();
    expect(await readIntents(root)).toEqual({ version: 1, revision: 0, intents: [] });
    await expect(readdir(join(root, '_state'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('每次都从盘上读，不缓存', async () => {
    const root = await tempRoot();
    await writeIntents(root, emptyFile(), 0);
    // 绕过 store 直接改盘：读函数如果缓存了上一次的结果，这里就看不出来。
    stateDbFor(root).write('intents', JSON.stringify({ version: 1, revision: 7, intents: [] }));
    expect((await readIntents(root)).revision).toBe(7);
  });

  it('坏 JSON 抛 IntentsCorruptError（cause 是解析错误），不静默当空文件', async () => {
    const root = await tempRoot();
    stateDbFor(root).write('intents', '{not json');
    const error = await readIntents(root).catch((value: unknown) => value);
    expect(error).toBeInstanceOf(IntentsCorruptError);
    expect((error as Error).cause).toBeInstanceOf(SyntaxError);
    // 损坏的内容必须原样留在盘上 —— 静默回空再写一次就是把用户的 Intent 抹掉。
    expect(stateDbFor(root).read('intents')).toBe('{not json');
  });

  it('形状不合法按损坏处理（版本/选择器/重复 id/重复 requestId/未知字段）', async () => {
    const root = await tempRoot();
    const cases: unknown[] = [
      { version: 2, revision: 1, intents: [] },
      { version: 1, revision: 1, intents: [rawIntent({ selector: { kind: 'vibes', symbols: [], frozen: false } })] },
      { version: 1, revision: 1, intents: [rawIntent(), rawIntent()] },
      { version: 1, revision: 1, intents: [rawIntent({ requestId: 'dup' }), rawIntent({ id: 'in_2', requestId: 'dup' })] },
      // 未知字段也是损坏：静默丢弃会让旧代码抹掉新版写入的字段（例如 supersedes）。
      { version: 1, revision: 1, intents: [], supersedes: [] },
      { version: 1, revision: 1, intents: [rawIntent({ supersedes: 'in_0' })] },
      { version: 1, revision: 1, intents: [rawIntent({ target: { kind: 'latest', from: T0, to: T0 + TF } })] },
      { version: 1, revision: 1, intents: [rawIntent({ selector: { kind: 'all', symbols: [], frozen: false, bogus: 1 } })] },
      // 市场身份是必填：旧文件（无 venue/marketType）与空值都读不懂。
      { version: 1, revision: 1, intents: [legacyIntent()] },
      { version: 1, revision: 1, intents: [rawIntent({ venue: '' })] },
      { version: 1, revision: 1, intents: [rawIntent({ marketType: '' })] },
      // 含冒号的标的会让 seriesIdOf 抛错，按损坏拒收。
      { version: 1, revision: 1, intents: [rawIntent({ selector: { kind: 'all', symbols: ['BTC:USDT'], frozen: false } })] },
    ];
    for (const bad of cases) {
      stateDbFor(root).write('intents', JSON.stringify(bad));
      await expect(readIntents(root)).rejects.toBeInstanceOf(IntentsCorruptError);
    }
  });

  it('没有 venue/marketType 的旧文件按损坏拒收', async () => {
    const root = await tempRoot();
    const raw = JSON.stringify({ version: 1, revision: 1, intents: [legacyIntent()] });
    stateDbFor(root).write('intents', raw);
    await expect(readIntents(root)).rejects.toBeInstanceOf(IntentsCorruptError);
    // 旧文件原样留着：迁移（Task 15）要读它，不能被这里抹掉。
    expect(stateDbFor(root).read('intents')).toBe(raw);
  });

  it('含冒号的标的按损坏拒收', async () => {
    const root = await tempRoot();
    const raw = JSON.stringify({
      version: 1,
      revision: 1,
      intents: [rawIntent({ selector: { kind: 'all', symbols: ['BTC:USDT'], frozen: false } })],
    });
    stateDbFor(root).write('intents', raw);
    await expect(readIntents(root)).rejects.toBeInstanceOf(IntentsCorruptError);
  });

  it('库读不出来时照实抛出，不当成空文件', async () => {
    const root = await tempRoot();
    // 库文件的位置被一个目录占住：打不开就必须抛，而不是回一份空 Intent。
    await mkdir(intentsPath(root), { recursive: true });
    await expect(readIntents(root)).rejects.toThrow();
  });
});

describe('writeIntents', () => {
  it('写入 revision+1，原子落盘且可重开', async () => {
    const root = await tempRoot();
    const first = await writeIntents(root, emptyFile(), 0);
    expect(first.revision).toBe(1);
    // 位置是契约：`_state/invest.sqlite`，不是别处。
    expect(intentsPath(root)).toBe(stateDbPath(root));
    expect(await readDisk(root)).toEqual({ version: 1, revision: 1, intents: [] });
    expect((await readIntents(root)).revision).toBe(1);
    // 一条 upsert，不留 tmp 文件。
    expect(await readdir(join(root, '_state'))).toContain('invest.sqlite');

    const second = await writeIntents(root, emptyFile(), 1);
    expect(second.revision).toBe(2);
    expect((await readIntents(root)).revision).toBe(2);
  });

  it('CAS 冲突抛 IntentConflictError 且进度不动', async () => {
    const root = await tempRoot();
    const first = await writeIntents(root, emptyFile(), 0);
    expect(first.revision).toBe(1);
    await expect(writeIntents(root, emptyFile(), 0)).rejects.toBeInstanceOf(IntentConflictError);
    expect((await readIntents(root)).revision).toBe(1);
  });

  it('不给 expectedRevision 是盲写，仍然 revision+1 且忽略入参 revision', async () => {
    const root = await tempRoot();
    await writeIntents(root, emptyFile(), 0);
    expect((await writeIntents(root, emptyFile())).revision).toBe(2);
    expect((await writeIntents(root, emptyFile(99))).revision).toBe(3);
  });

  it('拒绝非法形状且不落盘', async () => {
    const root = await tempRoot();
    const bad = {
      version: 1,
      revision: 0,
      intents: [rawIntent({
        target: { kind: 'range', from: T0 + TF, to: T0 },
        selector: { kind: 'list', symbols: [], frozen: true },
      })],
    } as unknown as IntentsFile;
    await expect(writeIntents(root, bad, 0)).rejects.toBeInstanceOf(TypeError);
    await expect(readdir(join(root, '_state'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('拒绝重复 id / 重复 requestId / 未知字段，且不落盘', async () => {
    const root = await tempRoot();
    const cases: unknown[] = [
      { version: 1, revision: 0, intents: [rawIntent(), rawIntent()] },
      { version: 1, revision: 0, intents: [rawIntent({ requestId: 'dup' }), rawIntent({ id: 'in_2', requestId: 'dup' })] },
      { version: 1, revision: 0, intents: [rawIntent({ supersedes: 'in_0' })] },
      { version: 1, revision: 0, intents: [rawIntent({ selector: { kind: 'all', symbols: [], frozen: false, bogus: true } })] },
      { version: 1, revision: 0, intents: [], supersedes: [] },
    ];
    for (const bad of cases) {
      await expect(writeIntents(root, bad as IntentsFile, 0)).rejects.toBeInstanceOf(TypeError);
    }
    await expect(readdir(join(root, '_state'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('并发直接写只有一次通过 CAS（读-比-写在锁里）', async () => {
    const root = await tempRoot();
    const results = await Promise.allSettled(
      Array.from({ length: 16 }, () => writeIntents(root, emptyFile(), 0)),
    );
    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    expect(fulfilled).toHaveLength(1);
    const rejected = results.filter((result) => result.status === 'rejected');
    expect(rejected).toHaveLength(15);
    for (const result of rejected) {
      if (result.status === 'rejected') expect(result.reason).toBeInstanceOf(IntentConflictError);
    }
    expect((await readIntents(root)).revision).toBe(1);
  });

  it('保留 Intent 的创建顺序', async () => {
    const root = await tempRoot();
    const created = await createIntent(root, listInput(), T0);
    const second = await createIntent(root, {
      ...listInput(),
      requestId: 'r2',
      target: { kind: 'latest', from: T0 },
    }, T0 + 1);
    expect((await readIntents(root)).intents.map((intent) => intent.id)).toEqual([
      created.intent.id,
      second.intent.id,
    ]);
    expect(await readdir(join(root, '_state'))).toContain('invest.sqlite');
  });
});

/** 去掉一个必填字段，模拟「旧客户端 / 手拼 body」。 */
function omitVenue(): Record<string, unknown> {
  const { venue: _venue, ...rest } = listInput();
  return rest;
}

function omitMarketType(): Record<string, unknown> {
  const { marketType: _marketType, ...rest } = listInput();
  return rest;
}

describe('createIntent', () => {
  it('相同 requestId 返回同一 Intent，revision 不变', async () => {
    const root = await tempRoot();
    const input = {
      venue: 'binance',
      marketType: 'usdm',
      target: { kind: 'range', from: T0, to: T0 + TF },
      selector: { kind: 'list', symbols: ['BTCUSDT'], frozen: true },
      kinds: ['trade'],
      tfs: ['5m'],
      requestId: 'r1',
    } as const;
    const a = await createIntent(root, input, T0);
    const b = await createIntent(root, input, T0 + 1);
    expect(b.intent.id).toBe(a.intent.id);
    expect(b.revision).toBe(a.revision);
    expect(a.revision).toBe(1);
    expect((await readIntents(root)).intents).toHaveLength(1);
    // 幂等的返回来自盘上那份，不是内存里的同一个对象。
    expect(b.intent).toEqual(a.intent);
    expect(b.intent).not.toBe(a.intent);
  });

  it('并发同 requestId 只建一条', async () => {
    const root = await tempRoot();
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, index) => createIntent(root, listInput(), T0 + index)),
    );
    expect(new Set(results.map((result) => result.intent.id)).size).toBe(1);
    const file = await readIntents(root);
    expect(file.intents).toHaveLength(1);
    expect(file.revision).toBe(1);
  });

  it('并发不同 requestId 全部落盘，revision 逐个递增', async () => {
    const root = await tempRoot();
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, index) => createIntent(root, { ...listInput(), requestId: `r${index}` }, T0 + index)),
    );
    expect(new Set(results.map((result) => result.intent.id)).size).toBe(8);
    const file = await readIntents(root);
    expect(file.intents).toHaveLength(8);
    expect(file.revision).toBe(8);
  });

  it('没有 requestId 时每次都建新的', async () => {
    const root = await tempRoot();
    const input = listInput();
    const { requestId: _dropped, ...anonymous } = input;
    const a = await createIntent(root, anonymous, T0);
    const b = await createIntent(root, anonymous, T0 + 1);
    expect(a.intent.id).not.toBe(b.intent.id);
    expect(a.intent.requestId).toBeUndefined();
    expect(b.revision).toBe(2);
  });

  it('id 是 in_ 前缀的 UUID', async () => {
    const root = await tempRoot();
    const { intent } = await createIntent(root, listInput(), T0);
    expect(intent.id).toMatch(/^in_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(intent.createdAt).toBe(T0);
  });

  it('原样保存 Target 与 rank 选择器，且不带 state/paused 字段', async () => {
    const root = await tempRoot();
    const created = await createIntent(root, {
      venue: 'binance',
      marketType: 'usdm',
      target: { kind: 'follow', from: T0 },
      selector: { kind: 'rank', symbols: ['A', 'B'], rank: 2, frozen: false, resolvedAt: T0 },
      kinds: ['trade', 'markPrice'],
      tfs: ['5m', '1h'],
      requestId: 'r9',
    }, T0);
    const disk = await readDisk(root);
    expect(disk.intents).toEqual([created.intent]);
    expect(created.intent).toEqual({
      id: created.intent.id,
      requestId: 'r9',
      venue: 'binance',
      marketType: 'usdm',
      target: { kind: 'follow', from: T0 },
      selector: { kind: 'rank', symbols: ['A', 'B'], rank: 2, frozen: false, resolvedAt: T0 },
      kinds: ['trade', 'markPrice'],
      tfs: ['5m', '1h'],
      createdAt: T0,
    });
    expect(Object.keys(created.intent).sort()).toEqual(
      ['createdAt', 'id', 'kinds', 'marketType', 'requestId', 'selector', 'target', 'tfs', 'venue'],
    );
  });

  it('requestId 先于校验命中：坏 body 的重试返回原 Intent', async () => {
    const root = await tempRoot();
    const created = await createIntent(root, listInput(), T0);
    const retries: unknown[] = [
      { ...listInput(), selector: { kind: 'list', symbols: [], frozen: true } },
      { ...listInput(), supersedes: 'in_0' },
      { ...listInput(), tfs: ['1q'] },
    ];
    for (const retry of retries) {
      const again = await createIntent(root, retry as Omit<Intent, 'id' | 'createdAt'>, T0 + 1);
      expect(again.intent.id).toBe(created.intent.id);
      expect(again.revision).toBe(created.revision);
    }
    // `now` 也一样：幂等重试不重新校验本次请求。
    expect((await createIntent(root, listInput(), Number.NaN)).intent.id).toBe(created.intent.id);
    expect((await readIntents(root)).intents).toHaveLength(1);
  });

  it('venue / marketType 必填且非空', async () => {
    const root = await tempRoot();
    const badInputs: unknown[] = [
      { ...listInput(), venue: '' },
      { ...listInput(), marketType: '' },
      omitVenue(),
      omitMarketType(),
    ];
    for (const bad of badInputs) {
      await expect(createIntent(root, bad as Omit<Intent, 'id' | 'createdAt'>, T0)).rejects.toBeInstanceOf(TypeError);
    }
    // 填齐就照常建得出来，市场身份原样落盘。
    const created = await createIntent(root, listInput(), T0);
    expect(created.intent.venue).toBe('binance');
    expect(created.intent.marketType).toBe('usdm');
    expect((await readIntents(root)).intents).toEqual([created.intent]);
  });

  it('标的不能含冒号（seriesIdOf 用冒号拼 5 段 id）', async () => {
    const root = await tempRoot();
    await expect(createIntent(root, {
      ...listInput(),
      selector: { kind: 'list', symbols: ['BTC:USDT'], frozen: true },
    }, T0)).rejects.toBeInstanceOf(TypeError);
    expect(await readIntents(root)).toEqual({ version: 1, revision: 0, intents: [] });
    // 不含冒号（含其它字符）的标的照常可以建。
    const created = await createIntent(root, {
      ...listInput(),
      selector: { kind: 'list', symbols: ['BTCUSDT', 'BTC%2FUSDT'], frozen: true },
    }, T0);
    expect(created.intent.selector.symbols).toEqual(['BTCUSDT', 'BTC%2FUSDT']);
  });

  it('store 损坏时拒绝创建，不覆盖坏文件', async () => {
    const root = await tempRoot();
    stateDbFor(root).write('intents', '{not json');
    await expect(createIntent(root, listInput(), T0)).rejects.toBeInstanceOf(IntentsCorruptError);
    expect(stateDbFor(root).read('intents')).toBe('{not json');
  });

  it('拒绝非法输入', async () => {
    const root = await tempRoot();
    const badInputs: unknown[] = [
      { ...listInput(), selector: { kind: 'list', symbols: [], frozen: true } },
      { ...listInput(), selector: { kind: 'rank', symbols: [], frozen: true } },
      { ...listInput(), tfs: [] },
      { ...listInput(), tfs: ['1q'] },
      { ...listInput(), kinds: [] },
      { ...listInput(), kinds: ['vibes'] },
      { ...listInput(), target: { kind: 'range', from: T0 } },
      { ...listInput(), target: { kind: 'range', from: T0 + TF, to: T0 } },
      { ...listInput(), target: { kind: 'latest' } },
      { ...listInput(), target: { kind: 'follow', from: Number.NaN } },
      { ...listInput(), venue: '' },
      { ...listInput(), marketType: '' },
      omitVenue(),
      omitMarketType(),
      { ...listInput(), selector: { kind: 'list', symbols: ['BTC:USDT'], frozen: true } },
      { ...listInput(), target: { kind: 'latest', from: T0, to: T0 + TF } },
      { ...listInput(), selector: { kind: 'list', symbols: ['BTCUSDT'], frozen: true, bogus: 1 } },
      { ...listInput(), supersedes: 'in_0' },
      // id / createdAt 由存储分配，不接受调用方给。
      { ...listInput(), id: 'in_x' },
      { ...listInput(), createdAt: T0 },
      { ...listInput(), requestId: '' },
    ];
    for (const input of badInputs) {
      await expect(createIntent(root, input as Omit<Intent, 'id' | 'createdAt'>, T0)).rejects.toBeInstanceOf(TypeError);
    }
    await expect(createIntent(root, listInput(), Number.NaN)).rejects.toBeInstanceOf(TypeError);
    expect(await readIntents(root)).toEqual({ version: 1, revision: 0, intents: [] });
  });
});
