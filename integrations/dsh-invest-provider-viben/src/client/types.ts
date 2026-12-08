/**
 * 浏览器半的宿主类型最小重述:登录协议与 tab 条目形状来自 `dsh-invest-home`,
 * 席位/语言面在这里再声明一次(不 value-import 任何宿主包)。
 *
 * @module dsh-invest-provider-viben/client/types
 */

import type { LocaleFace, SlotsLike } from 'dsh-invest-home/client/service';

export type { LocaleFace, SlotsLike };

/** 浏览器插件 context 的最小切面。 */
export interface ClientCtx {
  effect(fn: () => (() => void) | void, label?: string): void;
  get?(name: string): unknown;
  inject?(
    deps: readonly string[],
    fn: (injected: { get(name: string): unknown }) => (() => void) | void,
  ): { dispose?: () => void } | void;
  slots?: SlotsLike;
  locale?: LocaleFace;
}
