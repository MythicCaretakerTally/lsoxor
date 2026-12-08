// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 场景与候选绑定的注册表。
 *
 * 两张表、两条纪律：
 *
 * 1. **场景按 id 去重**：同 id 第二次注册直接抛，不静默覆盖。两个应用都以为
 *    自己声明了 `market:global` 时，选择器的 join 会变成猜的。
 * 2. **绑定按 `(scene, version, source)` 去重，且允许先于场景到达**。插件加载
 *    顺序不定；绑定在场景出现前只是休眠，`candidatesOf` 找不到场景就返回空。
 *
 * 候选关系是**自荐 ∩ 应用白名单**：应用只能收紧，不能凭空增加一个没自荐的源。
 * 排序 = 应用先验 → 自荐顺序 → source id，保证同一份注册状态给出同一个候选序。
 *
 * @module dsh-invest/host/invest/scenes/registry
 */

import {
  isSceneId,
  type SceneBinding,
  type SceneDeclaration,
} from '../../../shared/invest/scene.ts';
import { isDatasetId } from '../../../shared/invest/dataset.ts';

/** 注册表构造参数。 */
export interface SceneRegistryOptions {
  /** 诊断出口。**不写 console**。 */
  readonly warn?: (message: string) => void;
}

/** 一个已解析的候选。 */
export interface SceneCandidate {
  /** 候选身份（dataset id）。 */
  readonly source: string;
  /** 先验顺序（0 最小）。 */
  readonly order: number;
  /** 原始绑定，诊断用。 */
  readonly binding: SceneBinding;
}

/** 场景注册表。 */
export interface SceneRegistry {
  /** 注册场景；同 id 重复注册抛错。 */
  provideScene(declaration: SceneDeclaration): () => void;
  /** 注册绑定；同 `(scene, version, source)` 重复注册抛错。 */
  provideBinding(binding: SceneBinding): () => void;
  /** 当前场景声明。 */
  scene(id: string): SceneDeclaration | undefined;
  /** 当前版本的候选，已按先验顺序排好。 */
  candidatesOf(sceneId: string): readonly SceneCandidate[];
  /** 全部场景（注册顺序）。 */
  list(): readonly SceneDeclaration[];
  /** 订阅场景或绑定的变化。 */
  subscribe(listener: () => void): () => void;
  /** 清空并通知一次；之后的 disposer 都是无害的。 */
  dispose(): void;
}

/**
 * 造一个场景注册表。
 * @param options - 诊断出口。
 * @returns 注册表。
 */
export function createSceneRegistry(options: SceneRegistryOptions = {}): SceneRegistry {
  const warn = options.warn ?? ((): void => {});
  const scenes = new Map<string, SceneDeclaration>();
  /** 键是 `(scene, version, source)`；值保留原始绑定。 */
  const bindings = new Map<string, SceneBinding>();
  const listeners = new Set<() => void>();
  /** accept 里的未知 source 只 warn 一次，避免每 5s 轮询刷屏。 */
  const warnedAccept = new Set<string>();

  const notify = (): void => {
    // 与 shared/registry 同一条纪律：先复制，再逐个隔离。
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        warn(`scene: 订阅者抛错,已隔离(${messageOf(error)})`);
      }
    }
  };

  return {
    provideScene(declaration) {
      checkScene(declaration);
      if (scenes.has(declaration.id)) {
        throw new Error(`scene: id '${declaration.id}' 已经注册过了`);
      }
      scenes.set(declaration.id, declaration);
      notify();
      return () => {
        if (scenes.get(declaration.id) !== declaration) return;
        scenes.delete(declaration.id);
        notify();
      };
    },

    provideBinding(binding) {
      checkBinding(binding);
      const id = bindingKey(binding);
      if (bindings.has(id)) {
        throw new Error(`scene binding: '${id}' 已经注册过了`);
      }
      bindings.set(id, binding);
      notify();
      return () => {
        if (bindings.get(id) !== binding) return;
        bindings.delete(id);
        notify();
      };
    },

    scene: (id) => scenes.get(id),

    candidatesOf(sceneId) {
      const declaration = scenes.get(sceneId);
      if (declaration === undefined) return [];
      const registered = [...bindings.values()].filter(
        (binding) => binding.scene === sceneId && binding.sceneVersion === declaration.version,
      );
      const accept = declaration.accept;
      let candidates = registered;
      if (accept !== undefined) {
        const allowed = new Set(accept);
        for (const source of accept) {
          if (registered.some((binding) => binding.source === source)) continue;
          const key = `${sceneId}\u0000${source}`;
          if (warnedAccept.has(key)) continue;
          warnedAccept.add(key);
          warn(`scene '${sceneId}' 的 accept 含未自荐的 source '${source}',已忽略`);
        }
        candidates = registered.filter((binding) => allowed.has(binding.source));
      }
      const orderIndex = new Map<string, number>();
      for (const [index, source] of (declaration.order ?? []).entries()) {
        if (!orderIndex.has(source)) orderIndex.set(source, index);
      }
      return candidates
        .map((binding, registrationIndex) => ({
          binding,
          registrationIndex,
          rank: orderIndex.get(binding.source) ?? Number.POSITIVE_INFINITY,
        }))
        .sort((left, right) => {
          if (left.rank !== right.rank) return left.rank - right.rank;
          if (left.registrationIndex !== right.registrationIndex) {
            return left.registrationIndex - right.registrationIndex;
          }
          return left.binding.source.localeCompare(right.binding.source);
        })
        .map((entry, order) => ({
          source: entry.binding.source,
          order,
          binding: entry.binding,
        }));
    },

    list: () => [...scenes.values()],

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    dispose() {
      if (scenes.size === 0 && bindings.size === 0) return;
      scenes.clear();
      bindings.clear();
      notify();
    },
  };
}

