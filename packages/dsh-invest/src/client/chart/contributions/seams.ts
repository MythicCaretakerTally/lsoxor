// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 真实的 Vela 注册面 —— 全仓**新增的唯一** value-import `@luxalgo/vela/plugin` 的地方。
 *
 * 单独成文件是为了测试：adapter 只认注入的 seam 接口，jsdom 用例因此不需要把
 * 图表库拉进模块图。这里也只是把函数换个签名（Vela 的参数类型是具体的，adapter
 * 用 `unknown` 的形状），不做任何别的判断。
 *
 * @module dsh-invest/client/chart/contributions/seams
 */

import {
  registerChartType,
  unregisterChartType,
  unregisterNativeIndicator,
  unregisterRendererLayer,
  registerDefaultEngine,
  registerIcon,
  registerNativeIndicator,
  registerRendererLayer,
  registerStatePersistence,
  registerSymbolRanking,
  registerWidgetAttachment,
  registerLegendAction,
  registerLegendCallout,
  registerSidePanel,
  registerWidgetAction,
  type ChartTypeDefinition,
  type EngineFactory,
  type StatePersistenceHandler,
  type SymbolRankingHook,
  type WidgetAttachment,
  type NativeIndicatorDescriptor,
  type RendererLayerDefinition,
  type SidePanelDescriptor,
  type WidgetActionDescriptor,
} from '@luxalgo/vela/plugin';
import { registerLayout, unregisterLayout, type LayoutDefinition } from '@luxalgo/vela/workspace';
import type { ContributionSeams } from './install.ts';

/** 接给 adapter 的真实 seam。 */
export const velaSeams: ContributionSeams = {
  action: {
    registerWidgetAction: (desc) => registerWidgetAction(desc as WidgetActionDescriptor),
  },
  panel: {
    registerSidePanel: (desc) => registerSidePanel(desc as SidePanelDescriptor),
  },
  icon: {
    registerIcon: (id, svg) => { registerIcon(id, svg); },
  },
  chartType: {
    registerChartType: (def) => { registerChartType(def as ChartTypeDefinition); },
    unregisterChartType: (id) => { unregisterChartType(id); },
  },
  nativeIndicator: {
    registerNativeIndicator: (def) => { registerNativeIndicator(def as NativeIndicatorDescriptor); },
    unregisterNativeIndicator: (type) => { unregisterNativeIndicator(type); },
  },
  layer: {
    registerRendererLayer: (def) => { registerRendererLayer(def as RendererLayerDefinition); },
    unregisterRendererLayer: (id) => { unregisterRendererLayer(id); },
  },
  layout: {
    registerLayout: (def) => { registerLayout(def as LayoutDefinition); },
    unregisterLayout: (id) => { unregisterLayout(id); },
  },
  ranking: {
    registerSymbolRanking: (hook) => registerSymbolRanking(hook as SymbolRankingHook),
  },
  defaultEngine: {
    registerDefaultEngine: (language, make) => registerDefaultEngine(language, make as EngineFactory),
  },
  state: {
    registerStatePersistence: (handler) => registerStatePersistence(handler as StatePersistenceHandler),
  },
  attachment: {
    registerWidgetAttachment: (attachment) => registerWidgetAttachment(attachment as WidgetAttachment),
  },
  legendAction: {
    registerLegendAction: (desc) => registerLegendAction(desc as Parameters<typeof registerLegendAction>[0]),
  },
  legendCallout: {
    registerLegendCallout: (desc) => registerLegendCallout(desc as Parameters<typeof registerLegendCallout>[0]),
  },
};
