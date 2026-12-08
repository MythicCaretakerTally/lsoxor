/**
 * 插件页板式里的开关：写回宿主 loader entry 的启停。
 *
 * 与宿主组件列表自己的开关是同一条 Remote（`pluginManager.setPluginEnabled`）；
 * Remote 不可用时开关不画，而不是画一个按下去没反应的控件。
 *
 * @module dsh-invest/client/row-toggle
 */

import { describeError } from '../shared/errors.ts';
import type { ClientCtx } from './types.ts';

/** 宿主写回的结果，只保留板式要区分的几种。 */
export interface RowToggleResult {
  readonly application: 'applied' | 'restart-required' | 'overridden' | 'failed' | 'cancelled';
  readonly message?: string;
}

/** 板式能观察、能调用的开关面。 */
export interface RowToggleSeat {
  subscribe(listener: () => void): () => void;
  /** Remote 此刻是否可用。 */
  getSnapshot(): boolean;
  set(packageName: string, enabled: boolean): Promise<RowToggleResult>;
}

interface PluginManagerFace {
  setPluginEnabled(id: string, enabled: boolean): Promise<unknown>;
}

/** 形状对不上就当没有插件管理面。 */
function faceOf(manager: unknown): PluginManagerFace | undefined {
  if (typeof manager !== 'object' || manager === null) return undefined;
  const set = (manager as { setPluginEnabled?: unknown }).setPluginEnabled;
  return typeof set === 'function' ? manager as PluginManagerFace : undefined;
}

/**
 * 造一个开关席位；`remote.pluginManager` 是晚到的，所以动态注入。
 *
 * 注入名必须是**点名的子服务**：`remote` 底下每一项都是独立服务，只注入 `remote`
 * 再读 `remote.pluginManager` 会被 Cordis 拒绝（cannot get property … without inject）。
 * @param ctx - 客户端 context。
 * @param warn - 诊断出口。
 * @returns 开关面。
 */
export function createRowToggleSeat(ctx: ClientCtx, warn: (message: string) => void): RowToggleSeat {
  let face: PluginManagerFace | undefined;
  const listeners = new Set<() => void>();
  const publish = (): void => {
    for (const listener of [...listeners]) listener();
  };
  if (typeof ctx.inject === 'function') {
    ctx.inject(['remote.pluginManager'], (injected) => {
      face = faceOf(injected.get('remote.pluginManager'));
      publish();
      return () => {
        face = undefined;
        publish();
      };
    });
  }
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot: () => face !== undefined,
    async set(packageName, enabled) {
      if (face === undefined) return { application: 'failed', message: 'plugin manager unavailable' };
      try {
        const raw = await face.setPluginEnabled(packageName, enabled);
        const envelope = raw as {
          ok?: boolean;
          value?: { application?: string; error?: { message?: string } };
          application?: string;
          error?: { message?: string };
        };
        if (envelope?.ok === false) {
          return { application: 'failed', message: envelope.error?.message ?? 'refused' };
        }
        const value = envelope?.value ?? envelope;
        const application = value?.application;
        if (application === 'applied' || application === 'restart-required'
          || application === 'overridden' || application === 'failed' || application === 'cancelled') {
          return { application, ...(value?.error?.message === undefined ? {} : { message: value.error.message }) };
        }
        return { application: 'applied' };
      } catch (error) {
        const message = describeError(error);
        warn(`切换 ${packageName} 失败:${message}`);
        return { application: 'failed', message };
      }
    },
  };
}
