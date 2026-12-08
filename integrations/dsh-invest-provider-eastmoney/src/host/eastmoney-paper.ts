/**
 * 东方财富 A 股/场内基金模拟盘执行器（`paper:<venue>:<etf|stock>`）。
 *
 * 规则与账本走核心的 `dsh-invest-executor-paper`；本文件只保留东财自己的知识：
 * 代码属于哪个交易所、缺哪个板块、ETF 免哪些税。价格与 instrument 只来自宿主
 * 注入的本地湖，不出网。
 *
 * @module dsh-invest-provider-eastmoney/host/eastmoney-paper
 */

import type {
  ExecutorScope,
  OrderFill,
  OrderIntent,
  PaperBar,
  PaperInstrument,
  PaperOrderFlow,
  TradingAccount,
  TradingExecutor,
} from 'dsh-invest';
import { ashareEtfIsT0, createCashPaperExecutor, isChiNext, isStarMarket, ashareQuantityRuleOf, type CashPaperInstrumentRef, type CashPaperMarketSession, type CashPaperSnapshot } from 'dsh-invest-executor-paper';
import { venueDeclOf, venueOfCode } from '../shared/descriptor.ts';

/**
 * A 股模拟盘的费率口径。
 *
 * 佣金按成交额 2.5bp、单边最低 5 元；过户费 0.1bp 双边；印花税只在卖出时按 0.05%。
 * 费率集中在这里，改档只改这四处。
 */
export const EASTMONEY_PAPER_FEES = {
  /** 佣金，基点（2.5bp = 0.025%）。 */
  commissionBps: 2.5,
  /** 单边佣金下限，元。 */
  commissionMin: 5,
  /** 过户费，基点（0.1bp = 0.001%），双边。 */
  transferBps: 0.1,
  /** 印花税，基点（5bp = 0.05%），仅卖出。 */
  stampBps: 5,
  /** 经手费，基点（0.341bp = 0.00341%），双边。 */
  handlingBps: 0.341,
  /** 证管费，基点（0.2bp = 0.002%），双边。 */
  regulatoryBps: 0.2,
} as const;

/** 一手 = 100 股。 */
export const LOT_SIZE = 100;

/** 一次账户快照。 */
export type EastmoneyPaperSnapshot = CashPaperSnapshot;

/** 构造参数。 */
export interface EastmoneyPaperOptions {
  /** 执行器 id：`paper:<venue>:<market>`。 */
  readonly id: string;
  /** 行情 venue（`eastmoney.sh.etf` 这类）。 */
  readonly venue: string;
  /** 湖的市场键（`etf` / `stock`），与 `lakeMarketTypeOf(venue)` 同一取值。 */
  readonly market: string;
  /** 只认这个周期的已安装 bar（东财湖目前是日线）。 */
  readonly timeframe?: string;
  readonly scope: ExecutorScope;
  /** 时钟（测试注入）。 */
  readonly now?: () => number;
}

/** 模拟盘执行器：`TradingExecutor` + 账目明细。 */
export interface EastmoneyPaperExecutor extends TradingExecutor {
  place(intent: OrderIntent, account: TradingAccount): Promise<OrderFill>;
  snapshot(account: TradingAccount): Promise<EastmoneyPaperSnapshot>;
  snapshotExecutorSession(account: TradingAccount, executorSessionId: string): Promise<EastmoneyPaperSnapshot>;
  openOrders(account: TradingAccount): Promise<readonly unknown[]>;
  cancel(account: TradingAccount, clientOrderId: string): Promise<boolean>;
  readState(executorSessionId: string): unknown;
  restoreState(executorSessionId: string, state: unknown): void;
}

/** 标的 ticker 里的裸代码；venue 由 `intent.instrument.venue` 提供，不再反解字符串。 */
function bareCodeOf(ticker: string): string | undefined {
  const code = ticker.trim();
  return /^\d{6}$/.test(code) ? code : undefined;
}

/**
 * 把标的 ticker 收成裸代码，并确认它属于本执行器的 venue。
 *
 * ticker 已经是源侧写法（`510050`），venue 由 `intent.instrument.venue` 单独给出；
 * 这里只按代码段反查板块，防止 `sh.etf` 买深市 ETF。
 * @param venue - 本执行器的 venue。
 * @param ticker - 订单里的源侧 ticker。
 * @returns 裸代码；代码形状不认识或属于别的交易所时 undefined。
 */
export function paperCodeOf(venue: string, ticker: string): string | undefined {
  const code = bareCodeOf(ticker);
  if (code === undefined) return undefined;
  // 代码段本身就属于另一个交易所/板块时不要放行：否则 `sh.etf` 能买深市 ETF，
  // 湖里查不到就会退到委托价成交。
  if (venueOfCode(code) !== venue) return undefined;
  return code;
}

const FIVE_DAYS = 5 * 86_400_000;

/** 涨跌停幅度（基点）：ST 5%、北交所 30%、创业板/科创板 20%、其余 10%。 */
function priceLimitBpsOf(code: string, name: string | undefined, listedAt: number | undefined, now: number): number | undefined {
  if (listedAt !== undefined && now - listedAt < FIVE_DAYS && (isStarMarket(code) || isChiNext(code))) return undefined;
  if (/^(?:4|8|92)/.test(code)) return 3_000;
  if (/^(?:300|301|688|689)/.test(code)) return 2_000;
  const normalized = name?.replace(/\s/g, '') ?? '';
  if (normalized.includes('退')) return 1_000;
  if (/^\*?ST/i.test(normalized)) return 500;
  return 1_000;
}

