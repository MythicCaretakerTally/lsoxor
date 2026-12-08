// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 标的详情的模板表与插槽表：注册纪律、排序、快照稳定。
 *
 * 这里不渲染 React；View 的 chain/list 选择在 `instrument-instance.spec.tsx`。
 */

import { describe, expect, test } from 'vitest';
import {
  contributionMatchesTemplate,
  type InstrumentDetailTarget,
  type InstrumentDetailTemplate,
} from '../../src/client/instrument/types.ts';
import { createSlotRegistry, createTemplateRegistry } from '../../src/client/instrument/registry.ts';

const FEATURES = ['instrumentDetailSlots'];

function slotRegistry(features: readonly string[] = FEATURES) {
  return createSlotRegistry({ warn: () => { /* 静音 */ }, features });
}

function template(id: string, patch: Partial<InstrumentDetailTemplate> = {}): InstrumentDetailTemplate {
  return {
    id,
    title: id,
    defaults: { tabs: [] },
    render: () => null,
    ...patch,
  };
}

function tab(id: string, patch: Partial<Parameters<ReturnType<typeof slotRegistry>['registerTab']>[0]> = {}) {
  return {
    id,
    title: id,
    render: () => null,
    ...patch,
  } as Parameters<ReturnType<typeof slotRegistry>['registerTab']>[0];
}

describe('createSlotRegistry', () => {
  test('注册 tab 后快照里有它；disposer 幂等', () => {
    const slots = slotRegistry();
    const dispose = slots.registerTab(tab('demo:pe'));
    expect(slots.snapshot().tabs.map((one) => one.id)).toEqual(['demo:pe']);
    dispose();
    dispose();
    expect(slots.snapshot().tabs).toEqual([]);
  });

  test('同 id 第二次注册抛错；没有命名空间的 id 也抛', () => {
    const slots = slotRegistry();
    slots.registerTab(tab('demo:pe'));
    expect(() => slots.registerTab(tab('demo:pe'))).toThrow('已经注册过了');
    expect(() => slots.registerTab(tab('pe'))).toThrow('没有命名空间');
  });

  test('disposer 做身份检查：A 的清理不删 B 的同 id 条目', () => {
    const slots = slotRegistry();
    const disposeA = slots.registerTab(tab('demo:pe'));
    disposeA();
    const b = tab('demo:pe');
    slots.registerTab(b);
    disposeA();
    expect(slots.snapshot().tabs[0]).toBe(b);
  });

  test('requires 不满足时注册被拒', () => {
    const slots = slotRegistry();
    expect(() => slots.registerTab(tab('demo:pe', { requires: ['nope'] }))).toThrow('unsupported feature');
  });

  test('core 标记与 core: 前缀必须一致', () => {
    const slots = slotRegistry();
    expect(() => slots.registerTab(tab('core:depth'))).toThrow('core 标记');
    expect(() => slots.registerTab(tab('demo:depth', { core: true }))).toThrow('core 标记');
    expect(() => slots.registerTab(tab('core:depth', { core: true }))).not.toThrow();
    expect(slots.snapshot().tabs[0]?.core).toBe(true);
  });

  test('list 按 order 升序，平手保持注册顺序', () => {
    const slots = slotRegistry();
    slots.registerTab(tab('demo:b', { order: 20 }));
    slots.registerTab(tab('demo:a', { order: 10 }));
    slots.registerTab(tab('demo:c', { order: 20 }));
    expect(slots.snapshot().tabs.map((one) => one.id)).toEqual(['demo:a', 'demo:b', 'demo:c']);
  });

  test('chain 按 priority 降序', () => {
    const slots = slotRegistry();
    slots.registerHeader({ id: 'demo:low', priority: 0, render: () => null });
    slots.registerHeader({ id: 'demo:high', priority: 10, render: () => null });
    expect(slots.snapshot().headers.map((one) => one.id)).toEqual(['demo:high', 'demo:low']);
  });

  test('tab filter 能被快照读到', () => {
    const slots = slotRegistry();
    const filter = { id: 'demo:hide', hide: () => true };
    slots.registerTabFilter(filter);
    expect(slots.snapshot().filters[0]).toBe(filter);
  });

  test('snapshot 在两次变更之间返回同一个对象', () => {
    const slots = slotRegistry();
    slots.registerTab(tab('demo:pe'));
    const before = slots.snapshot();
    expect(slots.snapshot()).toBe(before);
    slots.registerTab(tab('demo:other'));
    expect(slots.snapshot()).not.toBe(before);
  });

  test('templates 过滤是纯函数', () => {
    const onlyIndex = tab('demo:index-only', { templates: ['index'] });
    expect(contributionMatchesTemplate(onlyIndex, 'index')).toBe(true);
    expect(contributionMatchesTemplate(onlyIndex, 'stock')).toBe(false);
    expect(contributionMatchesTemplate(tab('demo:all'), 'stock')).toBe(true);
  });
});

describe('createTemplateRegistry', () => {
  const target: InstrumentDetailTarget = { venue: 'binance', ticker: 'BTCUSDT' };

  test('显式模板优先；未注册时落到 default', async () => {
    const templates = createTemplateRegistry({ warn: () => { /* 静音 */ }, features: FEATURES });
    templates.register(template('default'));
    templates.register(template('stock'));
    await expect(templates.resolve(target, 'stock')).resolves.toEqual({ id: 'stock', resolvedBy: 'explicit' });
    await expect(templates.resolve(target, 'nope')).resolves.toEqual({ id: 'default', resolvedBy: 'default' });
  });

  test('模板 id 校验与重复注册', () => {
    const templates = createTemplateRegistry({ warn: () => { /* 静音 */ }, features: FEATURES });
    expect(() => templates.register(template('bad id'))).toThrow('不是合法模板 id');
    templates.register(template('stock'));
    expect(() => templates.register(template('stock'))).toThrow('已经注册过了');
  });

  test('模板 requires 不满足时注册被拒', () => {
    const templates = createTemplateRegistry({ warn: () => { /* 静音 */ }, features: FEATURES });
    expect(() => templates.register(template('stock', { requires: ['nope'] }))).toThrow('unsupported feature');
  });
});
