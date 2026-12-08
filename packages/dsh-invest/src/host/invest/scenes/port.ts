// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 场景读端口：hub 与场景 runtime 之间唯一的缝。
 *
 * hub 只认识这三件事（是不是场景、轮询下限、读一份），选择/探测/回退/记账全在
 * runtime 里。这样 hub 的 topic/宽限/扇出逻辑与“选谁”彻底分开，两边可以各自
 * 单测。
 *
 * @module dsh-invest/host/invest/scenes/port
 */

import type { DatasetReadResult } from '../datasets/read.ts';

/** 一次场景读取的上下文。 */
export interface SceneReadOptions {
  /** 按工作区取排除项；缺省 = 全局。 */
  readonly workspace?: string;
  /** 退订/卸载时 abort。 */
  readonly signal?: AbortSignal;
  /** 这个订阅的 topic 键；粘滞状态挂在它上面。 */
  readonly topic: string;
  /** 用户刷新：绕过候选的正/负缓存。 */
  readonly force?: boolean;
}

/** 场景读端口。 */
export interface SceneReadPort {
  /** 这个 id 现在是不是已注册的场景。 */
  has(sceneId: string): boolean;
  /** 场景声明的载荷版本；没注册时 undefined（快照按同一版回放）。 */
  version?(sceneId: string): number | undefined;
  /** 场景的轮询下限（毫秒）。 */
  floorMs(sceneId: string): number;
  /** 读一次；失败是返回值，永不 reject。 */
  read(sceneId: string, params: unknown, options: SceneReadOptions): Promise<DatasetReadResult>;
  /**
   * 这组参数下是否至少有一个候选可用（凭据 + 覆盖范围）。
   *
   * 只查配置/覆盖，不打上游；没有候选时 undefined（交给 read 回 not-covered）。
   */
  configured?(
    sceneId: string,
    params: unknown,
    workspace?: string,
  ): Promise<boolean | undefined>;
}
