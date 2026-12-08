// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器半的宿主类型最小重述:不 value-import 任何 `@deepseek-ai/*` 或核心包,
 * 只声明真的用到的面(与各宿主包的公开契约一致),并在 `services.ts` 的使用点再证一次。
 *
 * @module dsh-invest-canvas/client/types
 */

import type { CanvasOpenTarget, Translate } from './card-contract.ts';

/** 语言面。 */
export interface LocaleFace {
  register(namespace: string, dictionaries: { zh: Record<string, string>; en: Record<string, string> }): () => void;
  bind(namespace: string): (key: string, params?: Record<string, string | number>) => string;
  getSnapshot(): { readonly locale?: string };
  subscribe(listener: () => void): () => void;
}

/** 席位账本里的条目(结构最小面)。 */
export interface SlotEntryLike {
  readonly options?: Record<string, unknown>;
  readonly component?: unknown;
}

/** 席位系统。 */
export interface SlotsLike {
  inject(name: string, fn: () => (() => void) | void): () => void;
  register(spec: Record<string, unknown>, component: unknown): () => void;
  entries?(name: string): readonly SlotEntryLike[];
  subscribe?(name: string, listener: () => void): () => void;
}

/** 一级导航页面的环境。 */
export interface InvestNavPageProps {
  readonly t: Translate;
  readonly locale?: string;
  readonly sessionId?: string;
  readonly workspace?: string;
  /**
   * 一级导航条压住页面哪条边(核心新版才有)。
   *
   * 画布是**铺满**的页面:不吃导航条的内边距。只用 `dock` / `inset.bottom` 把浮在
   * 底部的控制件抬到横栏上方。缺省按没有导航条处理。
   */
  readonly navGeometry?: {
    readonly dock?: string;
    readonly inset?: {
      readonly top?: number;
      readonly right?: number;
      readonly bottom?: number;
      readonly left?: number;
    };
  };
}

/** 一级导航注册表。 */
export interface InvestNavRegistryLike {
  register(entry: {
    readonly id: string;
    readonly title: string | (() => string);
    readonly description?: string | (() => string);
    readonly order?: number;
    readonly icon?: (size: number, selected: boolean) => unknown;
    readonly component: (props: InvestNavPageProps) => unknown;
  }): () => void;
  show(id: string): boolean;
}

/** 浏览器侧 dataset 订阅面(与核心 `ctx.invest.data` 同形)。 */
export interface InvestDataFace {
  subscribe(
    dataset: string,
    params: unknown,
    onData: (value: unknown, meta?: Record<string, unknown>) => void,
    onError?: (error: { readonly code?: string; readonly message?: string; readonly retryable?: boolean }) => void,
    onStatus?: (status: string) => void,
  ): () => void;
  refresh(dataset: string, params?: unknown): void;
  /** 场景面（`ctx.invest.data.scene`）；缺席时场景卡片走 `no-data`，不崩。 */
  readonly scene?: {
    subscribe(
      scene: string,
      params: unknown,
      onData: (value: unknown, meta?: Record<string, unknown>) => void,
      onError?: (error: { readonly code?: string; readonly message?: string; readonly retryable?: boolean }) => void,
      onStatus?: (status: string) => void,
    ): () => void;
    refresh(scene: string, params?: unknown): void;
  };
}

/** 报价面(与核心 `ctx.invest.quotes.subscribeRows` 同形的最小面)。 */
export interface InvestQuotesFace {
  subscribeRows(
    need: {
      readonly rows: readonly { readonly venue: string; readonly ticker: string; readonly market?: string }[];
      readonly refreshSec?: number;
    },
    handlers: {
      onQuotes(quotes: readonly unknown[]): void;
      onError?(code: string, message: string): void;
      onStatus?(status: string): void;
    },
  ): (() => void) | undefined;
}

/** 打开标的/页面的动作面。 */
export interface InvestOpenFace {
  openInstrument?(target: CanvasOpenTarget, template?: string, name?: string): boolean;
  nav?: InvestNavRegistryLike;
}

/** Cordis 的 browser ctx 最小切面。 */
export interface ClientCtx {
  readonly slots?: SlotsLike;
  readonly fiber?: { readonly name?: string };
  effect(fn: () => (() => void) | void, label?: string): void;
  inject?(
    deps: readonly string[],
    fn: (injected: { get(name: string): unknown }) => (() => void) | void,
  ): { dispose?: () => void } | void;
  provide?(name: string, value: unknown): unknown;
  get?(name: string): unknown;
}

/** 语言 id 的当前值。 */
export function localeIdOf(face: LocaleFace | undefined): string | undefined {
  try {
    const snapshot = face?.getSnapshot();
    return typeof snapshot?.locale === 'string' ? snapshot.locale : undefined;
  } catch {
    return undefined;
  }
}
