import { describe, expect, test, vi } from 'vitest';
import type { DetailPorts } from 'dsh-invest';
import { afterTick, parseTickBatch, tencentTickReader, tickKey, tickTimeOf } from '../src/host/ticks.ts';

/** 腾讯逐笔的响应；`data` 按序号从大到小给（上游如此）。 */
function envelope(records: readonly string[], date = '20261204', code = 0): unknown {
  return { code, msg: code === 0 ? '' : 'boom', data: { data: records, date } };
}

const RECORDS = [
  '3/09:30:06/1465.00/0.00/156/22845504/M',
  '2/09:30:03/1465.00/-4.15/166/24348607/B',
  '1/09:30:00/1469.15/-0.85/3/440805/S',
  '0/09:25:00/1470.00/-2.00/555/81585000/S',
];

/** 造一个只认 `id=` 的替身出站面。 */
function ports(body: unknown, status = 200): DetailPorts & { readonly fetchJson: ReturnType<typeof vi.fn> } {
  const fetchJson = vi.fn(async () => ({ status, body }));
  return { fetchJson, now: Date.now, warn: () => {} } as unknown as DetailPorts & {
    readonly fetchJson: ReturnType<typeof vi.fn>;
  };
}

describe('腾讯逐笔解析', () => {
  test('七段读出来，翻成升序，M 没有方向', () => {
    const batch = parseTickBatch(envelope(RECORDS), 'sh600519');
    expect(batch.day).toBe('2026-12-04');
    expect(batch.ticks.map((one) => one.seq)).toEqual([0, 1, 2, 3]);
    expect(batch.ticks[2]).toMatchObject({
      clock: '09:30:03',
      price: 1465,
      change: -4.15,
      volume: 166,
      amount: 24_348_607,
      side: 'buy',
    });
    expect(batch.ticks[3]?.side).toBeUndefined();
    expect(batch.ticks[0]?.side).toBe('sell');
  });

  test('当日没有成交时给空表，不是错误', () => {
    expect(parseTickBatch(envelope([]), 'sh600519').ticks).toEqual([]);
    expect(parseTickBatch({ code: 0, data: { date: '20261204' } }, 'sh600519').ticks).toEqual([]);
  });

  test('格式变了要抛，不是静默返回空', () => {
    expect(() => parseTickBatch(envelope(RECORDS, '20261204', 1), 'sh600519')).toThrow(/code=1/);
    expect(() => parseTickBatch({ code: 0 }, 'sh600519')).toThrow(/没有 data/);
    expect(() => parseTickBatch(envelope(RECORDS, '20261204x'), 'sh600519')).toThrow(/交易日认不出/);
    expect(() => parseTickBatch({ code: 0, data: { date: '20261204', data: 'x' } }, 'sh600519')).toThrow(/不是数组/);
    expect(() => parseTickBatch(envelope(['0/09:25:00/1470.00/-2.00/555/S']), 'sh600519')).toThrow(/7 段/);
    expect(() => parseTickBatch(envelope(['0/9:25/1470.00/0/1/1/S']), 'sh600519')).toThrow(/时刻认不出/);
    expect(() => parseTickBatch(envelope(['0/09:25:00/1470.00/0/1/1/X']), 'sh600519')).toThrow(/方向认不出/);
    expect(() => parseTickBatch(envelope(['0/09:25:00/abc/0/1/1/S']), 'sh600519')).toThrow(/数值认不出/);
    // 上游按序号降序给，`2` 应比 `1` 早；这里反过来让翻成升序后出现倒退。
    expect(() => parseTickBatch(envelope(['0/09:24:59/1/0/1/1/S', '2/09:25:00/1/0/1/1/S']), 'sh600519'))
      .toThrow(/时间倒退/);
  });

  test('时刻按上海固定 +08:00 拼', () => {
    expect(tickTimeOf('2026-12-04', '09:30:03')).toBe(Date.parse('2026-12-04T09:30:03+08:00'));
  });
});

describe('按内容接批', () => {
  const batch = parseTickBatch(envelope(RECORDS), 'sh600519');

  test('找到已发出的最后一笔，只回它之后的', () => {
    const key = tickKey(batch.ticks[1]!);
    expect(afterTick(batch.ticks, key)?.map((one) => one.seq)).toEqual([2, 3]);
  });

  test('最后一笔就是最新那笔时给空表', () => {
    expect(afterTick(batch.ticks, tickKey(batch.ticks[3]!))).toEqual([]);
  });

  test('这一批里没有它（换了明细副本）时给 undefined，由调用方往前翻', () => {
    expect(afterTick(batch.ticks, '08:00:00|1|1|1|')).toBeUndefined();
  });

  test('同一批里有内容相同的两笔时取最后那笔，不重复发中间那笔', () => {
    const duplicated = parseTickBatch(envelope([
      '2/09:30:00/1470.00/0.00/5/7350/B',
      '1/09:30:00/1470.00/0.00/5/7350/B',
      '0/09:25:00/1470.00/-2.00/555/81585000/S',
    ]), 'sh600519');
    expect(afterTick(duplicated.ticks, tickKey(duplicated.ticks[1]!))).toEqual([]);
  });
});

describe('腾讯逐笔请求', () => {
  test('不带游标取最新一批，带游标取更早的', async () => {
    const transport = ports(envelope(RECORDS));
    await tencentTickReader.readLatest(transport, 'sh600519');
    expect(String(transport.fetchJson.mock.calls[0]?.[0])).toContain('code=sh600519&limit=100&direction=1');
    expect(String(transport.fetchJson.mock.calls[0]?.[0])).not.toContain('&id=');

    await tencentTickReader.readBefore(transport, 'sh600519', 42);
    expect(String(transport.fetchJson.mock.calls[1]?.[0])).toContain('&id=42');
  });

  test('429 与其它非 2xx 都抛错，由 stream 折成 retrying', async () => {
    await expect(tencentTickReader.readLatest(ports(envelope(RECORDS), 429), 'sh600519')).rejects.toThrow(/限速/);
    await expect(tencentTickReader.readLatest(ports(envelope(RECORDS), 500), 'sh600519')).rejects.toThrow(/HTTP 500/);
  });
});
