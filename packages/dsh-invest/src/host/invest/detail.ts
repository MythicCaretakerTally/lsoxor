// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * manifest 的 `detail` 切面 → 旧 `DetailProvider` 的投影。
 *
 * 切面只拿 `EgressPort`；旧 provider 还带 `now` / `warn` / `connect`。这里只桥接
 * 出站面，涉及时间与诊断的实现仍留在 provider（切面签名不承诺它们）。
 *
 * **一个 section 一份 provider**：候选 id 就是 `<venue>:<section>`。同一个 manifest
 * 的 news / announcements / profile 是三个独立候选，因为场景按 section 分开记账，
 * 而 `detail:<section>` 里的 `<section>` 必须能直接从候选 id 读出来。
 *
 * @module dsh-invest/host/invest/detail
 */

import type { DetailFacet, DetailTarget, VenueManifest } from '../../shared/invest/manifest.ts';
import type { DetailProvider, DetailResult } from '../../shared/detail.ts';
import { DETAIL_SECTIONS } from '../../shared/detail.ts';
import type { VenueReadHooks } from './venue-health.ts';

/**
 * manifest 投影出的 provider。
 *
 * 比共享契约多一个**宿主私有**的 `requiresApiKey`：它来自 manifest 顶层声明
 * （detail-only 源没有市场可声明），只在 core 的凭据编排里读，不扩张 wire 契约。
 */
export type ProjectedDetailProvider = DetailProvider & {
  readonly requiresApiKey?: boolean;
};

/**
 * 把一个 detail 切面折成旧注册表能收的 provider。
 * @param manifest - 已校验的 manifest。
 * @param facet - 它的 detail 切面。
 * @param hooks - 可选：每次读成功/可重试失败记一笔。
 * @returns 每个 section 一份 `id = <venue>:<section>` 的 provider。
 */
export function projectDetail(
  manifest: VenueManifest,
  facet: DetailFacet,
  hooks?: VenueReadHooks,
): readonly ProjectedDetailProvider[] {
  /**
   * 详情读取的落点：成功、可重试的失败各记一笔。`not-covered` / `bad-args`
   * （`retryable === false`）是调用方给错了标的，不记成 provider 的失败。
   */
  const tracked = <T>(work: () => Promise<DetailResult<T>>) =>
    work().then(
      (result) => {
        if (result.ok) hooks?.success?.(manifest.id);
        else if (result.code !== 'not-covered' && result.code !== 'bad-args' && result.retryable !== false) {
          hooks?.failure?.(manifest.id, new Error(result.message));
        }
        return result;
      },
      (error: unknown) => {
        hooks?.failure?.(manifest.id, error);
        throw error;
      },
    );

  /** 平面解析：切面自己的 planeOf 优先，缺省只认单一平面。 */
  const planeOf = (ref: DetailTarget): string | undefined => {
    try {
      const declared = facet.planeOf?.(ref);
      if (typeof declared === 'string' && declared.trim() !== '') return declared.trim();
    } catch {
      // 纯函数也可能写错；平面未知时只是不分面，不能让整次读失败。
    }
    const planes = facet.caps.planes;
    return planes?.length === 1 ? planes[0] : undefined;
  };

  return DETAIL_SECTIONS.filter((section) => facet.caps.sections.includes(section)).map((section) => ({
    id: `${manifest.id}:${section}`,
    label: manifest.display,
    priority: facet.priority ?? 100,
    // 顶层 `requiresApiKey` 是详情源唯一的声明处（detail-only 源没有市场）。
    ...(manifest.requiresApiKey === true ? { requiresApiKey: true } : {}),
    ...(facet.caps.planes === undefined ? {} : { planes: [...facet.caps.planes] }),
    planeOf: (ref) => planeOf({ venue: ref.venue, symbol: ref.ticker }),
    accepts: (ref) => {
      try {
        // 详情切面认领的是「目标标的」，不是「manifest 自己的市场」：资讯源可以
        // 同时服务多个 venue（空 markets 的 manifest 正是这么用的）。
        return facet.accepts({ venue: ref.venue, symbol: ref.ticker });
      } catch {
        return false;
      }
    },
    ...(section === 'news' && facet.news !== undefined
      ? { news: (query, ports) => tracked(() => facet.news!(query, ports)) }
      : {}),
    ...(section === 'announcements' && facet.announcements !== undefined
      ? { announcements: (query, ports) => tracked(() => facet.announcements!(query, ports)) }
      : {}),
    ...(section === 'profile' && facet.profile !== undefined
      ? { profile: (query, ports) => tracked(() => facet.profile!(query, ports)) }
      : {}),
    ...(facet.live === undefined
      ? {}
      : { live: (requested: typeof section, query, ports, onResult) => requested === section
        ? facet.live!(section as 'news' | 'announcements' | 'profile', query, ports, onResult)
        : Promise.resolve(undefined) }),
  }));
}
