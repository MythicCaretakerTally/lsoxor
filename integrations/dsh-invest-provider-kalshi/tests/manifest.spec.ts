// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { kalshiManifests } from '../src/shared/manifest.ts';
import { PLUGIN_NAME, QUOTE_FIELDS, VENUE_ID } from '../src/shared/descriptor.ts';
import { acceptsKalshiTicker, parseTicker, seriesOf } from '../src/host/ticker.ts';

const manifest = kalshiManifests()[0]!;

describe('kalshi manifest', () => {
  it('一个 venue，身份与归属', () => {
    expect(kalshiManifests()).toHaveLength(1);
    expect(manifest.id).toBe(VENUE_ID);
    expect(manifest.id).toBe('kalshi');
    expect(manifest.plugin).toBe(PLUGIN_NAME);
    expect(manifest.assetClass).toBe('prediction');
    expect(manifest.marketType).toBe('spot');
    expect(manifest.display.zh).not.toBe('');
    expect(manifest.display.en).not.toBe('');
    expect(manifest.description?.zh).not.toBe('');
    expect(manifest.description?.en).not.toBe('');
  });

  it('市场族是 prediction，24/7 连续（不声明 clock）', () => {
    expect(manifest.markets).toHaveLength(1);
    const market = manifest.markets[0]!;
    expect(market.family).toBe('prediction');
    expect(market.display).toEqual({ zh: '预测市场', en: 'Prediction markets' });
    expect(market.clock).toBeUndefined();
    expect(manifest.defaultMarket).toBe('prediction');
  });

  it('标的白名单认真实 ticker（含小数点），不认空格/冒号/空串', () => {
    const matches = manifest.markets[0]!.symbols;
    if (!('matches' in matches)) throw new Error('symbols 应该是 matches 谓词');
    for (const ticker of [
      'KXBTCD-26NOV2817-T58999.99',
      'KXNBATOTAL-26NOV27NOPLAC-198',
      'KXESOCCERGAME-26NOV280219TRINGIGI-TRIN',
    ]) {
      expect(matches.matches(ticker)).toBe(true);
    }
    // 小写也认：上游只认大写，但用户会手写小写，fetch 里折成大写。
    expect(matches.matches('kxbtcd-26nov2817-t58999.99')).toBe(true);
    expect(matches.matches('KXBTC D-26NOV28')).toBe(false);
    expect(matches.matches('kalshi:KXBTCD-26NOV28')).toBe(false);
    expect(matches.matches('')).toBe(false);
    expect(matches.matches('-26NOV28')).toBe(false);
  });

  it('六个切面都声明了、其余刻意缺席', () => {
    expect(Object.keys(manifest.facets).sort()).toEqual(['catalog', 'detail', 'execution', 'history', 'quote', 'stream']);
    expect(manifest.facets.execution?.caps.modes).toEqual(['paper', 'testnet', 'live']);
    expect(manifest.facets.execution?.caps.markets).toEqual(['prediction']);
    expect(manifest.facets.execution?.adapter?.executorIds).toEqual([
      'paper:kalshi:prediction',
      'testnet:kalshi:prediction',
      'live:kalshi:prediction',
    ]);
    expect(manifest.facets.stream?.caps.channels).toEqual(['orderbook', 'trades']);
    expect(manifest.facets.lake).toBeUndefined();
    expect(manifest.facets.snapshot).toBeUndefined();
  });

  it('catalog caps：带展示名', () => {
    expect(manifest.facets.catalog?.caps).toEqual({ markets: ['prediction'], names: true });
  });

  it('history caps：1h 原生 + 1d 本地聚合、单页 1000、不复权', () => {
    expect(manifest.facets.history?.caps).toEqual({
      markets: ['prediction'],
      timeframes: ['1h', '1d'],
      pageSize: 1000,
      adjust: ['none'],
      // 预测市场按资产族成组，Kalshi 与 Polymarket 同一个平面。
      planes: { prediction: 'prediction' },
    });
    expect(typeof manifest.facets.history?.fetch).toBe('function');
    expect(typeof manifest.facets.history?.classifyError).toBe('function');
  });

  it('quote caps：声明非基础列，且不声称上游有批量上限', () => {
    expect(manifest.facets.quote?.caps.markets).toEqual(['prediction']);
    expect(manifest.facets.quote?.caps.fields).toEqual([...QUOTE_FIELDS]);
    // 上游没有批量端点：写一个 batch 数字就是撒谎（核心不会替我们分片）。
    expect(manifest.facets.quote?.caps.batch).toBeUndefined();
    expect(typeof manifest.facets.quote?.quote).toBe('function');
  });

  it('detail caps 只有 profile，且 accepts 只认本 venue 的合法 ticker', () => {
    const detail = manifest.facets.detail!;
    expect(detail.caps.sections).toEqual(['profile']);
    expect(detail.accepts({ venue: 'kalshi', symbol: 'KXBTCD-26NOV2817-T58999.99' })).toBe(true);
    expect(detail.accepts({ venue: 'polymarket', symbol: 'KXBTCD-26NOV2817-T58999.99' })).toBe(false);
    expect(detail.accepts({ venue: 'kalshi', symbol: '' })).toBe(false);
  });
});

describe('ticker 语法', () => {
  it('折成大写、去空白；坏形状返回 undefined', () => {
    expect(parseTicker(' kxbtcd-26nov2817-t58999.99 ')).toBe('KXBTCD-26NOV2817-T58999.99');
    expect(parseTicker('KXBTC-26NOV28')).toBe('KXBTC-26NOV28');
    expect(parseTicker('')).toBeUndefined();
    expect(parseTicker('   ')).toBeUndefined();
    expect(parseTicker('KXBTC 26NOV28')).toBeUndefined();
    expect(parseTicker('KXBTC-26NOV28:1')).toBeUndefined();
    expect(parseTicker('./KXBTC')).toBeUndefined();
    expect(parseTicker('-KXBTC')).toBeUndefined();
    expect(acceptsKalshiTicker('KXBTCD-26NOV2817-T58999.99')).toBe(true);
    expect(acceptsKalshiTicker('KXBTCD-26NOV2817-T58999.99', { type: 'prediction' })).toBe(true);
    expect(acceptsKalshiTicker('KXBTCD-26NOV2817-T58999.99', { type: 'equity' })).toBe(false);
    expect(acceptsKalshiTicker('not a ticker')).toBe(false);
  });

  it('series 取 event_ticker 的第一个段，缺席时用 ticker 兜底', () => {
    expect(seriesOf('KXBTCD-26NOV2817', 'KXBTCD-26NOV2817-T58999.99')).toBe('KXBTCD');
    expect(seriesOf('KXNBATOTAL-26NOV27NOPLAC', 'KXNBATOTAL-26NOV27NOPLAC-198')).toBe('KXNBATOTAL');
    expect(seriesOf(undefined, 'KXBTCD-26NOV2817-T58999.99')).toBe('KXBTCD');
    expect(seriesOf('', 'KXBTCD-26NOV2817-T58999.99')).toBe('KXBTCD');
    expect(seriesOf(undefined, '')).toBeUndefined();
  });
});
