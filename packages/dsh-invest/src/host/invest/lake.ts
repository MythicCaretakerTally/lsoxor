// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * manifest 的 `lake` 切面 → 旧 `LakeDriverFactory` 的投影。
 *
 * 工厂拿到的是当前工作区的 `FetchJson`；切面只承诺 `EgressPort`，这里做结构桥接，
 * 不缓存任何出站面。
 *
 * @module dsh-invest/host/invest/lake
 */

import type { LakeFacet, VenueManifest } from '../../shared/invest/manifest.ts';
import type { VenueDriver } from '../../shared/lake/driver.ts';
import type { FetchJson } from '../feed/index.ts';

/** 晚绑定 http，返回 1..N 个驱动（binance 一个切面有 linear-usdt + inverse-btc）。 */
export type ManifestLakeFactory = (http: FetchJson) => readonly VenueDriver[];

/**
 * 把一个 lake 切面折成旧注册表能收的工厂。
 * @param _manifest - 已校验的 manifest（保留给诊断/未来按 id 派生）。
 * @param facet - 它的 lake 切面。
 * @returns 晚绑定 http 的工厂。
 */
export function projectLake(_manifest: VenueManifest, facet: LakeFacet): ManifestLakeFactory {
  return (http) => {
    const created = facet.create({ fetchJson: http });
    return Array.isArray(created) ? created : [created];
  };
}
