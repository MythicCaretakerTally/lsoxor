// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 二十份只读 dataset：估值与财务、资金与筹码、榜单与事件。
 *
 * ## 为什么全是「字段名 + 行」的透传
 *
 * 上游每张表 15–167 列，加列是常态。把利润表写成 94 列的 TS 接口，等于把「上游加一列」
 * 变成「我们发一个版」；而这些数据的用途是**给 agent / CLI 读原始数字**，不是给某张
 * 卡片画固定列。所以统一载荷是 `{ api, ticker?, fields, rows }`：`fields` 保留上游这一版
 * 的列序，`rows` 是对象数组（键 = 字段名）。位置数组在漏列时会把营收读成成本 —— 而且
 * 没有任何编译期能拦住。
 *
 * ## 交易所从哪来
 *
 * dataset 只注册一次（不像 venue 那样按交易所各一份），所以交易所三级来源：
 * ticker 后缀 → `exchange` 参数 → 号段推断。这一点与行情面不同：行情面的交易所
 * 来自 venue（`tushare.sh.stock`），从不猜。
 *
 * ## 参数为什么都要显式给标的或日期
 *
 * 不给 `ts_code` 也不给 `trade_date` 的请求，在 TuShare 上是「某一天全市场」或
 * 「某只股票全历史」，动辄几万行 —— 会撞承载上限（512 KB）而整份失败。所以每个
 * dataset 都要求至少一个收窄条件，并在缺的时候给一条能照做的报错。
 *
 * ## `limit` 只在本地切，不发给上游
 *
 * TuShare 的输入参数表里没有 `limit`（每张表只列 `ts_code` / 日期 / `period` 这类业务参数），
 * 而「单次最多 N 行」是服务端的固定上限。所以本包**不发明参数**：请求按业务条件收窄，
 * 拿到之后在本地切到 `limit` 行 —— 这样即使某张表真支持 `limit` 也不影响正确性，
 * 而一个没被文档保证的参数不会让整份读取失败。
 *
 * ## 单位跟着上游
 *
 * 不在这里换算：`income`/`balancesheet`/`cashflow` 的金额是**元**，
 * `moneyflow` 的 `*_amount` 是**万元**，`top_list` 的 `amount` 是**元**，
 * `daily_basic` 的 `total_mv`/`circ_mv` 是**万元**。字段名不能表达单位，README 里逐个写清。
 *
 * @module dsh-invest-provider-tushare/host/datasets
 */

import type { DatasetProvider, DatasetReadContext, LocalizedText } from 'dsh-invest';
import type { TushareExchange } from '../shared/descriptor.ts';
import {
  BLOCK_TRADE_DATASET,
  CYQ_DATASET,
  DAILY_BASIC_DATASET,
  DIVIDEND_DATASET,
  FINANCIALS_DATASET,
  FINA_INDICATOR_DATASET,
  HOLDER_NUMBER_DATASET,
  HOLDER_TRADE_DATASET,
  INDEX_VALUATION_DATASET,
  LIMIT_LIST_DATASET,
  MARGIN_DATASET,
  MARGIN_DETAIL_DATASET,
  MONEYFLOW_DATASET,
  SHARE_FLOAT_DATASET,
  STATEMENT_API,
  STK_LIMIT_DATASET,
  SUSPEND_DATASET,
  TOP_INST_DATASET,
  TOP_LIST_DATASET,
  TRADE_CALENDAR_DATASET,
  type FinancialStatement,
  type IndexValuationPayload,
  type TushareTablePayload,
} from '../shared/dataset.ts';
import { FINANCIAL_STATEMENTS } from '../shared/dataset.ts';
import { INDEX_VALUATION_TS_CODES } from '../shared/descriptor.ts';
import { resolveToken, type TokenSourceOptions } from './auth.ts';
import { missingTokenError, TushareError } from './errors.ts';
import { latestTradingRows } from './latest.ts';
import { createTushareClient, type TushareClient } from './http.ts';
import { lenientNumberOf, optionalNumberOf } from './parse.ts';
import { parseTushareTicker, tsCodeOf } from './symbol.ts';
import { ymdOf } from './time.ts';

/** 一份 dataset 的缺省行数：够看近期，又不至于撞载荷上限。 */
const DEFAULT_LIMIT = 200;

/** 行数上限（上游对这几张表的单次上限一般是 5000 上下）。 */
const MAX_LIMIT = 5000;

/** 数据集的可注入面。 */
export interface DatasetOptions extends TokenSourceOptions {
  /** 源站；测试/镜像可换。 */
  readonly origin?: string;
  /** 时钟；测试注入固定值（「最近一个交易日」的回退按它算）。 */
  readonly now?: () => number;
  /** 上游客户端；测试注入一个带假端口的实例。 */
  readonly client?: TushareClient;
}

/** 参数里的日期：接受 `YYYYMMDD` 与 `YYYY-MM-DD`，统一成上游要的 `YYYYMMDD`。 */
function dayParam(params: Readonly<Record<string, unknown>>, key: string): string | undefined {
  const raw = params[key];
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'string') throw new TushareError('bad-args', `${key} 必须是日期字符串`);
  const text = raw.trim();
  if (text === '') return undefined;
  const compact = text.replace(/-/g, '');
  if (!/^\d{8}$/.test(compact)) throw new TushareError('bad-args', `${key} 必须是 YYYYMMDD 或 YYYY-MM-DD`);
  return compact;
}

/**
 * 参数里的标的：主名是 `ticker`（与 lixinger / fmp / eastmoney 的 dataset 同名），
 * 也认上游写法 `tsCode` / `ts_code`（agent 常常直接抄上游文档）。
 *
 * 值可以是裸码 `600519`，也可以带交易所（`600519.SH` / `sh600519`）。
 */
function tickerParamValue(params: Readonly<Record<string, unknown>>): unknown {
  return params['ticker'] ?? params['tsCode'] ?? params['ts_code'];
}

