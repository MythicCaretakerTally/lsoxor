// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 核心图表：详情 Vela 图 + 交给实例的 chart port。
 *
 * 插件注册更高 priority 的 chart 贡献即可整块替换；替换者应在 mount/unmount 时
 * 通过 `ctx.attachChart(port)` 交回自己的 port（`detail.chart.*` 动作依赖它）。
 *
 * @module dsh-invest/client/instrument/builtin/chart
 */

import { createElement, type ReactNode } from 'react';
import { velaSymbolOf } from '../../../shared/invest/identity.ts';
import { isAssetClass } from '../../../shared/market/ids.ts';
import { InstrumentDetailChart } from '../../components/instrument-detail-chart.tsx';
import type { ChartInstrument } from '../../../shared/document.ts';
import type { DetailChartPort, DetailContext, InstrumentDetailTarget } from '../types.ts';

/**
 * 图里换了标的后，详情该打开的标的。
 * @param instrument - 图交回的结构化身份。
 * @returns 下一个结构化目标。
 */
export function nextSymbolFor(instrument: ChartInstrument): InstrumentDetailTarget {
  const assetClass = instrument.assetClass ?? instrument.type;
  return {
    venue: instrument.venue,
    ticker: instrument.ticker,
    ...(instrument.market === undefined ? {} : { market: instrument.market }),
    ...(isAssetClass(assetClass) ? { assetClass } : {}),
  };
}

/**
 * 默认图表。
 * @param ctx - 运行时上下文。
 * @returns 图表节点。
 */
export function CoreChart(ctx: DetailContext): ReactNode {
  return createElement(InstrumentDetailChart, {
    symbol: ctx.target.venue === undefined ? ctx.target.ticker : velaSymbolOf({ venue: ctx.target.venue, ticker: ctx.target.ticker }),
    target: ctx.target,
    locale: ctx.locale,
    mobile: ctx.variant === 'page',
    visible: ctx.visible,
    ...(ctx.colors.up === undefined ? {} : { upColor: ctx.colors.up }),
    ...(ctx.colors.down === undefined ? {} : { downColor: ctx.colors.down }),
    onPort: (port: DetailChartPort | undefined) => { ctx.attachChart(port); },
    onSymbolChange: async (instrument: ChartInstrument) => {
      ctx.openSymbol(nextSymbolFor(instrument));
    },
  });
}
