/**
 * 席位账本投影:同 id 取 priority 最小、order 稳定排序、描述符挂在组件上。
 */

import { describe, expect, it } from 'vitest';
import type { CanvasCardTypeComponent } from '../../src/client/card-contract.ts';
import { entrySeated, readAgentRenderers, readCardTypes } from '../../src/client/slots.ts';

function typeComponent(id: string, order = 0, priority = 0): CanvasCardTypeComponent {
  return Object.assign(() => null, {
    cardType: { label: { zh: id, en: id }, order, priority },
  }) as unknown as CanvasCardTypeComponent;
}

function entry(id: string, component: unknown, extra: Record<string, unknown> = {}) {
  return { options: { id, ...extra }, component };
}

describe('卡片类型账本', () => {
  it('同一个 id:priority 最小者生效,平手先注册', () => {
    const weak = typeComponent('x', 0, 5);
    const strong = typeComponent('x', 0, -1);
    const types = readCardTypes([entry('x', weak), entry('x', strong)]);
    expect(types).toHaveLength(1);
    expect(types[0]?.component).toBe(strong);
    expect(types[0]?.priority).toBe(-1);
  });

  it('按 order 升序;order 相同保留注册顺序', () => {
    const types = readCardTypes([
      entry('b', typeComponent('b', 20)),
      entry('a', typeComponent('a', 10)),
      entry('c', typeComponent('c', 10)),
    ]);
    expect(types.map((one) => one.id)).toEqual(['a', 'c', 'b']);
  });

  it('没有描述符的组件用 id 当名字,不是错误', () => {
    const types = readCardTypes([entry('plain', () => null)]);
    expect(types[0]?.descriptor.label).toEqual({ zh: 'plain', en: 'plain' });
  });

  it('entrySeated 同时认 options.id 与 options.key', () => {
    const entries = [{ options: { key: 'legacy' }, component: () => null }];
    expect(entrySeated({ entries: () => entries }, 'any', 'legacy')).toBe(true);
    expect(entrySeated({ entries: () => entries }, 'any', 'other')).toBe(false);
    expect(entrySeated(undefined, 'any', 'x')).toBe(false);
  });
});

describe('agent 渲染器账本', () => {
  it('描述符与 priority 一起投影,priority 小的先', () => {
    const slow = Object.assign(() => null, { agentCard: { label: { zh: '慢', en: 'Slow' }, priority: 5 } });
    const fast = Object.assign(() => null, { agentCard: { label: { zh: '快', en: 'Fast' }, priority: -1 } });
    const renderers = readAgentRenderers([
      entry('slow', slow),
      entry('fast', fast),
    ]);
    expect(renderers.map((one) => one.id)).toEqual(['fast', 'slow']);
    expect(renderers[0]?.descriptor.label.zh).toBe('快');
  });
});
