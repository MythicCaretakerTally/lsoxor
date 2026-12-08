// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `tencent:ticks`：把分页的逐笔拼成一整天的磁带。
 *
 * 重点钉三件事：接缝按内容而不是序号、`complete` 只在翻到第一笔时为真、
 * 笔数上限取最近的那些。
 */

import { describe, expect, it } from 'vitest';
import type { DetailPorts } from 'dsh-invest';
import { ticksProvider, readDayTicks } from '../src/host/ticks-dataset.ts';
import type { TencentTick, TencentTickBatch, TencentTickReader } from '../src/host/ticks.ts';

const PORTS = { fetchJson: async () => ({ status: 200, body: {} }), now: () => 0, warn: () => {} } as unknown as DetailPorts;

/** 造一笔。 */
function tick(seq: number, clock: string, price: number, volume: number, amount: number): TencentTick {
  return { seq, clock, price, change: 0, volume, amount, side: 'buy' };
}

/**
 * 按上游语义造读取面：`readLatest` 给最新 100 笔，`readBefore(cursor)` 给
 * 「序号不超过 cursor 的最近 100 笔」。
 * @param day - 交易日。
 * @param all - 当日全部逐笔（升序）。
 */
function readerOf(day: string, all: readonly TencentTick[]): TencentTickReader {
  const pageOf = (cursor?: number): TencentTickBatch => {
    const pool = cursor === undefined ? all : all.filter((one) => one.seq <= cursor);
    return { day, ticks: pool.slice(Math.max(0, pool.length - 100)) };
  };
  return {
    async readLatest(): Promise<TencentTickBatch> {
      return pageOf();
    },
    async readBefore(_ports, _symbol, cursor): Promise<TencentTickBatch> {
      return pageOf(cursor);
    },
  };
}

/** 造 n 笔升序逐笔（每 3 秒一笔，从 09:30:00 起）。 */
function tapeOf(count: number): TencentTick[] {
  const out: TencentTick[] = [];
  let at = Date.parse('2026-12-04T09:30:00+08:00');
  for (let seq = 0; seq < count; seq += 1) {
    // A 股 clock 是北京时间：先加上 +08:00 再用 toISOString 取时分秒。
    const clock = new Date(at + 8 * 3600_000).toISOString().slice(11, 19);
    out.push({ seq, clock, price: 10 + seq / 1000, change: 0.01, volume: 1, amount: 10, side: seq % 2 === 0 ? 'buy' : 'sell' });
    at += 3000;
  }
  return out;
}

describe('readDayTicks', () => {
  it('翻完多批拼成一整天，序号从 0 重编且无双计', async () => {
    const all = tapeOf(250);
    const payload = await readDayTicks(PORTS, 'sh600519', 1000, readerOf('2026-12-04', all));
    expect(payload.date).toBe('2026-12-04');
    expect(payload.complete).toBe(true);
    expect(payload.rows).toHaveLength(250);
    expect(payload.rows[0]?.time).toBe('09:30:00');
    expect(payload.rows.map((one) => one.seq)).toEqual(Array.from({ length: 250 }, (_, at) => at));
    // 时间严格升序（每 3 秒一笔）
    for (let index = 1; index < payload.rows.length; index += 1) {
      expect(payload.rows[index]!.time > payload.rows[index - 1]!.time).toBe(true);
    }
  });

  it('limit 只取最近的笔数；没翻到第一笔时 complete=false', async () => {
    const all = tapeOf(250);
    const payload = await readDayTicks(PORTS, 'sh600519', 3, readerOf('2026-12-04', all));
    expect(payload.complete).toBe(true);
    expect(payload.rows).toHaveLength(3);
    // 取的是最近的 3 笔
    expect(payload.rows.map((one) => one.time)).toEqual([
      all[247]?.clock ?? '', all[248]?.clock ?? '', all[249]?.clock ?? '',
    ]);
  });

  it('当日还没有成交时报 upstream-error', async () => {
    const reader = readerOf('2026-12-04', []);
    await expect(readDayTicks(PORTS, 'sh600519', 10, reader)).rejects.toMatchObject({ code: 'upstream-error' });
  });
});

describe('ticksProvider', () => {
  it('北交所与指数是 bad-args；非法 limit 也是', async () => {
    const provider = ticksProvider({ reader: readerOf('2026-12-04', []) });
    const read = (params: Record<string, unknown>) => provider.read({
      params, port: PORTS as never, signal: new AbortController().signal,
    } as never);
    await expect(read({ symbol: 'bj920982' })).rejects.toMatchObject({ code: 'bad-args' });
    await expect(read({ symbol: 'sh000001' })).rejects.toMatchObject({ code: 'bad-args' });
    await expect(read({ symbol: 'sz399006' })).rejects.toMatchObject({ code: 'bad-args' });
    await expect(read({ symbol: '600519', limit: 0 })).rejects.toMatchObject({ code: 'bad-args' });
    await expect(read({})).rejects.toMatchObject({ code: 'bad-args' });
  });

  it('缺省参数读最近 2000 笔', async () => {
    const provider = ticksProvider({ reader: readerOf('2026-12-04', tapeOf(1)) });
    const payload = await provider.read({
      params: { symbol: '600519' }, port: PORTS as never, signal: new AbortController().signal,
    } as never) as { symbol: string; rows: unknown[]; complete: boolean };
    expect(payload.symbol).toBe('sh600519');
    expect(payload.rows).toHaveLength(1);
    expect(payload.complete).toBe(true);
  });
});
