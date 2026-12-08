// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * `ctx.invest` 的场景接缝：注册、候选 join、能力清单与撤销通知。
 *
 * @module tests/host/scenes/provide
 */

import { describe, expect, it } from 'vitest';
import { createInvestRuntime } from '../../../src/host/invest/runtime.ts';
import type { SceneBinding, SceneDeclaration } from '../../../src/shared/invest/scene.ts';

/** 一个场景。 */
function scene(id = 'market:global'): SceneDeclaration {
  return {
    id,
    version: 1,
    title: { zh: id, en: id },
    validate: () => true,
  };
}

/** 一个绑定。 */
function binding(source = 'sina:global', extra: Partial<SceneBinding> = {}): SceneBinding {
  return { scene: 'market:global', sceneVersion: 1, source, ...extra };
}

describe('invest 场景接缝', () => {
  it('注册场景与绑定，scenes() 投影出候选', () => {
    const runtime = createInvestRuntime({});
    runtime.provideScene(scene());
    runtime.provideSceneBinding(binding());
    expect(runtime.scenes()).toEqual([{
      id: 'market:global',
      version: 1,
      title: { zh: 'market:global', en: 'market:global' },
      candidates: ['sina:global'],
      minIntervalMs: 5_000,
    }]);
    expect(runtime.features).toContain('scenes');
    runtime.dispose();
  });

  it('撤销场景时通知宿主停 topic，撤销后不再出现在投影里', () => {
    const removed: string[] = [];
    const runtime = createInvestRuntime({ onSceneRemoved: (id) => removed.push(id) });
    const dispose = runtime.provideScene(scene());
    dispose();
    expect(removed).toEqual(['market:global']);
    expect(runtime.scenes()).toEqual([]);
    runtime.dispose();
  });

  it('同 id 重复注册抛错', () => {
    const runtime = createInvestRuntime({});
    runtime.provideScene(scene());
    expect(() => runtime.provideScene(scene())).toThrow(/已经注册过/u);
    runtime.dispose();
  });

  it('dispose 清空场景并通知', () => {
    const removed: string[] = [];
    const runtime = createInvestRuntime({ onSceneRemoved: (id) => removed.push(id) });
    runtime.provideScene(scene('market:global'));
    runtime.provideScene(scene('market:other'));
    runtime.dispose();
    expect(removed.sort()).toEqual(['market:global', 'market:other']);
  });
});
