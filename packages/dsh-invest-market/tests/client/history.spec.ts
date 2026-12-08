/**
 * 指数分时 trends 与核心历史库的接缝。
 * @module tests/client/history
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { InvestHistoryApi } from 'dsh-invest/client/service';
import type { TrendsPayload } from '../../src/client/market-data.ts';
import {
  hydrateTrends,
  rememberTrends,
  setMarketHistory,
  stripTrends,
} from '../../src/client/history.ts';

const MINUTE = 60_000;
const DATA: TrendsPayload = {
  series: [{
    id: '1.000001',
    previousClose: 3000,
    points: [
      { time: '09:30', price: 3001, averagePrice: 3000.5 },
      { time: '09:31', price: 3002, averagePrice: 3001 },
    ],
  }],
  unavailable: [],
};

function fakePort(): InvestHistoryApi & { written: Array<{ query: unknown; points: readonly unknown[] }> } {
  const written: Array<{ query: unknown; points: readonly unknown[] }> = [];
  return {
    written,
    async writeLine(query, points) { written.push({ query, points }); },
    async readLine() {
      return [
        { time: 9 * 60 * MINUTE + 30 * MINUTE, value: 3001, average: 3000.5 },
        { time: 9 * 60 * MINUTE + 31 * MINUTE, value: 3002, average: 3001 },
      ];
    },
  };
}

afterEach(() => { setMarketHistory(undefined); });

describe('trends 历史接缝', () => {
  it('落快照前摘掉 points，只留指数身份与昨收', () => {
    setMarketHistory(fakePort());
    const stripped = stripTrends(DATA) as TrendsPayload;
    expect(stripped.series[0]).toMatchObject({ id: '1.000001', previousClose: 3000, points: [] });
    expect(DATA.series[0]!.points).toHaveLength(2);
  });

  it('写历史库时把 HH:MM 换成当天毫秒', () => {
    const port = fakePort();
    setMarketHistory(port);
    rememberTrends(DATA);
    expect(port.written).toHaveLength(1);
    expect(port.written[0]!.query).toMatchObject({
      venue: 'eastmoney',
      ticker: '1.000001',
      timeframe: '1m',
      session: 'trends',
    });
    expect(port.written[0]!.points).toEqual([
      { time: (9 * 60 + 30) * MINUTE, value: 3001, average: 3000.5 },
      { time: (9 * 60 + 31) * MINUTE, value: 3002, average: 3001 },
    ]);
  });

  it('重开时从历史库补回 points', async () => {
    setMarketHistory(fakePort());
    const stripped = stripTrends(DATA) as TrendsPayload;
    const hydrated = await hydrateTrends(stripped) as TrendsPayload;
    expect(hydrated.series[0]!.points).toEqual([
      { time: '09:30', price: 3001, averagePrice: 3000.5 },
      { time: '09:31', price: 3002, averagePrice: 3001 },
    ]);
  });

  it('没有历史库时保持原样（旧部署回退）', () => {
    expect(stripTrends(DATA)).toBe(DATA);
  });
});
