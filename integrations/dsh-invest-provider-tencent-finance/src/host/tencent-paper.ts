// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 腾讯 A 股 / ETF / 港股的本地模拟盘执行器。
 *
 * 规则由 {@link TencentMarketRules} 给出，撮合、T+1、挂单与账本走核心的
 * `dsh-invest-executor-paper`（现金账户通用引擎）。本文件只保留腾讯自己的知识：
 * 交易面 ticker 怎么归一成沪深/港股代码、行情从哪个湖市场读、哪个板块适用
 * 哪档涨跌停。
 *
 * @module dsh-invest-provider-tencent-finance/host/tencent-paper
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
import { ashareEtfIsT0, createCashPaperExecutor, isChiNext, isStarMarket, ashareQuantityRuleOf, type CashPaperInstrumentRef, type CashPaperMarketSession, type CashPaperSnapshot } from 'dsh-invest-executor-paper';
import { symbolOf as depthSymbolOf } from './detail.ts';
import { tencentAshareSymbolOf, tencentEtfSymbolOf, tencentHkSymbolOf } from './symbol.ts';

/** 币种：A 股/ETF 用人民币，港股用港币。 */
export type TencentPaperCurrency = 'CNY' | 'HKD';

/** 一个市场的交易规则与费用。 */
export interface TencentMarketRules {
  /** 一手多少股。港股 defaultLot 只是缺省，真实一手由 instrument 的 stepSize 覆盖。 */
  readonly lotSize: number;
  /** 当天买入当天不能卖（A 股/ETF）；港股为 false。 */
  readonly t1: boolean;
  /** 涨跌停幅度（基点，1000 = 10%）；没有涨跌停时 undefined。 */
  readonly priceLimitBps?: number;
  /** 佣金率（万分比，3 = 万三）。 */
  readonly commissionBps: number;
  /** 佣金最低收取额。 */
  readonly commissionMin: number;
  /** 印花税率（万分比，10 = 千一）；A 股只卖出收，港股双边收。 */
  readonly stampDutyBps: number;
  /** 卖出才收印花税（A 股/ETF）；港股为 false。 */
  readonly stampDutyOnSellOnly: boolean;
  /** 过户费率（万分比，0.1 = 十万分之一）。 */
  readonly transferBps: number;
  /** 经手费率（万分比，0.341 = 0.00341%），双边。 */
  readonly handlingBps?: number;
  /** 证管费率（万分比，0.2 = 0.002%），双边。 */
  readonly regulatoryBps?: number;
}

/** 构造参数。 */
export interface TencentPaperOptions {
  readonly scope: ExecutorScope;
  readonly id: string;
  /** 执行器所属 venue（`tencent` / `tencent.sh` / `tencent.hk` …）。 */
  readonly venue: string;
  readonly marketType: string;
  /** 行情湖里的 venue；`tencent.sh` 这类子交易所仍读 `tencent`。 */
  readonly dataVenue: string;
  /** 行情湖里的市场键；ETF 读 `etf`，其余读 `stock`。 */
  readonly dataMarketType: string;
  readonly currency: TencentPaperCurrency;
  readonly rules: TencentMarketRules;
  /** 只认这个周期的已安装 bar（日线变体传 `1d`）。 */
  readonly timeframe?: string;
  readonly now?: () => number;
}

/** 一次快照。 */
export type TencentSnapshot = CashPaperSnapshot;

/** 腾讯模拟盘执行器：`TradingExecutor` + 账目明细。 */
export interface TencentPaperExecutor extends TradingExecutor {
  place(intent: OrderIntent, account: TradingAccount): Promise<OrderFill>;
  snapshot(account: TradingAccount): Promise<TencentSnapshot>;
  snapshotExecutorSession(account: TradingAccount, executorSessionId: string): Promise<TencentSnapshot>;
  openOrders(account: TradingAccount): Promise<readonly unknown[]>;
  cancel(account: TradingAccount, clientOrderId: string): Promise<boolean>;
  readState(executorSessionId: string): unknown;
  restoreState(executorSessionId: string, state: unknown): void;
}

