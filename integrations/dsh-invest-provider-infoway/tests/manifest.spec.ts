// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { assertVenue } from 'dsh-invest/testing';
import { infowayManifests } from '../src/shared/manifest.ts';
import { PLUGIN_NAME } from '../src/shared/descriptor.ts';

/** 取一份 manifest(找不到就抛,免得用例在 undefined 上静默通过)。 */
function manifestOf(id: string) {
  const found = infowayManifests().find((manifest) => manifest.id === id);
  if (found === undefined) throw new Error(`没有 ${id}`);
  return found;
}

/** 取一个市场的符号谓词。 */
function matchesOf(id: string, index = 0) {
  const grammar = manifestOf(id).markets[index]!.symbols;
  if (!('matches' in grammar)) throw new Error(`${id} 的符号语法应该是谓词`);
  return grammar.matches;
}

describe('infoway manifest', () => {
  it('每个 venue 四个切面,没有声明的假面', () => {
    for (const manifest of infowayManifests()) {
      expect(manifest.facets.catalog).toBeDefined();
      expect(manifest.facets.history).toBeDefined();
      expect(manifest.facets.detail).toBeUndefined();
      expect(manifest.facets.execution).toBeDefined();
      expect(manifest.facets.snapshot).toBeUndefined();
      expect(manifest.facets.stream?.caps.channels).toEqual(['orderbook']);
      expect(manifest.facets.lake).toBeUndefined();
      expect(manifest.requiresApiKey).toBe(true);
      expect(manifest.plugin).toBe(PLUGIN_NAME);
      expect(manifest.defaultInstrument?.ticker).toBeTruthy();
      assertVenue(manifest);
    }
  });

  it('执行面只有 paper,不挂 adapter、不要凭据(数据源没有下单 API)', () => {
    for (const manifest of infowayManifests()) {
      const execution = manifest.facets.execution!;
      expect(execution.caps.modes).toEqual(['paper']);
      expect(execution.caps.methods).toEqual(['createOrder', 'cancelOrder', 'fetchBalance', 'fetchPositions']);
      expect(execution.credential).toEqual([]);
      expect(execution.adapter).toBeUndefined();
      expect(execution.perMarket).toBe(true);
    }
    // 加密只把现货挂进执行面;永续没有保证金/资金费模型,不假装有。
    expect(manifestOf('infoway.crypto').facets.execution!.caps.markets).toEqual(['spot']);
    expect(manifestOf('infoway.us').facets.execution!.caps.markets).toEqual(['stock']);
    expect(manifestOf('infoway.fx').facets.execution!.caps.markets).toEqual(['fx']);
  });

  it('股票 venue 的市场族是 stock,默认标的带交易所后缀', () => {
    const us = manifestOf('infoway.us');
    expect(us.markets).toHaveLength(1);
    expect(us.markets[0]!.family).toBe('stock');
    expect(us.marketType).toBe('stock');
    expect(us.assetClass).toBe('equity');
    expect(us.defaultInstrument).toEqual({ ticker: 'AAPL.US' });
    expect(manifestOf('infoway.cn').defaultInstrument).toEqual({ ticker: '600519.SH' });
  });

  it('符号语法互不重叠:各市场只认自己的后缀', () => {
    const us = matchesOf('infoway.us');
    expect(us('AAPL.US')).toBe(true);
    expect(us('.DJI.US')).toBe(true);
    expect(us('AAPL')).toBe(false);
    expect(us('AAPL.US ')).toBe(true);
    expect(matchesOf('infoway.hk')('00700.HK')).toBe(true);
    expect(matchesOf('infoway.cn')('600519.SH')).toBe(true);
    expect(matchesOf('infoway.cn')('000001.SZ')).toBe(true);
    expect(matchesOf('infoway.cn')('600519.CN')).toBe(false);
    expect(matchesOf('infoway.jp')('7203.JP')).toBe(true);
    expect(matchesOf('infoway.in')('INFY.IN')).toBe(true);
    expect(matchesOf('infoway.kr')('005930.KS')).toBe(true);
    expect(matchesOf('infoway.tw')('2330.TW')).toBe(true);
    expect(matchesOf('infoway.fx')('EURUSD')).toBe(true);
    expect(matchesOf('infoway.fx')('XAUUSD')).toBe(true);
    expect(matchesOf('infoway.fx')('ZINCSPOT')).toBe(true);
    expect(matchesOf('infoway.fx')('NGAS')).toBe(false);
    expect(matchesOf('infoway.fx')('BTCUSDT')).toBe(false);
  });

  it('目录声明带名字,市场与 caps 一致', () => {
    expect(manifestOf('infoway.us').facets.catalog!.caps).toEqual({
      markets: ['stock'],
      names: true,
    });
    const crypto = manifestOf('infoway.crypto');
    expect(crypto.facets.catalog!.caps.markets).toEqual(['spot', 'linear-usdt', 'linear-usdc']);
  });

  it('加密:现货 + 两种结算币的永续,互不重叠', () => {
    const crypto = manifestOf('infoway.crypto');
    expect(crypto.markets.map((market) => market.family)).toEqual(['spot', 'perp', 'perp']);
    const spot = matchesOf('infoway.crypto', 0);
    const usdt = matchesOf('infoway.crypto', 1);
    const usdc = matchesOf('infoway.crypto', 2);
    expect(spot('BTCUSDT')).toBe(true);
    expect(spot('BTCUSDT.P')).toBe(false);
    expect(usdt('BTCUSDT.P')).toBe(true);
    expect(usdt('BTCUSDC.P')).toBe(false);
    expect(usdc('BTCUSDC.P')).toBe(true);
    expect(usdc('BTCUSDT.P')).toBe(false);
    expect(crypto.marketType).toBe('spot');
    expect(crypto.assetClass).toBe('crypto');
    // 只有加密源需要这个标记；非加密源本来就会进标的搜索。
    expect(crypto.dynamicScreen).toBe(true);
    expect(manifestOf('infoway.fx').dynamicScreen).toBeUndefined();
  });

  it('history 平面按市场与源拆开', () => {
    expect(manifestOf('infoway.fx').facets.history!.caps.planes).toEqual({ fx: 'fx:infoway' });
    expect(manifestOf('infoway.us').facets.history!.caps.planes).toEqual({ stock: 'stock:us' });
    expect(manifestOf('infoway.cn').facets.history!.caps.planes).toEqual({ stock: 'stock:cn' });
  });

  it('周期表:股票十档,外汇没有周/月(上游会给出两根重叠的周/月线)', () => {
    expect(manifestOf('infoway.us').facets.history!.caps.timeframes).toEqual([
      '1m', '5m', '15m', '30m', '1h', '2h', '4h', '1d', '1w', '1M',
    ]);
    expect(manifestOf('infoway.fx').facets.history!.caps.timeframes).toEqual([
      '1m', '5m', '15m', '30m', '1h', '2h', '4h', '1d',
    ]);
    for (const manifest of infowayManifests()) {
      expect(manifest.facets.history!.caps.pageSize).toBe(500);
      expect(manifest.facets.history!.caps.adjust).toEqual(['none']);
    }
  });

  it('时钟:美股/ A 股带休市日,加密不声明时钟(24×7),外汇周末休市', () => {
    const usClock = manifestOf('infoway.us').markets[0]!.clock!;
    expect(usClock.timezone).toBe('America/New_York');
    expect(usClock.sessions).toEqual([{ open: '09:30', close: '16:00' }]);
    expect(usClock.holidays).toContain('2026-11-26');

    const cnClock = manifestOf('infoway.cn').markets[0]!.clock!;
    expect(cnClock.timezone).toBe('Asia/Shanghai');
    expect(cnClock.sessions).toEqual([
      { open: '09:30', close: '11:30' },
      { open: '13:00', close: '15:00' },
    ]);
    expect(cnClock.holidays).toContain('2026-10-01');

    expect(manifestOf('infoway.crypto').markets[0]!.clock).toBeUndefined();

    const fxClock = manifestOf('infoway.fx').markets[0]!.clock!;
    expect(fxClock.timezone).toBe('UTC');
    expect(fxClock.sessions).toEqual([{ open: '00:00', close: '24:00' }]);
  });

  it('详情面只声明盘口(它真的有),不是四个 section', () => {
    for (const manifest of infowayManifests()) {
      expect(manifest.facets.stream!.caps.channels).toEqual(['orderbook']);
    }
  });
});
