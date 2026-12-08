// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { twseHistoryFacet } from '../src/host/history.ts';
import { fakePort, monthBody, monthOfUrl, queryOf } from './helpers.ts';

const december = JSON.parse(
  readFileSync(new URL('./fixtures/stock-day-202612.json', import.meta.url), 'utf8'),
) as unknown;

const day = (month: number, date: number): number => Date.UTC(2026, month - 1, date);

describe('日线', () => {
  it('解析真实响应：升序、eventTime 是交易日 00:00 UTC、带成交量', async () => {
    const port = fakePort(() => ({ status: 200, body: december }));
    const bars = await twseHistoryFacet({ intervalMs: 0 }).fetch(
      queryOf('2330', { from: day(12, 1), to: day(12, 3), limit: 10 }),
      port,
    );
    expect(bars.bars.map((bar) => bar.eventTime)).toEqual([day(12, 1), day(12, 2), day(12, 3)]);
    expect(bars.bars[0]).toMatchObject({ open: 2270, high: 2335, low: 2270, close: 2280, volume: 40_249_937 });
    expect(port.calls[0]?.url).toContain('stockNo=2330');
    expect(port.calls[0]?.url).toContain('date=20261201');
  });

  it('窗口内取尾部 limit 根', async () => {
    const port = fakePort(() => ({ status: 200, body: december }));
    const bars = await twseHistoryFacet({ intervalMs: 0 }).fetch(
      queryOf('2330', { from: day(12, 1), to: day(12, 3), limit: 2 }),
      port,
    );
    expect(bars.bars.map((bar) => bar.eventTime)).toEqual([day(12, 2), day(12, 3)]);
  });

  it('凑够一页就停：逐月回翻，不多打一次上游', async () => {
    const port = fakePort((url) => {
      const month = monthOfUrl(url);
      const days = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
      return { status: 200, body: monthBody(Math.floor(month / 100), month % 100, days) };
    });
    const bars = await twseHistoryFacet({ intervalMs: 0 }).fetch(
      queryOf('2330', { from: Date.UTC(2026, 8, 1), to: day(12, 11), limit: 30 }),
      port,
    );
    expect(port.calls.map((call) => monthOfUrl(call.url))).toEqual([202612, 202611, 202610]);
    expect(bars.bars).toHaveLength(30);
    expect(bars.bars[0]?.eventTime).toBe(Date.UTC(2026, 9, 1));
    expect(bars.bars.at(-1)?.eventTime).toBe(Date.UTC(2026, 11, 10));
  });

  it('上游说「没有资料」是空页，不是错误', async () => {
    const port = fakePort(() => ({ status: 200, body: { stat: '很抱歉，沒有符合條件的資料!', total: 0 } }));
    const bars = await twseHistoryFacet({ intervalMs: 0 }).fetch(
      queryOf('9999', { from: day(12, 1), to: day(12, 11), limit: 10 }),
      port,
    );
    expect(bars.bars).toEqual([]);
  });

  it('早于 1999-01 的窗口不发请求', async () => {
    const port = fakePort(() => ({ status: 200, body: december }));
    const bars = await twseHistoryFacet({ intervalMs: 0 }).fetch(
      queryOf('2330', { from: Date.UTC(1995, 0, 1), to: Date.UTC(1995, 11, 31), limit: 10 }),
      port,
    );
    expect(bars.bars).toEqual([]);
    expect(port.calls).toHaveLength(0);
  });

  it('429 是 rate-limited；1h 是 not-covered', async () => {
    const limited = fakePort(() => ({ status: 429, body: null }));
    await expect(twseHistoryFacet({ intervalMs: 0 }).fetch(
      queryOf('2330', { from: day(12, 1), to: day(12, 2), limit: 10 }),
      limited,
    )).rejects.toMatchObject({ kind: 'rate-limited' });

    const hourly = fakePort(() => ({ status: 200, body: december }));
    await expect(twseHistoryFacet({ intervalMs: 0 }).fetch(
      queryOf('2330', { timeframe: '1h', from: day(12, 1), to: day(12, 2) }),
      hourly,
    )).rejects.toMatchObject({ kind: 'not-covered' });
    expect(hourly.calls).toHaveLength(0);
  });

  it('认 2330.TW 与 tw2330 两种写法，都打到同一只票', async () => {
    const port = fakePort(() => ({ status: 200, body: december }));
    const facet = twseHistoryFacet({ intervalMs: 0 });
    await facet.fetch(queryOf('2330.TW', { from: day(12, 1), to: day(12, 2), limit: 1 }), port);
    await facet.fetch(queryOf('tw2330', { from: day(12, 1), to: day(12, 2), limit: 1 }), port);
    const codes = port.calls.map((call) => new URL(call.url).searchParams.get('stockNo'));
    expect(codes).toEqual(['2330', '2330']);
  });

  it('非四位数的标的直接 not-covered', async () => {
    const port = fakePort(() => ({ status: 200, body: december }));
    await expect(twseHistoryFacet({ intervalMs: 0 }).fetch(
      queryOf('AAPL', { from: day(12, 1), to: day(12, 2) }),
      port,
    )).rejects.toMatchObject({ kind: 'not-covered' });
  });
});
