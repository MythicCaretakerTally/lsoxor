// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 详情浮层与四个动作：显隐、DOM 常驻、无实例错误、set_tab 校验。
 */

import { describe, expect, test, vi } from 'vitest';
import { createElement } from 'react';
import { InstrumentDetailOverlay } from '../../src/client/instrument/overlay.tsx';
import { registerInstrumentDetailActions } from '../../src/client/instrument/actions.ts';
import { createActionRegistry } from '../../src/shared/actions/registry.ts';
import { initialDetailState } from '../../src/client/detail-model.ts';
import type {
  InstrumentDetailController,
  InstrumentDetailFace,
  InstrumentDetailInstance,
  InstrumentDetailSnapshot,
} from '../../src/client/instrument/types.ts';
import { flush, mount } from './helpers/kit.ts';

function snapshot(visible: boolean): InstrumentDetailSnapshot {
  return {
    id: 'detail:1',
    target: { venue: 'binance', ticker: 'BTCUSDT' },
    symbols: [],
    template: { id: 'stock', resolvedBy: 'default', status: 'ready' },
    tab: 'core:depth',
    tabs: [{ id: 'core:depth', title: 'Depth', order: 10, source: 'core' }],
    visible,
    sections: initialDetailState(),
    version: 1,
  };
}

function fakeController(state: { value: InstrumentDetailSnapshot }): InstrumentDetailController {
  return {
    id: state.value.id,
    getSnapshot: () => state.value,
    subscribe: () => () => undefined,
    setTarget: vi.fn(),
    setQuoteHint: vi.fn(),
    setTab: vi.fn(() => true),
    prefetchTabs: vi.fn(),
    back: vi.fn(),
    search: vi.fn(),
    pager: vi.fn(),
    loadMore: vi.fn(async () => undefined),
    setTemplate: vi.fn(),
    setColors: vi.fn(),
    setChrome: vi.fn(),
    setVisible: vi.fn((visible: boolean) => { state.value = { ...state.value, visible }; }),
    setEnvironmentVisible: vi.fn(),
    refresh: vi.fn(),
    focus: vi.fn(),
    attachChart: vi.fn(),
    getChartPort: () => ({ getState: () => ({ tf: 'D' }), screenshot: () => null, getTimeframe: () => 'D', setTimeframe: async () => undefined, resize: () => undefined, setPaused: () => undefined }),
    dispose: vi.fn(),
  };
}

function setup() {
  const state = { value: snapshot(false) };
  const listeners = new Set<() => void>();
  const notify = (): void => { for (const listener of [...listeners]) listener(); };
  let instance: InstrumentDetailInstance | undefined;
  const face: InstrumentDetailFace = {
    open: vi.fn(async () => ({ ok: true as const, instanceId: 'detail:1', template: 'stock' })),
    close: vi.fn(),
    isOpen: () => state.value.visible,
    getSnapshot: () => (instance === undefined ? undefined : state.value),
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    create: vi.fn(() => { throw new Error('not used'); }),
    templates: { register: () => () => undefined, get: () => undefined, list: () => [], subscribe: () => () => undefined, resolve: async () => ({ id: 'default', resolvedBy: 'default' }) },
    slots: {
      registerTab: () => () => undefined, registerTabFilter: () => () => undefined, registerHeader: () => () => undefined,
      registerHeaderAction: () => () => undefined, registerFact: () => () => undefined, registerChart: () => () => undefined,
      registerChartOverlay: () => () => undefined, registerChartToolbar: () => () => undefined,
      snapshot: () => ({ tabs: [], filters: [], headers: [], headerActions: [], facts: [], charts: [], chartOverlays: [], chartToolbars: [] }),
      subscribe: () => () => undefined,
    },
    focused: () => instance,
    global: () => instance,
  };
  const setInstance = (next: InstrumentDetailInstance): void => { instance = next; notify(); };
  const setVisible = (visible: boolean): void => { state.value = { ...state.value, visible }; notify(); };
  return { face, state, setInstance, setVisible };
}

function fakeInstance(): InstrumentDetailInstance {
  const state = { value: snapshot(false) };
  return {
    id: 'detail:1',
    controller: fakeController(state),
    View: () => createElement('div', { 'data-testid': 'fake-detail' }, 'detail'),
    mount: () => () => undefined,
    dispose: vi.fn(),
  };
}

describe('InstrumentDetailOverlay', () => {
  test('没有全局实例时不渲染', () => {
    const { face } = setup();
    const view = mount(createElement(InstrumentDetailOverlay, { face }));
    expect(view.query('[data-testid="instrument-detail-overlay"]')).toBeNull();
    view.unmount();
  });

  test('创建后常驻；close 只加 hidden，View 还在', async () => {
    const { face, setInstance, setVisible } = setup();
    const view = mount(createElement(InstrumentDetailOverlay, { face }));
    await flush(() => { setInstance(fakeInstance()); });
    expect(view.query('[data-testid="instrument-detail-overlay"]')?.hasAttribute('hidden')).toBe(true);
    await flush(() => { setVisible(true); });
    expect(view.query('[data-testid="instrument-detail-overlay"]')?.hasAttribute('hidden')).toBe(false);
    expect(view.query('[data-testid="fake-detail"]')).not.toBeNull();
    await flush(() => { setVisible(false); });
    expect(view.query('[data-testid="instrument-detail-overlay"]')?.hasAttribute('hidden')).toBe(true);
    expect(view.query('[data-testid="fake-detail"]')).not.toBeNull();
    view.unmount();
  });
});

describe('registerInstrumentDetailActions', () => {
  test('detail.open 转发给 face；detail.state 无实例 → ui-not-ready', async () => {
    const { face } = setup();
    const actions = createActionRegistry();
    registerInstrumentDetailActions(actions, face);
    const open = actions.get('detail.open');
    await expect(open?.run({ venue: 'binance', ticker: 'BTCUSDT' })).resolves.toMatchObject({ ok: true });
    expect(face.open).toHaveBeenCalledWith({ venue: 'binance', ticker: 'BTCUSDT' });
    const state = actions.get('detail.state');
    await expect(state?.run({})).rejects.toMatchObject({ code: 'ui-not-ready' });
  });

  test('detail.set_tab 未知 id → bad-args；有实例时返回 tab', async () => {
    const { face, setInstance } = setup();
    const instance = fakeInstance();
    setInstance(instance);
    const actions = createActionRegistry();
    registerInstrumentDetailActions(actions, face);
    const setTab = actions.get('detail.set_tab');
    (instance.controller.setTab as ReturnType<typeof vi.fn>).mockReturnValueOnce(false);
    await expect(setTab?.run({ tab: 'nope' })).rejects.toMatchObject({ code: 'bad-args' });
    (instance.controller.setTab as ReturnType<typeof vi.fn>).mockReturnValueOnce(true);
    await expect(setTab?.run({ tab: 'core:depth' })).resolves.toEqual({ tab: 'core:depth' });
  });

  test('detail.state 有实例时返回快照与图表状态', async () => {
    const { face, setInstance } = setup();
    setInstance(fakeInstance());
    const actions = createActionRegistry();
    registerInstrumentDetailActions(actions, face);
    await expect(actions.get('detail.state')?.run({})).resolves.toMatchObject({
      snapshot: { id: 'detail:1' },
      chart: { tf: 'D' },
    });
  });
});

