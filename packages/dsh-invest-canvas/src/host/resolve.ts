// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 订阅解析:卡片的 `id + scene + params` → 实际要订阅的 dataset。
 *
 * 与首页 `host/catalog.ts` 的 `resolveOf` 同一条语义(场景在册且有候选时优先),
 * 但这里**只解析一张卡的一次订阅**,不依赖卡片目录 —— 画布上的卡片是自由创建的,
 * 没有 seed/注册表。
 *
 * 浏览器半拿不到 `ctx.invest.scenes()`(那是宿主服务),所以解析发生在宿主,经
 * `POST /dsh-invest-canvas/resolve` 交给页面。
 *
 * @module dsh-invest-canvas/host/resolve
 */

import type { DatasetInfo, SceneInfo } from 'dsh-invest';
import type { CanvasSubscription } from '../shared/canvas.ts';

/** 解析结果。 */
export interface ResolvedSubscription {
  /** 实际订阅的 dataset 或场景 id。 */
  readonly id: string;
  readonly params?: Readonly<Record<string, unknown>>;
  readonly via: 'scene' | 'dataset';
}

/**
 * 解析一份订阅。
 * @param subscription - 卡片声明的订阅。
 * @param datasets - 核心此刻在册的 dataset。
 * @param scenes - 核心此刻在册的场景。
 * @returns 实际订阅身份;场景没有候选、dataset 也不在册时 undefined(= 不可用)。
 */
export function resolveSubscription(
  subscription: CanvasSubscription,
  datasets: readonly DatasetInfo[],
  scenes: readonly SceneInfo[],
): ResolvedSubscription | undefined {
  const scene = subscription.scene === undefined
    ? undefined
    : scenes.find((one) => one.id === subscription.scene);
  const sceneParams = subscription.sceneParams ?? subscription.params;
  if (scene !== undefined && scene.candidates.length > 0) {
    return {
      id: scene.id,
      ...(sceneParams === undefined ? {} : { params: sceneParams }),
      via: 'scene',
    };
  }
  if (datasets.some((one) => one.id === subscription.id)) {
    return {
      id: subscription.id,
      ...(subscription.params === undefined ? {} : { params: subscription.params }),
      via: 'dataset',
    };
  }
  return undefined;
}
