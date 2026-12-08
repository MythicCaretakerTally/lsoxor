// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主半入口：把新浪财经的行情快照与期货 K 线注册进核心的微内核。
 *
 * 两个面：
 *  · `ctx.invest.provideDatasets` —— 全球 / 港股 / 美股 / 期货 / 黄金的快照。
 *    快照没有标的与周期轴，不进 venue。
 *  · `ctx.invest.provideVenues` —— `sina.futures` 一条 history-only venue，
 *    给期货与贵金属详情页画 K 线（行情页原来只能画报价）。
 *
 * @module dsh-invest-provider-sina
 */

import type { InvestHostCtx } from 'dsh-invest';
import { sinaDatasets } from './host/datasets.ts';
import {
  homeSourceDatasets,
  marketCapitalFlowOf,
  marketHotspotsConceptOf,
  marketHotspotsIndustryOf,
} from './host/home-sources.ts';
import {
  SINA_A_SHARE_INFLOW_DATASET,
  SINA_A_SHARE_LOSERS_DATASET,
  SINA_A_SHARE_MOVERS_DATASET,
  SINA_A_SHARE_OUTFLOW_DATASET,
  SINA_CONCEPT_BOARDS_DATASET,
  SINA_CROSS_ASSET_DATASET,
  SINA_ETF_QUOTES_DATASET,
  SINA_FUTURES_MOVERS_DATASET,
  SINA_HK_GAINERS_DATASET,
  SINA_HK_LOSERS_DATASET,
  SINA_NEWS_ROLL_DATASET,
  SINA_SECTOR_BOARDS_DATASET,
} from './shared/datasets.ts';
import { sinaManifests } from './shared/manifest.ts';
import {
  aShareGainersOf,
  aShareMoversSceneOf,
  losersOf,
  futuresCffexOf,
  futuresCzceOf,
  futuresIneOf,
  futuresShfeOf,
  hkGainersOf,
  hkLosersOf,
  netOutflowOf,
  sectorConceptOf,
  sectorIndustryOf,
} from './host/rankings.ts';

/** 插件名（宿主 loader 诊断用）。 */
export const name = 'dsh-invest-provider-sina';

/** 注册面是静态依赖：缺 `invest` 就装不了。 */
export const inject = ['invest'];

/**
 * 插件入口。
 * @param ctx - 宿主插件 context。
 */
