/**
 * Longbridge 的 manifest：单市场（港/美/新股票）+ 静态目录 + history。
 *
 * 长桥没有全量标的目录；行情面是「按交易对取 K 线 + SDK 推送切面（ticker/orderbook/trades）」。
 * 市场身份沿用旧 venue 的粗粒度 `stock`（HK/US/SG 由 symbol 的时钟区分，不是三套
 * marketKey）。逐标的时钟走 `MarketDecl.clocks`：投影成 `Venue.clockOf`，`/data`
 * 的 `symbolInfo` 与开市窗口都从那里取 —— 少了它，`session` 会退化成 24x7。
 *
 * @module dsh-invest-provider-longbridge/shared/manifest
 */

import type { Bar, DetailFacet, ExecutionFacet, HistoryFacet, MarketDecl, Resolution, StreamChannel, StreamFacet, VenueManifest } from 'dsh-invest';
import { createLongbridgeVenue, MARKET_CLOCKS, type LongbridgeVenueOptions } from '../host/venue.ts';
import { normalizeLongbridgeSymbol } from '../host/symbol.ts';
import { longbridgeCatalogFacet } from '../host/static-catalog.ts';
import { SOURCE_DESCRIPTION, SOURCE_ID, SOURCE_LABEL } from './descriptor.ts';

/** 契约层周期 → Vela。 */
const VELA_OF: Readonly<Record<string, string>> = Object.freeze({
  '1m': '1',
  '5m': '5',
  '15m': '15',
  '30m': '30',
  '1h': '60',
  '4h': '240',
  '1d': 'D',
  '1w': 'W',
  '1M': 'M',
});

/** Vela → 契约层。 */
const RESOLUTION_OF: Readonly<Record<string, Resolution>> = Object.freeze(
  Object.fromEntries(Object.entries(VELA_OF).map(([resolution, vela]) => [vela, resolution as Resolution])),
);

/** 旧 `FeedBar` → 契约层 `Bar`。 */
function toBar(bar: {
  readonly time: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume?: number;
  readonly quoteVolume?: number;
}): Bar {
  return {
    eventTime: bar.time as Bar['eventTime'],
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    ...(bar.volume === undefined ? {} : { volume: bar.volume }),
    ...(bar.quoteVolume === undefined ? {} : { amount: bar.quoteVolume }),
  };
}

/** 默认窗口：与 HostFeed 的 30 天一致。 */
const DEFAULT_WINDOW_MS = 30 * 86_400_000;

/**
 * 造 Longbridge 的注册项。
 * @param options - 环境/网关/时钟注入（与旧 venue 同一份）。
 * @returns 单元素数组。
 */
/** 把公开行情与私有推送合成一个 stream 切面；两边都缺席时返回 undefined。 */
function combineStreams(publicFacet?: StreamFacet, privateFacet?: StreamFacet): StreamFacet | undefined {
  if (publicFacet === undefined) return privateFacet;
  if (privateFacet === undefined) return publicFacet;
  const privateChannels = new Set<StreamChannel>(privateFacet.caps.channels);
  return {
    caps: {
      channels: [...new Set([...publicFacet.caps.channels, ...privateFacet.caps.channels])],
      ...(publicFacet.caps.markets === undefined && privateFacet.caps.markets === undefined
        ? {}
        : { markets: [...new Set([...(publicFacet.caps.markets ?? []), ...(privateFacet.caps.markets ?? [])])] }),
      ...(publicFacet.caps.timeframes === undefined ? {} : { timeframes: publicFacet.caps.timeframes }),
      ...(publicFacet.caps.channelMarkets === undefined && privateFacet.caps.channelMarkets === undefined
        ? {}
        : { channelMarkets: { ...publicFacet.caps.channelMarkets, ...privateFacet.caps.channelMarkets } }),
      unwatch: publicFacet.caps.unwatch === true && privateFacet.caps.unwatch === true,
      connKey: (spec) => privateChannels.has(spec.channel)
        ? privateFacet.caps.connKey(spec)
        : publicFacet.caps.connKey(spec),
    },
    connect(init) {
      const owners = new Set(init.specs.map((spec) => privateChannels.has(spec.channel) ? 'private' : 'public'));
      if (owners.size !== 1) {
        throw Object.assign(new Error('longbridge: 一条连接不能混用公开与私有通道'), { code: 'bad-args' });
      }
      return owners.has('private') ? privateFacet.connect(init) : publicFacet.connect(init);
    },
  };
}

