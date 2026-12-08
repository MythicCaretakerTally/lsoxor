// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 场景 / 候选绑定注册表：版本门、白名单、先验顺序与去重。
 *
 * 绑定允许先于场景到达（插件加载顺序不定），所以“休眠”与“join”要单独验。
 *
 * @module tests/host/scenes/registry
 */

import { describe, expect, it } from 'vitest';
import { createSceneRegistry } from '../../../src/host/invest/scenes/registry.ts';
import type { SceneBinding, SceneDeclaration } from '../../../src/shared/invest/scene.ts';

/** 一个最小场景。 */
function scene(id: string, extra: Partial<SceneDeclaration> = {}): SceneDeclaration {
  return {
    id,
    version: 1,
    title: { zh: id, en: id },
    validate: () => true,
    ...extra,
  };
}

/** 一个绑定。 */
function binding(
  source: string,
  extra: Partial<SceneBinding> = {},
): SceneBinding {
  return { scene: 'market:global', sceneVersion: 1, source, ...extra };
}

describe('createSceneRegistry', () => {
  it('注册场景并读取', () => {
    const registry = createSceneRegistry();
    const dispose = registry.provideScene(scene('market:global'));
    expect(registry.scene('market:global')?.id).toBe('market:global');
    expect(registry.list().map((one) => one.id)).toEqual(['market:global']);
    dispose();
    expect(registry.scene('market:global')).toBeUndefined();
  });

  it('同 id 重复注册抛错', () => {
    const registry = createSceneRegistry();
    registry.provideScene(scene('market:global'));
    expect(() => registry.provideScene(scene('market:global'))).toThrow(/已经注册过/u);
  });

  it('绑定可以先于场景到达，之后才成为候选', () => {
    const registry = createSceneRegistry();
    registry.provideBinding(binding('sina:global'));
    expect(registry.candidatesOf('market:global')).toEqual([]);
    registry.provideScene(scene('market:global'));
    expect(registry.candidatesOf('market:global').map((one) => one.source)).toEqual(['sina:global']);
  });

  it('版本不同的绑定不是候选', () => {
    const registry = createSceneRegistry();
    registry.provideScene(scene('market:global', { version: 2 }));
    registry.provideBinding(binding('sina:global', { sceneVersion: 1 }));
    registry.provideBinding(binding('alt:global', { sceneVersion: 2 }));
    expect(registry.candidatesOf('market:global').map((one) => one.source)).toEqual(['alt:global']);
  });

  it('accept 收紧候选，空数组表示没有候选', () => {
    const registry = createSceneRegistry();
    registry.provideScene(scene('market:global', { accept: ['sina:global'] }));
    registry.provideBinding(binding('sina:global'));
    registry.provideBinding(binding('alt:global'));
    expect(registry.candidatesOf('market:global').map((one) => one.source)).toEqual(['sina:global']);

    registry.provideScene(scene('market:empty', { accept: [] }));
    registry.provideBinding(binding('sina:global', { scene: 'market:empty' }));
    expect(registry.candidatesOf('market:empty')).toEqual([]);
  });

  it('order 优先，其余按自荐顺序，同分按 source', () => {
    const registry = createSceneRegistry();
    registry.provideScene(scene('market:global', { order: ['gamma:x', 'alpha:x'] }));
    registry.provideBinding(binding('alpha:x'));
    registry.provideBinding(binding('beta:x'));
    registry.provideBinding(binding('gamma:x'));
    expect(registry.candidatesOf('market:global').map((one) => one.source))
      .toEqual(['gamma:x', 'alpha:x', 'beta:x']);
  });

  it('accept 里不存在的 source 被忽略并 warn', () => {
    const messages: string[] = [];
    const registry = createSceneRegistry({ warn: (message) => messages.push(message) });
    registry.provideScene(scene('market:global', { accept: ['nope:global'] }));
    registry.provideBinding(binding('sina:global'));
    expect(registry.candidatesOf('market:global')).toEqual([]);
    expect(messages.some((message) => message.includes('nope:global'))).toBe(true);
  });

  it('同 (scene, version, source) 重复绑定抛错', () => {
    const registry = createSceneRegistry();
    registry.provideBinding(binding('sina:global'));
    expect(() => registry.provideBinding(binding('sina:global'))).toThrow(/已经注册过/u);
  });

  it('撤销只删自己那一条', () => {
    const registry = createSceneRegistry();
    registry.provideScene(scene('market:global'));
    const first = registry.provideBinding(binding('sina:global'));
    registry.provideBinding(binding('alt:global'));
    first();
    expect(registry.candidatesOf('market:global').map((one) => one.source)).toEqual(['alt:global']);
  });

  it('subscribe 在场景与绑定变化时都通知', () => {
    const registry = createSceneRegistry();
    let calls = 0;
    registry.subscribe(() => { calls += 1; });
    registry.provideScene(scene('market:global'));
    registry.provideBinding(binding('sina:global'));
    expect(calls).toBe(2);
  });

  it('拒绝坏声明', () => {
    const registry = createSceneRegistry();
    expect(() => registry.provideScene(scene('market') as SceneDeclaration)).toThrow(/id/u);
    expect(() => registry.provideScene(scene('market:global', { version: 0 }))).toThrow(/version/u);
    expect(() => registry.provideScene(scene('market:global', { budgetMs: -1 }))).toThrow(/budgetMs/u);
    expect(() => registry.provideBinding(binding('sina') as SceneBinding)).toThrow(/source/u);
    expect(() => registry.provideBinding(
      binding('sina:global', { adapt: 'nope' as unknown as SceneBinding['adapt'] }),
    )).toThrow(/adapt/u);
  });
});
