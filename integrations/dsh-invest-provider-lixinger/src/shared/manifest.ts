// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 理杏仁的详情-only manifest。
 *
 * 公告库服务所有 A 股 venue，自己没有市场轴；用核心允许的 `markets: []` 形态，
 * 只声明 `announcements` 切面与 `stock:cn` 平面。
 *
 * @module dsh-invest-provider-lixinger/shared/manifest
 */

import type { VenueManifest } from 'dsh-invest';
import { lixingerDetailFacet, type LixingerDetailOptions } from '../host/detail.ts';

/** venue id；详情场景里的 source 是 `lixinger:announcements`。 */
export const LIXINGER_DETAIL_VENUE = 'lixinger';

/**
 * 造理杏仁的详情 manifest。
 * @param options - Token 来源与时钟。
 * @returns 单切面 manifest。
 */
export function lixingerManifest(options: LixingerDetailOptions = {}): VenueManifest {
  const detail = lixingerDetailFacet(options);
  return {
    id: LIXINGER_DETAIL_VENUE,
    display: { zh: '理杏仁', en: 'Lixinger' },
    description: {
      zh: 'A 股公告标题与原文链接（理杏仁，需 Token）',
      en: 'A-share announcement titles with source links (Lixinger, token required)',
    },
    assetClass: 'equity',
    marketType: 'stock',
    requiresApiKey: true,
    markets: [],
    facets: {
      detail: {
        caps: { sections: [...detail.caps.sections], planes: [...detail.caps.planes] },
        priority: detail.priority,
        accepts: detail.accepts,
        announcements: detail.announcements,
      },
    },
  };
}
