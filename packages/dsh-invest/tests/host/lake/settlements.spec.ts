// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  readSettlements,
  removeSettlement,
  SettlementsCorruptError,
  settleMany,
  settleOnce,
  settlementsPath,
} from '../../../src/host/lake/settlements.ts';
import { stateDbFor, stateDbPath } from '../../../src/host/lake/state.ts';

let root = '';
afterEach(async () => {
  if (root !== '') await rm(root, { recursive: true, force: true });
  root = '';
});

async function fresh(): Promise<string> {
  root = await mkdtemp(join(tmpdir(), 'lake-settlements-'));
  return root;
}

/** 直接把一份原文写进状态库的那一行。 */
function writeRaw(text: string): void {
  stateDbFor(root).write('settlements', text);
}

describe('lake settlements', () => {
  it('first write wins and keeps finishedAt stable', async () => {
    const at = await fresh();
    const first = await settleOnce(at, 'in_1', 1_000, 'all series complete');
    expect(first).toMatchObject({ created: true, settlement: { status: 'done', finishedAt: 1_000 } });
    const second = await settleOnce(at, 'in_1', 2_000, 'later');
    expect(second.created).toBe(false);
    expect(second.settlement.finishedAt).toBe(1_000);
    expect((await readSettlements(at)).items['in_1']).toEqual({ status: 'done', finishedAt: 1_000, detail: 'all series complete' });
  });

  it('removes one settlement without touching the others', async () => {
    const at = await fresh();
    await settleOnce(at, 'in_1', 1_000);
    await settleOnce(at, 'in_2', 2_000);
    expect((await removeSettlement(at, 'in_1')).removed).toBe(true);
    expect((await readSettlements(at)).items).toEqual({ in_2: { status: 'done', finishedAt: 2_000 } });
    expect((await removeSettlement(at, 'missing')).removed).toBe(false);
  });

  it('rejects a corrupt file instead of treating it as empty', async () => {
    const at = await fresh();
    writeRaw('{not json');
    await expect(readSettlements(at)).rejects.toThrow(/settlements/i);
  });
});

describe('settlement file shape', () => {
  it('缺失时返回空文件，且不创建目录、不落盘', async () => {
    const at = await fresh();
    expect(settlementsPath(at)).toBe(stateDbPath(at));
    expect(await readSettlements(at)).toEqual({ version: 1, revision: 0, items: {} });
    await expect(readdir(join(at, '_state'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('每次写入 revision 加一，删掉不存在的条目不写盘', async () => {
    const at = await fresh();
    expect((await settleOnce(at, 'in_1', 1_000)).revision).toBe(1);
    expect((await settleOnce(at, 'in_1', 2_000)).revision).toBe(1);
    expect((await settleOnce(at, 'in_2', 2_000)).revision).toBe(2);
    expect((await removeSettlement(at, 'missing')).revision).toBe(2);
    expect((await removeSettlement(at, 'in_2')).revision).toBe(3);
    expect((await readSettlements(at)).revision).toBe(3);
  });

  it('一批结算只写一次，已有条目仍 first-wins', async () => {
    const at = await fresh();
    const first = await settleMany(at, [
      { intentId: 'in_1', finishedAt: 1_000 },
      { intentId: 'in_2', finishedAt: 2_000, detail: '两个一起完成' },
    ]);
    expect(first).toEqual({ created: 2, revision: 1 });
    const second = await settleMany(at, [
      { intentId: 'in_1', finishedAt: 3_000 },
      { intentId: 'in_3', finishedAt: 4_000 },
    ]);
    expect(second).toEqual({ created: 1, revision: 2 });
    expect((await readSettlements(at)).items).toEqual({
      in_1: { status: 'done', finishedAt: 1_000 },
      in_2: { status: 'done', finishedAt: 2_000, detail: '两个一起完成' },
      in_3: { status: 'done', finishedAt: 4_000 },
    });
    // 全是已有条目：不写盘，revision 不变。
    expect(await settleMany(at, [{ intentId: 'in_1', finishedAt: 9_000 }])).toEqual({ created: 0, revision: 2 });
  });

  it('形状不合法按损坏处理（版本/revision/未知字段/status/时间/detail/空键）', async () => {
    const at = await fresh();
    const done = { status: 'done', finishedAt: 1_000 };
    const cases: unknown[] = [
      { version: 2, revision: 0, items: {} },
      { version: 1, revision: 0, items: {}, extra: true },
      { version: 1, revision: 0, items: [] },
      { version: 1, revision: -1, items: {} },
      { version: 1, revision: 1.5, items: {} },
      { version: 1, revision: '0', items: {} },
      { version: 1, revision: 0, items: { in_1: { ...done, extra: 1 } } },
      { version: 1, revision: 0, items: { in_1: { status: 'failed', finishedAt: 1_000 } } },
      { version: 1, revision: 0, items: { in_1: { status: 'done' } } },
      { version: 1, revision: 0, items: { in_1: { status: 'done', finishedAt: 1.5 } } },
      { version: 1, revision: 0, items: { in_1: { status: 'done', finishedAt: Number.MAX_VALUE } } },
      { version: 1, revision: 0, items: { in_1: { ...done, detail: 1 } } },
      { version: 1, revision: 0, items: { '': done } },
    ];
    for (const bad of cases) {
      writeRaw(JSON.stringify(bad));
      const error = await readSettlements(at).catch((value: unknown) => value);
      expect(error, JSON.stringify(bad)).toBeInstanceOf(SettlementsCorruptError);
      expect((error as Error).message).toMatch(/settlements/i);
    }
  });

  it('坏文件不被写入覆盖，仍原样留在盘上', async () => {
    const at = await fresh();
    writeRaw('{not json');
    await expect(settleOnce(at, 'in_1', 1_000)).rejects.toBeInstanceOf(SettlementsCorruptError);
    await expect(removeSettlement(at, 'in_1')).rejects.toBeInstanceOf(SettlementsCorruptError);
    expect(stateDbFor(at).read('settlements')).toBe('{not json');
    await expect(readSettlements(at)).rejects.toMatchObject({
      path: settlementsPath(at),
    });
  });

  it('非法入参在磁盘动作之前抛 TypeError', async () => {
    const at = await fresh();
    await expect(settleOnce(at, '', 1_000)).rejects.toBeInstanceOf(TypeError);
    await expect(settleOnce(at, 'in_1', 1.5)).rejects.toBeInstanceOf(TypeError);
    await expect(settleOnce(at, 'in_1', Number.NaN)).rejects.toBeInstanceOf(TypeError);
    await expect(removeSettlement(at, '')).rejects.toBeInstanceOf(TypeError);
    await expect(readdir(join(at, '_state'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('并发 settleOnce 同一 Intent 只有一个 created，其余读到同一条', async () => {
    const at = await fresh();
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, index) => settleOnce(at, 'in_1', 1_000 + index, `d${index}`)),
    );
    expect(results.filter((result) => result.created)).toHaveLength(1);
    const finishedAt = new Set(results.map((result) => result.settlement.finishedAt));
    expect(finishedAt.size).toBe(1);
    const settled = (await readSettlements(at)).items['in_1'];
    expect(settled?.finishedAt).toBe([...finishedAt][0]);
    expect(await readdir(join(at, '_state'))).toContain('invest.sqlite');
  });
});