export function apply(ctx: InvestHostCtx): void {
  ctx.effect(() => ctx.invest.provideDatasets(
    [...sinaDatasets(), ...homeSourceDatasets()].map((provider) => ({ ...provider, plugin: name })),
  ), 'sina:datasets');
  // 旧核心没有 venue 注册面时只少期货 K 线，快照照常。
  if (typeof ctx.invest.provideVenues === 'function') {
    ctx.effect(() => ctx.invest.provideVenues(
      sinaManifests().map((manifest) => ({ ...manifest, plugin: name })),
    ), 'sina:venues');
  }
  // 自荐行情页/首页的三个场景；旧核心没有这个面时只少候选。
  const crossAssetSupports = (asset: string) => (query: { readonly params: unknown }): boolean => {
    if (typeof query.params !== 'object' || query.params === null) return false;
    return (query.params as { readonly asset?: unknown }).asset === asset;
  };
  if (typeof ctx.invest.provideSceneBinding === 'function') {
    const bindings: ReadonlyArray<{
      scene: string;
      source: string;
      adapt?: (data: unknown) => unknown;
      supports?: (query: { readonly params: unknown }) => boolean;
    }> = [
      { scene: 'market:global', source: 'sina:global' },
      // 跨资产条：四格共用一份数据集，靠 `asset` 参数各取各的。
      { scene: 'market:cross-asset:dxy', source: SINA_CROSS_ASSET_DATASET, supports: crossAssetSupports('dxy') },
      { scene: 'market:cross-asset:wti', source: SINA_CROSS_ASSET_DATASET, supports: crossAssetSupports('wti') },
      { scene: 'market:cross-asset:brent', source: SINA_CROSS_ASSET_DATASET, supports: crossAssetSupports('brent') },
      { scene: 'market:cross-asset:gold', source: SINA_CROSS_ASSET_DATASET, supports: crossAssetSupports('gold') },
      { scene: 'market:world-indices', source: 'sina:world-indices' },
      { scene: 'market:hk-quotes', source: 'sina:hk' },
      { scene: 'market:us-quotes', source: 'sina:us' },
      { scene: 'market:etf-ranking', source: SINA_ETF_QUOTES_DATASET },
      { scene: 'market:convertible-ranking', source: 'sina:convertibles' },
      // 行情页单源槽位：期货 / 黄金 / 期权链。
      { scene: 'market:futures', source: 'sina:futures' },
      { scene: 'market:metals', source: 'sina:metals' },
      { scene: 'instrument:option-chain', source: 'sina:option-chain' },
      // 详情页成分股：新浪是 GBK 页兜底，大指数会回 not-covered 让核心换下一家。
      { scene: 'instrument:index-constituents', source: 'sina:index-constituents' },
      { scene: 'home:ranking:eastmoney.etf-amount', source: SINA_ETF_QUOTES_DATASET },
      { scene: 'home:ranking:eastmoney.etf-gainers', source: SINA_ETF_QUOTES_DATASET },
      { scene: 'home:ranking:eastmoney.etf-losers', source: SINA_ETF_QUOTES_DATASET },
      { scene: 'home:ranking:eastmoney.a-share-gainers', source: SINA_A_SHARE_MOVERS_DATASET, adapt: aShareGainersOf },
      { scene: 'market:a-share-movers', source: SINA_A_SHARE_MOVERS_DATASET, adapt: aShareMoversSceneOf },
      // 首页发现页：新闻 / 热门股票 / 热门板块 / 主力资金。
      { scene: 'home:today', source: SINA_NEWS_ROLL_DATASET },
      { scene: 'home:hot-stocks', source: SINA_A_SHARE_MOVERS_DATASET, adapt: aShareGainersOf },
      { scene: 'home:hot-sectors', source: SINA_SECTOR_BOARDS_DATASET },
      { scene: 'home:capital-flow', source: SINA_A_SHARE_INFLOW_DATASET },
      // 行情页原先直连的卡片：快讯 / 热点 / 资金流。
      { scene: 'market:headlines', source: SINA_NEWS_ROLL_DATASET },
      { scene: 'market:flash', source: SINA_NEWS_ROLL_DATASET },
      { scene: 'market:hotspots', source: SINA_SECTOR_BOARDS_DATASET, adapt: marketHotspotsIndustryOf },
      { scene: 'market:hotspots', source: SINA_CONCEPT_BOARDS_DATASET, adapt: marketHotspotsConceptOf },
      { scene: 'market:hot-sectors', source: SINA_SECTOR_BOARDS_DATASET },
      { scene: 'market:capital-flow', source: SINA_A_SHARE_INFLOW_DATASET, adapt: marketCapitalFlowOf },
      // 首页榜单：A 股跌幅与资金两榜（全单净额口径）、板块涨幅与行业热点。
      { scene: 'home:ranking:eastmoney.a-share-losers', source: SINA_A_SHARE_LOSERS_DATASET, adapt: losersOf },
      { scene: 'home:ranking:eastmoney.a-share-main-inflow', source: SINA_A_SHARE_INFLOW_DATASET },
      { scene: 'home:ranking:eastmoney.a-share-net-outflow', source: SINA_A_SHARE_OUTFLOW_DATASET, adapt: netOutflowOf },
      { scene: 'home:ranking:eastmoney.sector-gainers', source: SINA_SECTOR_BOARDS_DATASET },
      { scene: 'home:ranking:eastmoney.sector-industry', source: SINA_SECTOR_BOARDS_DATASET, adapt: sectorIndustryOf },
      { scene: 'home:ranking:eastmoney.sector-concept', source: SINA_CONCEPT_BOARDS_DATASET, adapt: sectorConceptOf },
      { scene: 'home:ranking:eastmoney.hk-gainers', source: SINA_HK_GAINERS_DATASET, adapt: hkGainersOf },
      { scene: 'home:ranking:eastmoney.hk-losers', source: SINA_HK_LOSERS_DATASET, adapt: hkLosersOf },
      { scene: 'home:ranking:dsh-invest-home.futures-cffex', source: SINA_FUTURES_MOVERS_DATASET, adapt: futuresCffexOf },
      { scene: 'home:ranking:dsh-invest-home.futures-shfe', source: SINA_FUTURES_MOVERS_DATASET, adapt: futuresShfeOf },
      { scene: 'home:ranking:dsh-invest-home.futures-czce', source: SINA_FUTURES_MOVERS_DATASET, adapt: futuresCzceOf },
      { scene: 'home:ranking:dsh-invest-home.futures-ine', source: SINA_FUTURES_MOVERS_DATASET, adapt: futuresIneOf },
    ];
    ctx.effect(() => {
      const disposers: Array<() => void> = [];
      for (const binding of bindings) {
        const dispose = ctx.invest.provideSceneBinding!({
          scene: binding.scene,
          sceneVersion: 1,
          source: binding.source,
          plugin: name,
          ...(binding.adapt === undefined ? {} : { adapt: binding.adapt }),
          ...(binding.supports === undefined ? {} : { supports: binding.supports }),
        });
        if (typeof dispose === 'function') disposers.push(dispose);
      }
      return () => {
        for (const dispose of [...disposers].reverse()) dispose();
      };
    }, 'sina:scene');
  }
}
