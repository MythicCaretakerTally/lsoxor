// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * CoinGecko 的 manifest:只有 detail 切面,`markets` 为空。
 *
 * 币种资料服务的是「任意加密 venue 上的这只币」,不属于某个具体市场;硬塞一个
 * 假市场会把「不知道」写成「知道」,所以这里借核心允许的 detail-only manifest
 * 形态。切面里的 `accepts` 收到的是**目标标的** `{ venue, symbol }`,不是这份
 * manifest 自己的 id —— 资讯/资料源天然跨 venue。
 *
 * @module dsh-invest-provider-coingecko/shared/manifest
 */

import type { DetailFacet, VenueManifest } from 'dsh-invest';
import { coingeckoDetailProvider, type CoingeckoDetailOptions } from '../host/detail.ts';
import { DETAIL_LABEL, DETAIL_PRIORITY, VENUE_DESCRIPTION, VENUE_ID } from './descriptor.ts';

/**
 * 造 CoinGecko 的详情切面。
 *
 * 取数/失败分类全部留在 `host/detail.ts`;这里只做 manifest 要求的形状转换。
 * @param options - 凭据解析器与端点覆盖。
 * @returns 只声明 `profile` 的详情切面。
 */
export function coingeckoDetailFacet(options: CoingeckoDetailOptions): DetailFacet {
  const provider = coingeckoDetailProvider(options);
  return {
    caps: { sections: ['profile'] },
    priority: provider.priority ?? DETAIL_PRIORITY,
    accepts: (ref) => provider.accepts({ venue: ref.venue, ticker: ref.symbol }),
    profile: (query, ports) => provider.profile!(query, ports),
  };
}

/**
 * 造 CoinGecko 的 manifest。
 * @param options - 凭据解析器与端点覆盖。
 * @returns `markets: []` 的单切面 manifest。
 */
export function coingeckoManifest(options: CoingeckoDetailOptions): VenueManifest {
  return {
    id: VENUE_ID,
    display: DETAIL_LABEL,
    description: VENUE_DESCRIPTION,
    assetClass: 'crypto',
    marketType: 'spot',
    markets: [],
    facets: { detail: coingeckoDetailFacet(options) },
  };
}
