/**
 * 郑商所三个数据面：期货日行情 / 期权日行情 / 持仓排名。
 *
 * 上游是按日发布的纯文本（`/cn/DFSStaticFiles/{Future,Option}/{年}/{yyyymmdd}/…txt`），
 * 没有 API。默认不填 `date` 就从今天往回找 {@link LOOKBACK_DAYS} 天。
 *
 * @module dsh-invest-provider-czce/host/datasets
 */

import type { DatasetProvider, EgressPort } from 'dsh-invest';
import {
  CZCE_BASE,
  CZCE_FIRST_DAY,
  FUTURES_DAILY_DATASET,
  LIMIT_DEFAULT,
  LIMIT_MAX,
  LIMIT_MIN,
  LOOKBACK_DAYS,
  MIN_INTERVAL_MS,
  OPTION_DAILY_DATASET,
  POSITION_RANK_DATASET,
  USER_AGENT,
  type FuturesDailyPayload,
  type OptionDailyPayload,
  type PositionRankPayload,
} from '../shared/datasets.ts';
import { CzceError, decodeText, parseFuturesDaily, parseOptionDaily, parseRank, titleDateOf } from './parse.ts';

/** 出站面只用到 fetchJson。 */
type Port = Pick<EgressPort, 'fetchJson'>;

