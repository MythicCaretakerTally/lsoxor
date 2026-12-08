// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 上期所三个数据面：期货日行情 / 期权日行情 / 持仓排名。
 *
 * 上游是按日发布的 JSON 文件（`/data/tradedata/{future,option}/dailydata/…`），没有 API。
 * 默认不填 `date` 就从今天往回找 {@link LOOKBACK_DAYS} 天。
 *
 * @module dsh-invest-provider-ine/host/datasets
 */

import type { DatasetProvider, EgressPort } from 'dsh-invest';
import {
  FUTURES_DAILY_DATASET,
  LIMIT_DEFAULT,
  LIMIT_MAX,
  LIMIT_MIN,
  LOOKBACK_DAYS,
  MIN_INTERVAL_MS,
  OPTION_DAILY_DATASET,
  POSITION_RANK_DATASET,
  INE_BASE,
  USER_AGENT,
  type FuturesDailyPayload,
  type OptionDailyPayload,
  type PositionRankPayload,
} from '../shared/datasets.ts';
import { ShfeError, parseDaily, parseOptions, parseRank, reportDayOf, type Side } from './parse.ts';

/** 出站面只用到 fetchJson。 */
type Port = Pick<EgressPort, 'fetchJson'>;

/** 参数。 */
export interface QueryParams {
  readonly date?: string;
  readonly product?: string;
  /** 排名粒度，缺省 `contract`；只有排名面认识。 */
  readonly level?: 'product' | 'contract';
  readonly limit: number;
}

