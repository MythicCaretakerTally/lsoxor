// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 批量报价契约：provider 的 `QuoteFacet` 与 host 的通用 quote 面共用。
 *
 * 这是行情面，不属于 detail；`QuoteRow` 只保留行情字段，name/stale/spark 等
 * 自选展示字段由消费方补。
 *
 * @module dsh-invest/shared/invest/quote
 */

import { instrumentRefKey, type MarketKey } from './identity.ts';

/** 行契约：`WatchlistQuote` 的非可选字段，订阅总是带上。 */
export const ROW_CONTRACT_FIELDS = ['price', 'prev-close', 'pct', 'chg'] as const;

/** 可选基础字段：只随可见列请求。 */
export const OPTIONAL_QUOTE_FIELDS = ['amount', 'volume'] as const;

/** 基础字段全集（旧 `read(ids)` 路径与 `caps.fields` 的默认支持集）。 */
export const BASE_QUOTE_FIELDS = [...ROW_CONTRACT_FIELDS, ...OPTIONAL_QUOTE_FIELDS] as const;

/** 字段 id：小写 kebab，可选 `<plugin>:` 前缀。 */
const QUOTE_FIELD_ID = /^[a-z][a-z0-9-]*(?::[a-z][a-z0-9-]*)?$/;

/**
 * 一个值是不是合法字段 id。
 * @param value - 待判定的值。
 * @returns 合法时为 true。
 */
export function isQuoteFieldId(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 64 && QUOTE_FIELD_ID.test(value);
}

/** 一条订阅行：venue/ticker 必有,market 可选;`key` 由它们拼出。 */
export interface QuoteReadRow {
  /** 对齐键(`instrumentRefKey`);**不是**身份来源。 */
  readonly key: string;
  /** 场所 id。 */
  readonly venue: string;
  /** 源侧 ticker(不含 venue / 市场段)。 */
  readonly ticker: string;
  readonly market?: string;
}

/**
 * 报价身份：venue + 源侧 ticker + 可选规范市场键。
 *
 * 入参与回包共用这一份。回包不再用 `venue:ticker` 串当身份；对齐需要的键由
 * `instrumentRefKey` 从这三个字段拼出，provider 只回显字段。
 */
export interface QuoteTarget {
  /** 场所 id。 */
  readonly venue: string;
  /** 源侧 ticker（不含 venue / 市场段）。 */
  readonly ticker: string;
  /** 规范市场键；同一 venue 多市场时用它。 */
  readonly market?: MarketKey;
}

/**
 * 一次报价请求里的**单行输入**(wire 形态)。
 *
 * 只有结构化字段:调用方本来就知道 venue 与 ticker,没有需要拆的 id。
 */
export interface QuoteRowInput {
  readonly venue: string;
  readonly ticker: string;
  readonly market?: string;
}

/**
 * wire 行 → 归一后的行。
 *
 * 缺 venue 或 ticker 的行不合法(返回 undefined):报价面找不到源,也不该猜。
 * @param input - wire 行。
 * @returns 归一后的行;结构不全时 undefined。
 */
export function quoteRowOf(input: QuoteRowInput): QuoteReadRow | undefined {
  const venue = input.venue.trim();
  const ticker = input.ticker.trim();
  if (venue === '' || ticker === '') return undefined;
  const market = input.market?.trim();
  return {
    key: instrumentRefKey({ venue, ticker, ...(market === undefined || market === '' ? {} : { market }) }),
    venue,
    ticker,
    ...(market === undefined || market === '' ? {} : { market }),
  };
}

/** 一次批量读取的字段。 */
export interface QuoteReadOptions {
  /** 只返回这些字段；缺省 = 基础字段。 */
  readonly fields?: readonly string[];
}

/** 一条最小行情行：身份三字段 + 行情字段。 */
export interface QuoteRow extends QuoteTarget {
  readonly price: number;
  /** 昨收；源没给时缺省，不补 0。 */
  readonly prevClose?: number;
  /** 涨跌幅（百分数）；可由 price/prevClose 反推时核心会补。 */
  readonly pct?: number;
  /** 涨跌额。 */
  readonly chg?: number;
  /** 成交额。 */
  readonly amount?: number;
  /** 成交量。 */
  readonly volume?: number;
  /** 非基础字段的稀疏映射；缺席 = 不知道，不补 0。 */
  readonly cells?: Readonly<Record<string, number | string>>;
  /** 数据点时间（epoch ms）；不是取数时间。 */
  readonly timestamp: number;
}

/** 一批报价。 */
export interface QuoteBatch {
  readonly rows: readonly QuoteRow[];
  readonly asOf: number;
  /** 批量源没覆盖到的目标；调用方据此决定是否回退。 */
  readonly missing?: readonly QuoteTarget[];
}

/** 批量报价能力。 */
export interface QuoteCaps {
  /** 支持的市场；缺省 = manifest 声明的全部市场。 */
  readonly markets?: readonly MarketKey[];
  /** 单次最多多少只；缺省不限制。 */
  readonly batch?: number;
  /** **额外**能填的字段；缺省 = 只基础字段。 */
  readonly fields?: readonly string[];
}
