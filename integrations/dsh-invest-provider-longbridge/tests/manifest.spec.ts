// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { createHostFeed } from '../../../packages/dsh-invest/src/host/feed/index.ts';
import { projectVenue } from '../../../packages/dsh-invest/src/host/invest/project.ts';
import type { StreamFacet } from 'dsh-invest';
import { longbridgeManifests } from '../src/shared/manifest.ts';

describe('longbridgeManifests', () => {
  it('单市场 stock + catalog/history；没有 stream', () => {
    const [manifest] = longbridgeManifests();
    expect(manifest!.id).toBe('longbridge');
    expect(manifest!.assetClass).toBe('equity');
    expect(manifest!.marketType).toBe('stock');
    expect(manifest!.markets).toHaveLength(1);
    expect(manifest!.markets[0]!.family).toBe('stock');
    expect(manifest!.facets.history).toBeDefined();
    expect(manifest!.facets.catalog).toBeDefined();
    expect(manifest!.facets.stream).toBeUndefined();
    expect(manifest!.defaultInstrument).toEqual({ ticker: '700.HK' });
    // 行情与详情都要宿主按工作区注入凭据；不声明会让设置页的连接永远到不了签名。
    expect(manifest!.requiresApiKey).toBe(true);
  });

  it('公开流 + 私有流合成一个 stream，按 channel 路由 connKey', () => {
    const facet = (channels: string[], connKey: string) => ({
      caps: { channels, markets: ['stock'], unwatch: true, connKey: () => connKey },
      connect: (() => { throw new Error('not used'); }) as never,
    }) as unknown as StreamFacet;
    const manifest = longbridgeManifests(
      {},
      undefined,
      undefined,
      facet(['ticker', 'orderbook', 'trades'], 'public'),
      facet(['orders', 'myTrades'], 'private'),
    )[0]!;
    const stream = manifest.facets.stream!;
    expect(stream.caps.channels).toEqual(['ticker', 'orderbook', 'trades', 'orders', 'myTrades']);
    expect(stream.caps.connKey({ key: 't', series: { venue: 'longbridge', family: 'stock', symbol: '700.HK', timeframe: '1m' }, channel: 'ticker' } as never)).toBe('public');
    expect(stream.caps.connKey({ key: 'o', series: { venue: 'longbridge', family: 'stock', symbol: '700.HK', timeframe: '1m' }, channel: 'orders', credentialRef: 'conn-1' } as never)).toBe('private');
  });

  it('周期表映射为契约写法，页面 1000，adjust 只有 none', () => {
    const caps = longbridgeManifests()[0]!.facets.history!.caps;
    expect(caps.timeframes).toEqual(['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w', '1M']);
    expect(caps.pageSize).toBe(1000);
    expect(caps.adjust).toEqual(['none']);
  });
});

/** manifest 投影成旧 `Venue` 后的形状 —— `/data` 与开市窗口实际走的那条路。 */
function projectedVenue() {
  const venue = projectVenue(longbridgeManifests()[0]!);
  if (venue === undefined) throw new Error('longbridge manifest 没有投影出 venue');
  return venue;
}

describe('manifest 投影后的逐标的时钟', () => {
  it('`.HK`/`.US`/`.SG` 各给各的时区与时段，非法后缀 undefined', () => {
    const venue = projectedVenue();
    expect(venue.clockOf?.('700.HK')).toMatchObject({
      timezone: 'Asia/Hong_Kong',
      sessions: [{ open: '09:30', close: '12:00' }, { open: '13:00', close: '16:00' }],
    });
    expect(venue.clockOf?.('AAPL.US')).toMatchObject({
      timezone: 'America/New_York',
      sessions: [{ open: '09:30', close: '16:00' }],
    });
    expect(venue.clockOf?.('D05.SG')).toMatchObject({
      timezone: 'Asia/Singapore',
      sessions: [{ open: '09:00', close: '12:00' }, { open: '13:00', close: '17:00' }],
    });
    expect(venue.clockOf?.('700.HK')?.holidays).toContain('2026-10-01');
    // 没有市场后缀 / 不认识的市场的标的不能得到任何一个时钟。
    expect(venue.clockOf?.('700')).toBeUndefined();
    expect(venue.clockOf?.('BAD.XX')).toBeUndefined();
  });

  it('/data 的 symbolInfo 能带出 clock（长桥没有标的目录）', async () => {
    const feed = createHostFeed({ venues: [projectedVenue()] });
    const hk = await feed.symbolInfo!('longbridge', '700.HK');
    expect(hk).toMatchObject({
      ticker: '700.HK',
      clock: {
        timezone: 'Asia/Hong_Kong',
        sessions: [{ open: '09:30', close: '12:00' }, { open: '13:00', close: '16:00' }],
      },
    });
    const us = await feed.symbolInfo!('longbridge', 'AAPL.US');
    expect(us.clock?.timezone).toBe('America/New_York');
    const sg = await feed.symbolInfo!('longbridge', 'D05.SG');
    expect(sg.clock?.timezone).toBe('Asia/Singapore');
  });
});
