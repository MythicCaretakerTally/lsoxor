// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 注册运行时 → 读面（`list/venues`）的只读视图。
 *
 * 所有源都是 manifest；这一层不持有表，只是把运行时的投影换成 feed/settings
 * 认识的接口。
 *
 * @module dsh-invest/host/sources/runtime
 */

import type { StreamFacet, VenueManifest } from '../../shared/invest/manifest.ts';
import type { InvestRuntime } from '../invest/runtime.ts';
import type { InvestSourcesRegistry } from './contracts.ts';

/**
 * 包一层 runtime，只暴露旧读面。
 * @param runtime - manifest 注册运行时。
 * @returns 只读的 `InvestSourcesRegistry`。
 */
export function createRuntimeSources(runtime: InvestRuntime): InvestSourcesRegistry {
  return {
    list: () => runtime.sources(),
    source: (id) => runtime.source(id),
    venues: () => runtime.venueObjects(),
  };
}
