/**
 * dsh-invest 的共享高阶组件。
 *
 * 只放「多个插件都会画、而且标准化后不该各写一份」的交互组件；不碰数据、不发请求、
 * 不读宿主服务。视觉与响应式只依赖宿主主题令牌和具名容器查询。
 *
 * @module dsh-invest-ui-primitives
 */

export { MASONRY_ROW_HEIGHT, spanOf, useMasonrySpan } from './masonry.ts';
export { TabList, type TabListItem, type TabListProps } from './tab-list.tsx';
export { SwipePager, decideSwipe, decideWheel, tallerOf, wheelPixels, type SwipeDirection, type SwipePagerProps } from './swipe-pager.tsx';
export {
  OrderBook,
  type OrderBookColumns,
  type OrderBookFormat,
  type OrderBookLevel,
  type OrderBookMid,
  type OrderBookProps,
  type OrderBookTestIds,
} from './order-book.tsx';
export {
  TradeTape,
  type TradeTapeColumns,
  type TradeTapeFormat,
  type TradeTapeProps,
  type TradeTapeRow,
  type TradeTapeTestIds,
} from './trade-tape.tsx';
export { CodeEditor, type CodeEditorProps } from './code-editor.tsx';
export { TimeField, type TimeFieldProps } from './time-field.tsx';
export { UI_PRIMITIVES_CSS, UI_PRIMITIVES_STYLE_ID, ensureUiPrimitivesStyles } from './styles.ts';
export { QuoteHoverCard, type QuoteHoverCardFact, type QuoteHoverCardProps } from './quote-hover-card.tsx';
export { ValueHoverChart, type ValueHoverChartLabels, type ValueHoverChartProps, type ValueHoverPoint } from './value-hover-chart.tsx';
export { ensureQuoteHoverStyles } from './quote-hover-styles.ts';
