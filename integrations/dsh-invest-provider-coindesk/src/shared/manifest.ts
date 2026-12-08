// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * CoinDesk 的 manifest:只有 detail 切面,`markets` 为空。
 *
 * 同一份 RSS 服务所有加密 venue,资讯源没有自己的市场轴;假市场会把「不知道」
 * 写成「知道」,所以用核心允许的 detail-only manifest 形态。切面的 `accepts`
 * 收到的是**目标标的**（`venue/symbol` 加核心解析好的 `assetClass/family/market`），
 * 不是这份 manifest 自己的 id。
 *
 * @module dsh-invest-provider-coindesk/shared/manifest
 */

import type { DetailFacet, VenueManifest } from 'dsh-invest';
import { coindeskDetailProvider, type CoinDeskDetailOptions } from '../host/detail.ts';
import { cryptoPlaneOf } from '../host/symbol.ts';
import { DETAIL_LABEL, DETAIL_PRIORITY, VENUE_DESCRIPTION, VENUE_ID } from './descriptor.ts';

/**
 * 造 CoinDesk 的详情切面。
 *
 * 取数/过滤/失败分类全部留在 `host/detail.ts`;这里只做 manifest 要求的形状转换。
 * @param options - RSS 端点覆盖(测试/镜像)。
 * @returns 只声明 `news` 的详情切面。
 */
export function coindeskDetailFacet(options: CoinDeskDetailOptions = {}): DetailFacet {
  const provider = coindeskDetailProvider(options);
  return {
    caps: { sections: ['news'], planes: ['crypto:spot', 'crypto:perp'] },
    priority: provider.priority ?? DETAIL_PRIORITY,
    planeOf: (ref) => cryptoPlaneOf(ref.symbol, ref.family, ref.market),
    /*
     * 逐字段透传：`assetClass`/`family`/`market` 是核心已经解析好的结构，丢掉它们
     * 就等于逼 provider 用 venue 白名单再猜一次。
     */
    accepts: (ref) => provider.accepts({
      venue: ref.venue,
      ticker: ref.symbol,
      ...(ref.assetClass === undefined ? {} : { assetClass: ref.assetClass }),
      ...(ref.family === undefined ? {} : { family: ref.family }),
      ...(ref.market === undefined ? {} : { market: ref.market }),
    }),
    news: (query, ports) => provider.news!(query, ports),
  };
}

/**
 * 造 CoinDesk 的 manifest。
 * @param options - RSS 端点覆盖(测试/镜像)。
 * @returns `markets: []` 的单切面 manifest。
 */
export function coindeskManifest(options: CoinDeskDetailOptions = {}): VenueManifest {
  return {
    id: VENUE_ID,
    display: DETAIL_LABEL,
    description: VENUE_DESCRIPTION,
    assetClass: 'crypto',
    marketType: 'spot',
    markets: [],
    facets: { detail: coindeskDetailFacet(options) },
  };
}
