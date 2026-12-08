/**
 * 首页加密榜的数据集：一次 `ticker/24hr` 全量，过滤 USDT 对、按参数排序。
 *
 * @module tests/top-tickers
 */

import { describe, expect, it } from 'vitest';
import type { DatasetReadContext, EgressPort } from 'dsh-invest';
import { createTopTickersDataset } from '../src/host/top-tickers.ts';

/** 24h ticker 的一行。 */
function ticker(symbol: string, lastPrice: string, changePct: string, quoteVolume: string): Record<string, string> {
  return { symbol, lastPrice, priceChangePercent: changePct, quoteVolume };
}

function portOf(body: unknown): { port: EgressPort; calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    port: {
      async fetchJson(url: string) {
        calls.push(url);
        return { status: 200, body };
      },
    },
  };
}

function read(params: Record<string, unknown>, port: EgressPort): Promise<unknown> {
  const ctx: DatasetReadContext = { params, port, signal: new AbortController().signal };
  return createTopTickersDataset().read(ctx);
}

const FIXTURE = [
  ticker('BTCUSDT', '96000', '2.5', '3e9'),
  ticker('BTCUSDC', '95000', '9.9', '5e8'),
  ticker('AAAUSDT', '1.5', '12.0', '1e8'),
  ticker('BBBUSDT', '2.5', '-4.0', '4e8'),
];

describe('binance:top-tickers', () => {
  it('过滤 USDT 对、按涨幅排序、同一币种只留一行', async () => {
    const fake = portOf(FIXTURE);
    const payload = await read({ limit: 50, sort: 'gainers' }, fake.port) as {
      rows: Array<Record<string, unknown>>;
    };
    expect(payload.rows.map((one) => one['symbol'])).toEqual(['AAA', 'BTC', 'BBB']);
    expect(payload.rows[0]).toMatchObject({ id: 'AAA', rank: 1, price: 1.5, changePct24h: 12 });
    expect(fake.calls[0]).toContain('/api/v3/ticker/24hr');
  });

  it('sort=volume 按成交额排', async () => {
    const fake = portOf(FIXTURE);
    const payload = await read({ limit: 2, sort: 'volume' }, fake.port) as {
      rows: Array<Record<string, unknown>>;
    };
    expect(payload.rows.map((one) => one['symbol'])).toEqual(['BTC', 'BBB']);
  });

  it('坏行丢掉，空表是合法载荷', async () => {
    const fake = portOf([{ symbol: 'X' }, ticker('CCCUSDT', '0', '0', '0')]);
    const payload = await read({}, fake.port) as { rows: Array<Record<string, unknown>> };
    expect(payload.rows.map((one) => one['symbol'])).toEqual(['CCC']);
  });
});