/** 参数里的交易所：`sh` / `sz` / `bj`（大小写不敏感），也认 `SSE` / `SZSE` / `BSE`。 */
function exchangeParam(params: Readonly<Record<string, unknown>>): TushareExchange | undefined {
  const raw = params['exchange'] ?? params['market'];
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'string') throw new TushareError('bad-args', 'exchange 必须是字符串');
  const text = raw.trim().toUpperCase();
  if (text === '') return undefined;
  const alias: Readonly<Record<string, TushareExchange>> = {
    SH: 'SH', SSE: 'SH', SZ: 'SZ', SZSE: 'SZ', BJ: 'BJ', BSE: 'BJ',
  };
  const exchange = alias[text];
  if (exchange === undefined) {
    throw new TushareError('bad-args', `exchange 只能是 sh / sz / bj；收到 ${JSON.stringify(raw)}`);
  }
  return exchange;
}

/**
 * 解析可选标的。
 *
 * dataset 没有 venue 上下文（一份 dataset 只注册一次），所以交易所的来源是三级：
 * ticker 自带的后缀 → `exchange` 参数 → **号段推断**。号段推断只用于这里与
 * `accepts`；行情请求的交易所来自 venue 本身，从不猜。
 *
 * @param params - dataset 参数。
 * @returns 裸码与上游 `ts_code`；没给时 undefined。
 */
function tickerParam(
  params: Readonly<Record<string, unknown>>,
): { readonly ticker: string; readonly tsCode: string } | undefined {
  const raw = tickerParamValue(params);
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'string') throw new TushareError('bad-args', 'ticker 必须是字符串');
  const text = raw.trim();
  if (text === '') return undefined;
  const explicit = exchangeParam(params);
  const parsed = parseTushareTicker(text);
  if (parsed === undefined) {
    throw new TushareError(
      'bad-args',
      `ticker 必须是 6 位 A 股代码（例如 600519），也认 600519.SH / sh600519；收到 ${JSON.stringify(raw)}`,
    );
  }
  if (explicit !== undefined && explicit !== parsed.exchange) {
    throw new TushareError(
      'bad-args',
      `ticker ${parsed.code} 的号段属于 ${parsed.exchange}，与 exchange=${explicit} 冲突`,
    );
  }
  const exchange = explicit ?? parsed.exchange;
  return { ticker: parsed.code, tsCode: tsCodeOf(parsed.code, exchange) };
}

/** 必填标的。 */
function requireTicker(
  params: Readonly<Record<string, unknown>>,
): { readonly ticker: string; readonly tsCode: string } {
  const value = tickerParam(params);
  if (value === undefined) throw new TushareError('bad-args', '需要 ticker（例如 600519）');
  return value;
}

/** 参数里的行数。 */
function limitParam(params: Readonly<Record<string, unknown>>): number {
  const raw = params['limit'];
  if (raw === undefined || raw === null) return DEFAULT_LIMIT;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > MAX_LIMIT) {
    throw new TushareError('bad-args', `limit 必须是 1–${String(MAX_LIMIT)} 的整数`);
  }
  return raw;
}

/** 参数里的枚举。 */
function enumParam<T extends string>(
  params: Readonly<Record<string, unknown>>,
  key: string,
  allowed: readonly T[],
  fallback: T,
): T {
  const raw = params[key];
  if (raw === undefined || raw === null) return fallback;
  if (typeof raw !== 'string') throw new TushareError('bad-args', `${key} 必须是字符串`);
  const text = raw.trim() as T;
  if (!allowed.includes(text)) {
    throw new TushareError('bad-args', `${key} 只能是 ${allowed.join(' / ')}`);
  }
  return text;
}

/** 一个 dataset 的静态描述 + 参数映射。 */
interface TableSpec {
  readonly id: string;
  /** 缺省接口名；一张 dataset 对应多个接口时用 `apiOf` 覆盖。 */
  readonly api: string;
  /** 从参数决定接口名（财务三表用）。 */
  readonly apiOf?: (params: Readonly<Record<string, unknown>>) => string;
  readonly title: LocalizedText;
  readonly description: LocalizedText;
  readonly params: Readonly<Record<string, unknown>>;
  /**
   * 行序整理（在本地截断**之前**跑）；缺省保持上游顺序。
   *
   * 只有「这张表本身就是一张榜」时才有：两融明细的主源（上交所）按融资余额倒序、
   * 截前 N 行，第二源必须同口径，否则同一个卡片换源后名次含义就变了。
   * `built` 是同一个 spec 的 `build` 结果 —— 给了标的就不重排（那是时间序列）。
   */
  readonly arrange?: (
    rows: ReadonlyArray<Readonly<Record<string, unknown>>>,
    built: { readonly ticker?: string },
  ) => ReadonlyArray<Readonly<Record<string, unknown>>>;
  /**
   * 把 dataset 参数翻成上游参数。
   * @param params - 已规范化的 dataset 参数。
   * @param context - 当前时钟（交易日历的缺省年份用它）。
   * @returns 上游参数与回显用的标的。
   */
  build(params: Readonly<Record<string, unknown>>, context: TableContext): TableBuild;
}

/** `build` 的返回值。 */
interface TableBuild {
  readonly params?: Readonly<Record<string, string | number>>;
  readonly ticker?: string;
  /** 本地要切到多少行（上游不认这个参数）。 */
  readonly limit: number;
  /** 日期由「最近一个交易日」决定（上游按交易日发布，当天可能是空的）。 */
  readonly latest?: true;
}

/** `build` 能看到的上下文。 */
interface TableContext {
  readonly now: () => number;
}

/** 通用日期/行数参数说明（各表共用同一套写法，避免各写一份措辞）。 */
const DATE_PARAMS = {
  startDate: { type: 'string', description: '起始日期 YYYY-MM-DD（缺省由上游决定）' },
  endDate: { type: 'string', description: '结束日期 YYYY-MM-DD' },
  limit: { type: 'integer', minimum: 1, maximum: MAX_LIMIT, description: `行数，缺省 ${DEFAULT_LIMIT}` },
} as const;

/** 通用标的三参数（ticker + 交易所推断）。 */
const TICKER_PARAMS = {
  ticker: { type: 'string', description: '6 位 A 股代码，例如 600519（也认 600519.SH）' },
  exchange: { type: 'string', enum: ['sh', 'sz', 'bj'], description: '交易所；裸码时会自动按号段推断' },
} as const;

