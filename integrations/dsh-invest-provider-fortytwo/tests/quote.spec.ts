// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { createFortytwoQuote } from '../src/host/quote.ts';
import { ADDRESS, PRICES_RESPONSE, fakePort } from './helpers.ts';

const BASE = 'https://example.test/';
const NOW = 1_780_963_200_000;

describe('fortytwo quote', () => {
  it('同一市场的 token 合成一次价格请求，未覆盖的进 missing', async () => {
    const port = fakePort(() => ({ status: 200, body: PRICES_RESPONSE }));
    const facet = createFortytwoQuote({ base: BASE, now: () => NOW });
    const result = await facet.quote([
      { venue: 'fortytwo', ticker: `${ADDRESS}.2` },
      { venue: 'fortytwo', ticker: `${ADDRESS}.4` },
      { venue: 'fortytwo', ticker: `${ADDRESS}.999` },
    ], port);
    expect(port.calls).toHaveLength(1);
    const url = new URL(port.calls[0]!.url);
    expect(url.searchParams.get('token_ids')).toBe('2,4,999');
    expect(url.searchParams.get('market')).toBe(ADDRESS);
    expect(result.rows.map((row) => [row.ticker, row.price])).toEqual([
      [`${ADDRESS}.2`, 0.034692],
      [`${ADDRESS}.4`, 0.001115],
    ]);
    expect(result.missing?.map((one) => one.ticker)).toEqual([`${ADDRESS}.999`]);
    expect(result.rows[0]?.timestamp).toBe(Date.parse('2026-12-14T08:00:00Z'));
  });

  it('坏 ticker 直接进 missing，不发请求；404 也让该批 missing', async () => {
    const noCall = fakePort(() => ({ status: 200, body: [] }));
    const facet = createFortytwoQuote({ base: BASE, now: () => NOW });
    const bad = await facet.quote([{ venue: 'fortytwo', ticker: 'nope' }], noCall);
    expect(noCall.calls).toEqual([]);
    expect(bad.missing).toHaveLength(1);

    const port = fakePort(() => ({ status: 404, body: {} }));
    const missing = await facet.quote([{ venue: 'fortytwo', ticker: `${ADDRESS}.2` }], port);
    expect(missing.rows).toEqual([]);
    expect(missing.missing).toHaveLength(1);
  });

  it('caps.batch 声明上游的 50 个 token 上限', () => {
    const facet = createFortytwoQuote({ base: BASE });
    expect(facet.caps.batch).toBe(50);
  });
});
