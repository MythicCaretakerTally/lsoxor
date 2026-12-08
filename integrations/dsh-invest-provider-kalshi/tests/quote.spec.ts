import { describe, expect, it } from 'vitest';
import { createKalshiQuote, priceOf } from '../src/host/quote.ts';
import { KalshiError } from '../src/host/errors.ts';
import { QUOTE_CONCURRENCY } from '../src/shared/descriptor.ts';
import { BTC_DETAIL, BTC_MARKET, fakePort, NOT_FOUND_BODY } from './helpers.ts';

/** 批量报价目标：把 `venue:ticker` 夹具折成结构字段。 */
function q(ids: readonly string[]): { venue: string; ticker: string }[] {
  return ids.map((id) => {
    const at = id.indexOf(':');
    return { venue: at < 0 ? id : id.slice(0, at), ticker: at < 0 ? id : id.slice(at + 1) };
  });
}


const NOW = Date.UTC(2026, 10, 28, 4, 45);
const TICKER = 'KXBTCD-26NOV2817-T58999.99';

/** 按 ticker 应答：认识的给真实记录，不认识的给 404。 */
function respond(url: string) {
  if (url.endsWith(`/markets/${TICKER}`)) return { status: 200, body: BTC_DETAIL };
  return { status: 404, body: NOT_FOUND_BODY };
}

describe('kalshi quote', () => {
  it('价格取买一卖一中间价，买卖一/最近成交/成交量进 cells，时间戳是取数时刻', async () => {
    const port = fakePort(respond);
    const batch = await createKalshiQuote({ now: () => NOW }).quote(q([`kalshi:${TICKER}`]), port);
    expect(batch.asOf).toBe(NOW);
    expect(batch.missing).toBeUndefined();
    expect(batch.rows).toHaveLength(1);
    expect(batch.rows[0]).toEqual({
      venue: 'kalshi',
      ticker: TICKER,
      price: 0.905,
      cells: {
        bid: 0.9,
        ask: 0.91,
        last: 0.9,
        'trade-volume': 60453.5,
        'open-interest': 28274.34,
      },
      timestamp: NOW,
    });
    // previous_price 是 0.0000（还没成交过）：不能当昨收，否则核心会算出 +∞%。
    expect(batch.rows[0]!.prevClose).toBeUndefined();
  });

  it('上游 404 与写不对的 id 都放 missing，不抛整批错', async () => {
    const port = fakePort(respond);
    const batch = await createKalshiQuote({ now: () => NOW }).quote(q([`kalshi:${TICKER}`, 'kalshi:KXNOPE-XXX', 'kalshi:not a ticker', 'kalshi:']),
      port,
    );
    expect(batch.rows.map((row) => row.ticker)).toEqual([TICKER]);
    // missing 按输入顺序给，调用方才能稳定地对回自己的列表。
    expect(batch.missing).toEqual([
      { venue: 'kalshi', ticker: 'KXNOPE-XXX' },
      { venue: 'kalshi', ticker: 'not a ticker' },
      { venue: 'kalshi', ticker: '' },
    ]);
    // 无效 id 不打网络：只查了两个合法 ticker。
    expect(port.calls.map((call) => new URL(call.url).pathname)).toEqual([
      `/trade-api/v2/markets/${TICKER}`,
      '/trade-api/v2/markets/KXNOPE-XXX',
    ]);
  });

  it('裸 ticker 也认（宿主传 `venue:ticker`，但手写的报价只给代码时要能用）', async () => {
    const port = fakePort(respond);
    const batch = await createKalshiQuote({ now: () => NOW }).quote(q([TICKER]), port);
    expect(batch.rows).toHaveLength(1);
    expect(batch.rows[0]!.ticker).toBe(TICKER);
  });

  it('同一 ticker 的多种写法只打一次上游', async () => {
    const port = fakePort(respond);
    const batch = await createKalshiQuote({ now: () => NOW }).quote(q([`kalshi:${TICKER}`, `kalshi:${TICKER.toLowerCase()}`]),
      port,
    );
    expect(port.calls).toHaveLength(1);
    expect(batch.rows).toHaveLength(2);
    expect(batch.rows.map((row) => row.ticker)).toEqual([TICKER, TICKER.toLowerCase()]);
  });

  it('并发上限生效（一次最多 QUOTE_CONCURRENCY 个在飞）', async () => {
    let inFlight = 0;
    let peak = 0;
    const port = fakePort(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 2));
      inFlight -= 1;
      return { status: 200, body: BTC_DETAIL };
    });
    const ids = Array.from({ length: QUOTE_CONCURRENCY * 2 + 3 }, (_, index) => `kalshi:KXT${String(index)}-26NOV28`);
    const batch = await createKalshiQuote({ now: () => NOW }).quote(q(ids), port);
    expect(batch.rows).toHaveLength(ids.length);
    expect(peak).toBeLessThanOrEqual(QUOTE_CONCURRENCY);
    expect(peak).toBeGreaterThan(1);
  });

  it('缺价（两侧无报价、无成交）的行放 missing，不编一个 0', async () => {
    const port = fakePort(() => ({
      status: 200,
      body: {
        market: {
          ...BTC_MARKET,
          yes_bid_dollars: '0.0000',
          yes_ask_dollars: '0.0000',
          last_price_dollars: '0.0000',
          previous_price_dollars: '0.0000',
        },
      },
    }));
    const batch = await createKalshiQuote({ now: () => NOW }).quote(q([`kalshi:${TICKER}`]), port);
    expect(batch.rows).toEqual([]);
    expect(batch.missing).toEqual([{ venue: 'kalshi', ticker: TICKER }]);
  });

  it('没有两侧报价时退最近成交价；连最近成交都没有才退 previous', () => {
    expect(priceOf({ ticker: TICKER, yesBid: 0, yesAsk: 0.01 })).toBeUndefined();
    expect(priceOf({ ticker: TICKER, yesBid: 0.3, yesAsk: 0.5 })).toBe(0.4);
    // 卖一低于买一（上游偶尔的脏数据）不取中间价，退最近成交。
    expect(priceOf({ ticker: TICKER, yesBid: 0.6, yesAsk: 0.4, lastPrice: 0.55 })).toBe(0.55);
    expect(priceOf({ ticker: TICKER, lastPrice: 0.42 })).toBe(0.42);
    expect(priceOf({ ticker: TICKER, lastPrice: 0, previousPrice: 0.37 })).toBe(0.37);
    expect(priceOf({ ticker: TICKER })).toBeUndefined();
  });

  it('429 → rate-limited，5xx → upstream-error，形状坏 → upstream-error', async () => {
    const cases = [
      [{ status: 429, body: NOT_FOUND_BODY }, 'rate-limited'],
      [{ status: 500, body: NOT_FOUND_BODY }, 'upstream-error'],
      [{ status: 200, body: { nope: true } }, 'upstream-error'],
    ] as const;
    for (const [reply, code] of cases) {
      const error = await createKalshiQuote({ now: () => NOW })
        .quote(q([`kalshi:${TICKER}`]), fakePort(() => reply))
        .catch((one: unknown) => one);
      expect(error).toBeInstanceOf(KalshiError);
      expect((error as KalshiError).code).toBe(code);
    }
  });
});