/** 交易所 → 两融表的 `exchange_id` 口径。 */
const MARGIN_EXCHANGE: Readonly<Record<TushareExchange, string>> = Object.freeze({
  SH: 'SSE',
  SZ: 'SZSE',
  BJ: 'BSE',
});

/**
 * 交易日历表的交易所集合。
 *
 * 它比股票面宽：中金所与四家商品交易所各有自己的日历（节假日相同、调休不同），
 * 所以这一列不套 `exchangeParam` 的股票号段。
 */
const CALENDAR_EXCHANGES = ['SSE', 'SZSE', 'BSE', 'CFFEX', 'SHFE', 'CZCE', 'DCE', 'INE'] as const;

/** 北京时间的年份：交易日历的缺省窗口按它取。 */
function beijingYear(now: number): number {
  return new Date(now + 8 * 3_600_000).getUTCFullYear();
}

/** 一年日历的缺省窗口（`YYYY0101` – `YYYY1231`）。 */
function yearWindow(now: number): { readonly start: string; readonly end: string } {
  const year = String(beijingYear(now));
  return { start: `${year}0101`, end: `${year}1231` };
}

/** 两张按公告日发布的表要求「至少一个收窄条件」时的那条报错。 */
function needNarrowing(what: string, hints: string): TushareError {
  return new TushareError(
    'bad-args',
    `${what} 需要至少一个收窄条件（${hints}），否则是一次全市场全历史的请求`,
  );
}

/**
 * 日频表的公共装配：给了日期就按日期查，没给就落到**最近一个交易日**。
 *
 * `extra` 是业务收窄条件（`exchange_id` / `limit_type` / `ts_code`），它必须在两种模式
 * 下都发 —— 否则「回退到最近一天」会把只筛沪市的那个条件丢掉。
 * @param input - 已解析的日期、额外条件、回显标的与 dataset 参数（取 `limit`）。
 * @returns `build` 的结果。
 */
function windowedBuild(input: {
  readonly params: Readonly<Record<string, unknown>>;
  readonly dates: {
    readonly tradeDate?: string;
    readonly startDate?: string;
    readonly endDate?: string;
  };
  readonly extra?: Readonly<Record<string, string | number>>;
  readonly ticker?: string;
}): TableBuild {
  const { dates } = input;
  const params = {
    ...(input.extra ?? {}),
    ...(dates.tradeDate === undefined ? {} : { trade_date: dates.tradeDate }),
    ...(dates.startDate === undefined ? {} : { start_date: dates.startDate }),
    ...(dates.endDate === undefined ? {} : { end_date: dates.endDate }),
  };
  const latest = dates.tradeDate === undefined && dates.startDate === undefined && dates.endDate === undefined;
  return {
    ...(input.ticker === undefined ? {} : { ticker: input.ticker }),
    limit: limitParam(input.params),
    ...(latest ? { latest: true as const } : {}),
    params,
  };
}

