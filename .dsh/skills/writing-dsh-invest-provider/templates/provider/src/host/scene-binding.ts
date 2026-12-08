// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 场景自荐的样例：给**应用插件声明的槽位**当候选。
 *
 * 接线：`ctx.inject(['invest'], (injected) => { … bindGlobalScene(seam, …) … })`，
 * 返回值交给 `ctx.effect`。
 *
 * 三个要点：`sceneVersion` 从 `ctx.invest.scenes()` 读回，不抄常量；`source` 必须是
 * 已注册的 dataset id；「这组参数不归我 / Key 没配」用中性码，不要用 `upstream-error`。
 */
import type { SceneBinding, SceneInfo } from 'dsh-invest';

/** 本文件用到的最小切面；真实包用 `InvestHostCtx`。 */
interface SceneSeam {
  scenes?(): readonly SceneInfo[];
  provideSceneBinding(binding: SceneBinding): (() => void) | void;
}

/**
 * 把我的 dataset 自荐给一个场景。
 * @param seam - `ctx.invest` 上与本文件有关的两面。
 * @param sceneId - 应用声明的场景 id（以行情页的 `market:global` 为例）。
 * @param source - 我的 dataset id。
 * @param plugin - 包名，只用于诊断。
 * @param available - 凭据配没配；每次读之前现问，别在这里发上游请求。
 * @returns 撤销函数；场景不存在或宿主太旧时是空函数。
 */
export function bindScene(
  seam: SceneSeam,
  sceneId: string,
  source: string,
  plugin: string,
  available?: () => boolean,
): () => void {
  const scene = seam.scenes?.().find((one) => one.id === sceneId);
  // 应用没装 / 没声明这个槽位：静默缺席，不是错误。
  if (scene === undefined) return () => undefined;

  const binding: SceneBinding = {
    scene: scene.id,
    sceneVersion: scene.version,
    source,
    plugin,
    ...(available === undefined ? {} : { available }),
  };
  const dispose = seam.provideSceneBinding(binding);
  return typeof dispose === 'function' ? dispose : () => undefined;
}