/** 绑定的唯一键。 */
function bindingKey(binding: SceneBinding): string {
  return [binding.scene, String(binding.sceneVersion), binding.source].join('\u0000');
}

/** 校验场景声明；坏声明在注册期就抛，别等到选择时才发现。 */
function checkScene(declaration: SceneDeclaration): void {
  if (!isSceneId(declaration.id)) {
    throw new Error(`scene: id '${String(declaration.id)}' 不是 <app>:<local> 形状`);
  }
  if (!Number.isInteger(declaration.version) || declaration.version <= 0) {
    throw new Error(`scene '${declaration.id}': version 必须是正整数`);
  }
  if (typeof declaration.validate !== 'function') {
    throw new Error(`scene '${declaration.id}': validate 必须是函数`);
  }
  if (declaration.budgetMs !== undefined
    && (!Number.isFinite(declaration.budgetMs) || declaration.budgetMs <= 0)) {
    throw new Error(`scene '${declaration.id}': budgetMs 必须是正数`);
  }
  if (declaration.minIntervalMs !== undefined
    && (!Number.isFinite(declaration.minIntervalMs) || declaration.minIntervalMs < 0)) {
    throw new Error(`scene '${declaration.id}': minIntervalMs 必须是非负数`);
  }
  for (const [name, list] of [['accept', declaration.accept], ['order', declaration.order]] as const) {
    if (list === undefined) continue;
    if (!Array.isArray(list) || list.some((source) => !isDatasetId(source))) {
      throw new Error(`scene '${declaration.id}': ${name} 必须是合法 source 的数组`);
    }
  }
}

/** 校验绑定。 */
function checkBinding(binding: SceneBinding): void {
  if (!isSceneId(binding.scene)) {
    throw new Error(`scene binding: scene '${String(binding.scene)}' 不是 <app>:<local> 形状`);
  }
  if (!Number.isInteger(binding.sceneVersion) || binding.sceneVersion <= 0) {
    throw new Error(`scene binding '${binding.scene}': sceneVersion 必须是正整数`);
  }
  if (!isDatasetId(binding.source)) {
    throw new Error(`scene binding '${binding.scene}': source '${String(binding.source)}' 不是合法 id`);
  }
  if (binding.available !== undefined && typeof binding.available !== 'function') {
    throw new Error(`scene binding '${binding.scene}': available 必须是函数`);
  }
  if (binding.adapt !== undefined && typeof binding.adapt !== 'function') {
    throw new Error(`scene binding '${binding.scene}': adapt 必须是函数`);
  }
}

/** 异常折成一句话（不 import 共享 logger，注册表只接 warn）。 */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