/**
 * 涨跌停幅度按板块取：主板 10%、创业板（sz30）/科创板（sh68）20%、北交所 30%、ST 5%。
 *
 * ST 只能从标的名称判（ticker 里没有），所以没有 name 时按板块给。
 */
const FIVE_DAYS = 5 * 86_400_000;

function limitBpsOf(
  symbol: string,
  name: string | undefined,
  fallback: number | undefined,
  listedAt: number | undefined,
  now: number,
): number | undefined {
  if (fallback === undefined) return undefined;
  const code = symbol.slice(2);
  // 科创板/创业板新股前 5 个交易日不设涨跌幅。
  if (listedAt !== undefined && now - listedAt < FIVE_DAYS && (isStarMarket(code) || isChiNext(code))) return undefined;
  if (symbol.startsWith('bj')) return 3_000;
  if (symbol.startsWith('sh68') || symbol.startsWith('sz30')) return 2_000;
  const normalized = name?.replace(/\s/g, '') ?? '';
  // 退市整理期回到板块幅度，不套 ST 的 5%。
  if (normalized.includes('退')) return fallback;
  if (/^\*?ST/i.test(normalized)) return 500;
  return fallback;
}

/** 交易面 ticker（`sh600519`）→ 湖里结构化的身份。 */
function refOfSymbol(symbol: string): CashPaperInstrumentRef {
  const exchange = symbol.slice(0, 2).toLowerCase();
  const code = symbol.slice(2);
  return { key: symbol, code, exchange };
}

/**
 * 造一个腾讯模拟盘执行器（A 股 / ETF / 港股共用一套账本，规则由 {@link TencentMarketRules} 给出）。
 * @param options - venue/市场、行情来源、币种与交易规则。
 * @returns `TradingExecutor`。
 */
