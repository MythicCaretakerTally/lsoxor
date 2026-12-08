/**
 * 行情页 → 标的详情的身份映射：全球指数与 ETF 的 venue 选择。
 *
 * @module dsh-invest-market/tests/client/instrument-link
 */

import { describe, expect, it } from 'vitest';
import {
  convertibleInstrumentOf,
  aShareParamsOf,
  etfInstrumentOf,
  futuresInstrumentOf,
  globalIdOf,
  indexCodeOfInstrument,
  lixingerCompanyOf,
  optionUnderlyingOf,
  worldIndexIdOf,
  worldIndexTargetOf,
} from '../../src/client/instrument-link.ts';
import { DETAIL_TABS } from '../../src/client/detail-tabs/registry.ts';

describe('worldIndexIdOf', () => {
  it('quote-only 页用 sina.world-indices', () => {
    expect(worldIndexIdOf({ venue: 'sina.world-indices', ticker: 'hsi' })).toBe('hsi');
    expect(worldIndexIdOf({ venue: 'sina.world-indices', ticker: 'nikkei' })).toBe('nikkei');
  });

  it('tencent.index.world 经反表回到全球指数 id', () => {
    expect(worldIndexIdOf({ venue: 'tencent.index.world', ticker: 'hkHSI' })).toBe('hsi');
    expect(worldIndexIdOf({ venue: 'tencent.index.world', ticker: 'hkHSCEI' })).toBe('hscei');
    expect(worldIndexIdOf({ venue: 'tencent.index.world', ticker: 'usINX' })).toBe('sp500');
    expect(worldIndexIdOf({ venue: 'tencent.index.world', ticker: 'usIXIC' })).toBe('nasdaq');
    expect(worldIndexIdOf({ venue: 'tencent.index.world', ticker: 'usDJI' })).toBe('dji');
  });

  it('eastmoney.index.world 经反表回到全球指数 id', () => {
    expect(worldIndexIdOf({ venue: 'eastmoney.index.world', ticker: 'N225' })).toBe('nikkei');
    expect(worldIndexIdOf({ venue: 'eastmoney.index.world', ticker: 'FTSE' })).toBe('ftse');
    expect(worldIndexIdOf({ venue: 'eastmoney.index.world', ticker: 'GDAXI' })).toBe('dax');
    expect(worldIndexIdOf({ venue: 'eastmoney.index.world', ticker: 'FCHI' })).toBe('cac');
    // 旧文档与旧自选行保留旧 venue id。
    expect(worldIndexIdOf({ venue: 'eastmoney.world', ticker: 'N225' })).toBe('nikkei');
  });

  it('世界指数 target：腾讯六个 + 东财四个都走有图模板，并带结构', () => {
    expect(worldIndexTargetOf('hsi')).toEqual({
      venue: 'tencent.index.world',
      ticker: 'hkHSI',
      template: 'market:index',
    });
    expect(worldIndexTargetOf('nikkei')).toEqual({
      venue: 'eastmoney.index.world',
      ticker: 'N225',
      template: 'market:index',
    });
    expect(worldIndexTargetOf('dax')).toEqual({
      venue: 'eastmoney.index.world',
      ticker: 'GDAXI',
      template: 'market:index',
    });
    expect(worldIndexTargetOf('unknown')).toEqual({
      venue: 'sina.world-indices',
      ticker: 'unknown',
      template: 'market:quote',
    });
  });

  it('其它 venue 不是全球指数', () => {
    expect(worldIndexIdOf({ venue: 'sina', ticker: 'hk:00700' })).toBeUndefined();
    expect(worldIndexIdOf({ venue: 'eastmoney.index', ticker: '000001' })).toBeUndefined();
    expect(worldIndexIdOf({ venue: 'tencent.index.world', ticker: 'jpN225' })).toBeUndefined();
  });
});

describe('结构化 target 的详情 helper', () => {
  it('指数/板块/理杏仁/期权只读 target 字段', () => {
    expect(indexCodeOfInstrument({ venue: 'eastmoney.index', ticker: '000001' })).toBe('000001');
    expect(indexCodeOfInstrument({ venue: 'tencent', ticker: 'sh000001' })).toBe('000001');
    expect(lixingerCompanyOf({ venue: 'fmp', ticker: 'AAPL', market: 'stock' }))
      .toEqual({ market: 'us', ticker: 'AAPL' });
    expect(optionUnderlyingOf({ ticker: '510050' })).toBe('510050');
  });

  it('缺结构化字段时不从 instrumentId 再拆', () => {
    expect(indexCodeOfInstrument({ ticker: '000001' })).toBeUndefined();
    expect(lixingerCompanyOf({ ticker: 'AAPL' })).toBeUndefined();
  });
});

describe('etfInstrumentOf', () => {
  it('沪市 ETF 走 tencent:sh，深市走 tencent:sz（图表用腾讯）', () => {
    expect(etfInstrumentOf('510300')).toEqual({ venue: 'tencent', ticker: 'sh510300' });
    expect(etfInstrumentOf('588000')).toEqual({ venue: 'tencent', ticker: 'sh588000' });
    expect(etfInstrumentOf('159915')).toEqual({ venue: 'tencent', ticker: 'sz159915' });
    expect(etfInstrumentOf('161226')).toEqual({ venue: 'tencent', ticker: 'sz161226' });
  });

  it('不是 6 位代码时 undefined', () => {
    expect(etfInstrumentOf('51030')).toBeUndefined();
    expect(etfInstrumentOf('sh510300')).toBeUndefined();
  });
});

describe('期货与可转债的 venue', () => {
  it('期货/贵金属统一走 sina.futures', () => {
    expect(futuresInstrumentOf('if')).toEqual({ venue: 'sina.futures', ticker: 'if' });
    expect(futuresInstrumentOf('gc')).toEqual({ venue: 'sina.futures', ticker: 'gc' });
  });

  it('转债按沪深分段进东财股票 venue', () => {
    expect(convertibleInstrumentOf('111012'))
      .toEqual({ venue: 'eastmoney.sh.stock', ticker: '111012' });
    expect(convertibleInstrumentOf('118075'))
      .toEqual({ venue: 'eastmoney.sh.stock', ticker: '118075' });
    expect(convertibleInstrumentOf('123275'))
      .toEqual({ venue: 'eastmoney.sz.stock', ticker: '123275' });
    expect(convertibleInstrumentOf('600519')).toBeUndefined();
    expect(convertibleInstrumentOf('510300')).toBeUndefined();
  });
});

describe('详情 tab 的归属', () => {
  it('world-quote 同时挂在 quote-only 与 market:index 模板上', () => {
    const tab = DETAIL_TABS.find((one) => one.id === 'market:world-quote');
    expect(tab?.templates).toEqual(['market:quote', 'market:index']);
    const when = tab!.when as (ctx: unknown) => boolean;
    expect(when({ target: { venue: 'sina.world-indices', ticker: 'nikkei' } })).toBe(true);
    expect(when({ target: { venue: 'tencent.index.world', ticker: 'hkHSI' } })).toBe(true);
    expect(when({ target: { venue: 'sina', ticker: 'hk:00700' } })).toBe(false);
  });
});

describe('globalIdOf', () => {
  it('有结构时直接用 ticker', () => {
    expect(globalIdOf({ venue: 'sina-global', ticker: 'gold' })).toBe('gold');
    expect(globalIdOf({ venue: 'fmp', ticker: 'AAPL' })).toBeUndefined();
  });
});
