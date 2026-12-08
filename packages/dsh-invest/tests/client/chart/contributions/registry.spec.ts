import { describe, expect, it } from 'vitest';
import { createContributionRegistry } from '../../../../src/client/chart/contributions/registry.ts';

describe('图表贡献注册表', () => {
  it('同 kind 同 id 第二次注册抛错', () => {
    const registry = createContributionRegistry(() => {});
    registry.panel({ id: 'p:x', title: 'X', icon: 'i', mount: () => {} });
    expect(() => registry.panel({ id: 'p:x', title: 'Y', icon: 'i', mount: () => {} }))
      .toThrow(/已经注册/);
  });

  it('不同 kind 的同 id 不冲突', () => {
    const registry = createContributionRegistry(() => {});
    registry.panel({ id: 'p:x', title: 'X', icon: 'i', mount: () => {} });
    expect(() => registry.action({ id: 'p:x', target: 'topbar', label: 'X', run: () => {} }))
      .not.toThrow();
  });

  it('没有命名空间的 id 被拒，并指出形状', () => {
    const registry = createContributionRegistry(() => {});
    expect(() => registry.icon({ id: 'x', svg: '<svg/>' })).toThrow(/<plugin>:<local>/);
  });

  it('过期的 disposer 不删后来注册的同 id 项', () => {
    const registry = createContributionRegistry(() => {});
    const offFirst = registry.icon({ id: 'p:i', svg: '<svg>1</svg>' });
    offFirst();
    registry.icon({ id: 'p:i', svg: '<svg>2</svg>' });
    offFirst();
    expect(registry.list('icon')).toHaveLength(1);
  });

  it('订阅者抛错被隔离，另一个订阅者仍然收到', () => {
    const warnings: string[] = [];
    const registry = createContributionRegistry((message) => warnings.push(message));
    let second = 0;
    registry.subscribe(() => { throw new Error('boom'); });
    registry.subscribe(() => { second += 1; });
    registry.icon({ id: 'p:i', svg: '<svg/>' });
    expect(second).toBe(1);
    expect(warnings.some((line) => line.includes('订阅者'))).toBe(true);
  });
});