export function longbridgeManifests(
  options: LongbridgeVenueOptions = {},
  execution?: ExecutionFacet,
  detail?: DetailFacet,
  stream?: StreamFacet,
  privateStream?: StreamFacet,
): readonly VenueManifest[] {
  const venue = createLongbridgeVenue(options);
  const timeframes = venue.timeframes.flatMap((vela) => {
    const resolution = RESOLUTION_OF[vela];
    return resolution === undefined ? [] : [resolution];
  });
  const market: MarketDecl = {
    family: 'stock',
    display: { zh: '港美股', en: 'HK/US stocks' },
    symbols: {
      matches: (ticker) => {
        try {
          normalizeLongbridgeSymbol(ticker);
          return true;
        } catch {
          return false;
        }
      },
    },
    /*
     * 一个 market 覆盖三个交易所，venue 级 `clock` 表达不了 —— 按标的后缀分派。
     * 值与 venue 的 `clockOf` 是同一份纯数据（core 投影时 key 带不带点、大小写都认）。
     */
    clocks: {
      '.HK': MARKET_CLOCKS.HK,
      '.US': MARKET_CLOCKS.US,
      '.SG': MARKET_CLOCKS.SG,
    },
  };
  const history: HistoryFacet = {
    caps: {
      timeframes,
      pageSize: venue.maxLimit,
      adjust: ['none'],
      notCoveredStatus: venue.notCoveredStatus,
      // 一个 venue 同时覆盖港股与美股（按 ticker 后缀分时钟），分不出单一区域；
      // 标成一个跨市场分组，不假装它是纯美股或纯港股源。
      planes: { stock: 'stock:intl' },
    },
    async fetch(q, port) {
      const vela = VELA_OF[q.series.timeframe];
      if (vela === undefined) throw new Error(`longbridge 不支持周期 ${q.series.timeframe}。`);
      if (venue.bars === undefined) throw new Error('longbridge venue 没有 bars。');
      const to = q.to ?? Date.now();
      const from = q.from ?? to - DEFAULT_WINDOW_MS;
      const bars = await venue.bars(
        {
          ticker: q.series.symbol,
          timeframe: vela,
          from,
          to,
          limit: q.limit ?? venue.maxLimit,
          // 设置页填的工作区凭据要一路到签名，否则 K 线只剩环境变量这一条来源。
          credentials: q.credentials,
        },
        { fetchJson: port.fetchJson },
      );
      return { bars: bars.map(toBar) };
    },
    ...(venue.classifyError === undefined ? {} : { classifyError: venue.classifyError }),
  };
  const combinedStream = combineStreams(stream, privateStream);
  return [{
    id: SOURCE_ID,
    display: SOURCE_LABEL,
    description: SOURCE_DESCRIPTION,
    // 行情与详情都要宿主按工作区解出的 OpenAPI 凭据；没有它只能回退环境变量。
    requiresApiKey: true,
    assetClass: 'equity',
    marketType: 'stock',
    order: 11,
    defaultInstrument: { ticker: '700.HK' },
    markets: [market],
    facets: {
      catalog: longbridgeCatalogFacet(),
      history,
      ...(execution === undefined ? {} : { execution }),
      ...(detail === undefined ? {} : { detail }),
      ...(combinedStream === undefined ? {} : { stream: combinedStream }),
    },
  }];
}
