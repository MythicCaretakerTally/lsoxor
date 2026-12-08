// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器半的宿主类型最小重述(不 value-import 任何 `@deepseek-ai/*` 包)。
 *
 * 与核心同一条纪律:**声明过的面不等于存在的面**。每个面在使用点都要再证一次
 * 形状(见 `services.ts`),证不过就当没有这个能力 —— 而不是让一个属性访问把
 * 整个投资 tab 带下去。
 *
 * `ctx.invest` 的类型来自核心的 type-only 入口(`dsh-invest/client/service`)。
 * 那是纯类型导入,产物里一行都不剩。
 *
 * @module dsh-invest-asset/client/types
 */

export type {
  InvestNavPageProps,
  InvestPortfoliosApi,
  InvestQuotesApi,
  InvestScope,
  InvestWorkbenchServiceLike,
  QuoteRowInput,
  PortfolioExecutor as AssetExecutorIdentity,
  PortfolioPosition as AssetPosition,
  PortfolioReconciliationRow as AssetReconciliationRow,
  PortfolioView as AssetPortfolio,
  WindowComponentProps,
} from 'dsh-invest/client/service';

/**
 * 组合行上的结构化标的身份。
 *
 * 与核心 `OrderInstrumentRef` 同形。子插件不能 value-import 核心，所以这里
 * 只重述形状；行本身带着它就是完整身份，不再有可拆的 `instrumentId`。
 */
export interface AssetInstrumentRef {
  readonly venue: string;
  readonly ticker: string;
  readonly market?: string;
}

/**
 * 打开标的详情所需的结构化身份。
 *
 * 详情入口只认 `venue`/`ticker`/`market`；页面键由详情层生成，这里不再带
 * `instrumentId`。
 */
export interface AssetInstrumentTarget {
  readonly venue?: string;
  readonly ticker: string;
  readonly market?: string;
}

/** 读不到的一个组合切片（核心响应里的 `failures[]`）。 */
export interface AssetFailure {
  readonly id: string;
  readonly message: string;
}

/** 一次读取失败：订阅被拒、连接放弃或宿主读不到上游。 */
export interface AssetError {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
  readonly retryable: boolean;
}

/** 席位系统。 */
export interface SlotsLike {
  inject(name: string, fn: () => (() => void) | void): () => void;
  register(spec: Record<string, unknown>, component: unknown): () => void;
  entries?(name: string): unknown;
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

/** 一个设置命名空间的同步快照。 */
export interface SettingsSnapshot {
  status: 'loading' | 'ready' | 'unavailable';
  value: unknown;
  writable: boolean;
}

/** 绑定到某个设置命名空间的表单。 */
export interface SettingsScopeLike {
  getSnapshot(): SettingsSnapshot;
  subscribe(listener: () => void): () => void;
  set(field: string, value: unknown): Promise<unknown>;
}

/** `ctx.configForms`。 */
export interface ConfigFormsFace {
  get(namespace: string): SettingsScopeLike;
  whileServed(namespaces: readonly string[], register: () => () => void): () => void;
}

/** 命令注册项(宿主 `ctx.commands` 的人类命令)。 */
export interface CommandContribution {
  name: string;
  description: string;
  run(...args: unknown[]): unknown;
}

/** `ctx.commands`(只声明用到的面)。 */
export interface CommandsLike {
  register(command: CommandContribution): () => void;
}

/** `ctx.commandUi`(输入框里的 `/` 命令)。 */
export interface CommandUiDefinition {
  readonly name: string;
  label(): string;
  available(session: unknown): boolean;
  readonly ui: { readonly kind: 'action'; run(session: unknown): void };
}

/** `ctx.commandUi`。 */
export interface CommandUiLike {
  register(command: CommandUiDefinition): () => void;
}

/** `ctx.layout`:面板导航(打开右侧栏是 `/assets` 命令的前置)。 */
export interface LayoutLike {
  openRightbar(track: boolean, fullscreen: boolean): void;
  closeRightbar(): void;
}

/** 一个快捷键默认绑定。 */
export interface ShortcutBinding {
  readonly code: string;
  readonly modifiers: readonly string[];
}

/** 一个快捷键命令(与 `@deepseek-ai/dsh-client-shortcuts` 的公开契约同形)。 */
export interface ShortcutDefinition {
  readonly id: string;
  label(): string;
  readonly aliases?: readonly string[];
  readonly defaults: Record<string, ShortcutBinding>;
  readonly regions?: readonly string[];
  readonly modals?: readonly string[];
  resolve(input?: { target?: Element }): { status: 'handled'; run(): void } | { status: 'blocked'; reason: string };
}

/** `ctx.shortcuts`。 */
export interface ShortcutsLike {
  register(shortcut: ShortcutDefinition): () => void;
}

/** `ctx.notifications`(只声明用到的面)。 */
export interface NotificationsLike {
  notify(input: { title: string; body?: string; level?: 'info' | 'success' | 'warning' | 'error' }): unknown;
}

/** 浏览器插件 context 的最小切面。 */
export interface ClientCtx {
  effect(fn: () => (() => void) | void, label?: string): void;
  /** cordis 内建日志服务;缺席时退回 console。 */
  logger?: unknown;
  get?(name: string): unknown;
  provide?(name: string, value: unknown): void;
  on?(event: string, listener: (...args: unknown[]) => void): () => void;
  inject?(
    deps: readonly string[],
    fn: (injected: { get(name: string): unknown }) => (() => void) | void,
  ): { dispose?: () => void } | void;
  slots?: SlotsLike;
  locale?: LocaleFace;
}
