/**
 * venue → 品种类别的缺省推导。
 *
 * `VenueManifest.assetClass` 是 venue 级声明；市场可以覆盖它（一个 venue 同时提供
 * stock 与 etf 时，venue 级说不了 ETF 那一格）。缺省按 `marketType` 兜底。
 *
 * @module dsh-invest/shared/invest/asset-class
 */

import type { AssetClass } from '../market/ids.ts';
import type { VenueManifest } from './manifest.ts';

/**
 * 一个 manifest 的缺省品种类别。
 * @param manifest - venue manifest。
 * @returns 显式声明优先，否则按 `marketType` 推导。
 */
export function assetClassOfManifest(manifest: VenueManifest): AssetClass {
  if (manifest.assetClass !== undefined) return manifest.assetClass;
  switch (manifest.marketType) {
    case 'stock': return 'equity';
    case 'fx': return 'fx';
    case 'option': return 'option';
    case 'future': return 'future';
    case 'perp':
    case 'spot':
    case undefined: return 'crypto';
  }
}

/**
 * 一个市场的品种类别。
 * @param manifest - venue manifest。
 * @param market - 市场的 `assetClass` 覆盖；缺省用 venue 的。
 * @returns 品种类别。
 */
export function assetClassOfMarket(
  manifest: VenueManifest,
  market: { readonly assetClass?: AssetClass } | undefined,
): AssetClass {
  return market?.assetClass ?? assetClassOfManifest(manifest);
}
