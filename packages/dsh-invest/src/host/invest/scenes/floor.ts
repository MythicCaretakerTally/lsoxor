// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 场景的轮询地板：场景声明下限与全部候选 provider 下限的最大值。
 *
 * 单独成文件是因为两处要用同一份公式：`sceneRuntime.floorMs()`（真正调度）与
 * `runtime.scenes()`（给首页这类消费方的投影）。各写一份迟早会一个 5s、一个 30s。
 *
 * @module dsh-invest/host/invest/scenes/floor
 */

import {
  DEFAULT_SCENE_MIN_INTERVAL_MS,
  type SceneDeclaration,
} from '../../../shared/invest/scene.ts';
import type { DatasetProvider } from '../../../shared/invest/dataset.ts';
import { datasetMinIntervalMs } from '../datasets/registry.ts';

/** 只有地板计算需要的 provider 面。 */
type ProviderFloor = Pick<DatasetProvider, 'control' | 'minIntervalMs' | 'minIntervalOf'>;

/**
 * 算一个场景的轮询下限。
 * @param declaration - 场景声明；没有声明时只用默认地板。
 * @param candidates - 该场景当前版本的候选。
 * @param providerOf - 按候选 source 取 provider；撤下了的候选按没有处理。
 * @returns 毫秒，至少 1000。
 */
export function sceneFloorMs(
  declaration: Pick<SceneDeclaration, 'minIntervalMs'> | undefined,
  candidates: readonly { readonly source: string }[],
  providerOf: (source: string) => ProviderFloor | undefined,
): number {
  let floor = Math.max(1_000, declaration?.minIntervalMs ?? DEFAULT_SCENE_MIN_INTERVAL_MS);
  for (const candidate of candidates) {
    const provider = providerOf(candidate.source);
    if (provider !== undefined) floor = Math.max(floor, datasetMinIntervalMs(provider));
  }
  return floor;
}
