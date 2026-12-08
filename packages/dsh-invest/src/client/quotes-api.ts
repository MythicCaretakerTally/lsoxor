// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 报价的浏览器面（`ctx.invest.quotes`）。
 *
 * 存在的理由：自选与资产两个子插件都要「一批标的的最新价」，而它们**不许**
 * value-import 核心。所以核心把这条推送收成一个窄门面，子插件按存在性探测：
 * 有它就走订阅，没有（没有 mux 端口 / 没有 socket 载体）就继续自己轮询。
 *
 * `subscribeRows` 返回 `undefined` 表示「这个部署没有这条能力」——不是空订阅。
 * 把「不支持」和「订阅了但一路没数据」分开，子插件才能选对回退路径。
 *
 * @module dsh-invest/client/quotes-api
 */

import type { QuoteRowInput } from '../shared/invest/quote.ts';
import type { WatchlistQuote } from '../shared/watchlist.ts';
import type { MuxStreamStatus } from './mux/client.ts';

/** 一次「可见行 × 可见列字段」的订阅。 */
export interface QuotesRowsNeed {
  readonly rows: readonly QuoteRowInput[];
  readonly fields?: readonly string[];
  readonly refreshSec?: number;
  /** 只要增量帧（核心 `tableDelta` 能力存在时）。 */
  readonly delta?: boolean;
}

/** 一条增量行情：只含表格字段变化的行。 */
export interface QuotesDeltaFrame {
  readonly upsert: readonly WatchlistQuote[];
  readonly base: number;
  readonly seq: number;
}

/** 报价帧的处理面。 */
export interface InvestQuotesHandlers {
  onQuotes(quotes: readonly WatchlistQuote[]): void;
  /** `delta: true` 的订阅在首帧之后收增量。 */
  onQuotesDelta?(delta: QuotesDeltaFrame): void;
  onStatus?(status: MuxStreamStatus): void;
  onError?(code: string, message: string): void;
}

/** 报价的浏览器面。 */
export interface InvestQuotesApi {
  /**
   * 订阅可见行与可见列字段。
   * @param need - 行、字段与节奏。
   * @param handlers - 帧/状态/错误。
   * @returns 退订函数；`undefined` = 这个部署不支持。
   */
  subscribeRows(need: QuotesRowsNeed, handlers: InvestQuotesHandlers): (() => void) | undefined;
}

/** 造报价门面。 */
export function createInvestQuotesApi(options: {
  /**
   * 取当前端口。
   *
   * 做成函数而不是构造时抓一个值：端口要等宿主 `connection` 服务到位才装得上，
   * 而这个门面在 `apply` 里就建好了（与 dataset 的 `datasetBackend` 同一条理由）。
   */
  readonly port: () => {
    subscribeRows(need: QuotesRowsNeed, handlers: InvestQuotesHandlers): () => void;
  } | undefined;
}): InvestQuotesApi {
  return {
    subscribeRows(need, handlers) {
      const port = options.port();
      if (port === undefined) return undefined;
      return port.subscribeRows(need, handlers);
    },
  };
}
