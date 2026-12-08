/**
 * manifest 的 `execution` 切面 → 旧 `ExecutorFactory` 的投影。
 *
 * 一个 mode 一个工厂：旧注册表的 id 是 `<mode>:<venue>:<marketType>`。工厂只
 * 转发 scope，不捕获工作区。
 *
 * @module dsh-invest/host/invest/execution
 */

import type { ExecutionFacet, VenueManifest } from '../../shared/invest/manifest.ts';
import { executorIdOf } from '../../shared/trading/executor-id.ts';
import type { ExecutorFactory } from '../trading/executors.ts';

/**
 * 把执行切面折成旧执行器工厂。
 * @param manifest - 已校验的 manifest。
 * @param facet - 它的 execution 切面。
 * @returns 每个声明的 mode 一个工厂。
 */
export function projectExecution(
  manifest: VenueManifest,
  facet: ExecutionFacet,
): readonly ExecutorFactory[] {
  /*
   * 市场来自 **execution.caps.markets**，不是 manifest.markets[0]。两者可以不同：
   * 一个多市场 manifest 只在部分市场提供执行（例如只支持 spot 的券商）。取
   * manifest 的第一个市场会把执行器挂到它并不支持的市场，并拼出错的 id。
   */
  const suffix = facet.caps.markets[0];
  if (suffix === undefined) return [];
  if (facet.perMarket === true) {
    if (facet.createIn === undefined) return [];
    return facet.caps.markets.flatMap((market) => (facet.modesFor?.(market) ?? facet.caps.modes).map((mode) => ({
      id: facet.executorId?.(mode, market) ?? executorIdOf(mode, manifest.id, market),
      venue: manifest.id,
      mode,
      marketType: market,
      create: (scope) => facet.createIn!(mode, market, scope),
    })));
  }
  return (facet.modesFor?.(suffix) ?? facet.caps.modes).map((mode) => ({
    id: facet.executorId?.(mode, suffix) ?? executorIdOf(mode, manifest.id, suffix),
    venue: manifest.id,
    mode,
    marketType: suffix,
    create: (scope) => facet.create!(mode, scope),
  }));
}
