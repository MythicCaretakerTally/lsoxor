// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { fortytwoManifests } from '../src/shared/manifest.ts';
import { HISTORY_TIMEFRAMES, PLUGIN_NAME, VENUE_ID } from '../src/shared/descriptor.ts';
import { acceptsFortytwoTicker } from '../src/host/ticker.ts';

const manifest = fortytwoManifests()[0]!;

describe('fortytwo manifest', () => {
  it('一个 venue，身份与归属', () => {
    expect(fortytwoManifests()).toHaveLength(1);
    expect(manifest.id).toBe(VENUE_ID);
    expect(manifest.id).toBe('fortytwo');
    expect(manifest.plugin).toBe(PLUGIN_NAME);
    expect(manifest.assetClass).toBe('prediction');
    expect(manifest.marketType).toBe('spot');
    expect(manifest.display.zh).toBe('42.space');
    expect(manifest.display.en).toBe('42.space');
    expect(manifest.description?.zh).not.toBe('');
  });

  it('市场族是 prediction，24/7 连续（不声明 clock）', () => {
    expect(manifest.markets).toHaveLength(1);
    expect(manifest.markets[0]?.family).toBe('prediction');
    expect(manifest.markets[0]?.clock).toBeUndefined();
    expect(manifest.defaultMarket).toBe('prediction');
  });

  it('ticker 形状一定收紧到 marketAddress.tokenId', () => {
    const matches = manifest.markets[0]!.symbols;
    if (!('matches' in matches)) throw new Error('symbols 应该是 matches 谓词');
    expect(matches.matches('0x38d8ca35d8662b2c6c94199497d787c93aa34fee.2')).toBe(true);
    expect(matches.matches('0x38d8ca35d8662b2c6c94199497d787c93aa34fee')).toBe(false);
    expect(matches.matches('fortytwo:0x38d8ca35d8662b2c6c94199497d787c93aa34fee.2')).toBe(false);
    expect(acceptsFortytwoTicker('0x38d8ca35d8662b2c6c94199497d787c93aa34fee.2')).toBe(true);
  });

  it('四个只读切面和本地模拟盘，其余刻意缺席', () => {
    expect(Object.keys(manifest.facets).sort()).toEqual(['catalog', 'detail', 'execution', 'history', 'quote']);
    expect(manifest.facets.execution?.caps.modes).toEqual(['paper']);
    expect(manifest.facets.stream).toBeUndefined();
    expect(manifest.facets.lake).toBeUndefined();
    expect(manifest.facets.snapshot).toBeUndefined();
  });

  it('history caps 声明 42 的原生桶、单页 5000、不复权', () => {
    expect(manifest.facets.history?.caps).toEqual({
      markets: ['prediction'],
      timeframes: [...HISTORY_TIMEFRAMES],
      pageSize: 5000,
      adjust: ['none'],
      planes: { prediction: 'prediction' },
    });
    expect([...HISTORY_TIMEFRAMES]).toEqual(['1s', '10s', '1m', '3m', '30m', '2h', '6h', '12h', '1d']);
  });

  it('quote caps 带 50 个 token 的上限；detail 只有 profile', () => {
    expect(manifest.facets.quote?.caps).toEqual({ markets: ['prediction'], batch: 50 });
    expect(manifest.facets.detail?.caps.sections).toEqual(['profile']);
    expect(manifest.facets.catalog?.caps).toEqual({ markets: ['prediction'], names: true });
  });
});
