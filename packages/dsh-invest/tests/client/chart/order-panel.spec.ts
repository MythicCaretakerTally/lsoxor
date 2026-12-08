// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 图表「交易」侧栏面板的挂载时序。
 *
 * Vela 会在 workspace 构造期恢复上次开着的面板 —— 那一刻还没有活动 cell，
 * `WidgetContext.chart` 是个会抛的 getter。面板必须以 live getter 读上下文，
 * 否则整块面板挂不上，正文永远空着（Vela 只留一条 warning）。
 *
 * @module tests/client/chart/order-panel
 */

import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { sidePanels } from '@luxalgo/vela/plugin';
import { installVelaExtensions, VELA_PANELS } from '../../../src/client/chart/extensions.ts';
import { mountOrderPanel, type OrderPanelContext, type OrderPanelHandle } from '../../../src/client/chart/order-panel.ts';
import type { TradingApi } from '../../../src/client/trading-api.ts';

const api = {} as TradingApi;

afterEach(() => {
  document.body.innerHTML = '';
});

/** 没有活动 cell 时的上下文：`chart` 一读就抛，`symbol` 还是空串。 */
function contextOf(state: { symbol: string }): OrderPanelContext {
  return {
    get symbol() { return state.symbol; },
    timeframe: 'D',
    get chart(): never {
      throw new Error('VelaWorkspace has no active cell yet');
    },
    instrumentOf: () => undefined,
    toast: () => {},
  };
}

describe('图表下单面板的挂载时序', () => {
  it('构造期挂载不抛；onChart 到来后按 live 标的重新求值', () => {
    const state = { symbol: '' };
    const seen: string[] = [];
    const ctx: OrderPanelContext = {
      get symbol() { return state.symbol; },
      timeframe: 'D',
      get chart(): never {
        throw new Error('VelaWorkspace has no active cell yet');
      },
      instrumentOf: (symbol) => { seen.push(symbol); return undefined; },
      toast: () => {},
    };
    const body = document.createElement('div');
    let panel: OrderPanelHandle | undefined;
    expect(() => {
      act(() => { panel = mountOrderPanel({ ctx, body, locale: 'zh', api }); });
    }).not.toThrow();
    expect(body.textContent).toContain('正在读取标的身份');

    state.symbol = 'tencent:600519';
    act(() => { panel!.onChart(undefined); });
    expect(seen.at(-1)).toBe('tencent:600519');

    state.symbol = 'tencent:000001';
    act(() => { panel!.onOpen(); });
    expect(seen.at(-1)).toBe('tencent:000001');

    act(() => { panel!.destroy(); });
  });

  it('核心登记的「交易」面板不摊开 ctx，构造期 chart 抛也不会整块空', () => {
    installVelaExtensions({ scripts: false });
    const descriptor = sidePanels().find((one) => one.id === VELA_PANELS.orders);
    expect(descriptor).toBeDefined();

    const body = document.createElement('div');
    const ctx = contextOf({ symbol: '' });
    const header = {
      slot: document.createElement('div'),
      setTitle() {},
      maximized: false,
      setMaximized() {},
      close() {},
    };
    expect(() => {
      act(() => { descriptor!.mount!(ctx as never, body, header as never); });
    }).not.toThrow();
    expect(body.textContent).not.toBe('');
  });
});
