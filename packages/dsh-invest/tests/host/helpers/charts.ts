/**
 * 把单个 `DocumentStore` 包成一个「只有一张图」的图库替身。
 *
 * 路由/客户端用例关心的是「某个 slug 上那份文档」，不是真实目录布局；这个替身让
 * 它们不用为每条用例造一个临时工作区。
 *
 * @module tests/host/helpers/charts
 */

import type { ChartSummary, ChartsList } from '../../../src/shared/charts.ts';
import type { ChartsStore } from '../../../src/host/charts/index.ts';
import type { DocumentStore } from '../../../src/host/document/index.ts';
import { DEFAULT_CHART_DOCUMENT } from '../../../src/shared/document.ts';

/** 造一个图库替身：只有 `slug` 这一张图。 */
export function oneChartCharts(store: DocumentStore, slug = 'main'): ChartsStore {
  const summary: ChartSummary = {
    slug,
    name: slug,
    instrument: DEFAULT_CHART_DOCUMENT.instrument,
    timeframe: DEFAULT_CHART_DOCUMENT.timeframe,
    revision: 1,
    updatedAt: 1,
    source: 'file',
  };
  const list: ChartsList = { charts: [summary], open: [slug], active: slug };
  return {
    ensure: async () => {},
    list: async () => list,
    create: async () => ({ slug }),
    open: async (one) => (one === slug ? store : undefined),
    rename: async (_one, name) => ({ name }),
    remove: async () => false,
    replace: async () => ({ ok: true, revision: 2 }),
    setActive: async () => ({ schemaVersion: 1, open: [slug], active: slug }),
  };
}
