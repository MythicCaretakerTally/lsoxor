// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器半的宿主类型最小重述。
 *
 * 每个面在使用点都要再证一次形状(见 `services.ts`);证不过就当没有这个能力,
 * 页面退化为可读的失败说明,而不是整页抛错。
 *
 * @module dsh-invest-ai/client/types
 */

import type { PageRenderProps } from 'dsh-invest/client/service';

/** 席位系统的最小形状。 */
export interface SlotsLike {
  inject(name: string, fn: () => (() => void) | void): () => void;
  register(spec: Record<string, unknown>, component: unknown): () => void;
  entries?(name: string): unknown;
  subscribe?(name: string, listener: () => void): () => void;
}

/** 语言快照。 */
export interface LocaleSnapshot {
  active?: string;
  locale?: string;
  revision?: number;
}

/** 语言服务面。 */
export interface LocaleFace {
  register(namespace: string, dicts: Record<string, Record<string, string>>): () => void;
  bind(namespace: string): (key: string, params?: Record<string, string | number>) => string;
  getSnapshot(): LocaleSnapshot;
  subscribe(listener: () => void): () => void;
}

/** `ctx.invest.pages` 的最小面。 */
export interface PagesFace {
  registration?(kind: string): unknown;
  register<P>(reg: {
    kind: string;
    title?: (params: P, env: { t: (key: string) => string; locale?: string; sessionId?: string; workspace?: string }) => string;
    component: (props: PageRenderProps<P>) => unknown;
    actions?: (params: P, env: { t: (key: string) => string }) => unknown;
  }): () => void;
  open<P>(args: { kind: string; params: P; title?: string; sharedId?: string }): string;
}

/** 浏览器插件 context 的最小切面。 */
export interface ClientCtx {
  effect(fn: () => (() => void) | void, label?: string): void;
  get?(name: string): unknown;
  provide?(name: string, value: unknown): void;
  inject?(
    deps: readonly string[],
    fn: (injected: { get(name: string): unknown }) => (() => void) | void,
  ): { dispose?: () => void } | void;
  slots?: SlotsLike;
  locale?: LocaleFace;
  logger?: unknown;
}

/** 页面 props 的再导出。 */
export type TokenPlanPageProps<P = unknown> = PageRenderProps<P>;
