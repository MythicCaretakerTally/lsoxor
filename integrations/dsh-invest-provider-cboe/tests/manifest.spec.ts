// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { cboeManifests } from '../src/shared/manifest.ts';
import { PLUGIN_NAME, SYMBOLS } from '../src/shared/descriptor.ts';

const manifest = cboeManifests()[0]!;

describe('cboe manifest', () => {
  it('一个 history-only venue，身份与归属', () => {
    expect(cboeManifests()).toHaveLength(1);
    expect(manifest.id).toBe('cboe');
    expect(manifest.plugin).toBe(PLUGIN_NAME);
    expect(manifest.assetClass).toBe('index');
    expect(manifest.marketType).toBe('stock');
    expect(manifest.display.zh).not.toBe('');
    expect(manifest.display.en).not.toBe('');
  });

  it('市场族是 stock，时钟是纽约常规时段', () => {
    expect(manifest.markets).toHaveLength(1);
    const market = manifest.markets[0]!;
    expect(market.family).toBe('stock');
    expect(market.display).toEqual({ zh: 'Cboe 波动率指数', en: 'Cboe volatility indices' });
    expect(market.clock?.timezone).toBe('America/New_York');
    expect(market.clock?.sessions).toEqual([{ open: '09:30', close: '16:00' }]);
  });

  it('标的白名单大小写不敏感，其它代码不匹配', () => {
    const matches = manifest.markets[0]!.symbols;
    if (!('matches' in matches)) throw new Error('symbols 应该是 matches 谓词');
    for (const symbol of SYMBOLS) {
      expect(matches.matches(symbol)).toBe(true);
      expect(matches.matches(symbol.toLowerCase())).toBe(true);
    }
    expect(matches.matches('SPX')).toBe(false);
    expect(matches.matches('')).toBe(false);
    expect(matches.matches('^VIX')).toBe(false);
  });

  it('history caps：只日线、单页 5000、不复权、美股指数平面', () => {
    expect(manifest.facets.history?.caps).toEqual({
      timeframes: ['1d'],
      pageSize: 5000,
      adjust: ['none'],
      planes: { stock: 'index:us' },
    });
    expect(typeof manifest.facets.history?.fetch).toBe('function');
    expect(typeof manifest.facets.history?.classifyError).toBe('function');
  });
});
