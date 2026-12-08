// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { deriveCatalogSlots } from '../../../src/host/catalog/slots.ts';
import type { VenueManifest } from '../../../src/shared/invest/manifest.ts';

function manifest(patch: Partial<VenueManifest> = {}): VenueManifest {
  return {
    id: 'sse',
    display: { zh: '上交所', en: 'SSE' },
    assetClass: 'etf',
    markets: [{
      family: 'etf',
      display: { zh: 'ETF', en: 'ETF' },
      symbols: ['510050'],
      clock: {
        timezone: 'Asia/Shanghai',
        sessions: [
          { open: '09:30', close: '11:30' },
          { open: '13:00', close: '15:00' },
        ],
      },
    }],
    facets: {
      catalog: {
        caps: { names: true },
        list: async () => [],
      },
    },
    ...patch,
  } as VenueManifest;
}

describe('deriveCatalogSlots', () => {
  it('市场可以覆盖 venue 的 assetClass；没覆盖就沿用', () => {
    const [stock, etf] = deriveCatalogSlots(manifest({
      id: 'tencent',
      assetClass: 'equity',
      markets: [
        { family: 'stock', display: { zh: 'A 股', en: 'A-shares' }, symbols: ['600519'] },
        { family: 'etf', assetClass: 'etf', display: { zh: 'ETF', en: 'ETFs' }, symbols: ['510050'] },
      ],
    }), ['stock', 'etf']);
    expect(stock?.assetClass).toBe('equity');
    expect(etf?.assetClass).toBe('etf');
  });

  it('A 股 ETF 用最后一个交易时段的收盘 + 15m', () => {
    const [slot] = deriveCatalogSlots(manifest(), ['etf']);
    expect(slot?.cadence).toEqual({
      kind: 'daily', close: '15:00', delayMs: 900_000, timezone: 'Asia/Shanghai', period: 'day',
    });
    expect(slot?.needs).toEqual(['ticker', 'assetClass', 'name']);
  });

  it('加密用 1 天，并因湖默认 overlay', () => {
    const [slot] = deriveCatalogSlots(manifest({
      id: 'binance',
      assetClass: 'crypto',
      markets: [{
        family: 'spot',
        display: { zh: '现货', en: 'Spot' },
        symbols: ['BTCUSDT'],
      }],
      facets: { catalog: { caps: {}, list: async () => [] } },
    }), ['spot'], { hasLake: true });
    expect(slot?.cadence).toEqual({ kind: 'interval', softTtlMs: 24 * 3_600_000 });
    expect(slot?.merge).toMatchObject({
      mode: 'overlay',
      allowAdd: false,
      fieldOrder: { status: ['lake:binance:spot'] },
    });
  });

  it('00:00–24:00 的连续市场不按收盘，走 1 天间隔', () => {
    const [slot] = deriveCatalogSlots(manifest({
      id: 'ecb.fx',
      assetClass: 'fx',
      markets: [{
        family: 'fx',
        display: { zh: '外汇', en: 'FX' },
        symbols: ['EURUSD'],
        clock: { timezone: 'UTC', sessions: [{ open: '00:00', close: '24:00' }] },
      }],
      facets: { catalog: { caps: {}, list: async () => [] } },
    }), ['fx']);
    expect(slot?.cadence).toEqual({ kind: 'interval', softTtlMs: 24 * 3_600_000 });
  });

  it('静态种子用 static', () => {
    const [slot] = deriveCatalogSlots(manifest({ id: 'yahoo', assetClass: 'equity' }), ['etf'], { staticSources: true });
    expect(slot?.cadence).toEqual({ kind: 'static' });
  });

  it('预测市场允许空目录', () => {
    const [slot] = deriveCatalogSlots(manifest({
      id: 'kalshi',
      assetClass: 'prediction',
      markets: [{ family: 'prediction', display: { zh: '预测', en: 'Prediction' }, symbols: ['x'] }],
      facets: { catalog: { caps: {}, list: async () => [] } },
    }), ['prediction']);
    expect(slot?.limits).toMatchObject({ allowEmpty: true, minRows: 0 });
    expect(slot?.cadence).toEqual({ kind: 'interval', softTtlMs: 6 * 3_600_000 });
    expect(slot?.maxRefreshGapMs).toBe(24 * 3_600_000);
  });
});

describe('deriveCatalogSlots:读取超时', () => {
  it('manifest 声明的 timeoutMs 进 slot；没声明就不带这个字段', () => {
    const [declared] = deriveCatalogSlots(manifest({
      facets: { catalog: { caps: { timeoutMs: 900_000 }, list: async () => [] } },
    }), ['etf']);
    expect(declared?.timeoutMs).toBe(900_000);
    const [plain] = deriveCatalogSlots(manifest(), ['etf']);
    expect(plain).not.toHaveProperty('timeoutMs');
  });
});

describe('deriveCatalogSlots:支持的周期决定基础节奏', () => {
  function withTimeframes(timeframes: readonly string[]): VenueManifest {
    return manifest({
      facets: {
        catalog: { caps: { names: true }, list: async () => [] },
        history: {
          caps: { timeframes: timeframes as never, pageSize: 100, adjust: ['none'] },
          fetch: async () => ({ bars: [] }),
        },
      },
    } as Partial<VenueManifest>);
  }

  it('只有周线走 weekly', () => {
    const [slot] = deriveCatalogSlots(withTimeframes(['1w', '1M']), ['etf']);
    expect(slot?.cadence).toMatchObject({ kind: 'daily', period: 'week' });
  });

  it('只有月线走 monthly', () => {
    const [slot] = deriveCatalogSlots(withTimeframes(['1M']), ['etf']);
    expect(slot?.cadence).toMatchObject({ kind: 'daily', period: 'month' });
  });

  it('含日线或更细仍按日', () => {
    const [slot] = deriveCatalogSlots(withTimeframes(['1m', '1d']), ['etf']);
    expect(slot?.cadence).toMatchObject({ kind: 'daily', period: 'day' });
  });
});
