/**
 * 核心 `dsh-invest/client` 的测试替身:只暴露通用 symbol search 面板。
 *
 * 真身是一个大 barrel(图表/页面/宿主原语),在自选包的 isolated node_modules 里
 * 解析不到那些依赖;自选只 value-import 面板本身,测试也只顶替这一面。
 *
 * @module dsh-invest-watchlist/tests/client/helpers/core-client
 */

import { createElement } from 'react';

/**
 * 核心 `PageHeader` 的测试替身。
 *
 * 真身带 Motion `layoutId` 与主题样式；页面用例只关心「返回按钮 + 标题」。
 */
export function PageHeader(props: {
  readonly title: string;
  readonly back: () => void;
  readonly t: (key: string) => string;
}): ReturnType<typeof createElement> {
  return createElement('header', { className: 'dsh-invest-page-header' },
    createElement('button', {
      type: 'button',
      'aria-label': props.t('pageStack.back'),
      onClick: props.back,
    }, '←'),
    createElement('h2', null, props.title));
}

export { SymbolSearchPanel } from '../../../../dsh-invest/src/client/components/symbol-search-panel.tsx';
export { openSymbolSearchSurface, SYMBOL_SEARCH_PAGE_KIND } from '../../../../dsh-invest/src/client/symbol-search/surface.tsx';
export type {
  SymbolSearchSurfaceHandle,
  SymbolSearchSurfaceRender,
} from '../../../../dsh-invest/src/client/symbol-search/surface.tsx';
export { loadSymbolQuotes } from '../../../../dsh-invest/src/client/symbol-catalog.ts';
export { quoteSparkUri, sparkDataUri } from '../../../../dsh-invest/src/client/spark.ts';
export { hydrateQuoteSparks, rememberQuoteSparks, stripQuoteSpark } from '../../../../dsh-invest/src/client/quote-spark-history.ts';
export { QuoteHoverCard } from 'dsh-invest-ui-primitives';
/**
 * 核心 hover K 线的替身：会话面板用例只验证触发器和卡片文案；真图/fetch
 * 由核心自己的测试与 e2e 覆盖。
 */
export function QuoteHoverChart(props: {
  readonly labels?: { readonly loading?: string; readonly empty?: string; readonly error?: string };
}): ReturnType<typeof createElement> {
  return createElement('div', { 'data-testid': 'quote-hover-chart-stub' }, props.labels?.loading ?? '');
}

/** 预取在单测里是空操作，避免碰宿主网络。 */
export async function preloadQuoteHoverChart(): Promise<void> {}
export {
  loadSources,
  peekSources,
  resetSourcesStore,
  SOURCES_STORAGE_KEY as INVEST_SOURCES_STORAGE_KEY,
} from '../../../../dsh-invest/src/client/sources-store.ts';
export type {
  InvestSourceInfo,
  SourcesLoad,
} from '../../../../dsh-invest/src/client/sources-store.ts';
export type {
  SymbolCatalogPort,
  SymbolQuoteTarget,
  SymbolSearchEntry,
  SymbolSearchPanelProps,
} from '../../../../dsh-invest/src/client/components/symbol-search-panel.tsx';