/** 参数。 */
export interface QueryParams {
  readonly date?: string;
  readonly product?: string;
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
 * @param options.requireProduct - 是否必须给 `product`（期权与排名整表都超载荷上限）。
 * @param options.allowLevel - 是否认识 `level`。
 * @returns 规范化后的参数。
 * @throws CzceError `bad-args`。
 */
export function paramsOf(
  params: Readonly<Record<string, unknown>>,
  options: { readonly requireProduct?: boolean; readonly allowLevel?: boolean } = {},
): QueryParams {
  const rawDate = params['date'];
  let date: string | undefined;
  if (rawDate !== undefined) {
    if (typeof rawDate !== 'string' || !isDay(rawDate)) throw new CzceError('bad-args', 'date 必须是 YYYY-MM-DD。');
    date = rawDate;
  }

  const rawProduct = params['product'];
  let product: string | undefined;
  if (rawProduct !== undefined) {
    if (typeof rawProduct !== 'string' || !/^[a-z]{1,3}$/i.test(rawProduct.trim())) {
      throw new CzceError('bad-args', 'product 必须是品种代码（如 AP / CF / SR）。');
    }
    product = rawProduct.trim().toUpperCase();
  }
  if (options.requireProduct === true && product === undefined) {
    throw new CzceError('bad-args', '这个 dataset 必须给 product（整表超 512 KiB 载荷上限）。');
  }

  const rawLimit = params['limit'];
  const limit = rawLimit === undefined
    ? LIMIT_DEFAULT
    : (typeof rawLimit === 'number' && Number.isInteger(rawLimit) && rawLimit >= LIMIT_MIN && rawLimit <= LIMIT_MAX)
      ? rawLimit
      : undefined;
  if (limit === undefined) throw new CzceError('bad-args', `limit 必须是 ${LIMIT_MIN}–${LIMIT_MAX} 的整数。`);

  let level: 'product' | 'contract' | undefined;
  if (options.allowLevel === true) {
    const rawLevel = params['level'];
    if (rawLevel !== undefined && rawLevel !== 'product' && rawLevel !== 'contract') {
      throw new CzceError('bad-args', 'level 只能是 product / contract。');
    }
    level = (rawLevel as 'product' | 'contract' | undefined) ?? 'contract';
  } else if (params['level'] !== undefined) {
    throw new CzceError('bad-args', '这个 dataset 不认识 level。');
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
  return `${CZCE_BASE}/cn/DFSStaticFiles/Future/${date.slice(0, 4)}/${compact(date)}/FutureDataDaily.txt`;
}

/** 期权地址。 */
export function optionUrl(date: string): string {
  return `${CZCE_BASE}/cn/DFSStaticFiles/Option/${date.slice(0, 4)}/${compact(date)}/OptionDataDaily.txt`;
}

/** 排名地址。 */
export function rankUrl(date: string): string {
  return `${CZCE_BASE}/cn/DFSStaticFiles/Future/${date.slice(0, 4)}/${compact(date)}/FutureDataHolding.txt`;
}

/** 一次读的结果；`missing` = 这一天没有数据。 */
export interface Fetched {
  readonly missing: boolean;
  readonly text: string;
}

/**
 * 读一个文本文件并解码。
 *
 * 404 = 非交易日或尚未发布（两者郑商所都回 404，分不开）；412 是站点的 JS 挑战，
 * 那是上游拦我们，不是「没有数据」。
 * @param port - 出站面。
 * @param url - 地址。
 * @param what - 诊断用。
 * @returns 文本或 `missing`。
 */
export async function fetchText(port: Port, url: string, what: string): Promise<Fetched> {
  let response: Awaited<ReturnType<EgressPort['fetchJson']>>;
  try {
    response = await port.fetchJson(url, {
      headers: { 'user-agent': USER_AGENT, accept: 'text/plain,*/*' },
      binary: true,
    });
  } catch (error) {
    throw new CzceError('upstream-error', `${what}请求失败：${error instanceof Error ? error.message : String(error)}`);
  }
  if (response.status === 429) throw new CzceError('rate-limited', `${what}被限流（HTTP 429），请稍后再读。`);
  if (response.status === 404) return { missing: true, text: '' };
  if (response.status === 412 || response.status === 403) {
    throw new CzceError('upstream-error', `${what}被上游拦截（HTTP ${response.status}），稍后再试。`);
  }
  if (response.status < 200 || response.status >= 300) {
    throw new CzceError('upstream-error', `${what}返回 HTTP ${response.status}。`);
  }
  const text = response.bytes === undefined
    ? (typeof response.body === 'string' ? response.body : '')
    : decodeText(response.bytes);
  return text.trim() === '' ? { missing: true, text: '' } : { missing: false, text };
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
  if (date !== undefined) {
    if (date < CZCE_FIRST_DAY) return `郑商所的${what}从 ${CZCE_FIRST_DAY} 起才有现行格式的文件。`;
    return `郑商所 ${date} 没有${what}：非交易日，或尚未发布。`;
  }
  return `最近 ${LOOKBACK_DAYS} 天都没有郑商所的${what}（连休，或上游尚未发布）。`;
}

/**
 * 造三个 dataset 面。
 * @param options - 时钟与出站可注入（测试）。
 * @returns dataset 列表。
 */
export function czceDatasets(
  options: {
    readonly fetch?: EgressPort['fetchJson'];
    readonly now?: () => number;
  } = {},
): readonly DatasetProvider[] {
  const now = options.now ?? (() => Date.now());
  const portOf = (port: Port): Port => (options.fetch === undefined ? port : { fetchJson: options.fetch });

  /** 文件标题里的日期必须等于请求的日期（郑商所把交易日写在标题里）。 */
  const sameDay = (text: string, date: string, what: string): void => {
    const day = titleDateOf(text);
    if (day !== undefined && day !== date) {
      throw new CzceError('upstream-error', `请求 ${date} 的${what}，却拿到 ${day} 的文件。`);
    }
  };

  const futuresDaily: DatasetProvider = {
    id: FUTURES_DAILY_DATASET,
    title: { zh: '郑商所期货日行情', en: 'CZCE futures daily' },
    description: {
      zh: '郑商所全部期货合约某交易日的开高低收、结算、成交与持仓（横截面，一行一个合约）',
      en: 'One row per CZCE futures contract for a trading day: OHLC, settlement, volume and open interest',
    },
    minIntervalMs: MIN_INTERVAL_MS,
    cacheTtlMs: MIN_INTERVAL_MS,
    params: {
      date: { type: 'string', description: '交易日 YYYY-MM-DD，缺省从今天往回找' },
      product: { type: 'string', description: '只看某个品种（AP / CF / SR …）' },
      limit: { type: 'integer', minimum: LIMIT_MIN, maximum: LIMIT_MAX, description: `最多几行，缺省 ${LIMIT_DEFAULT}` },
    },
    async read(ctx) {
      const params = paramsOf(ctx.params);
      const port = portOf(ctx.port);
      for (const date of candidatesOf(params.date, now())) {
        const file = await fetchText(port, dailyUrl(date), '郑商所期货日行情');
        if (file.missing) continue;
        sameDay(file.text, date, '期货日行情');
        const rows = parseFuturesDaily(file.text)
          .filter((row) => params.product === undefined || row.product === params.product);
        if (rows.length === 0) continue;
        const { rows: out, total } = capped(rows, params.limit);
        return { date, rows: out, total } satisfies FuturesDailyPayload;
      }
      throw new CzceError('not-covered', notCoveredMessage('期货日行情', params.date));
    },
  };

  const optionDaily: DatasetProvider = {
    id: OPTION_DAILY_DATASET,
    title: { zh: '郑商所期权日行情', en: 'CZCE options daily' },
    description: {
      zh: '郑商所商品期权某交易日的行情、Delta 与隐含波动率（必须指定品种：一天 5000+ 个合约）',
      en: 'CZCE commodity option quotes with Delta and implied volatility (product required: 5000+ contracts a day)',
    },
    minIntervalMs: MIN_INTERVAL_MS,
    cacheTtlMs: MIN_INTERVAL_MS,
    params: {
      date: { type: 'string', description: '交易日 YYYY-MM-DD，缺省从今天往回找' },
      product: { type: 'string', description: '品种（必填，如 AP / CF / SR）' },
      limit: { type: 'integer', minimum: LIMIT_MIN, maximum: LIMIT_MAX, description: `最多几行，缺省 ${LIMIT_DEFAULT}` },
    },
    async read(ctx) {
      const params = paramsOf(ctx.params, { requireProduct: true });
      const port = portOf(ctx.port);
      for (const date of candidatesOf(params.date, now())) {
        const file = await fetchText(port, optionUrl(date), '郑商所期权日行情');
        if (file.missing) continue;
        sameDay(file.text, date, '期权日行情');
        const rows = parseOptionDaily(file.text).filter((row) => row.product === params.product);
        if (rows.length === 0) continue;
        const { rows: out, total } = capped(rows, params.limit);
        return { date, rows: out, total } satisfies OptionDailyPayload;
      }
      throw new CzceError('not-covered', notCoveredMessage('期权日行情', params.date));
    },
  };

  const positionRank: DatasetProvider = {
    id: POSITION_RANK_DATASET,
    title: { zh: '郑商所持仓排名', en: 'CZCE member position ranking' },
    description: {
      zh: '郑商所会员成交量 / 持买单 / 持卖单前 20 名（一行 = 一个品种或合约在一个口径下的一个名次）',
      en: 'Top 20 CZCE members by volume, long and short positions (one row per symbol, kind and rank)',
    },
    minIntervalMs: MIN_INTERVAL_MS,
    cacheTtlMs: MIN_INTERVAL_MS,
    params: {
      date: { type: 'string', description: '交易日 YYYY-MM-DD，缺省从今天往回找' },
      product: { type: 'string', description: '品种（必填，如 AP / CF / SR）' },
      level: { type: 'string', enum: ['contract', 'product'], description: '粒度，缺省 contract（product = 品种合计）' },
      limit: { type: 'integer', minimum: LIMIT_MIN, maximum: LIMIT_MAX, description: `最多几行，缺省 ${LIMIT_DEFAULT}` },
    },
    async read(ctx) {
      const params = paramsOf(ctx.params, { requireProduct: true, allowLevel: true });
      const port = portOf(ctx.port);
      for (const date of candidatesOf(params.date, now())) {
        const file = await fetchText(port, rankUrl(date), '郑商所持仓排名');
        if (file.missing) continue;
        sameDay(file.text, date, '持仓排名');
        const rows = parseRank(file.text)
          .filter((row) => row.level === params.level)
          .filter((row) => params.product === undefined || row.product === params.product);
        if (rows.length === 0) continue;
        const { rows: out, total } = capped(rows, params.limit);
        return { date, rows: out, total } satisfies PositionRankPayload;
      }
      throw new CzceError('not-covered', notCoveredMessage('持仓排名', params.date));
    },
  };

  return [futuresDaily, optionDaily, positionRank];
}