export function createTencentPaperExecutor(options: TencentPaperOptions): TencentPaperExecutor {
  const data = options.scope.paper;

  /** 意图里的源侧 ticker；缺失即调用方漏填，不能回退去拆 `instrumentId`。 */
  function tickerOfIntent(intent: OrderIntent): string {
    const instrument: OrderIntent['instrument'] | undefined = intent.instrument;
    if (instrument === undefined) throw Object.assign(new Error('instrument-required'), { code: 'rejected' });
    return instrument.ticker;
  }

  /** 子 venue 只接本交易所的票；主 venue 接全部 A 股/ETF，港股另有 venue。 */
  function symbolOf(ticker: string): string {
    if (options.venue === 'tencent.hk') {
      const hk = tencentHkSymbolOf(ticker);
      if (hk === undefined) throw Object.assign(new Error('instrument-venue-mismatch'), { code: 'not-covered' });
      return hk;
    }
    const symbol = options.marketType === 'etf' ? tencentEtfSymbolOf(ticker) : tencentAshareSymbolOf(ticker);
    const sub = options.venue.startsWith('tencent.') ? options.venue.slice('tencent.'.length) : undefined;
    if (symbol === undefined || (sub !== undefined && !symbol.startsWith(sub))) {
      throw Object.assign(new Error('instrument-venue-mismatch'), { code: 'not-covered' });
    }
    return symbol;
  }

  function refOfKey(key: string): CashPaperInstrumentRef | undefined {
    return /^(?:sh|sz|bj|hk)\d{5,6}$/i.test(key) ? refOfSymbol(key) : undefined;
  }

  async function barOf(ref: CashPaperInstrumentRef): Promise<PaperBar | undefined> {
    if (data === undefined) return undefined;
    return await data.bar({
      venue: options.dataVenue,
      marketType: options.dataMarketType,
      exchange: ref.exchange,
      ticker: ref.code,
      ...(options.timeframe === undefined ? {} : { timeframe: options.timeframe }),
    });
  }

  async function metaOf(ref: CashPaperInstrumentRef): Promise<PaperInstrument | undefined> {
    if (data === undefined) return undefined;
    return await data.instrument({
      venue: options.dataVenue,
      marketType: options.dataMarketType,
      exchange: ref.exchange,
      ticker: ref.code,
    });
  }

  /** 行情 venue 的交易时段；闭市时由 cash-paper 拒绝市价单、把限价单挂到下一场。 */
  function sessionOf(ref: CashPaperInstrumentRef): Promise<CashPaperMarketSession | undefined> {
    if (data?.session === undefined) return Promise.resolve(undefined);
    return data.session({
      venue: options.dataVenue,
      marketType: options.dataMarketType,
      exchange: ref.exchange,
      ticker: ref.code,
    }, options.now?.() ?? Date.now());
  }

  const label = {
    zh: `${options.currency === 'HKD' ? '港股' : options.marketType === 'etf' ? '场内基金' : 'A 股'}模拟盘：${options.rules.t1 ? 'T+1' : 'T+0'}、${options.rules.lotSize} 股一手${options.timeframe === undefined ? '' : `、只吃 ${options.timeframe}`}`,
    en: `${options.currency === 'HKD' ? 'Hong Kong stocks' : options.marketType === 'etf' ? 'ETFs' : 'A-shares'} paper: ${options.rules.t1 ? 'T+1' : 'T+0'}, ${options.rules.lotSize}-share lots${options.timeframe === undefined ? '' : `, ${options.timeframe} only`}`,
  };

  return createCashPaperExecutor({
    scope: options.scope,
    flowOf: options.timeframe || options.currency !== 'CNY' ? undefined : async (ref) => {
      const ticker = depthSymbolOf(ref.key);
      if (!ticker) return undefined;
      return data?.orderFlow?.({
        venue: options.dataVenue, marketType: options.dataMarketType, exchange: ref.exchange, ticker,
      });
    },
    id: options.id,
    venue: options.venue,
    marketType: options.marketType,
    settleCurrency: options.currency,
    rules: {
      lotSize: options.rules.lotSize,
      t1: options.rules.t1,
      ...(options.rules.priceLimitBps === undefined ? {} : { priceLimitBps: options.rules.priceLimitBps }),
      priceLimitBpsOf: (ref, name, listedAt) => limitBpsOf(ref.key, name, options.rules.priceLimitBps, listedAt, options.now?.() ?? Date.now()),
      missingBar: 'reference',
      instrumentErrorLabel: 'tencent-paper-instrument-invalid',
      fee: {
        commissionBps: options.rules.commissionBps,
        commissionMin: options.rules.commissionMin,
        transferBps: options.rules.transferBps,
        stampDutyBps: options.rules.stampDutyBps,
        stampDutyOnSellOnly: options.rules.stampDutyOnSellOnly,
        ...(options.rules.handlingBps === undefined ? {} : { handlingBps: options.rules.handlingBps }),
        ...(options.rules.regulatoryBps === undefined ? {} : { regulatoryBps: options.rules.regulatoryBps }),
      },
      ...(options.currency !== 'CNY' ? {} : {
        quantityRuleOf: (ref: CashPaperInstrumentRef) => ashareQuantityRuleOf(ref.code),
        ...(options.marketType === 'stock'
          ? { priceCageBpsOf: () => 200 }
          : {}),
      }),
      ...(options.marketType === 'etf'
        ? {
          mixedSettlement: true,
          t1Of: (ref: CashPaperInstrumentRef, name: string | undefined) => !ashareEtfIsT0(ref.code, name),
        }
        : {}),
    },
    instrumentOf: (intent) => {
      try {
        return refOfSymbol(symbolOf(tickerOfIntent(intent)));
      } catch {
        return undefined;
      }
    },
    barOf,
    metaOf,
    sessionOf,
    requireFreshBar: options.timeframe !== '1d',
    refOfKey,
    label,
    ...(options.now === undefined ? {} : { now: options.now }),
  }) as unknown as TencentPaperExecutor;
}
