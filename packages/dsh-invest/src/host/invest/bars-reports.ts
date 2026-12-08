// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `bars:history` 各平面的 `/scenes` 投影。
 *
 * bars 没有请求上下文（ticker / 周期），`next` 只是「按当前账本最可能先问谁」；
 * Router 每次读取仍按真实 instrument / 市场过滤候选。候选来自目录的 venue 表，
 * 不新增 binding。统计按**可互换分组**拆（见 `barsSceneOf` 与
 * `HistoryCaps.planes`），一个分组一条：组内的源能互相回答问题，成功率才可比。
 *
 * `synthetic` 的源（测试网）不进任何分组：它的 K 线不是真实行情，混进来会让
 * 「谁质量高」把假数据算成好成绩。
 *
 * @module dsh-invest/host/invest/bars-reports
 */

import type { SceneReport } from '../../shared/invest/scene.ts';
import type { Venue } from '../feed/venues.ts';
import type { InvestDirectory } from './directory.ts';
import { barPlaneKeyOf, barsSceneOf, type BarSelection } from './bars-selection.ts';
import type { ScenePlane, SceneSourceInput } from './scenes/arbiter.ts';

/** 只需要仲裁器的 report。 */
export interface BarsReporter {
  report(plane: ScenePlane, sources: readonly SceneSourceInput[], workspace?: string): SceneReport;
}

/** 一个 venue 声明的市场键（去重、保序）。 */
function marketsOf(venue: Venue): readonly string[] {
  const declared = venue.caps?.history?.markets ?? venue.markets ?? [];
  return [...new Set(declared)];
}

/**
 * 每个可互换分组一份诊断读数；没有声明市场的 venue 归到缺省 `bars:history`。
 * @param directory - 目录（venues）。
 * @param reporter - 仲裁器。
 * @param workspace - 按工作区读排除项。
 * @returns 每组一份报告。
 */
export function barsReports(
  directory: Pick<InvestDirectory, 'venues'>,
  reporter: BarsReporter,
  workspace?: string,
): readonly SceneReport[] {
  const venues: readonly Venue[] = directory.venues().filter((venue) => (
    (venue.caps?.history !== undefined || (venue.timeframes?.length ?? 0) > 0)
    && venue.caps?.history?.synthetic !== true));
  const groups = new Map<string, Venue[]>();
  const unknown: Venue[] = [];
  for (const venue of venues) {
    const markets = marketsOf(venue);
    if (markets.length === 0) {
      unknown.push(venue);
      continue;
    }
    for (const market of markets) {
      const plane = barPlaneKeyOf(market, venue.caps) ?? market;
      const list = groups.get(plane) ?? [];
      list.push(venue);
      groups.set(plane, list);
    }
  }
  const reports: SceneReport[] = [];
  for (const plane of [...groups.keys()].sort()) {
    const sources: SceneSourceInput[] = groups.get(plane)!.map((venue, order) => ({
      source: venue.id,
      order,
    }));
    reports.push(reporter.report(barsSceneOf(plane), sources, workspace));
  }
  if (unknown.length > 0 || reports.length === 0) {
    const sources: SceneSourceInput[] = unknown.map((venue, order) => ({ source: venue.id, order }));
    reports.push(reporter.report(barsSceneOf(undefined), sources, workspace));
  }
  return reports;
}
