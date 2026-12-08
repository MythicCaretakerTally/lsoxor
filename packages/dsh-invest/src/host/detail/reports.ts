/**
 * 详情两个「选一个」section 的 `/scenes` 投影。
 *
 * 详情没有请求上下文（ticker / venue），所以 `next` 只是「按当前账本最可能先问谁」，
 * 不是某一次读取的承诺；面板每次读取仍按真实 query 重排。候选来自 manifest 的
 * detail 切面（`catalog.list()`），不新增 binding。
 *
 * 场景按平面拆开：`detail:news:stock:cn` / `detail:news:crypto:spot`。
 * 候选 id 是 `<venue>:<section>`（投影时就已按 section 拆开）。
 *
 * @module dsh-invest/host/detail/reports
 */

import type { DetailProviderInfo, InvestDetailsCatalog } from '../../shared/detail.ts';
import type { SceneReport } from '../../shared/invest/scene.ts';
import { detailSceneOf } from './selection.ts';
import type { ScenePlane, SceneSourceInput } from '../invest/scenes/arbiter.ts';

/** 只需要仲裁器的 report。 */
export interface DetailReporter {
  report(plane: ScenePlane, sources: readonly SceneSourceInput[], workspace?: string): SceneReport;
}

/** 参与场景选择的 section；profile 是合并式，不在里面。 */
const SELECTED_SECTIONS = ['news', 'announcements'] as const;

/** 一个元素的平面；没声明时视为未分平面。 */
function planesOf(info: DetailProviderInfo): readonly string[] {
  return info.planes ?? [];
}

/**
 * 两个详情场景的诊断读数。
 * @param catalog - 详情目录（manifest 投影）。
 * @param reporter - 仲裁器。
 * @param workspace - 按工作区读排除项。
 * @returns 每个 section × 平面一份报告；未声明平面的旧 provider 聚到 `detail:<section>`。
 */
export function detailReports(
  catalog: Pick<InvestDetailsCatalog, 'list'>,
  reporter: DetailReporter,
  workspace?: string,
): readonly SceneReport[] {
  const infos = [...catalog.list()].sort((left, right) =>
    (left.priority ?? 100) - (right.priority ?? 100) || left.id.localeCompare(right.id));
  const reports: SceneReport[] = [];
  for (const section of SELECTED_SECTIONS) {
    const available = infos.filter((info) => info.sections.includes(section));
    const planes = [...new Set(available.flatMap((info) => planesOf(info)))];
    for (const plane of planes) {
      const sources = available
        .filter((info) => planesOf(info).includes(plane))
        .map((info, order) => ({ source: info.id, order }));
      reports.push(reporter.report(detailSceneOf(section, plane)!, sources, workspace));
    }
    const unbucketed = available.filter((info) => planesOf(info).length === 0);
    if (unbucketed.length > 0) {
      const sources = unbucketed.map((info, order) => ({ source: info.id, order }));
      reports.push(reporter.report(detailSceneOf(section)!, sources, workspace));
    }
  }
  return reports;
}
