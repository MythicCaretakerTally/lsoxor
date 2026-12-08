// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { createFortytwoHistory } from '../src/host/history.ts';
import { OHLC_RESPONSE, TICKER, fakePort, queryOf } from './helpers.ts';

const BASE = 'https://example.test/';
const NOW = 1_780_963_200_999;

describe('fortytwo history', () => {
  it('秒转毫秒、升序返回，并带上成交量', async () => {
    const port = fakePort(() => ({ status: 200, body: OHLC_RESPONSE }));
    const facet = createFortytwoHistory({ base: BASE, now: () => NOW });
    const result = await facet.fetch(queryOf(TICKER, {
      from: NOW - 10 * 86_400_000,
      to: NOW,
      limit: 2,
    }), port);
    expect(result.bars.map((bar) => [bar.eventTime, bar.open, bar.close, bar.volume])).toEqual([
      [1_780_876_800_000, 0.019, 0.02, 5],
      [1_780_963_200_000, 0.02, 0.025, 10],
    ]);
    const url = new URL(port.calls[0]!.url);
    expect(url.searchParams.get('market')).toBe('0x38d8ca35d8662b2c6c94199497d787c93aa34fee');
    expect(url.searchParams.get('token_id')).toBe('2');
    expect(url.searchParams.get('interval')).toBe('1d');
    expect(url.searchParams.get('limit')).toBe('2');
    // 请求窗口不能超过 limit 根，否则上游会抽稀而不是截尾。
    const start = Number(url.searchParams.get('start_ts'));
    const end = Number(url.searchParams.get('end_ts'));
    expect(end - start).toBeLessThanOrEqual(2 * 86_400);
  });

  it('坏 ticker / 不支持的周期 / 404 分别是 not-covered', async () => {
    const facet = createFortytwoHistory({ base: BASE, now: () => NOW });
    await expect(facet.fetch(queryOf('nope'), fakePort(() => ({ status: 200, body: {} }))))
      .rejects.toMatchObject({ code: 'not-covered' });
    await expect(facet.fetch(queryOf(TICKER, {
      series: { venue: 'fortytwo', family: 'prediction', symbol: TICKER, timeframe: '5m', adjust: 'none' },
    } as never), fakePort(() => ({ status: 200, body: {} }))))
      .rejects.toMatchObject({ code: 'not-covered' });
    await expect(facet.fetch(queryOf(), fakePort(() => ({ status: 404, body: {} }))))
      .rejects.toMatchObject({ code: 'not-covered' });
  });

  it('空窗口是空页，不是错误', async () => {
    const facet = createFortytwoHistory({ base: BASE, now: () => NOW });
    const result = await facet.fetch(queryOf(), fakePort(() => ({ status: 200, body: { data: [] } })));
    expect(result.bars).toEqual([]);
  });
});
