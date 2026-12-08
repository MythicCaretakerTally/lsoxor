// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 巨潮的 manifest:只有 detail 切面,`markets` 为空。
 *
 * 同一份公告库服务所有 A 股 venue;资讯源没有自己的市场轴,假市场会把「不知道」
 * 写成「知道」,所以用核心允许的 detail-only 形态。切面的 `accepts` 收到的是
 * **目标标的** `{ venue, symbol }`,不是这份 manifest 自己的 id。
 *
 * @module dsh-invest-provider-cninfo/shared/manifest
 */

import type { DetailFacet, VenueManifest } from 'dsh-invest';
import { cninfoDetailProvider, type CninfoDetailOptions } from '../host/detail.ts';
import { DETAIL_LABEL, PRIORITY, VENUE_DESCRIPTION, VENUE_ID } from './descriptor.ts';

/**
 * 造巨潮的详情切面。
 *
 * 取数/解析/失败分类全部留在 `host/`;这里只做 manifest 要求的形状转换。
 * @param options - 上游地址覆盖(测试/镜像)。
 * @returns 只声明 `announcements` 的详情切面。
 */
export function cninfoDetailFacet(options: CninfoDetailOptions = {}): DetailFacet {
  const provider = cninfoDetailProvider(options);
  return {
    // `profile` 在核心是**合并**语义：本源的问答段与东财 F10 会拼在同一份文档里。
    caps: { sections: ['announcements', 'profile'], planes: ['stock:cn'] },
    priority: provider.priority ?? PRIORITY,
    accepts: (ref) => provider.accepts({ venue: ref.venue, ticker: ref.symbol }),
    announcements: (q, ports) => provider.announcements!(q, ports),
    profile: (q, ports) => provider.profile!(q, ports),
  };
}

/**
 * 造巨潮的 manifest。
 * @param options - 上游地址覆盖(测试/镜像)。
 * @returns `markets: []` 的单切面 manifest。
 */
export function cninfoManifest(options: CninfoDetailOptions = {}): VenueManifest {
  return {
    id: VENUE_ID,
    display: DETAIL_LABEL,
    description: VENUE_DESCRIPTION,
    assetClass: 'equity',
    marketType: 'stock',
    markets: [],
    facets: { detail: cninfoDetailFacet(options) },
  };
}