/** 所有表的规格（顺序即注册顺序）。 */
const SPECS: readonly TableSpec[] = [
  {
    id: DAILY_BASIC_DATASET,
    api: 'daily_basic',
    title: { zh: '每日指标（估值）', en: 'Daily valuation' },
    description: {
      zh: 'PE/PB/PS/股息率、换手率、量比、总市值/流通市值与股本。给 ticker 看单只的时间序列，给 tradeDate 看某天全市场',
      en: 'PE/PB/PS/dividend yield, turnover, volume ratio, market cap and share counts. Pass ticker for one symbol over time or tradeDate for the whole market on one day',
    },
    params: {
      ticker: { type: 'string', description: '6 位 A 股代码，例如 600519（也认 600519.SH）' },
      exchange: { type: 'string', enum: ['sh', 'sz', 'bj'], description: '交易所；裸码时会自动按号段推断' },
      tradeDate: { type: 'string', description: '交易日 YYYY-MM-DD（与 ticker 二选一）' },
      ...DATE_PARAMS,
    },
    build(params) {
      const ticker = tickerParam(params);
      const tradeDate = dayParam(params, 'tradeDate');
      const startDate = dayParam(params, 'startDate');
      const endDate = dayParam(params, 'endDate');
      if (ticker === undefined && tradeDate === undefined) {
        throw new TushareError('bad-args', 'daily-basic 需要 ticker 或 tradeDate 之一（否则是一次全市场全历史的请求）');
      }
      return {
        ...(ticker === undefined ? {} : { ticker: ticker.ticker }),
        limit: limitParam(params),
        params: {
          ...(ticker === undefined ? {} : { ts_code: ticker.tsCode }),
          ...(tradeDate === undefined ? {} : { trade_date: tradeDate }),
          ...(startDate === undefined ? {} : { start_date: startDate }),
          ...(endDate === undefined ? {} : { end_date: endDate }),
        },
      };
    },
  },
  {
    id: FINANCIALS_DATASET,
    api: 'income',
    title: { zh: '财务三表', en: 'Financial statements' },
    description: {
      zh: '利润表 / 资产负债表 / 现金流量表（金额单位：元）。按 statement 选表，按 ticker 取该股的报表期',
      en: 'Income statement / balance sheet / cash flow (amounts in CNY). Pick the statement and the symbol',
    },
    params: {
      ticker: { type: 'string', description: '6 位 A 股代码，例如 600519（也认 600519.SH）' },
      exchange: { type: 'string', enum: ['sh', 'sz', 'bj'], description: '交易所；裸码时会自动按号段推断' },
      statement: { type: 'string', enum: [...FINANCIAL_STATEMENTS], description: 'income / balancesheet / cashflow，缺省 income' },
      period: { type: 'string', description: '财报期 YYYYMMDD（如 20251231），可选' },
      ...DATE_PARAMS,
    },
    build(params) {
      const ticker = requireTicker(params);
      const statement = enumParam<FinancialStatement>(params, 'statement', FINANCIAL_STATEMENTS, 'income');
      const period = dayParam(params, 'period');
      const startDate = dayParam(params, 'startDate');
      const endDate = dayParam(params, 'endDate');
      return {
        ticker: ticker.ticker,
        limit: limitParam(params),
        params: {
          ts_code: ticker.tsCode,
          ...(period === undefined ? {} : { period }),
          ...(startDate === undefined ? {} : { start_date: startDate }),
          ...(endDate === undefined ? {} : { end_date: endDate }),
        },
      };
    },
    apiOf(params) {
      const statement = enumParam<FinancialStatement>(params, 'statement', FINANCIAL_STATEMENTS, 'income');
      return STATEMENT_API[statement];
    },
  },
  {
    id: FINA_INDICATOR_DATASET,
    api: 'fina_indicator',
    title: { zh: '财务指标', en: 'Financial indicators' },
    description: {
      zh: 'ROE/ROA、毛利率/净利率、周转率、同比增速、每股指标等（百分比字段是百分数，例如 12.3 表示 12.3%）',
      en: 'ROE/ROA, margins, turnover, YoY growth and per-share items (percent fields are percentages, e.g. 12.3 means 12.3%)',
    },
    params: {
      ticker: { type: 'string', description: '6 位 A 股代码，例如 600519（也认 600519.SH）' },
      exchange: { type: 'string', enum: ['sh', 'sz', 'bj'], description: '交易所；裸码时会自动按号段推断' },
      period: { type: 'string', description: '财报期 YYYYMMDD，可选' },
      ...DATE_PARAMS,
    },
    build(params) {
      const ticker = requireTicker(params);
      const period = dayParam(params, 'period');
      const startDate = dayParam(params, 'startDate');
      const endDate = dayParam(params, 'endDate');
      return {
        ticker: ticker.ticker,
        limit: limitParam(params),
        params: {
          ts_code: ticker.tsCode,
          ...(period === undefined ? {} : { period }),
          ...(startDate === undefined ? {} : { start_date: startDate }),
          ...(endDate === undefined ? {} : { end_date: endDate }),
        },
      };
    },
  },
  {
    id: MONEYFLOW_DATASET,
    api: 'moneyflow',
    title: { zh: '个股资金流', en: 'Individual money flow' },
    description: {
      zh: '按单笔金额分四档（小/中/大/特大）的买卖量与额（金额单位：万元），以及净流入',
      en: 'Buy/sell volume and amount by order size (small/medium/large/extra-large), amounts in CNY 10k, plus net inflow',
    },
    params: {
      ticker: { type: 'string', description: '6 位 A 股代码，例如 600519（也认 600519.SH）' },
      exchange: { type: 'string', enum: ['sh', 'sz', 'bj'], description: '交易所；裸码时会自动按号段推断' },
      ...DATE_PARAMS,
    },
    build(params) {
      const ticker = requireTicker(params);
      const startDate = dayParam(params, 'startDate');
      const endDate = dayParam(params, 'endDate');
      return {
        ticker: ticker.ticker,
        limit: limitParam(params),
        params: {
          ts_code: ticker.tsCode,
          ...(startDate === undefined ? {} : { start_date: startDate }),
          ...(endDate === undefined ? {} : { end_date: endDate }),
        },
      };
    },
  },
  {
    id: TOP_LIST_DATASET,
    api: 'top_list',
    title: { zh: '龙虎榜', en: 'Dragon-tiger list' },
    description: {
      zh: '每日龙虎榜统计单：上榜原因、买卖前五席位合计、净买入、换手与流通市值（金额单位：元）。上游按交易日给全市场，也可只筛一只',
      en: 'Daily exchange disclosure list: reason, top-5 buy/sell totals, net buy, turnover and float market cap (amounts in CNY). Upstream serves it per trading day, optionally filtered by symbol',
    },
    params: {
      tradeDate: { type: 'string', description: '交易日 YYYY-MM-DD（缺省取最近一个交易日）' },
      ticker: { type: 'string', description: '只看这只标的（可选，6 位代码）' },
      limit: DATE_PARAMS.limit,
    },
    build(params) {
      const tradeDate = dayParam(params, 'tradeDate');
      const ticker = tickerParam(params);
      if (tradeDate === undefined && ticker === undefined) {
        // 龙虎榜按交易日发布：不指定就落到最近一个交易日，而不是今天。
        return { latest: true, limit: limitParam(params) };
      }
      return {
        ...(ticker === undefined ? {} : { ticker: ticker.ticker }),
        limit: limitParam(params),
        params: {
          ...(tradeDate === undefined ? {} : { trade_date: tradeDate }),
          ...(ticker === undefined ? {} : { ts_code: ticker.tsCode }),
        },
      };
    },
  },
  {
    id: HOLDER_NUMBER_DATASET,
    api: 'stk_holdernumber',
    title: { zh: '股东户数', en: 'Holder count' },
    description: {
      zh: '股东户数随公告日的序列（户数下降通常意味着筹码集中）。不是财报字段，公告日可能不对称',
      en: 'Shareholder count over disclosure dates (a falling count often means concentration). Disclosure dates are irregular',
    },
    params: {
      ticker: { type: 'string', description: '6 位 A 股代码，例如 600519（也认 600519.SH）' },
      exchange: { type: 'string', enum: ['sh', 'sz', 'bj'], description: '交易所；裸码时会自动按号段推断' },
      ...DATE_PARAMS,
    },
    build(params) {
      const ticker = requireTicker(params);
      const startDate = dayParam(params, 'startDate');
      const endDate = dayParam(params, 'endDate');
      return {
        ticker: ticker.ticker,
        limit: limitParam(params),
        params: {
          ts_code: ticker.tsCode,
          ...(startDate === undefined ? {} : { start_date: startDate }),
          ...(endDate === undefined ? {} : { end_date: endDate }),
        },
      };
    },
  },
  {
    id: DIVIDEND_DATASET,
    api: 'dividend',
    title: { zh: '分红送股', en: 'Dividends & splits' },
    description: {
      zh: '每股送转/派息（税前税后）、除权除息日、股权登记日与实施进度。`div_proc` 为「实施」的行才是真正落地的方案',
      en: 'Per-share dividend/split, ex-date, record date and progress. Rows whose div_proc is 实施 are the ones actually carried out',
    },
    params: {
      ticker: { type: 'string', description: '6 位 A 股代码，例如 600519（也认 600519.SH）' },
      exchange: { type: 'string', enum: ['sh', 'sz', 'bj'], description: '交易所；裸码时会自动按号段推断' },
      ...DATE_PARAMS,
    },
    build(params) {
      const ticker = requireTicker(params);
      const startDate = dayParam(params, 'startDate');
      const endDate = dayParam(params, 'endDate');
      return {
        ticker: ticker.ticker,
        limit: limitParam(params),
        params: {
          ts_code: ticker.tsCode,
          ...(startDate === undefined ? {} : { start_date: startDate }),
          ...(endDate === undefined ? {} : { end_date: endDate }),
        },
      };
    },
  },
  {
    id: MARGIN_DATASET,
    api: 'margin',
    title: { zh: '两融交易汇总', en: 'Margin trading totals' },
    description: {
      zh: '按交易所的融资余额/买入/偿还、融券余额/卖出量与余量（金额单位：元）。深交所与北交所的周五数据在下周一上午更新',
      en: 'Margin balance, buys, repayments, short balance and short volume per exchange (amounts in CNY). SZSE and BSE Friday figures land on Monday morning',
    },
    params: {
      tradeDate: { type: 'string', description: '交易日 YYYY-MM-DD（缺省取最近一个交易日）' },
      exchange: { type: 'string', enum: ['sh', 'sz', 'bj'], description: '只要这一家；缺省给三家全部' },
      ...DATE_PARAMS,
    },
    build(params) {
      const exchange = exchangeParam(params);
      return windowedBuild({
        params,
        dates: {
          tradeDate: dayParam(params, 'tradeDate'),
          startDate: dayParam(params, 'startDate'),
          endDate: dayParam(params, 'endDate'),
        },
        ...(exchange === undefined ? {} : { extra: { exchange_id: MARGIN_EXCHANGE[exchange] } }),
      });
    },
  },
  {
    id: MARGIN_DETAIL_DATASET,
    api: 'margin_detail',
    title: { zh: '两融明细', en: 'Margin detail' },
    description: {
      zh: '按标的的融资余额/买入额、融券余额/余量（金额单位：元；名称列 2019-09-10 起才有）。沪深京都在这一张表里；不给 ticker 时按融资余额倒序、`limit` 取前 N，与行情页「两融」主源同口径',
      en: 'Per-symbol margin balance and buys plus short balance (amounts in CNY; the name column exists since 2019-09-10). Covers all three exchanges; without a ticker the rows are ranked by margin balance and limit keeps the top N, matching the A-share margin card',
    },
    params: {
      ...TICKER_PARAMS,
      tradeDate: { type: 'string', description: '交易日 YYYY-MM-DD（缺省取最近一个交易日）' },
      ...DATE_PARAMS,
    },
    arrange(rows, built) {
      if (built.ticker !== undefined) return rows;
      return [...rows].sort((left, right) =>
        (lenientNumberOf(right['rzye']) ?? Number.NEGATIVE_INFINITY)
        - (lenientNumberOf(left['rzye']) ?? Number.NEGATIVE_INFINITY));
    },
    build(params) {
      const ticker = tickerParam(params);
      return windowedBuild({
        params,
        dates: {
          tradeDate: dayParam(params, 'tradeDate'),
          startDate: dayParam(params, 'startDate'),
          endDate: dayParam(params, 'endDate'),
        },
        ...(ticker === undefined ? {} : { extra: { ts_code: ticker.tsCode }, ticker: ticker.ticker }),
      });
    },
  },
  {
    id: LIMIT_LIST_DATASET,
    api: 'limit_list_d',
    title: { zh: '涨停/跌停/炸板池', en: 'Limit-up, limit-down and broken boards' },
    description: {
      zh: '按交易日的涨停（U）/跌停（D）/炸板（Z）清单：连板数、封单额、首次与最后封板时间、炸板次数、涨停统计（金额单位：元）。2020 年起，不含 ST',
      en: 'Per-day limit-up (U) / limit-down (D) / broken-board (Z) lists with streak, seal amount, first and last seal time, broken times and the N/T stat (amounts in CNY). Data from 2020, ST excluded',
    },
    params: {
      tradeDate: { type: 'string', description: '交易日 YYYY-MM-DD（缺省取最近一个交易日）' },
      type: { type: 'string', enum: ['U', 'D', 'Z'], description: 'U 涨停 / D 跌停 / Z 炸板，缺省 U' },
      ...TICKER_PARAMS,
      startDate: DATE_PARAMS.startDate,
      endDate: DATE_PARAMS.endDate,
      limit: DATE_PARAMS.limit,
    },
    build(params) {
      const type = enumParam<'U' | 'D' | 'Z'>(params, 'type', ['U', 'D', 'Z'], 'U');
      const ticker = tickerParam(params);
      const exchange = exchangeParam(params);
      return windowedBuild({
        params,
        dates: {
          tradeDate: dayParam(params, 'tradeDate'),
          startDate: dayParam(params, 'startDate'),
          endDate: dayParam(params, 'endDate'),
        },
        extra: {
          limit_type: type,
          ...(ticker === undefined ? {} : { ts_code: ticker.tsCode }),
          ...(exchange === undefined ? {} : { exchange }),
        },
        ...(ticker === undefined ? {} : { ticker: ticker.ticker }),
      });
    },
  },
  {
    id: STK_LIMIT_DATASET,
    api: 'stk_limit',
    title: { zh: '每日涨跌停价格', en: 'Daily price limits' },
    description: {
      zh: '每个交易日的涨停价/跌停价与昨收（元），全市场口径含 B 股与基金；打板距离与炸板判定用得上',
      en: 'Limit-up and limit-down prices plus previous close (CNY) for every trading day; the whole market includes B-shares and funds. Used for seal distance and broken-board checks',
    },
    params: {
      tradeDate: { type: 'string', description: '交易日 YYYY-MM-DD（缺省取最近一个交易日）' },
      ...TICKER_PARAMS,
      ...DATE_PARAMS,
    },
    build(params) {
      const ticker = tickerParam(params);
      return windowedBuild({
        params,
        dates: {
          tradeDate: dayParam(params, 'tradeDate'),
          startDate: dayParam(params, 'startDate'),
          endDate: dayParam(params, 'endDate'),
        },
        ...(ticker === undefined ? {} : { extra: { ts_code: ticker.tsCode }, ticker: ticker.ticker }),
      });
    },
  },
  {
    id: SHARE_FLOAT_DATASET,
    api: 'share_float',
    title: { zh: '限售股解禁', en: 'Share lock-up releases' },
    description: {
      zh: '按公告日/解禁日的解禁明细：解禁股数（股）、占总股本比率（%）、股东名称与股份类型。120 积分就能调，是本包里门槛最低的一张表',
      en: 'Lock-up releases by disclosure or release date: shares unlocked, ratio of total shares (%), holder name and share type. Available from 120 credits — the cheapest table in this package',
    },
    params: {
      ...TICKER_PARAMS,
      annDate: { type: 'string', description: '公告日 YYYY-MM-DD' },
      floatDate: { type: 'string', description: '解禁日 YYYY-MM-DD' },
      startDate: { type: 'string', description: '解禁起始日 YYYY-MM-DD' },
      endDate: { type: 'string', description: '解禁结束日 YYYY-MM-DD' },
      limit: DATE_PARAMS.limit,
    },
    build(params) {
      const ticker = tickerParam(params);
      const annDate = dayParam(params, 'annDate');
      const floatDate = dayParam(params, 'floatDate');
      const startDate = dayParam(params, 'startDate');
      const endDate = dayParam(params, 'endDate');
      if (ticker === undefined && annDate === undefined) {
        // 上游对这一张的硬要求就是「ts_code 与 ann_date 必填一项」；float_date / 日期区间
        // 只是附加过滤，单靠它们上游会拒。
        throw needNarrowing('share-float', 'ticker / annDate 之一');
      }
      return {
        ...(ticker === undefined ? {} : { ticker: ticker.ticker }),
        limit: limitParam(params),
        params: {
          ...(ticker === undefined ? {} : { ts_code: ticker.tsCode }),
          ...(annDate === undefined ? {} : { ann_date: annDate }),
          ...(floatDate === undefined ? {} : { float_date: floatDate }),
          ...(startDate === undefined ? {} : { start_date: startDate }),
          ...(endDate === undefined ? {} : { end_date: endDate }),
        },
      };
    },
  },
  {
    id: BLOCK_TRADE_DATASET,
    api: 'block_trade',
    title: { zh: '大宗交易', en: 'Block trades' },
    description: {
      zh: '按交易日的大宗交易：成交价、成交量（万股）、成交额（万元）、买卖双方营业部。单次上限 1000 行',
      en: 'Block trades per trading day: price, volume (10k shares), amount (CNY 10k) and both seats. Up to 1000 rows per call',
    },
    params: {
      tradeDate: { type: 'string', description: '交易日 YYYY-MM-DD（缺省取最近一个交易日）' },
      ...TICKER_PARAMS,
      ...DATE_PARAMS,
    },
    build(params) {
      const ticker = tickerParam(params);
      return windowedBuild({
        params,
        dates: {
          tradeDate: dayParam(params, 'tradeDate'),
          startDate: dayParam(params, 'startDate'),
          endDate: dayParam(params, 'endDate'),
        },
        ...(ticker === undefined ? {} : { extra: { ts_code: ticker.tsCode }, ticker: ticker.ticker }),
      });
    },
  },
  {
    id: HOLDER_TRADE_DATASET,
    api: 'stk_holdertrade',
    title: { zh: '股东增减持', en: 'Holder increases and decreases' },
    description: {
      zh: '重要股东与高管的增减持：变动数量、占流通比例（%）、变动后持股、均价与进程（预案/实施）。监管披露口径，按公告日发布',
      en: 'Increases and decreases by major holders and executives: volume, ratio of float (%), holdings after, average price and stage. Exchange disclosure, published by announcement date',
    },
    params: {
      ...TICKER_PARAMS,
      annDate: { type: 'string', description: '公告日 YYYY-MM-DD' },
      startDate: DATE_PARAMS.startDate,
      endDate: DATE_PARAMS.endDate,
      tradeType: { type: 'string', enum: ['IN', 'DE'], description: 'IN 增持 / DE 减持' },
      holderType: { type: 'string', enum: ['C', 'P', 'G'], description: 'C 公司 / P 个人 / G 高管' },
      limit: DATE_PARAMS.limit,
    },
    build(params) {
      const ticker = tickerParam(params);
      const annDate = dayParam(params, 'annDate');
      const startDate = dayParam(params, 'startDate');
      const endDate = dayParam(params, 'endDate');
      const tradeType = params['tradeType'] === undefined || params['tradeType'] === null
        ? undefined
        : enumParam<'IN' | 'DE'>(params, 'tradeType', ['IN', 'DE'], 'IN');
      const holderType = params['holderType'] === undefined || params['holderType'] === null
        ? undefined
        : enumParam<'C' | 'P' | 'G'>(params, 'holderType', ['C', 'P', 'G'], 'C');
      if (ticker === undefined && annDate === undefined && startDate === undefined) {
        throw needNarrowing('holder-trade', 'ticker / annDate / startDate 之一');
      }
      return {
        ...(ticker === undefined ? {} : { ticker: ticker.ticker }),
        limit: limitParam(params),
        params: {
          ...(ticker === undefined ? {} : { ts_code: ticker.tsCode }),
          ...(annDate === undefined ? {} : { ann_date: annDate }),
          ...(startDate === undefined ? {} : { start_date: startDate }),
          ...(endDate === undefined ? {} : { end_date: endDate }),
          ...(tradeType === undefined ? {} : { trade_type: tradeType }),
          ...(holderType === undefined ? {} : { holder_type: holderType }),
        },
      };
    },
  },
  {
    id: SUSPEND_DATASET,
    api: 'suspend_d',
    title: { zh: '每日停复牌', en: 'Suspensions and resumptions' },
    description: {
      zh: '按交易日的停牌（S）/复牌（R）清单，日内停牌带时间段（`09:30-10:00`）。一天更新若干次，盘前与盘后都有',
      en: 'Suspensions (S) and resumptions (R) per trading day; intraday halts carry a window like 09:30-10:00. Updated several times a day',
    },
    params: {
      tradeDate: { type: 'string', description: '交易日 YYYY-MM-DD（缺省取最近一个交易日）' },
      ...TICKER_PARAMS,
      type: { type: 'string', enum: ['S', 'R'], description: 'S 停牌 / R 复牌；缺省两种都要' },
      ...DATE_PARAMS,
    },
    build(params) {
      const ticker = tickerParam(params);
      const type = params['type'] === undefined || params['type'] === null
        ? undefined
        : enumParam<'S' | 'R'>(params, 'type', ['S', 'R'], 'S');
      return windowedBuild({
        params,
        dates: {
          tradeDate: dayParam(params, 'tradeDate'),
          startDate: dayParam(params, 'startDate'),
          endDate: dayParam(params, 'endDate'),
        },
        extra: {
          ...(ticker === undefined ? {} : { ts_code: ticker.tsCode }),
          ...(type === undefined ? {} : { suspend_type: type }),
        },
        ...(ticker === undefined ? {} : { ticker: ticker.ticker }),
      });
    },
  },
  {
    id: TRADE_CALENDAR_DATASET,
    api: 'trade_cal',
    title: { zh: '交易日历', en: 'Trading calendar' },
    description: {
      zh: '按交易所的交易日历：`is_open` 与上一交易日（`pretrade_date`）。缺省给本自然年；交易所可选上交所/深交所/北交所/中金所与四家商品所',
      en: 'Trading calendar per exchange: is_open plus the previous trading day. Defaults to the current calendar year; exchanges cover the stock and futures venues',
    },
    params: {
      exchange: {
        type: 'string',
        enum: [...CALENDAR_EXCHANGES],
        description: '交易所，缺省 SSE；A 股三家同一份，期货各家另有调休',
      },
      startDate: { type: 'string', description: '起始日 YYYY-MM-DD（缺省本自然年 1 月 1 日）' },
      endDate: { type: 'string', description: '结束日 YYYY-MM-DD（缺省本自然年 12 月 31 日）' },
      isOpen: { type: 'boolean', description: '只取交易日（true）或只取休市日（false）；缺省全部' },
    },
    build(params, context) {
      const raw = params['exchange'];
      let exchange = 'SSE';
      if (raw !== undefined && raw !== null) {
        if (typeof raw !== 'string') throw new TushareError('bad-args', 'exchange 必须是字符串');
        const text = raw.trim().toUpperCase();
        if (text !== '') {
          if (!CALENDAR_EXCHANGES.includes(text as (typeof CALENDAR_EXCHANGES)[number])) {
            throw new TushareError('bad-args', `exchange 只能是 ${CALENDAR_EXCHANGES.join(' / ')}`);
          }
          exchange = text;
        }
      }
      const window = yearWindow(context.now());
      const startDate = dayParam(params, 'startDate') ?? window.start;
      const endDate = dayParam(params, 'endDate') ?? window.end;
      const isOpen = params['isOpen'];
      return {
        // 一年 365 行上下，不按行截断：截断会让「要一年」静默变成半年。
        limit: MAX_LIMIT,
        params: {
          exchange,
          start_date: startDate,
          end_date: endDate,
          ...(typeof isOpen === 'boolean' ? { is_open: isOpen ? '1' : '0' } : {}),
        },
      };
    },
  },
  {
    id: TOP_INST_DATASET,
    api: 'top_inst',
    title: { zh: '龙虎榜机构席位', en: 'Dragon-tiger institution seats' },
    description: {
      zh: '龙虎榜的机构/营业部席位明细：买卖方向、买卖额（元）、占比、净额与上榜理由。与 `top-list` 成对，后者是汇总、这张是逐席位',
      en: 'Per-seat detail of the daily top list: side, buy/sell amounts (CNY), ratios, net and reason. Pairs with top_list (totals) — this one is per seat',
    },
    params: {
      tradeDate: { type: 'string', description: '交易日 YYYY-MM-DD（缺省取最近一个交易日）' },
      ...TICKER_PARAMS,
      limit: DATE_PARAMS.limit,
    },
    build(params) {
      const tradeDate = dayParam(params, 'tradeDate');
      const ticker = tickerParam(params);
      if (tradeDate === undefined) {
        return {
          ...(ticker === undefined ? {} : { ticker: ticker.ticker }),
          latest: true,
          limit: limitParam(params),
          params: { ...(ticker === undefined ? {} : { ts_code: ticker.tsCode }) },
        };
      }
      return {
        ...(ticker === undefined ? {} : { ticker: ticker.ticker }),
        limit: limitParam(params),
        params: {
          trade_date: tradeDate,
          ...(ticker === undefined ? {} : { ts_code: ticker.tsCode }),
        },
      };
    },
  },
  {
    id: CYQ_DATASET,
    api: 'cyq_perf',
    title: { zh: '筹码成本与胜率', en: 'Chip cost and win rate' },
    description: {
      zh: '每日筹码分布：5/15/50/85/95 分位成本、加权平均成本、历史高低点与胜率（元）。2018-02 起，按三角分布法推算',
      en: 'Daily chip distribution: 5/15/50/85/95 percentile cost, weighted average cost, historical range and win rate (CNY). Since 2018-02, triangular distribution model',
    },
    params: {
      ...TICKER_PARAMS,
      tradeDate: { type: 'string', description: '交易日 YYYY-MM-DD' },
      ...DATE_PARAMS,
    },
    build(params) {
      const ticker = requireTicker(params);
      const tradeDate = dayParam(params, 'tradeDate');
      const startDate = dayParam(params, 'startDate');
      const endDate = dayParam(params, 'endDate');
      return {
        ticker: ticker.ticker,
        limit: limitParam(params),
        params: {
          ts_code: ticker.tsCode,
          ...(tradeDate === undefined ? {} : { trade_date: tradeDate }),
          ...(startDate === undefined ? {} : { start_date: startDate }),
          ...(endDate === undefined ? {} : { end_date: endDate }),
        },
      };
    },
  },
];

