// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 上交所 ETF 的本地模拟盘执行器（`paper:sse:etf`）。
 *
 * 撮合/账本/挂单走核心的现金账户引擎；本文件只保留上交所的知识：只接 `5` 开头
 * 的 6 位代码、只读本地湖的日线、ETF 免印花税与过户费。
 *
 * @module dsh-invest-provider-sse/host/sse-paper
 */

import type {
  ExecutorScope,
  OrderFill,
  OrderIntent,
  PaperBar,
  PaperInstrument,
  TradingAccount,
  TradingExecutor,
} from 'dsh-invest';
import { ashareEtfIsT0, ashareQuantityRuleOf, createCashPaperExecutor, type CashPaperInstrumentRef, type CashPaperMarketSession, type CashPaperSnapshot } from 'dsh-invest-executor-paper';

/** 一个市场的交易规则与费用。 */
export interface SseMarketRules {
  readonly lotSize: number;
  readonly t1: boolean;
  readonly priceLimitBps?: number;
  readonly commissionBps: number;
  readonly commissionMin: number;
  readonly stampDutyBps: number;
  readonly stampDutyOnSellOnly: boolean;
  readonly transferBps: number;
}

/** 构造参数。 */
export interface SsePaperOptions {
  readonly scope: ExecutorScope;
  readonly id: string;
  readonly venue: string;
  readonly marketType: string;
  readonly rules: SseMarketRules;
  /** 只认这个周期的已安装 bar（ETF 湖目前是日线）。 */
  readonly timeframe?: string;
  readonly now?: () => number;
}

/** 一次快照。 */
export type SseSnapshot = CashPaperSnapshot;

/** 上交所 ETF 模拟盘执行器。 */
export interface SsePaperExecutor extends TradingExecutor {
  place(intent: OrderIntent, account: TradingAccount): Promise<OrderFill>;
  snapshot(account: TradingAccount): Promise<SseSnapshot>;
  snapshotExecutorSession(account: TradingAccount, executorSessionId: string): Promise<SseSnapshot>;
  openOrders(account: TradingAccount): Promise<readonly unknown[]>;
  cancel(account: TradingAccount, clientOrderId: string): Promise<boolean>;
  readState(executorSessionId: string): unknown;
  restoreState(executorSessionId: string, state: unknown): void;
}

/**
 * 造一个上交所 ETF 模拟盘执行器。
 * @param options - 作用域、身份与规则。
 * @returns `TradingExecutor`。
 */
export function createSsePaperExecutor(options: SsePaperOptions): SsePaperExecutor {
  const data = options.scope.paper;
  const exchange = 'sh';

  /** 订单里的裸代码；venue 已由 `intent.instrument.venue` 校验，不再从字符串反解。 */
  function codeOf(ticker: string): string | undefined {
    const code = ticker.trim();
    return /^5\d{5}$/.test(code) ? code : undefined;
  }

  /** 意图里的源侧 ticker；缺失即调用方漏填，不能回退去拆 `instrumentId`。 */
  function tickerOfIntent(intent: OrderIntent): string {
    const instrument: OrderIntent['instrument'] | undefined = intent.instrument;
    if (instrument === undefined) throw Object.assign(new Error('instrument-required'), { code: 'rejected' });
    return instrument.ticker;
  }

  function refOfIntent(intent: OrderIntent): CashPaperInstrumentRef | undefined {
    const code = codeOf(tickerOfIntent(intent));
    if (intent.instrument.venue !== options.venue.toLowerCase()) return undefined;
    return code === undefined ? undefined : { key: code, code, exchange };
  }

  function refOfKey(key: string): CashPaperInstrumentRef | undefined {
    return /^5\d{5}$/.test(key) ? { key, code: key, exchange } : undefined;
  }

  async function barOf(ref: CashPaperInstrumentRef): Promise<PaperBar | undefined> {
    if (data === undefined) return undefined;
    return await data.bar({
      venue: options.venue,
      marketType: options.marketType,
      exchange,
      ticker: ref.code,
      ...(options.timeframe === undefined ? {} : { timeframe: options.timeframe }),
    });
  }

  async function metaOf(ref: CashPaperInstrumentRef): Promise<PaperInstrument | undefined> {
    if (data === undefined) return undefined;
    return await data.instrument({ venue: options.venue, marketType: options.marketType, exchange, ticker: ref.code });
  }

  /** 行情 venue 的交易时段；闭市时由 cash-paper 拒绝市价单、把限价单挂到下一场。 */
  function sessionOf(ref: CashPaperInstrumentRef): Promise<CashPaperMarketSession | undefined> {
    if (data?.session === undefined) return Promise.resolve(undefined);
    return data.session({ venue: options.venue, marketType: options.marketType, exchange, ticker: ref.code }, options.now?.() ?? Date.now());
  }

  return createCashPaperExecutor({
    scope: options.scope,
    id: options.id,
    venue: options.venue,
    marketType: options.marketType,
    settleCurrency: 'CNY',
    rules: {
      missingBar: 'reference',
      instrumentErrorLabel: 'sse-paper-instrument-invalid',
      lotSize: options.rules.lotSize,
      t1: options.rules.t1,
      ...(options.rules.priceLimitBps === undefined ? {} : { priceLimitBps: options.rules.priceLimitBps }),
      fee: {
        commissionBps: options.rules.commissionBps,
        commissionMin: options.rules.commissionMin,
        transferBps: options.rules.transferBps,
        stampDutyBps: options.rules.stampDutyBps,
        stampDutyOnSellOnly: options.rules.stampDutyOnSellOnly,
        handlingBps: 0.341,
        regulatoryBps: 0.2,
      },
      mixedSettlement: true,
      t1Of: (ref: CashPaperInstrumentRef, name: string | undefined) => !ashareEtfIsT0(ref.code, name),
      quantityRuleOf: (ref: CashPaperInstrumentRef) => ashareQuantityRuleOf(ref.code),
      priceCageBpsOf: () => 200,
    },
    instrumentOf: refOfIntent,
    barOf,
    metaOf,
    sessionOf,
    refOfKey,
    label: {
      zh: `沪市 ETF 模拟盘：${options.rules.t1 ? 'T+1' : 'T+0'}、${options.rules.lotSize} 份一手、免印花税`,
      en: `SSE ETFs paper: ${options.rules.t1 ? 'T+1' : 'T+0'}, ${options.rules.lotSize}-unit lots, no stamp duty`,
    },
    ...(options.now === undefined ? {} : { now: options.now }),
  }) as unknown as SsePaperExecutor;
}
