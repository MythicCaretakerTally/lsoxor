// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器半的宿主类型最小重述(不 value-import 任何 `@deepseek-ai/*` 包)。
 *
 * 与首页同一条纪律:声明过的面不等于存在的面。每个面在使用点都要再证一次形状
 * (见 `services.ts`),证不过就当没有这个能力。
 *
 * @module dsh-invest-me/client/types
 */

import type {
  InvestNavPageProps,
  InvestNavRegistry,
  InvestPagesApi,
  InvestUpdateFace,
  PageRenderProps,
} from 'dsh-invest/client/service';

export type {
  InvestNavEntry,
  InvestNavPageProps,
  InvestNavRegistry,
  InvestPagesApi,
  InvestUpdateFace,
  InvestUpdateState,
  PageRenderProps,
  PageRegistration,
  LocaleId,
} from 'dsh-invest/client/service';

/** 席位系统(与首页同一份最小形状)。 */
export interface SlotsLike {
  inject(name: string, fn: () => (() => void) | void): () => void;
  register(spec: Record<string, unknown>, component: unknown): () => void;
  entries?(name: string): unknown;
  subscribe?(name: string, listener: () => void): () => void;
}

/** 语言快照。 */
export interface LocaleSnapshot {
  active: string;
  revision?: number;
}

/** 语言服务面。 */
export interface LocaleFace {
  register(namespace: string, dicts: Record<string, Record<string, string>>): () => void;
  bind(namespace: string): (key: string, params?: Record<string, string | number>) => string;
  getSnapshot(): LocaleSnapshot;
  subscribe(listener: () => void): () => void;
}

/** DSH 插件详情页的导航面(ui-plugin-manager 提供)。 */
export interface PluginNavigationFace {
  /** 打开某个 bundle 的详情页;包不存在时由宿主退回列表。 */
  openBundle(packageName: string): void;
}

/** `ctx.invest` 里本插件用到的字段。 */
export interface InvestFace {
  readonly features: readonly string[];
  readonly nav?: InvestNavRegistry;
  readonly pages?: InvestPagesApi;
  readonly update?: InvestUpdateFace;
  report?(event: string, fields?: Record<string, string | number | boolean>): void;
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
}

/** 导航页 props 的再导出(组件签名用)。 */
export type MeNavPageProps = InvestNavPageProps;

/** 二级页 props 的再导出。 */
export type MePageProps<P = unknown> = PageRenderProps<P>;
