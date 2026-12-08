/**
 * 把核心的标的详情实例挂到 Vela 的侧栏 body 上。
 *
 * Vela 的 `mount(ctx, body, header)` 只给 body 与 header；这里负责开 host、接管
 * body 的 padding/overflow，并在关闭/重建时清理。
 *
 * @module dsh-invest/client/chart/stock-detail-panel
 */

import type { DetailColorChart } from '../detail-vela-colors.ts';
import { resolveDetailColors, subscribeDetailColors } from '../detail-vela-colors.ts';
import { detailTargetOfVelaSymbol } from './vela-symbol.ts';
import { detailTargetOf } from '../instrument/target.ts';
import type { InstrumentDetailTarget } from '../instrument/types.ts';
import type { InstrumentDetailFace, InstrumentDetailInstance } from '../instrument/types.ts';
import { currentInvestService } from '../invest/current.ts';

/** 面板只依赖的图面（结构类型，不 import Vela）。 */
export interface StockDetailChart extends DetailColorChart {
  readonly symbol: string;
  /** 已登记的当前标的结构；有它时不再从 `symbol` 拆。 */
  readonly instrument?: { readonly venue: string; readonly ticker: string; readonly market?: string };
  on(event: 'market:changed' | 'theme:changed', handler: () => void): () => void;
}

/** 挂载参数。 */
export interface StockDetailPanelMountOptions {
  readonly chart: StockDetailChart | undefined;
  readonly body: HTMLElement;
  readonly header: { readonly slot: HTMLElement; setTitle(title: string): void };
}

/** 挂载句柄。 */
export interface StockDetailPanelHandle {
  onChart(chart?: StockDetailChart): void;
  onOpen(): void;
  destroy(): void;
}

const NOOP_HANDLE: StockDetailPanelHandle = {
  onChart: () => {},
  onOpen: () => {},
  destroy: () => {},
};

/**
 * Vela 串 → 详情目标。登记表优先，旧串才在入口解析一次。
 * @param chart - Vela 的图面切片。
 * @returns 带 ticker 的详情目标。
 */
function targetOfChart(chart: StockDetailChart): InstrumentDetailTarget {
  const instrument = chart.instrument;
  if (instrument !== undefined) {
    return detailTargetOf({
      venue: instrument.venue,
      ticker: instrument.ticker,
      ...(instrument.market === undefined ? {} : { market: instrument.market }),
    });
  }
  return detailTargetOf(detailTargetOfVelaSymbol(chart.symbol));
}

/**
 * 挂载面板。
 * @param options - 见 {@link StockDetailPanelMountOptions}。
 * @returns 句柄。
 */
export function mountStockDetailPanel(options: StockDetailPanelMountOptions): StockDetailPanelHandle {
  const face = currentInvestService()?.instrumentDetail;
  // 没有详情面时不再退回旧面板；空句柄不影响其它侧栏面板。
  if (face === undefined) return NOOP_HANDLE;
  return mountInstancePanel(options, face);
}

/**
 * 核心详情面存在时的 dock 实现：新实例 + dock 模板。
 *
 * tab 条由 DockLayout portal 到 Vela header；body 只画当前 tab。主图已经是 Vela，
 * 不再画第二张 K 线。面板 hidden 时停订阅，展开时 refresh。
 * @param options - Vela 给的 body/header 与图表适配器。
 * @param face - 核心详情服务面。
 * @returns 挂载句柄。
 */
function mountInstancePanel(
  options: StockDetailPanelMountOptions,
  face: InstrumentDetailFace,
): StockDetailPanelHandle {
  const panel = options.body.closest<HTMLElement>('.vela-panel');
  const previousPadding = options.body.style.padding;
  const previousOverflow = options.body.style.overflow;
  panel?.classList.add('dsh-invest-stock-detail-panel');
  options.body.style.padding = '0';
  options.body.style.overflow = 'hidden';
  options.header.setTitle('');

  const host = document.createElement('div');
  host.className = 'dsh-invest-stock-detail-host';
  host.style.height = '100%';
  host.style.minHeight = '0';
  options.body.append(host);

  let chart = options.chart;
  const initialColors = resolveDetailColors(chart);
  let offMarket: (() => void) | undefined;
  let offColors: (() => void) | undefined;
  const instance: InstrumentDetailInstance = face.create({
    variant: 'dock',
    persistKey: 'dock',
    initialTab: 'core:news',
    visible: true,
    chrome: { back: false, search: false, pager: false },
    headerSlot: options.header.slot,
    ...(chart === undefined || chart.symbol.trim() === '' ? {} : { target: targetOfChart(chart) }),
    upColor: initialColors.up,
    downColor: initialColors.down,
  });

  const sync = (): void => {
    if (chart !== undefined && chart.symbol.trim() !== '') {
      instance.controller.setTarget(targetOfChart(chart));
    }
    const colors = resolveDetailColors(chart);
    instance.controller.setColors(colors.up, colors.down);
  };
  const bindChart = (): void => {
    offMarket?.();
    offColors?.();
    offMarket = chart?.on('market:changed', sync);
    offColors = subscribeDetailColors(chart, sync);
  };
  bindChart();
  sync();

  const syncVisibility = (): void => {
    const hidden = panel?.hidden === true;
    instance.controller.setEnvironmentVisible(!hidden && !document.hidden);
  };
  const observer = panel === undefined ? undefined : new MutationObserver(syncVisibility);
  observer?.observe(panel!, { attributes: true, attributeFilter: ['hidden'] });
  document.addEventListener('visibilitychange', syncVisibility);
  syncVisibility();

  instance.mount(host);

  return {
    onChart(next) {
      chart = next ?? chart;
      bindChart();
      sync();
    },
    onOpen() {
      instance.controller.refresh();
    },
    destroy() {
      offMarket?.();
      offColors?.();
      observer?.disconnect();
      document.removeEventListener('visibilitychange', syncVisibility);
      instance.dispose();
      host.remove();
      panel?.classList.remove('dsh-invest-stock-detail-panel');
      options.body.style.padding = previousPadding;
      options.body.style.overflow = previousOverflow;
    },
  };
}
