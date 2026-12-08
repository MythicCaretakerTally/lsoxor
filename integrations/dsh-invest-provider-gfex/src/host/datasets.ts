// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 广期所两个数据面：期货日行情 / 商品期权日行情。
 *
 * 两者是**同一个端点**的两次调用（`trade_type` 0 / 1），响应形状也相同：`data` 里
 * 一行一个合约，外加每品种的小计与全市场总计。上游行里没有交易日字段，日期靠
 * `param` 回显校验（见 `parse.ts`）。
 *
 * 非交易日上游只回合计行（或空表），那是**空数据**，不是错误：返回空 `rows`，不往回
 * 找最近一个交易日 —— 图表侧要的是「这一天」，替它挑一天等于伪造。
 *
 * @module dsh-invest-provider-gfex/host/datasets
 */

import type { DatasetProvider, EgressPort } from 'dsh-invest';
import {
  DAILY_ENDPOINT,
  DAILY_REFERER,
  FUTURES_DAILY_DATASET,
  MAX_BYTES,
  MIN_INTERVAL_MS,
  OPTION_DAILY_DATASET,
  USER_AGENT,
  type FuturesDailyPayload,
  type OptionDailyPayload,
  type TradeType,
} from '../shared/datasets.ts';
import { GfexError, futuresOf, optionOf, parseDailyResponse, type GfexRow } from './parse.ts';

/** 出站面只用到 fetchJson。 */
type Port = Pick<EgressPort, 'fetchJson'>;

/** 上海时区的今天。宿主的进程时区不可信（可能是 UTC），必须显式换算。 */
export function shanghaiToday(nowMs: number): string {
  return new Date(nowMs + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** `2026-12-04` → `20261204`。 */
function compact(date: string): string {
  return date.replaceAll('-', '');
}

/** 合法且真实存在的 `YYYY-MM-DD`。 */
function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const at = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === value;
}

/**
 * 交易日参数；缺省是北京时间今天。
 * @param params - 调用方参数（已过 `canonicalParams`）。
 * @param nowMs - 当前时刻（测试注入）。
 * @returns `YYYY-MM-DD`。
 * @throws GfexError `bad-args`。
 */
export function dateOf(params: Readonly<Record<string, unknown>>, nowMs: number): string {
  const value = params['date'];
  if (value === undefined) return shanghaiToday(nowMs);
  if (typeof value !== 'string' || !isDay(value)) {
    throw new GfexError('bad-args', 'date 必须是 YYYY-MM-DD。');
  }
  return value;
}

/** 一次日行情请求的地址与报文。`trade_date` 是 `YYYYMMDD`。 */
export function dailyRequest(ymd: string, tradeType: TradeType): {
  readonly url: string;
  readonly init: {
    readonly method: 'POST';
    readonly headers: Readonly<Record<string, string>>;
    readonly body: string;
  };
} {
  return {
    url: DAILY_ENDPOINT,
    init: {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
        accept: 'application/json',
        referer: DAILY_REFERER,
        'user-agent': USER_AGENT,
      },
      body: `trade_date=${ymd}&trade_type=${tradeType}`,
    },
  };
}

/**
 * 打一次上游并拆出合约行。
 * @param port - 出站面。
 * @param date - 交易日 `YYYY-MM-DD`。
 * @param tradeType - 0 期货 / 1 期权。
 * @param what - 诊断用。
 * @returns 合约行；非交易日是空数组。
 */
async function readRows(port: Port, date: string, tradeType: TradeType, what: string): Promise<readonly GfexRow[]> {
  const request = dailyRequest(compact(date), tradeType);
  const response = await port.fetchJson(request.url, request.init);
  if (response.status === 429) throw new GfexError('rate-limited', `${what}被限流（HTTP 429），请稍后再读。`);
  if (response.status < 200 || response.status >= 300) {
    throw new GfexError('upstream-error', `${what}返回 HTTP ${response.status}。`);
  }
  return parseDailyResponse(response.body, { ymd: compact(date), tradeType });
}

/**
 * 造两个 dataset 面。
 * @param options - 时钟与出站可注入（测试）。
 * @returns dataset 列表。
 */
export function gfexDatasets(
  options: {
    readonly fetch?: EgressPort['fetchJson'];
    readonly now?: () => number;
  } = {},
): readonly DatasetProvider[] {
  const now = options.now ?? (() => Date.now());
  const portOf = (port: Port): Port => (options.fetch === undefined ? port : { fetchJson: options.fetch });

  const futuresDaily: DatasetProvider = {
    id: FUTURES_DAILY_DATASET,
    title: { zh: '广期所期货日行情', en: 'GFEX futures daily' },
    description: {
      zh: '广州期货交易所全部期货合约某交易日的开高低收、结算、成交与持仓（横截面，一行一个合约）',
      en: 'One row per GFEX futures contract for a trading day: OHLC, settlement, volume and open interest',
    },
    minIntervalMs: MIN_INTERVAL_MS,
    cacheTtlMs: MIN_INTERVAL_MS,
    maxBytes: MAX_BYTES,
    params: {
      date: { type: 'string', description: '交易日 YYYY-MM-DD，缺省北京时间今天；非交易日返回空表' },
    },
    async read(ctx) {
      const date = dateOf(ctx.params, now());
      const rows = await readRows(portOf(ctx.port), date, 0, '广期所期货日行情');
      const quotes = rows.map(futuresOf);
      return { date, total: quotes.length, rows: quotes } satisfies FuturesDailyPayload;
    },
  };

  const optionDaily: DatasetProvider = {
    id: OPTION_DAILY_DATASET,
    title: { zh: '广期所期权日行情', en: 'GFEX options daily' },
    description: {
      zh: '广州期货交易所商品期权某交易日的行情、Delta 与隐含波动率（横截面，一行一个合约）',
      en: 'One row per GFEX commodity option contract for a trading day, with Delta and implied volatility',
    },
    minIntervalMs: MIN_INTERVAL_MS,
    cacheTtlMs: MIN_INTERVAL_MS,
    maxBytes: MAX_BYTES,
    params: {
      date: { type: 'string', description: '交易日 YYYY-MM-DD，缺省北京时间今天；非交易日返回空表' },
    },
    async read(ctx) {
      const date = dateOf(ctx.params, now());
      const rows = await readRows(portOf(ctx.port), date, 1, '广期所期权日行情');
      const quotes = rows.map(optionOf);
      return { date, total: quotes.length, rows: quotes } satisfies OptionDailyPayload;
    },
  };

  return [futuresDaily, optionDaily];
}
