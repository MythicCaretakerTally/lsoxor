// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Vela 侧栏的下单面板。
 *
 * 面板只提供一个挂载点：票据、账号条、盘口与提交全部来自
 * `dsh-invest-executor-ticket`，提交走执行会话的 `order.place` ActionCall。
 * 图表自己只知道 ticker，这里负责把 `market:changed` 折成新的 ticket。
 *
 * @module dsh-invest/client/chart/order-panel
 */

import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { TradingApi } from '../trading-api.ts';
import type { ChartInstrument } from '../../shared/document.ts';
import { ChartExecutorTicket } from './executor-ticket.tsx';

/** 面板语言。 */
export type OrderPanelLocale = 'zh' | 'en';

/** 面板需要的 Vela 上下文(只取实际用到的面)。 */
export interface OrderPanelContext {
  /** 当前标的;Vela 在切标的后仍返回新值。 */
  readonly symbol: string;
  /**
   * 标的串 → 结构化身份。
   *
   * Vela 只给 ticker 串，图表页手里有 `knownInstruments`；把它接进来，面板与票据
   * 就不必再从串里猜 venue/市场。
   */
  readonly instrumentOf?: (symbol: string) => ChartInstrument | undefined;
  readonly timeframe: string;
  /** 图表事件与当前市场;测试可以不给。 */
  readonly chart?: {
    on?(event: string, handler: (payload?: unknown) => void): () => void;
    readonly market?: { readonly symbol?: string };
  };
  /** 回放状态;缺省按未回放。 */
  readonly replay?: { readonly state?: { readonly active?: boolean } };
  toast(message: string, kind?: 'info' | 'success' | 'error'): void;
}

/** 面板入参。 */
export interface OrderPanelOptions {
  readonly ctx: OrderPanelContext;
  readonly body: HTMLElement;
  readonly locale: OrderPanelLocale;
  readonly api?: TradingApi;
}

/** 面板句柄。 */
export interface OrderPanelHandle {
  /** 活动 cell 变了(或 Vela 重建了 widget)。 */
  onChart(chart?: unknown): void;
  /** 面板重新打开:让 ticket 重新挂一次。 */
  onOpen(): void;
  destroy(): void;
}

/**
 * 把执行器下单面板挂进 Vela 侧栏。
 * @param options - 见 {@link OrderPanelOptions}。
 * @returns 面板句柄。
 */
export function mountOrderPanel(options: OrderPanelOptions): OrderPanelHandle {
  const { ctx, body, locale, api } = options;
  const text = (zh: string, en: string): string => (locale === 'en' ? en : zh);
  const host = document.createElement('div');
  host.className = 'dsh-invest-order-executor-ticket';
  host.dataset['testid'] = 'order-panel-executor-ticket';
  body.replaceChildren(host);

  let root: Root | undefined = createRoot(host);
  /*
   * 面板可能在 workspace 构造期就挂载，那时还没有活动 cell，`symbol` 是空串。
   * 每次 render 都重读这个 live getter：`onChart` / `onOpen` 到来时补上真正的标的。
   */
  const liveSymbol = (): string => {
    try {
      return ctx.symbol.trim();
    } catch {
      return '';
    }
  };
  let symbol = liveSymbol();
  let replay = ctx.replay?.state?.active === true;
  let nonce = 0;
  let chartDisposers: Array<() => void> = [];

  const render = (): void => {
    if (root === undefined) return;
    const live = liveSymbol();
    if (live !== '') symbol = live;
    if (replay) {
      root.render(createElement('p', { className: 'dsh-invest-chart-executor-ticket-status' }, text('回放中不能下单。', 'Ordering is disabled during replay.')));
      return;
    }
    if (api === undefined) {
      root.render(createElement('p', { className: 'dsh-invest-chart-executor-ticket-status' }, text('交易服务不可用', 'Trading service unavailable')));
      return;
    }
    const instrument = options.ctx.instrumentOf?.(symbol);
    if (instrument === undefined) {
      /*
       * 没有结构化身份就不下单：从串里猜 venue/市场正是「把现货单送进合约账户」
       * 的来源。切一次标的（或图表 ready 后）会重新 render，不是永久转圈。
       */
      root.render(createElement('p', { className: 'dsh-invest-chart-executor-ticket-status' },
        text('正在读取标的身份…', 'Reading the instrument identity…')));
      return;
    }
    root.render(createElement(ChartExecutorTicket, {
      key: `${symbol}:${nonce}`,
      text,
      api,
      locale,
      instrument,
    }));
  };

  const bind = (chart?: unknown): void => {
    for (const dispose of chartDisposers) dispose();
    chartDisposers = [];
    let target: NonNullable<OrderPanelContext['chart']> | undefined;
    try {
      target = (chart ?? ctx.chart) as NonNullable<OrderPanelContext['chart']> | undefined;
    } catch {
      // 面板可能先于 Vela 的活动 cell 挂载；等 onChart 再来绑事件。
      return;
    }
    if (target?.on === undefined) return;
    chartDisposers.push(target.on('market:changed', (payload) => {
      const next = (payload as { readonly symbol?: unknown } | undefined)?.symbol;
      const live = liveSymbol();
      const fallback = live !== '' ? live : target.market?.symbol ?? '';
      const nextSymbol = typeof next === 'string' && next !== '' ? next : fallback;
      if (nextSymbol === symbol) return;
      symbol = nextSymbol;
      render();
    }));
    chartDisposers.push(target.on('replay:start', () => { replay = true; render(); }));
    chartDisposers.push(target.on('replay:end', () => { replay = false; render(); }));
  };

  render();
  bind();

  return {
    onChart(chart?: unknown) {
      /* 活动 cell 到了才有真正的标的；重绑后补一次 render。 */
      bind(chart);
      render();
    },
    onOpen() {
      nonce += 1;
      bind();
      render();
    },
    destroy() {
      if (root !== undefined) root.unmount();
      root = undefined;
      for (const dispose of chartDisposers) dispose();
      chartDisposers = [];
      host.remove();
    },
  };
}
