// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 深交所 ETF 的本地模拟盘执行器（`paper:szse:etf`）。
 *
 * 撮合/账本/挂单走核心的现金账户引擎；本文件只保留深交所的知识：只接
 * `15/16/17/18` 开头的 6 位代码、只读本地湖的日线、ETF 免印花税与过户费。
 *
 * @module dsh-invest-provider-szse/host/szse-paper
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
export interface SzseMarketRules {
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
export interface SzsePaperOptions {
  readonly scope: ExecutorScope;
  readonly id: string;
  readonly venue: string;
  readonly marketType: string;
  readonly rules: SzseMarketRules;
  readonly timeframe?: string;
  readonly now?: () => number;
}

/** 一次快照。 */
export type SzseSnapshot = CashPaperSnapshot;

/** 深交所 ETF 模拟盘执行器。 */
export interface SzsePaperExecutor extends TradingExecutor {
  place(intent: OrderIntent, account: TradingAccount): Promise<OrderFill>;
  snapshot(account: TradingAccount): Promise<SzseSnapshot>;
  snapshotExecutorSession(account: TradingAccount, executorSessionId: string): Promise<SzseSnapshot>;
  openOrders(account: TradingAccount): Promise<readonly unknown[]>;
  cancel(account: TradingAccount, clientOrderId: string): Promise<boolean>;
  readState(executorSessionId: string): unknown;
  restoreState(executorSessionId: string, state: unknown): void;
}

/**
 * 造一个深交所 ETF 模拟盘执行器。
 * @param options - 作用域、身份与规则。
 * @returns `TradingExecutor`。
 */
export function createSzsePaperExecutor(options: SzsePaperOptions): SzsePaperExecutor {
  const data = options.scope.paper;
  const exchange = 'sz';

  /** 订单里的裸代码；venue 已由 `intent.instrument.venue` 校验，不再从字符串反解。 */
  function codeOf(ticker: string): string | undefined {
    const code = ticker.trim();
    return /^1[5-8]\d{4}$/.test(code) ? code : undefined;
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
    return /^1[5-8]\d{4}$/.test(key) ? { key, code: key, exchange } : undefined;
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
      missingBar: 'reject',
      instrumentErrorLabel: 'szse-paper-instrument-invalid',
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
      zh: `深市 ETF 模拟盘：${options.rules.t1 ? 'T+1' : 'T+0'}、${options.rules.lotSize} 份一手、免印花税`,
      en: `SZSE ETFs paper: ${options.rules.t1 ? 'T+1' : 'T+0'}, ${options.rules.lotSize}-unit lots, no stamp duty`,
    },
    ...(options.now === undefined ? {} : { now: options.now }),
  }) as unknown as SzsePaperExecutor;
}
