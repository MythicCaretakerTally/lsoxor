// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { projectVenueInfo, supports, type VenueCaps } from '../../../src/shared/invest/projection.ts';
import { sampleManifest } from './helpers.ts';
import { ALWAYS_OPEN_CALENDAR } from '../../../src/shared/lake/driver.ts';

describe('projectVenueInfo', () => {
  it('把 markets 折成规范市场键，并把省略的 caps.markets 补成全部市场', () => {
    const info = projectVenueInfo(sampleManifest());
    expect(info.id).toBe('sse');
    expect(info.markets).toEqual([{
      market: 'etf',
      family: 'etf',
      display: { zh: '沪市 ETF', en: 'SSE ETF' },
      clock: { timezone: 'Asia/Shanghai', sessions: [{ open: '09:30', close: '15:00' }] },
    }]);
    expect(info.caps.catalog).toEqual({ markets: ['etf'] });
    expect(info.caps.history?.markets).toEqual(['etf']);
    expect(info.caps.history?.timeframes).toEqual(['1d', '1w', '1M']);
  });

  it('投影也把 Vela 周期归一为 N+单位', () => {
    const base = sampleManifest();
    const vela = sampleManifest({
      facets: {
        ...base.facets,
        history: {
          ...base.facets.history!,
          caps: { ...base.facets.history!.caps, timeframes: ['D', '60'] },
        },
      },
    });
    expect(projectVenueInfo(vela).caps.history?.timeframes).toEqual(['1d', '1h']);
  });

  it('plugin 归属跟着投影走；没给就不出现这个键', () => {
    expect(projectVenueInfo(sampleManifest({ plugin: 'dsh-invest-provider-sse' })).plugin)
      .toBe('dsh-invest-provider-sse');
    expect('plugin' in projectVenueInfo(sampleManifest())).toBe(false);
  });
});

describe('supports', () => {
  const caps = projectVenueInfo(sampleManifest()).caps;
  it('history 按市场 + 周期判断', () => {
    expect(supports(caps, { kind: 'history', market: 'etf', timeframe: '1d' })).toBe(true);
    expect(supports(caps, { kind: 'history', market: 'etf', timeframe: '1h' })).toBe(false);
    expect(supports(caps, { kind: 'history', market: 'spot', timeframe: '1d' })).toBe(false);
    expect(supports(caps, { kind: 'history', market: 'etf', timeframe: 'D' })).toBe(true);
  });
  it('catalog 按市场判断，缺 caps 即不支持', () => {
    expect(supports(caps, { kind: 'catalog', market: 'etf' })).toBe(true);
    expect(supports({}, { kind: 'catalog' })).toBe(false);
  });

  it('execution 按市场取 modesFor 的投影，而不是全局并集', () => {
    const caps: VenueCaps = {
      execution: {
        modes: ['paper', 'live'],
        markets: ['spot', 'inverse-btc'],
        methods: ['createOrder'],
        modesByMarket: { spot: ['paper', 'live'], 'inverse-btc': ['live'] },
      },
    };
    expect(supports(caps, { kind: 'execution', market: 'spot', mode: 'paper', method: 'createOrder' })).toBe(true);
    expect(supports(caps, { kind: 'execution', market: 'inverse-btc', mode: 'paper', method: 'createOrder' })).toBe(false);
    expect(supports(caps, { kind: 'execution', market: 'inverse-btc', mode: 'live', method: 'createOrder' })).toBe(true);
  });

  it('其余五个切面也有纯函数判据', () => {
    const all: VenueCaps = {
      snapshot: { markets: ['spot'] },
      stream: { channels: ['bars'], markets: ['spot'], timeframes: ['1m'], unwatch: true },
      lake: { markets: ['spot'], kinds: ['trade'], weightPerMinute: 1, calendars: { spot: ALWAYS_OPEN_CALENDAR } },
      execution: { modes: ['live'], markets: ['spot'], methods: ['createOrder'] },
      detail: { sections: ['news'] },
    };
    expect(supports(all, { kind: 'snapshot', market: 'spot' })).toBe(true);
    expect(supports(all, { kind: 'snapshot', market: 'etf' })).toBe(false);
    expect(supports(all, { kind: 'stream', market: 'spot', channel: 'bars', timeframe: '1m' })).toBe(true);
    expect(supports(all, { kind: 'stream', market: 'spot', channel: 'bars', timeframe: '1' })).toBe(true);
    expect(supports(all, { kind: 'stream', market: 'spot', channel: 'bars', timeframe: '1d' })).toBe(false);
    expect(supports(all, { kind: 'stream', market: 'spot', channel: 'trades' })).toBe(false);
    expect(supports(all, { kind: 'lake', market: 'spot', dataKind: 'trade' })).toBe(true);
    expect(supports(all, { kind: 'lake', market: 'spot', dataKind: 'markPrice' })).toBe(false);
    expect(supports(all, { kind: 'execution', market: 'spot', mode: 'live', method: 'createOrder' })).toBe(true);
    expect(supports(all, { kind: 'execution', market: 'spot', mode: 'paper', method: 'createOrder' })).toBe(false);
    expect(supports(all, { kind: 'detail', section: 'news' })).toBe(true);
    expect(supports(all, { kind: 'detail', section: 'profile' })).toBe(false);
  });
});