/** 上海时区的今天（进程时区可能是 UTC）。 */
export function shanghaiToday(nowMs: number): string {
  return new Date(nowMs + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** `YYYY-MM-DD` 加减天数。 */
export function shiftDay(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** `2026-11-27` → `20261127`。 */
export function compact(date: string): string {
  return date.replaceAll('-', '');
}

/** 真实存在的 `YYYY-MM-DD`。 */
function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const at = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === value;
}

/**
 * 校验参数。
 * @param params - 调用方参数。
 * @param options.requireProduct - 这个面是否必须给 `product`（期权一天 5000+ 行，超 512 KiB）。
 * @param options.allowLevel - 这个面是否认识 `level`。
 * @returns 规范化后的参数。
 * @throws ShfeError `bad-args`。
 */
export function paramsOf(
  params: Readonly<Record<string, unknown>>,
  options: { readonly requireProduct?: boolean; readonly allowLevel?: boolean } = {},
): QueryParams {
  const rawDate = params['date'];
  let date: string | undefined;
  if (rawDate !== undefined) {
    if (typeof rawDate !== 'string' || !isDay(rawDate)) {
      throw new ShfeError('bad-args', 'date 必须是 YYYY-MM-DD。');
    }
    date = rawDate;
  }

  const rawProduct = params['product'];
  let product: string | undefined;
  if (rawProduct !== undefined) {
    if (typeof rawProduct !== 'string' || !/^[a-z]{1,3}$/i.test(rawProduct.trim())) {
      throw new ShfeError('bad-args', 'product 必须是品种代码（如 cu / rb / ag）。');
    }
    product = rawProduct.trim().toLowerCase();
  }
  if (options.requireProduct === true && product === undefined) {
    throw new ShfeError('bad-args', '这个 dataset 必须给 product（一天 5000+ 行，整表超载荷上限）。');
  }

  const rawLimit = params['limit'];
  const limit = rawLimit === undefined
    ? LIMIT_DEFAULT
    : (typeof rawLimit === 'number' && Number.isInteger(rawLimit) && rawLimit >= LIMIT_MIN && rawLimit <= LIMIT_MAX)
      ? rawLimit
      : undefined;
  if (limit === undefined) {
    throw new ShfeError('bad-args', `limit 必须是 ${LIMIT_MIN}–${LIMIT_MAX} 的整数。`);
  }

  const rawLevel = params['level'];
  let level: 'product' | 'contract' | undefined;
  if (options.allowLevel === true) {
    if (rawLevel !== undefined && rawLevel !== 'product' && rawLevel !== 'contract') {
      throw new ShfeError('bad-args', 'level 只能是 product / contract。');
    }
    level = (rawLevel as 'product' | 'contract' | undefined) ?? 'contract';
  } else if (rawLevel !== undefined) {
    throw new ShfeError('bad-args', '这个 dataset 不认识 level。');
  }

  return {
    limit,
    ...(date === undefined ? {} : { date }),
    ...(product === undefined ? {} : { product }),
    ...(level === undefined ? {} : { level }),
  };
}

/** 日行情地址。 */
export function dailyUrl(date: string): string {
  return `${INE_BASE}/data/tradedata/future/dailydata/kx${compact(date)}.dat`;
}

/** 期权地址。 */
export function optionUrl(date: string): string {
  return `${INE_BASE}/data/tradedata/option/dailydata/kx${compact(date)}.dat`;
}

/** 排名地址。 */
export function rankUrl(date: string): string {
  return `${INE_BASE}/data/tradedata/future/dailydata/pm${compact(date)}.dat`;
}

/** 一次读的结果；`missing` = 这一天没有数据（非交易日或尚未发布）。 */
interface Fetched {
  readonly missing: boolean;
  readonly body: unknown;
}

/**
 * 读一个 JSON 文件。
 * @param port - 出站面。
 * @param url - 地址。
 * @param what - 诊断用。
 * @returns 解析好的 JSON 或 `missing`。
 */
export async function fetchJsonFile(port: Port, url: string, what: string): Promise<Fetched> {
  let response: Awaited<ReturnType<EgressPort['fetchJson']>>;
  try {
    response = await port.fetchJson(url, { headers: { 'user-agent': USER_AGENT, accept: 'application/json,*/*' } });
  } catch (error) {
    throw new ShfeError('upstream-error', `${what}请求失败：${error instanceof Error ? error.message : String(error)}`);
  }
  if (response.status === 429) throw new ShfeError('rate-limited', `${what}被限流（HTTP 429），请稍后再读。`);
  if (response.status === 404) return { missing: true, body: undefined };
  if (response.status < 200 || response.status >= 300) {
    throw new ShfeError('upstream-error', `${what}返回 HTTP ${response.status}。`);
  }
  if (typeof response.body !== 'object' || response.body === null) {
    throw new ShfeError('upstream-error', `${what}返回的不是 JSON 对象，接口可能已变。`);
  }
  return { missing: false, body: response.body };
}

/** 从今天往回找。 */
export function candidatesOf(date: string | undefined, nowMs: number): readonly string[] {
  if (date !== undefined) return [date];
  const today = shanghaiToday(nowMs);
  return Array.from({ length: LOOKBACK_DAYS + 1 }, (_, back) => shiftDay(today, -back));
}

/** 截到 `limit` 行，并记下截断前有多少。 */
function capped<T>(rows: readonly T[], limit: number): { rows: readonly T[]; total: number } {
  return { rows: rows.length > limit ? rows.slice(0, limit) : rows, total: rows.length };
}

/** 没找到数据时的说明。 */
function notCoveredMessage(what: string, date: string | undefined): string {
  if (date !== undefined) return `上期所 ${date} 没有${what}：非交易日，或尚未发布。`;
  return `最近 ${LOOKBACK_DAYS} 天都没有上期所的${what}（连休，或上游尚未发布）。`;
}

/**
 * 一天都没成交时 `o_curinstrument` 里照样有行，但价格全是空串 —— 这是「还没发布」。
 */
function unpublished<T extends { readonly close?: number }>(rows: readonly T[]): boolean {
  return rows.length > 0 && rows.every((row) => row.close === undefined);
}

/**
 * 造三个 dataset 面。
 * @param options - 时钟、出站与「保留哪一半」可注入。
 * @returns dataset 列表。
 */
export function ineDatasets(
  options: {
    readonly fetch?: EgressPort['fetchJson'];
    readonly now?: () => number;
    /** 这个包保留哪一半，缺省 `ine`。 */
    readonly side?: Side;
  } = {},
): readonly DatasetProvider[] {
  const now = options.now ?? (() => Date.now());
  const side: Side = options.side ?? 'ine';
  const portOf = (port: Port): Port => (options.fetch === undefined ? port : { fetchJson: options.fetch });

  const futuresDaily: DatasetProvider = {
    id: FUTURES_DAILY_DATASET,
    title: { zh: '上期所期货日行情', en: 'SHFE futures daily' },
    description: {
      zh: '上期所全部期货合约某交易日的开高低收、结算、成交与持仓（横截面，一行一个合约）',
      en: 'One row per SHFE futures contract for a trading day: OHLC, settlement, volume and open interest',
    },
    minIntervalMs: MIN_INTERVAL_MS,
    cacheTtlMs: MIN_INTERVAL_MS,
    params: {
      date: { type: 'string', description: '交易日 YYYY-MM-DD，缺省从今天往回找' },
      product: { type: 'string', description: '只看某个品种（cu / rb / ag …）' },
      limit: { type: 'integer', minimum: LIMIT_MIN, maximum: LIMIT_MAX, description: `最多几行，缺省 ${LIMIT_DEFAULT}` },
    },
    async read(ctx) {
      const params = paramsOf(ctx.params);
      const port = portOf(ctx.port);
      for (const date of candidatesOf(params.date, now())) {
        const file = await fetchJsonFile(port, dailyUrl(date), '上期所期货日行情');
        if (file.missing) continue;
        const day = reportDayOf(file.body);
        if (params.date !== undefined && day !== undefined && day !== compact(params.date)) {
          throw new ShfeError('upstream-error', `请求 ${params.date} 的日行情，却拿到 ${day} 的文件。`);
        }
        const rows = parseDaily(file.body, side);
        if (rows.length === 0 || unpublished(rows)) continue;
        const filtered = params.product === undefined ? rows : rows.filter((row) => row.product === params.product);
        if (filtered.length === 0) continue;
        const { rows: out, total } = capped(filtered, params.limit);
        return { date, rows: out, total } satisfies FuturesDailyPayload;
      }
      throw new ShfeError('not-covered', notCoveredMessage('期货日行情', params.date));
    },
  };

  const optionDaily: DatasetProvider = {
    id: OPTION_DAILY_DATASET,
    title: { zh: '上期所期权日行情', en: 'SHFE options daily' },
    description: {
      zh: '上期所商品期权某交易日的行情与 Delta（必须指定品种：一天 5000+ 个合约）',
      en: 'SHFE commodity option quotes with Delta for a trading day (product required: 5000+ contracts a day)',
    },
    minIntervalMs: MIN_INTERVAL_MS,
    cacheTtlMs: MIN_INTERVAL_MS,
    params: {
      date: { type: 'string', description: '交易日 YYYY-MM-DD，缺省从今天往回找' },
      product: { type: 'string', description: '只看某个品种（sc / lu / nr / bc / ec），可省略' },
      limit: { type: 'integer', minimum: LIMIT_MIN, maximum: LIMIT_MAX, description: `最多几行，缺省 ${LIMIT_DEFAULT}` },
    },
    async read(ctx) {
      const params = paramsOf(ctx.params);
      const port = portOf(ctx.port);
      for (const date of candidatesOf(params.date, now())) {
        const file = await fetchJsonFile(port, optionUrl(date), '上期所期权日行情');
        if (file.missing) continue;
        const day = reportDayOf(file.body);
        if (params.date !== undefined && day !== undefined && day !== compact(params.date)) {
          throw new ShfeError('upstream-error', `请求 ${params.date} 的期权行情，却拿到 ${day} 的文件。`);
        }
        const rows = parseOptions(file.body, side)
          .filter((row) => params.product === undefined || row.product === params.product);
        if (rows.length === 0 || unpublished(rows)) continue;
        const { rows: out, total } = capped(rows, params.limit);
        return { date, rows: out, total } satisfies OptionDailyPayload;
      }
      throw new ShfeError('not-covered', notCoveredMessage('期权日行情', params.date));
    },
  };

  const positionRank: DatasetProvider = {
    id: POSITION_RANK_DATASET,
    title: { zh: '上期所持仓排名', en: 'SHFE member position ranking' },
    description: {
      zh: '上期所会员成交量 / 持买单 / 持卖单前 20 名（一行 = 一个合约在一个口径下的一个名次）',
      en: 'Top 20 SHFE members by volume, long and short positions (one row per symbol, kind and rank)',
    },
    minIntervalMs: MIN_INTERVAL_MS,
    cacheTtlMs: MIN_INTERVAL_MS,
    params: {
      date: { type: 'string', description: '交易日 YYYY-MM-DD，缺省从今天往回找' },
      product: { type: 'string', description: '只看某个品种' },
      level: { type: 'string', enum: ['contract', 'product'], description: '粒度，缺省 contract（product = 品种合计）' },
      limit: { type: 'integer', minimum: LIMIT_MIN, maximum: LIMIT_MAX, description: `最多几行，缺省 ${LIMIT_DEFAULT}` },
    },
    async read(ctx) {
      const params = paramsOf(ctx.params, { allowLevel: true });
      const port = portOf(ctx.port);
      for (const date of candidatesOf(params.date, now())) {
        const file = await fetchJsonFile(port, rankUrl(date), '上期所持仓排名');
        if (file.missing) continue;
        const day = reportDayOf(file.body);
        if (params.date !== undefined && day !== undefined && day !== compact(params.date)) {
          throw new ShfeError('upstream-error', `请求 ${params.date} 的持仓排名，却拿到 ${day} 的文件。`);
        }
        const rows = parseRank(file.body, side).filter((row) => row.level === params.level)
          .filter((row) => params.product === undefined || row.product === params.product);
        if (rows.length === 0) continue;
        const { rows: out, total } = capped(rows, params.limit);
        return { date, rows: out, total } satisfies PositionRankPayload;
      }
      throw new ShfeError('not-covered', notCoveredMessage('持仓排名', params.date));
    },
  };

  return [futuresDaily, optionDaily, positionRank];
}
