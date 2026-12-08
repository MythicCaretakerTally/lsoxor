// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * `ctx.investMarketWatch` 的契约（host-only 纯类型）。
 *
 * 这是 host 侧插件订阅行情 bar 的唯一入口：只收结构化的 venue/ticker/timeframe，
 * **不解析 instrument 串**，也不暴露 provider。实现必须复用核心的实时源注册表
 * （`liveSourceFor` / `liveRegistry`），否则同一条序列会多挂一条 WS/轮询。
 *
 * @module dsh-invest/shared/invest/market-watch
 */

import type { TimeframeInput } from '../market/time.ts';

/** 一个订阅周期；接受 N+单位与 Vela 写法，由调用方按 venue 能力校验。 */
export type MarketWatchTimeframe = TimeframeInput;

/** 传输方式，与 `LiveTransport` 同值。 */
export type MarketWatchTransport = 'websocket' | 'polling' | 'connecting';

/** 一条 bar 订阅的结构化身份。 */
export interface InvestMarketWatchSubject {
  readonly venue: string;
  /** 规范市场键（`spot` / `linear-usdt` / …）；多市场 venue 必须给，否则按 ticker 形状推断。 */
  readonly market?: string;
  readonly ticker: string;
  readonly timeframe: MarketWatchTimeframe;
  readonly session?: 'regular' | 'extended';
}

/** 一根 K 线。 */
export interface InvestMarketWatchBar {
  readonly time: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume?: number;
}

/** 一帧订阅事件。 */
export interface InvestMarketWatchEvent {
  readonly subject: InvestMarketWatchSubject;
  readonly bar: InvestMarketWatchBar;
  /** 上游明确说这根已收盘。轮询实现恒为 false。 */
  readonly closed: boolean;
  readonly transport: MarketWatchTransport;
}

/** 订阅句柄。 */
export interface InvestMarketWatchHandle {
  stop(): void;
  transport(): MarketWatchTransport;
}

/** 一次只读的结果。`stale` 的值不能用来播种穿线。 */
export interface InvestMarketWatchRead {
  readonly bars: readonly InvestMarketWatchBar[];
  readonly asOf: number;
  readonly stale?: boolean;
}

/** 前置校验结果。 */
export type MarketWatchSupport =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: 'bad-args' | 'not-covered'; readonly message: string };

/** host 侧行情订阅面。 */
export interface InvestMarketWatch {
  /** 一次只读；limit 默认 2。 */
  read(
    subject: InvestMarketWatchSubject,
    options?: { readonly workspace?: string; readonly limit?: number },
  ): Promise<InvestMarketWatchRead>;

  /** 创建/恢复前的前置校验：坏周期、未知 venue、该 venue 不支持这个周期。 */
  supports(
    subject: InvestMarketWatchSubject,
    options?: { readonly workspace?: string },
  ): MarketWatchSupport;

  /** 订阅已收盘/进行中的 bar。 */
  subscribe(
    subject: InvestMarketWatchSubject,
    onEvent: (event: InvestMarketWatchEvent) => void,
    options?: { readonly workspace?: string; readonly signal?: AbortSignal },
  ): InvestMarketWatchHandle;
}
