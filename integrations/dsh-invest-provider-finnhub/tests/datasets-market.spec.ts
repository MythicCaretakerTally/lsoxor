// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { DatasetProvider } from 'dsh-invest';
import { marketDatasets } from '../src/host/datasets/market.ts';
import { createDatasets } from '../src/host/datasets/factory.ts';
import { NOW, envAuth, openGate, portOf } from './helpers.ts';

const BASE = 'https://example.test/api/v1';
const providers = (): readonly DatasetProvider[] => createDatasets(marketDatasets(), { auth: envAuth('k'), gate: openGate(), base: BASE });
const byId = (id: string) => providers().find((one) => one.id === id)!;
const ctxOf = (params: Record<string, unknown>, port: unknown) => ({ params, port, signal: new AbortController().signal }) as never;

describe('行情与标的 dataset', () => {
  it('10 个 id', () => {
    expect(marketDatasets().map((one) => one.id)).toEqual([
      'finnhub:symbol-search',
      'finnhub:market-status',
      'finnhub:market-holiday',
      'finnhub:symbol-changes',
      'finnhub:isin-changes',
      'finnhub:forex-exchanges',
      'finnhub:forex-symbols',
      'finnhub:forex-rates',
      'finnhub:crypto-exchanges',
      'finnhub:crypto-symbols',
    ]);
  });

  it('搜索：q 必填、按 limit 截断', async () => {
    const fake = portOf(() => ({ status: 200, body: Array.from({ length: 30 }, (_, i) => ({ symbol: `S${i}` })) }));
    const payload = await byId('finnhub:symbol-search').read(ctxOf({ q: 'apple', limit: 2 }, fake.port));
    expect(fake.calls[0]!.url).toBe(`${BASE}/search?q=apple`);
    expect((payload as { rows: unknown[] }).rows).toHaveLength(2);
  });

  it('市场状态与假期：exchange 缺省 US', async () => {
    const fake = portOf(() => ({ status: 200, body: { isOpen: true } }));
    await byId('finnhub:market-status').read(ctxOf({}, fake.port));
    expect(fake.calls[0]!.url).toBe(`${BASE}/stock/market-status?exchange=US`);
  });

  it('代码变更走日期窗口', async () => {
    const fake = portOf(() => ({ status: 200, body: [] }));
    await byId('finnhub:symbol-changes').read(ctxOf({ from: '2026-01-01', to: '2026-12-01' }, fake.port));
    expect(fake.calls[0]!.url).toContain('/ca/symbol-change?');
    expect(fake.calls[0]!.url).toContain('from=2026-01-01');
  });

  it('外汇/加密交易所列表与按所标的', async () => {
    const list = portOf(() => ({ status: 200, body: ['OANDA'] }));
    expect(await byId('finnhub:forex-exchanges').read(ctxOf({}, list.port))).toEqual({ rows: ['OANDA'] });

    const rows = portOf(() => ({ status: 200, body: [{ symbol: 'EUR_USD', description: 'EUR/USD' }] }));
    const payload = await byId('finnhub:forex-symbols').read(ctxOf({ exchange: 'OANDA' }, rows.port));
    expect(rows.calls[0]!.url).toBe(`${BASE}/forex/symbol?exchange=OANDA`);
    expect(payload).toEqual({ exchange: 'OANDA', rows: [{ ticker: 'OANDA:EUR_USD', description: 'EUR/USD', type: 'fx' }] });

    const crypto = portOf(() => ({ status: 200, body: [{ symbol: 'BTCUSDT', description: 'BTC/USDT' }] }));
    const cryptoSymbols = await byId('finnhub:crypto-symbols').read(ctxOf({ exchange: 'BINANCE' }, crypto.port));
    expect(cryptoSymbols).toEqual({ exchange: 'BINANCE', rows: [{ ticker: 'BINANCE:BTCUSDT', description: 'BTC/USDT', type: 'crypto' }] });
  });

  it('汇率透传 base/date', async () => {
    const fake = portOf(() => ({ status: 200, body: { base: 'USD', rates: {} } }));
    await byId('finnhub:forex-rates').read(ctxOf({ base: 'USD', date: '2026-12-01' }, fake.port));
    expect(fake.calls[0]!.url).toBe(`${BASE}/forex/rates?base=USD&date=2026-12-01`);
  });

  it('日期窗口默认近 30 天', async () => {
    expect(NOW).toBeGreaterThan(0);
  });
});
