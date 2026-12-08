// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 画布对下游插件的**纯类型**契约入口:`import type { ... } from 'dsh-invest-canvas/client/service'`。
 *
 * 与核心/home 的 `client/service` 同一条纪律:本文件**不许**出现值导出。下游
 * value-import 它会把画布的整份浏览器半(React 树、手势、注册表)打进自己的产物。
 *
 * ## 怎么用
 *
 * ```ts
 * import type { CanvasCardProps, CanvasCardTypeComponent } from 'dsh-invest-canvas/client/service';
 *
 * const MyCard: CanvasCardTypeComponent = Object.assign(function MyCard(props: CanvasCardProps) {
 *   return createElement('div', null, JSON.stringify(props.card.config));
 * }, {
 *   cardType: { label: { zh: '我的卡', en: 'My card' }, order: 100 },
 * });
 *
 * ctx.slots.inject('dsh-invest-canvas.types', () => ctx.slots.register(
 *   { name: 'dsh-invest-canvas.types', id: 'my-card', order: 100, priority: -1 },
 *   MyCard,
 * ));
 * ```
 *
 * 席位名还有字面量类型({@link CanvasCardTypeSlotName} / {@link CanvasAgentSlotName}),
 * 写错一个字 typecheck 会当场红,而不是等运行期「注册了但没出现」。
 *
 * @module dsh-invest-canvas/client/service
 */

import type { CANVAS_AGENTS_SLOT, CANVAS_TYPES_SLOT } from './constants.ts';

export type {
  CanvasAgentRendererComponent,
  CanvasAgentRendererDescriptor,
  CanvasCardData,
  CanvasCardDataPort,
  CanvasCardEditor,
  CanvasCardProps,
  CanvasCardTypeComponent,
  CanvasCardTypeDescriptor,
  CanvasQuote,
  CanvasQuoteHandlers,
  CanvasResolvedSubscription,
  Translate,
} from './card-contract.ts';

export type {
  CanvasCard,
  CanvasDocument,
  CanvasEdge,
  CanvasSide,
  CanvasSnap,
  CanvasSubscription,
  CanvasSummary,
  CanvasView,
} from '../shared/canvas.ts';

/** 卡片类型席位名。 */
export type CanvasCardTypeSlotName = typeof CANVAS_TYPES_SLOT;

/** agent 渲染器席位名。 */
export type CanvasAgentSlotName = typeof CANVAS_AGENTS_SLOT;
