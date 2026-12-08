// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 全局 face：懒创建、ensureSession、最后标的、close 只隐藏、factory 不抢焦点。
 */

import { describe, expect, test, vi } from 'vitest';
import { createElement } from 'react';
import { createInstrumentDetailFace } from '../../src/client/instrument/global.ts';
import { createDetailPersistence } from '../../src/client/instrument/persistence.ts';
import { createSlotRegistry, createTemplateRegistry } from '../../src/client/instrument/registry.ts';
import { initialDetailState } from '../../src/client/detail-model.ts';
import type {
  InstrumentDetailController,
  InstrumentDetailCreateOptions,
  InstrumentDetailInstance,
  InstrumentDetailSnapshot,
} from '../../src/client/instrument/types.ts';

function snapshot(template = 'stock', visible = false): InstrumentDetailSnapshot {
  return {
    id: 'detail:1',
    target: { venue: 'binance', ticker: 'BTCUSDT' },
    symbols: [],
    template: { id: template, resolvedBy: 'default', status: 'ready' },
    tab: 'core:depth',
    tabs: [],
    visible,
    sections: initialDetailState(),
    version: 1,
  };
}

function fakeController(): InstrumentDetailController {
  let state = snapshot();
  return {
    id: state.id,
    getSnapshot: () => state,
    subscribe: () => () => undefined,
    setTarget: vi.fn((target: InstrumentDetailSnapshot['target']) => { state = { ...state, target }; }),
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
    setVisible: vi.fn((visible: boolean) => { state = { ...state, visible }; }),
    setEnvironmentVisible: vi.fn(),
    refresh: vi.fn(),
    focus: vi.fn(),
    attachChart: vi.fn(),
    getChartPort: () => undefined,
    dispose: vi.fn(),
  };
}

function setup(options: { readonly last?: { readonly venue?: string; readonly ticker: string }; readonly ensure?: boolean } = {}) {
  const persistence = createDetailPersistence({
    storage: (() => {
      const map = new Map<string, string>();
      if (options.last !== undefined) {
        map.set('dsh-invest:detail:last', JSON.stringify(options.last));
      }
      return { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => { map.set(key, value); } };
    })(),
  });
  const templates = createTemplateRegistry({ warn: () => { /* 静音 */ }, features: [] });
  const slots = createSlotRegistry({ warn: () => { /* 静音 */ }, features: [] });
  const instances: InstrumentDetailInstance[] = [];
  const createdOptions: InstrumentDetailCreateOptions[] = [];
  const createInstance = vi.fn((createOptions: InstrumentDetailCreateOptions) => {
    createdOptions.push(createOptions);
    const controller = fakeController();
    const instance: InstrumentDetailInstance = {
      id: `detail:${instances.length + 1}`,
      controller,
      View: () => createElement('div', { 'data-testid': 'global-view' }),
      mount: () => () => undefined,
      dispose: vi.fn(),
    };
    instances.push(instance);
    void createOptions;
    return instance;
  });
  const ensureSession = vi.fn(async () => options.ensure ?? true);
  const face = createInstrumentDetailFace({
    createInstance,
    templates,
    slots,
    persistence,
    ensureSession,
    warn: () => { /* 静音 */ },
  });
  return { face, createInstance, instances, createdOptions, ensureSession, persistence };
}

describe('createInstrumentDetailFace', () => {
  test('第一次 open 创建实例并显示；第二次复用', async () => {
    const { face, createInstance, instances } = setup();
    const result = await face.open({ venue: 'binance', ticker: 'BTCUSDT' });
    expect(result).toMatchObject({ ok: true, instanceId: 'detail:1' });
    expect(createInstance).toHaveBeenCalledTimes(1);
    expect(instances[0]?.controller.setTarget).toHaveBeenCalled();
    expect(instances[0]?.controller.setVisible).toHaveBeenCalledWith(true);
    expect(face.isOpen()).toBe(true);
    expect(face.focused()).toBe(instances[0]);
    expect(face.global()).toBe(instances[0]);
    await face.open({ venue: 'binance', ticker: 'ETHUSDT' });
    expect(instances[0]?.controller.setTarget).toHaveBeenLastCalledWith({ venue: 'binance', ticker: 'ETHUSDT' }, undefined);
    expect(createInstance).toHaveBeenCalledTimes(1);
  });

  test('页面键由 venue/ticker/market 派生', async () => {
    const { face, instances } = setup();
    await face.open({ venue: 'binance', ticker: 'BTCUSDT', market: 'spot' });
    expect(instances[0]?.controller.setTarget).toHaveBeenCalledWith({
      venue: 'binance', ticker: 'BTCUSDT', market: 'spot',
    }, undefined);
  });

  test('open({ tab }) 在 tab 已就绪时立即切换', async () => {
    const { face, instances } = setup();
    await face.open({ venue: 'binance', ticker: 'BTCUSDT', tab: 'core:profile' });
    expect(instances[0]?.controller.setTab).toHaveBeenCalledWith('core:profile');
  });

  test('open({}) 没有 last → bad-args；有 last → 恢复', async () => {
    const empty = setup();
    await expect(empty.face.open({})).resolves.toMatchObject({ ok: false, code: 'bad-args' });
    const withLast = setup({ last: { venue: 'binance', ticker: 'SOLUSDT' } });
    await expect(withLast.face.open({})).resolves.toMatchObject({ ok: true });
    expect(withLast.instances[0]?.controller.setTarget).toHaveBeenCalledWith({ venue: 'binance', ticker: 'SOLUSDT' }, undefined);
  });

  test('ensureSession 失败 → ui-not-ready，不创建实例', async () => {
    const { face, createInstance } = setup({ ensure: false });
    await expect(face.open({ venue: 'binance', ticker: 'BTCUSDT' }))
      .resolves.toMatchObject({ ok: false, code: 'ui-not-ready' });
    expect(createInstance).not.toHaveBeenCalled();
  });

  test('close 只隐藏，实例还在', async () => {
    const { face, instances } = setup();
    await face.open({ venue: 'binance', ticker: 'BTCUSDT' });
    face.close();
    expect(instances[0]?.controller.setVisible).toHaveBeenLastCalledWith(false);
    expect(face.global()).toBe(instances[0]);
  });

  test('factory 的 create 不抢焦点；用户交互才聚焦', () => {
    const { face, createdOptions } = setup();
    const instance = face.create({ target: { venue: 'binance', ticker: 'BTCUSDT' } });
    expect(face.focused()).toBeUndefined();
    createdOptions[0]?.onFocus?.();
    expect(face.focused()).toBe(instance);
  });
});
