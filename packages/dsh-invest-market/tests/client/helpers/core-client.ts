// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 核心 `dsh-invest/client` 的测试替身：只暴露行情页头部搜索用到的面。
 *
 * 真身是一个大 barrel（图表/页面/宿主原语），替身直接指向实际的子模块，避免把
 * 整条客户端启动链拉进 jsdom。
 *
 * @module dsh-invest-market/tests/client/helpers/core-client
 */

export { SymbolSearchPanel } from '../../../../dsh-invest/src/client/components/symbol-search-panel.tsx';
export { openSymbolSearchSurface } from '../../../../dsh-invest/src/client/symbol-search/surface.tsx';
export {
  createSymbolCatalogApi,
  loadSymbolQuotes,
} from '../../../../dsh-invest/src/client/symbol-catalog.ts';
export { quoteSparkUri } from '../../../../dsh-invest/src/client/spark.ts';
export type {
  SymbolSearchEntry,
} from '../../../../dsh-invest/src/client/components/symbol-search-panel.tsx';
export type {
  SymbolSearchSurfaceHandle,
} from '../../../../dsh-invest/src/client/symbol-search/surface.tsx';
