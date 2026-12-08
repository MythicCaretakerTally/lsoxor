// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * `host/charts` 的公开面。
 *
 * 其余模块（slug/index-store/store）只被本目录与路由 import；路由与回测
 * 只从这里拿 `createChartsStore`，这样「图库怎么存」不会散进 `src/index.ts`。
 *
 * @module dsh-invest/host/charts
 */

export {
  ChartsError,
  createChartsStore,
  type ChartsStore,
  type CreateChartInput,
} from './store.ts';
export type { ChartIndex, ChartsList, ChartSummary } from '../../shared/charts.ts';
export { chartDir, isValidSlug, slugify, uniqueSlug } from './slug.ts';
export {
  EMPTY_INDEX,
  EMPTY_INDEX_FILE,
  indexSessionKey,
  parseIndex,
  parseIndexFile,
  readIndex,
  readIndexFile,
  updateIndexFile,
  writeIndex,
} from './index-store.ts';
export type { ChartIndexFile, ChartSessionBucket } from './index-store.ts';
export { chartsRoot } from './paths.ts';
