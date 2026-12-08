// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 指标选择器的浏览器半。
 *
 * 只依赖核心的 `ctx.invest.chart` 注册面与 `ChartApi` 类型；选择器、文案、样式与
 * 指标库客户端都在本包内。核心未安装本包时，Vela 内置的指标入口保持可用。
 *
 * @module dsh-invest-indicator/client
 */

import type {
  ChartActionContribution,
  ChartKeybindingContribution,
  ChartPickerContribution,
  InvestWorkbenchServiceLike,
} from 'dsh-invest/client/service';
import { openIndicatorPicker } from './picker/open.ts';
import { configureIndicatorSession } from './picker/library.ts';
import { indicatorChartActions } from './actions.ts';
import { setIndicatorCacheWorkspace } from './picker/cache.ts';
import { ensureStyles } from './styles.ts';

/** Cordis 插件名。 */
export const name = 'dsh-invest-indicator';

/** 客户端最小上下文。 */
interface ClientCtx {
  inject?(
    deps: readonly string[],
    fn: (injected: { get(name: string): unknown }) => (() => void) | void,
  ): { dispose?: () => void } | void;
}

/** 顶栏图标。 */
const ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 17l4-5 3 2 5-7 6 4"/></svg>';

/** 当前界面语言；动作标签只在这一刻求值。 */
function labelOf(): string {
  const raw = typeof document === 'undefined' ? '' : document.documentElement.lang;
  const locale = raw !== '' ? raw : (typeof navigator === 'undefined' ? '' : navigator.language);
  return locale.toLowerCase().startsWith('zh') ? '指标' : 'Indicators';
}

/**
 * 插件入口。
 * @param ctx - 客户端上下文。
 */
export function apply(ctx: ClientCtx): void {
  ensureStyles();
  if (typeof ctx.inject !== 'function') return;
  ctx.inject(['invest'], (injected) => {
    const invest = injected.get('invest') as InvestWorkbenchServiceLike | undefined;
    if (invest?.chart === undefined) return;
    if (invest.session !== undefined) {
      configureIndicatorSession(() => invest.session!.withHeaders());
      setIndicatorCacheWorkspace(invest.session!.workspace());
    }
    const chart = invest.chart;
    const action: ChartActionContribution = {
      id: 'dsh-invest-indicator:picker',
      target: 'topbar',
      label: labelOf,
      icon: 'dsh-invest-indicator:icon',
      align: 'left',
      order: 20,
      mobile: 'bar',
      surfaces: ['chart', 'detail'],
      replaces: 'indicators',
      when: (api) => api.indicators.supported,
      run: (api) => { openIndicatorPicker(api); },
    };
    const keybinding: ChartKeybindingContribution = {
      id: 'dsh-invest-indicator:picker-key',
      label: labelOf(),
      keys: '/',
      surfaces: ['chart', 'detail'],
      when: (api) => api.indicators.supported,
      run: (api) => { openIndicatorPicker(api); },
    };
    const picker: ChartPickerContribution = {
      id: 'dsh-invest-indicator:picker',
      open: (api) => openIndicatorPicker(api),
    };
    const offs = [
      chart.icon({ id: 'dsh-invest-indicator:icon', svg: ICON }),
      chart.picker(picker),
      chart.action(action),
      chart.keybinding(keybinding),
      ...indicatorChartActions().map((contribution) => chart.agentAction(contribution)),
    ];
    return () => {
      for (let index = offs.length - 1; index >= 0; index -= 1) offs[index]!();
    };
  });
}