/** 日频表的轮询下限与读缓存（上游按分钟限频，页面 5 秒一轮会把额度烧光）。 */
const DAILY_INTERVAL_MS = 60_000;

/**
 * 造这一整套只读 dataset。
 * @param options - 凭据、源站与客户端。
 * @returns dataset 列表（顺序即 SPECS 的顺序，指数估值在最后）。
 */
export function tushareDatasets(options: DatasetOptions = {}): readonly DatasetProvider[] {
  const client = options.client ?? createTushareClient(
    options.origin === undefined ? {} : { origin: options.origin },
  );
  const now = options.now ?? Date.now;

  /*
   * `index_dailybasic` 只覆盖上游文档枚举的那几只宽基指数，且**没有** PS 与股息率列
   * （doc_id=128 的字段表里只有 pe / pe_ttm / pb 与市值、股本、换手率）。
   * 单位是元 —— 与 `daily_basic` 的万元不同，这里乘 10000 会让市值大四个数量级。
   */
  const indexValuation: DatasetProvider = {
    id: INDEX_VALUATION_DATASET,
    title: { zh: '指数估值（TuShare）', en: 'Index valuation (TuShare)' },
    description: {
      zh: '上证综指/深证成指/沪深 300/上证 50/中证 500/中证 1000/中小板指/创业板指/创业板 50/科创 50 的 PE-TTM、PB 与总市值（index_dailybasic；需 Token）',
      en: 'PE-TTM, PB and market cap for the SSE, SZSE, CSI 300/500/1000, SSE 50, SME, ChiNext and STAR 50 indices (index_dailybasic; token required)',
    },
    params: {
      index: { type: 'string', description: '6 位指数代码，例如 000300' },
    },
    minIntervalMs: DAILY_INTERVAL_MS,
    cacheTtlMs: DAILY_INTERVAL_MS,
    async read(ctx: DatasetReadContext): Promise<IndexValuationPayload> {
      const token = await resolveToken(options);
      if (token === undefined) throw missingTokenError();
      const raw = ctx.params['index'];
      const index = typeof raw === 'string' ? raw.trim() : '';
      if (!/^\d{6}$/u.test(index)) throw new TushareError('bad-args', 'index 必须是 6 位指数代码');
      const tsCode = INDEX_VALUATION_TS_CODES[index];
      if (tsCode === undefined) {
        // 猜一个 ts_code 只会换回空表，而空表会被场景当成「读到了、只是没有值」。
        throw new TushareError(
          'not-covered',
          `TuShare 的指数估值不覆盖 ${index}；支持 ${Object.keys(INDEX_VALUATION_TS_CODES).join(' / ')}`,
        );
      }
      // 只取最近 90 天：指数日频表不带日期条件会回整段历史（单次上限 3000 行）。
      const end = now();
      const start = end - 90 * 24 * 60 * 60 * 1_000;
      const table = await client.call(ctx.port, {
        api: 'index_dailybasic',
        params: { ts_code: tsCode, start_date: ymdOf(start), end_date: ymdOf(end) },
        token,
      });
      const latest = [...table.rows].sort((left, right) =>
        String(right['trade_date'] ?? '').localeCompare(String(left['trade_date'] ?? '')))[0];
      if (latest === undefined) {
        // 空表是「这只指数上游没给数」，不是「估值是 0」：交给场景换下一个候选。
        throw new TushareError('not-covered', `TuShare 的 index_dailybasic 最近 90 天没有 ${tsCode} 的数据`);
      }
      const day = String(latest['trade_date'] ?? '');
      const asOf = /^\d{8}$/u.test(day) ? `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}` : undefined;
      const number = (field: string): number | undefined => optionalNumberOf(latest[field], `${tsCode} 的 ${field}`);
      const peTtm = number('pe_ttm');
      const pb = number('pb');
      const marketCap = number('total_mv');
      return {
        market: 'cn',
        index,
        ...(asOf === undefined ? {} : { asOf }),
        ...(peTtm === undefined ? {} : { peTtm }),
        ...(pb === undefined ? {} : { pb }),
        ...(marketCap === undefined ? {} : { marketCap }),
      };
    },
    classifyError(error: unknown) {
      if (!(error instanceof TushareError)) return undefined;
      if (error.code === 'unconfigured' || error.code === 'rate-limited' || error.code === 'not-covered') {
        return error.code;
      }
      return undefined;
    },
  };

  return [...SPECS.map((spec) => ({
    id: spec.id,
    title: spec.title,
    description: spec.description,
    params: spec.params,
    minIntervalMs: DAILY_INTERVAL_MS,
    cacheTtlMs: DAILY_INTERVAL_MS,
    async read(ctx: DatasetReadContext): Promise<TushareTablePayload> {
      const token = await resolveToken(options);
      if (token === undefined) throw missingTokenError();
      const built = spec.build(ctx.params, { now });
      const api = spec.apiOf === undefined ? spec.api : spec.apiOf(ctx.params);
      const table = built.latest === true
        ? await latestTradingRows(client, ctx.port, {
          api,
          token,
          // 收窄条件（exchange_id / limit_type / ts_code …）必须带进回退里，否则
          // 「最近一个交易日」会把这家交易所的两融换成三家合计。
          ...(built.params === undefined ? {} : { params: built.params }),
          now,
        })
        : await client.call(ctx.port, { api, params: built.params ?? {}, token });
      return {
        api,
        ...(built.ticker === undefined ? {} : { ticker: built.ticker }),
        fields: table.fields,
        rows: (spec.arrange === undefined ? table.rows : spec.arrange(table.rows, built)).slice(0, built.limit),
      };
    },
    classifyError(error: unknown) {
      if (!(error instanceof TushareError)) return undefined;
      if (error.code === 'unconfigured' || error.code === 'rate-limited' || error.code === 'not-covered') {
        return error.code;
      }
      return undefined;
    },
  })), indexValuation];
}