/**
 * 造一个东方财富模拟盘执行器。
 * @param options - venue、湖市场键、工作区作用域与时钟。
 * @returns `TradingExecutor`。
 */
export function createEastmoneyPaperExecutor(options: EastmoneyPaperOptions): EastmoneyPaperExecutor {
  const data = options.scope.paper;
  const exchange = venueDeclOf(options.venue)?.exchange ?? '';
  const etf = options.market === 'etf';

  /** 意图里的源侧 ticker；缺失即调用方漏填，不能回退去拆 `instrumentId`。 */
  function tickerOfIntent(intent: OrderIntent): string {
    const instrument: OrderIntent['instrument'] | undefined = intent.instrument;
    if (instrument === undefined) throw Object.assign(new Error('instrument-required'), { code: 'rejected' });
    return instrument.ticker;
  }

  function keyOf(code: string): string {
    return `${options.venue}:${code}`;
  }

  function refOfIntent(intent: OrderIntent): CashPaperInstrumentRef | undefined {
    const ticker = tickerOfIntent(intent);
    if (intent.instrument.venue !== options.venue.toLowerCase()) return undefined;
    const code = paperCodeOf(options.venue, ticker);
    return code === undefined ? undefined : { key: keyOf(code), code, exchange };
  }

  function refOfKey(key: string): CashPaperInstrumentRef | undefined {
    const code = key.startsWith(`${options.venue}:`) ? key.slice(options.venue.length + 1) : key;
    return /^\d{6}$/.test(code) ? { key: keyOf(code), code, exchange } : undefined;
  }

  async function barOf(ref: CashPaperInstrumentRef): Promise<PaperBar | undefined> {
    if (data === undefined) return undefined;
    return await data.bar({
      venue: options.venue,
      marketType: options.market,
      exchange,
      ticker: ref.code,
      ...(options.timeframe === undefined ? {} : { timeframe: options.timeframe }),
    });
  }

  /**
   * 东财的盘口只覆盖场内 ETF（`orderbook` 轮询切面）；个股没有盘口时 flowOf
   * 返回 undefined，仍按原日线路径撮合。返回 null 表示有通道但此刻不可用。
   */
  async function flowOf(ref: CashPaperInstrumentRef): Promise<PaperOrderFlow | null | undefined> {
    if (data?.orderFlow === undefined) return undefined;
    return await data.orderFlow({
      venue: options.venue,
      marketType: options.market,
      exchange,
      ticker: ref.code,
    });
  }

  async function metaOf(ref: CashPaperInstrumentRef): Promise<PaperInstrument | undefined> {
    if (data === undefined) return undefined;
    return await data.instrument({ venue: options.venue, marketType: options.market, exchange, ticker: ref.code });
  }

  /** 行情 venue 的交易时段；闭市时由 cash-paper 拒绝市价单、把限价单挂到下一场。 */
  function sessionOf(ref: CashPaperInstrumentRef): Promise<CashPaperMarketSession | undefined> {
    if (data?.session === undefined) return Promise.resolve(undefined);
    return data.session({ venue: options.venue, marketType: options.market, exchange, ticker: ref.code }, options.now?.() ?? Date.now());
  }

  return createCashPaperExecutor({
    scope: options.scope,
    id: options.id,
    venue: options.venue,
    marketType: options.market,
    settleCurrency: 'CNY',
    rules: {
      lotSize: LOT_SIZE,
      t1: true,
      priceLimitBps: 1_000,
      priceLimitBpsOf: (ref, name, listedAt) => priceLimitBpsOf(ref.code, name, listedAt, options.now?.() ?? Date.now()),
      /*
       * 与腾讯/沪深/Infoway 同一口径：没有新鲜 bar 时市价单按委托里的参考价成交。
       * 参考价是票据/调用方给的真实报价；东财 K 线被限流时「一律拒单」会让纸面
       * 交易在冷却期整体不可用，而行情面本身仍是真实数据。
       */
      missingBar: 'reference',
      instrumentErrorLabel: 'eastmoney-paper-instrument-invalid',
      fee: {
        commissionBps: EASTMONEY_PAPER_FEES.commissionBps,
        commissionMin: EASTMONEY_PAPER_FEES.commissionMin,
        transferBps: etf ? 0 : EASTMONEY_PAPER_FEES.transferBps,
        stampDutyBps: etf ? 0 : EASTMONEY_PAPER_FEES.stampBps,
        stampDutyOnSellOnly: true,
        handlingBps: EASTMONEY_PAPER_FEES.handlingBps,
        regulatoryBps: EASTMONEY_PAPER_FEES.regulatoryBps,
      },
      settlementDays: 1,
      quantityRuleOf: (ref: CashPaperInstrumentRef) => ashareQuantityRuleOf(ref.code),
      ...(etf
        ? {
          mixedSettlement: true,
          t1Of: (ref: CashPaperInstrumentRef, name: string | undefined) => !ashareEtfIsT0(ref.code, name),
        }
        : { priceCageBpsOf: () => 200 }),
    },
    instrumentOf: refOfIntent,
    barOf,
    flowOf,
    metaOf,
    sessionOf,
    requireFreshBar: options.timeframe !== '1d',
    refOfKey,
    label: {
      zh: `${etf ? '场内基金' : 'A 股'}模拟盘：T+1、${LOT_SIZE} 股一手${etf ? '、免印花税与过户费' : ''}`,
      en: `${etf ? 'ETFs' : 'A-shares'} paper: T+1, ${LOT_SIZE}-share lots${etf ? ', no stamp duty or transfer fee' : ''}`,
    },
    ...(options.now === undefined ? {} : { now: options.now }),
  }) as unknown as EastmoneyPaperExecutor;
}
