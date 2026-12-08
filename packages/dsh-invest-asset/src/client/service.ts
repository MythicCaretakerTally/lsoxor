// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 资产页对下游插件的**纯类型**契约入口:`import type { ... } from 'dsh-invest-asset/client/service'`。
 *
 * 与核心的 `dsh-invest/client/service` 同一条纪律:这里**不许**出现任何值导出。
 * 自选页只读持仓，不画资产页的组合账目，所以契约只给订阅面与持仓行。
 *
 * @module dsh-invest-asset/client/service
 */

/** 组合切片维度。 */
export type InvestAssetScope =
  | { readonly kind: 'account'; readonly accountId: string }
  | { readonly kind: 'strategy'; readonly strategyId: string };

/** 一行持仓（字段与资产页持有的组合行同形，标的身份是结构化字段）。 */
export interface InvestAssetPosition {
  /** 场所 id。 */
  readonly venue?: string;
  /** 源侧 ticker。 */
  readonly ticker?: string;
  /** 规范市场键（结构化标的自带时由资产页透传）。 */
  readonly market?: string;
  /** 有符号：负数是空头。 */
  readonly qty: number;
  readonly avgPrice: number;
  readonly markPrice: number;
  readonly notional: number;
  readonly unrealizedPnl: number;
  readonly weight: number;
}

/** 一个组合切片的持仓。 */
export interface InvestAssetPortfolio {
  readonly id: string;
  readonly label: string;
  readonly scope: InvestAssetScope;
  readonly asOf: number;
  /** 账户绑定的执行器市场键（`spot` / `linear-usdt` …）；策略切片没有。 */
  readonly marketType?: string;
  readonly positions: readonly InvestAssetPosition[];
}

/** 读不到的一个切片（核心的 `failures[]`）。 */
export interface InvestAssetFailure {
  readonly id: string;
  readonly message: string;
}

/** 一帧组合视图。 */
export interface InvestAssetSnapshot {
  readonly portfolios: readonly InvestAssetPortfolio[];
  readonly failures: readonly InvestAssetFailure[];
}

/** 一帧的附加信息。 */
export interface InvestAssetFrameMeta {
  readonly asOf?: number;
  readonly stale?: boolean;
}

/** 订阅状态。 */
export type InvestAssetStatus = 'live' | 'retrying' | 'down';

/** 订阅选项。 */
export interface InvestAssetSubscribeOptions {
  /** 页面所在工作区的绝对路径；缺省按当前会话解析。 */
  readonly workspace?: string;
  /** 只要增量帧（核心 `tableDelta` 能力存在时）。 */
  readonly delta?: boolean;
}

/** 一条组合增量：按 portfolio 切片 upsert/remove。 */
export interface InvestAssetDelta {
  readonly upsert: readonly InvestAssetPortfolio[];
  readonly remove: readonly string[];
  readonly failures: readonly InvestAssetFailure[];
  readonly base: number;
  readonly seq: number;
}

/** 订阅回调。 */
export interface InvestAssetHandlers {
  onPortfolios(frame: InvestAssetSnapshot, meta: InvestAssetFrameMeta): void;
  /** `delta: true` 的订阅在首帧之后收增量。 */
  onDelta?(delta: InvestAssetDelta, meta: InvestAssetFrameMeta): void;
  onStatus?(status: InvestAssetStatus): void;
  onError?(code: string, message: string): void;
}

/** 一条订阅的句柄。 */
export interface InvestAssetSubscription {
  stop(): void;
  /** 让宿主立刻重算一次。 */
  refresh(): void;
}

/** `ctx.investAsset`：资产包暴露给其它插件的只读面。 */
export interface InvestAssetService {
  /**
   * 订阅组合视图。
   * @param options - 工作区。
   * @param handlers - 帧/状态/错误。
   * @returns 句柄；`undefined` = 这个部署没有组合订阅能力。
   */
  subscribe(
    options: InvestAssetSubscribeOptions,
    handlers: InvestAssetHandlers,
  ): InvestAssetSubscription | undefined;
}
