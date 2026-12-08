// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { finnhubQuoteFacet, quoteOf } from '../src/host/quote.ts';
import { FinnhubError } from '../src/host/http.ts';
import { NOW, envAuth, openGate, portOf } from './helpers.ts';

const BASE = 'https://example.test/api/v1';
const facet = (key = 'k') => finnhubQuoteFacet({ auth: envAuth(key), gate: openGate(), base: BASE, now: () => NOW });

const target = (ticker: string) => ({ venue: 'finnhub', ticker });

/** 一份覆盖了的 `/quote` 响应。 */
const covered = (price: number, prevClose = price - 1): unknown => ({
  c: price, d: price - prevClose, dp: 1.01, h: price + 1, l: price - 1, o: prevClose, pc: prevClose, t: NOW / 1000,
});

describe('quoteOf', () => {
  it('全 0 表示没有覆盖', () => {
    expect(quoteOf({ c: 0, d: null, dp: null, h: 0, l: 0, o: 0, pc: 0, t: 0 })).toBeUndefined();
  });

  it('带昨收与涨跌', () => {
    const quote = quoteOf(covered(101, 99))!;
    expect(quote).toEqual({ price: 101, prevClose: 99, pct: 1.01, chg: 2, timestamp: Math.floor(NOW / 1000) * 1000 });
  });

  it('没有昨收时不补 0', () => {
    const quote = quoteOf({ c: 101, d: 0, dp: 0, h: 101, l: 101, o: 101, pc: 0, t: NOW / 1000 })!;
    expect(quote.prevClose).toBeUndefined();
  });
});

describe('finnhubQuoteFacet', () => {
  it('每只一次请求，回填 instrumentId 与数据点时间', async () => {
    const fake = portOf((call) => ({
      status: 200,
      body: covered(new URL(call.url).searchParams.get('symbol') === 'AAPL' ? 101 : 51),
    }));
    const batch = await facet().quote([target('AAPL'), target('SPY')], fake.port);
    expect(fake.calls).toHaveLength(2);
    expect(fake.calls[0]!.headers?.['X-Finnhub-Token']).toBe('k');
    expect(batch.rows.map((row) => row.ticker)).toEqual(['AAPL', 'SPY']);
    expect(batch.rows[0]!.timestamp).toBe(Math.floor(NOW / 1000) * 1000);
    expect(batch.missing).toBeUndefined();
    expect(batch.asOf).toBe(NOW);
  });

  it('t=0 的标的进 missing，不是整批失败', async () => {
    const fake = portOf(() => ({ status: 200, body: { c: 0, t: 0 } }));
    const batch = await facet().quote([target('AAPL'), target('NOPE')], fake.port);
    expect(batch.rows).toEqual([]);
    expect(batch.missing).toEqual([target('AAPL'), target('NOPE')]);
  });

  it('超过扇出上限的部分直接进 missing，不发请求', async () => {
    const fake = portOf(() => ({ status: 200, body: covered(10) }));
    const targets = Array.from({ length: 51 }, (_, index) => target(`T${index}`));
    const batch = await facet().quote(targets, fake.port);
    expect(fake.calls).toHaveLength(50);
    expect(batch.rows).toHaveLength(50);
    expect(batch.missing).toEqual([target('T50')]);
  });

  it('单只 5xx 只丢那一只，Key 无效则整批失败', async () => {
    const partial = portOf((call) => (new URL(call.url).searchParams.get('symbol') === 'BAD'
      ? { status: 500, body: {} }
      : { status: 200, body: covered(10) }));
    const batch = await facet().quote([target('AAPL'), target('BAD')], partial.port);
    expect(batch.rows.map((row) => row.ticker)).toEqual(['AAPL']);
    expect(batch.missing).toEqual([target('BAD')]);

    const denied = portOf(() => ({ status: 401, body: {} }));
    await expect(facet().quote([target('AAPL')], denied.port)).rejects.toBeInstanceOf(FinnhubError);
  });

  it('缺 Key 时给配置提示', async () => {
    const none = finnhubQuoteFacet({ auth: envAuth(undefined), gate: openGate(), base: BASE });
    await expect(none.quote([target('AAPL')], portOf(() => ({ status: 200, body: covered(1) })).port))
      .rejects.toThrow(/FINNHUB_API_KEY/);
  });
});
