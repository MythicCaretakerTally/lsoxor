// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 中金所三个数据面：期货日行情 / 期权日行情 / 持仓排名。
 *
 * 上游只有按日静态文件（`/fzjy/mrhq/{yyyymm}/{dd}/{yyyymmdd}_1.csv`、
 * `/sj/ccpm/{yyyymm}/{dd}/{product}_1.csv`），没有 API，所以三个 dataset 自己管
 * 「往前找最近一个有数据的交易日」这件事：默认不填 `date` 就从今天往回找
 * {@link LOOKBACK_DAYS} 天，找不到才是 `not-covered`。
 *
 * @module dsh-invest-provider-cffex/host/datasets
 */

import type { DatasetProvider, EgressPort } from 'dsh-invest';
import {
  CFFEX_BASE,
  CFFEX_PRODUCTS,
  FUTURES_DAILY_DATASET,
  LIMIT_DEFAULT,
  LIMIT_MAX,
  LIMIT_MIN,
  LOOKBACK_DAYS,
  MIN_INTERVAL_MS,
  OPTION_DAILY_DATASET,
  POSITION_RANK_DATASET,
  USER_AGENT,
  type CffexProduct,
  type FuturesDailyPayload,
  type OptionDailyPayload,
  type PositionRankPayload,
  type RankEntry,
} from '../shared/datasets.ts';
import { CffexError, decodeGbk, isHtml, parseDailyCsv, parseRankCsv, rankDayOf } from './parse.ts';

/** 排名探路用的品种：2010-04-16 起就有，任何有排名的交易日它都在。 */
const RANK_PROBE: CffexProduct = 'IF';

/** 出站面只用到 fetchJson。 */
type Port = Pick<EgressPort, 'fetchJson'>;

/** 规范化后的日行情参数。 */
export interface DailyParams {
  /** 交易日；缺省 = 从今天往回找。 */
  readonly date?: string;
  /** 只看某个品种（`IF` / `IO` …）。 */
  readonly product?: string;
  readonly limit: number;
}

/** 规范化后的排名参数。 */
export interface RankParams {
  readonly date?: string;
  /** 只看某个品种；缺省 = 11 个品种全读。 */
  readonly product?: string;
  readonly limit: number;
}

/** 上海时区的今天。宿主的进程时区不可信（可能是 UTC），必须显式换算。 */
export function shanghaiToday(nowMs: number): string {
  return new Date(nowMs + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** `YYYY-MM-DD` 加减天数。 */
export function shiftDay(date: string, days: number): string {
  const at = Date.parse(`${date}T00:00:00Z`);
  return new Date(at + days * 86_400_000).toISOString().slice(0, 10);
}

/** `2026-11-27` → `20261127`。 */
function compact(date: string): string {
  return date.replaceAll('-', '');
}

/** 合法且真实存在的 `YYYY-MM-DD`。 */
function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const at = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === value;
}

/** 品种白名单：上游按品种分文件，写错的品种不该变成一次 404。 */
function productOf(value: unknown): CffexProduct | undefined {
  if (typeof value !== 'string') return undefined;
  const upper = value.trim().toUpperCase();
  if (upper === '') return undefined;
  if (!(CFFEX_PRODUCTS as readonly string[]).includes(upper)) {
    throw new CffexError('bad-args', `product 只能是 ${CFFEX_PRODUCTS.join(' / ')}。`);
  }
  return upper as CffexProduct;
}

/** 一个数据面共同的参数校验。 */
function limitOf(value: unknown): number {
  if (value === undefined) return LIMIT_DEFAULT;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < LIMIT_MIN || value > LIMIT_MAX) {
    throw new CffexError('bad-args', `limit 必须是 ${LIMIT_MIN}–${LIMIT_MAX} 的整数。`);
  }
  return value;
}

/** 日期参数。 */
function dateOf(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !isDay(value)) {
    throw new CffexError('bad-args', 'date 必须是 YYYY-MM-DD。');
  }
  return value;
}

/**
 * 校验日行情参数。
 * @param params - 调用方参数（已过 `canonicalParams`）。
 * @returns 规范化后的参数。
 * @throws CffexError `bad-args`。
 */
export function dailyParamsOf(params: Readonly<Record<string, unknown>>): DailyParams {
  const date = dateOf(params['date']);
  const product = productOf(params['product']);
  const limit = limitOf(params['limit']);
  return {
    limit,
    ...(date === undefined ? {} : { date }),
    ...(product === undefined ? {} : { product }),
  };
}

/**
 * 校验排名参数。
 * @param params - 调用方参数。
 * @returns 规范化后的参数。
 * @throws CffexError `bad-args`。
 */
export function rankParamsOf(params: Readonly<Record<string, unknown>>): RankParams {
  return dailyParamsOf(params);
}

/** 日行情 / 期权的 CSV 地址（两者同一个文件）。 */
export function dailyUrl(date: string): string {
  const ymd = compact(date);
  return `${CFFEX_BASE}/fzjy/mrhq/${ymd.slice(0, 6)}/${ymd.slice(6, 8)}/${ymd}_1.csv`;
}

/** 某个品种的持仓排名地址。 */
export function rankUrl(date: string, product: string): string {
  const ymd = compact(date);
  return `${CFFEX_BASE}/sj/ccpm/${ymd.slice(0, 6)}/${ymd.slice(6, 8)}/${product}_1.csv`;
}

/** 一次文件读取的结果；`missing` 表示这一天没有文件（非交易日 / 未发布）。 */
export interface FetchedFile {
  readonly missing: boolean;
  readonly text: string;
}

/**
 * 读一个文件并解码。
 *
 * 404 与「跟随 302 之后拿到的一页 404 HTML」都折成 `missing`：中金所对非交易日就是这样
 * 回的，把它当 `upstream-error` 会让卡片一直重试。
 * @param port - 出站面。
 * @param url - 文件地址。
 * @param what - 诊断用。
 * @returns 文本或 `missing`。
 */
export async function fetchFile(port: Port, url: string, what: string): Promise<FetchedFile> {
  let response: Awaited<ReturnType<EgressPort['fetchJson']>>;
  try {
    response = await port.fetchJson(url, {
      headers: { 'user-agent': USER_AGENT, accept: 'text/csv,text/plain,*/*' },
      binary: true,
    });
  } catch (error) {
    throw new CffexError('upstream-error', `${what}请求失败：${error instanceof Error ? error.message : String(error)}`);
  }
  if (response.status === 429) throw new CffexError('rate-limited', `${what}被限流（HTTP 429），请稍后再读。`);
  if (response.status === 404) return { missing: true, text: '' };
  if (response.status < 200 || response.status >= 300) {
    throw new CffexError('upstream-error', `${what}返回 HTTP ${response.status}。`);
  }
  const text = response.bytes === undefined
    ? (typeof response.body === 'string' ? response.body : '')
    : decodeGbk(response.bytes);
  if (text.trim() === '' || isHtml(text)) return { missing: true, text: '' };
  return { missing: false, text };
}

/** 从今天往回找，最多 {@link LOOKBACK_DAYS} 天。 */
function candidatesOf(date: string | undefined, nowMs: number): readonly string[] {
  if (date !== undefined) return [date];
  const today = shanghaiToday(nowMs);
  return Array.from({ length: LOOKBACK_DAYS + 1 }, (_, back) => shiftDay(today, -back));
}

/** 截到 `limit` 行，同时记下截断前有多少 —— 静默截断会让人以为这就是全表。 */
function capped<T>(rows: readonly T[], limit: number): { rows: readonly T[]; total: number } {
  return { rows: rows.length > limit ? rows.slice(0, limit) : rows, total: rows.length };
}

/**
 * 造三个 dataset 面。
 * @param options - 时钟与出站可注入（测试）。
 * @returns dataset 列表。
 */
export function cffexDatasets(
  options: {
    readonly fetch?: EgressPort['fetchJson'];
    readonly now?: () => number;
  } = {},
): readonly DatasetProvider[] {
  const now = options.now ?? (() => Date.now());
  const portOf = (port: Port): Port => (options.fetch === undefined ? port : { fetchJson: options.fetch });

  const futuresDaily: DatasetProvider = {
    id: FUTURES_DAILY_DATASET,
    title: { zh: '中金所期货日行情', en: 'CFFEX futures daily' },
    description: {
      zh: '中金所全部期货合约某交易日的开高低收、结算、成交与持仓（横截面，一行一个合约）',
      en: 'One row per CFFEX futures contract for a trading day: OHLC, settlement, volume and open interest',
    },
    minIntervalMs: MIN_INTERVAL_MS,
    cacheTtlMs: MIN_INTERVAL_MS,
    params: {
      date: { type: 'string', description: '交易日 YYYY-MM-DD，缺省从今天往回找最近一个有数据的日子' },
      product: { type: 'string', description: '只看某个品种（IF / IH / IC / IM / T / TF / TS / TL）' },
      limit: { type: 'integer', minimum: LIMIT_MIN, maximum: LIMIT_MAX, description: `最多几行，缺省 ${LIMIT_DEFAULT}` },
    },
    async read(ctx) {
      const params = dailyParamsOf(ctx.params);
      const port = portOf(ctx.port);
      for (const date of candidatesOf(params.date, now())) {
        const file = await fetchFile(port, dailyUrl(date), '中金所期货日行情');
        if (file.missing) continue;
        const parsed = parseDailyCsv(file.text);
        const rows = params.product === undefined
          ? parsed.futures
          : parsed.futures.filter((row) => row.product === params.product);
        if (rows.length === 0) continue;
        const { rows: out, total } = capped(rows, params.limit);
        return { date, rows: out, total } satisfies FuturesDailyPayload;
      }
      throw new CffexError('not-covered', notCoveredMessage('期货日行情', params.date));
    },
  };

  const optionDaily: DatasetProvider = {
    id: OPTION_DAILY_DATASET,
    title: { zh: '中金所期权日行情', en: 'CFFEX options daily' },
    description: {
      zh: '中金所股指 / 国债期权某交易日的行情与 Delta（与期货同一个文件，按合约代码拆分）',
      en: 'CFFEX index and bond option quotes with Delta for a trading day, split out of the same CSV as futures',
    },
    minIntervalMs: MIN_INTERVAL_MS,
    cacheTtlMs: MIN_INTERVAL_MS,
    params: {
      date: { type: 'string', description: '交易日 YYYY-MM-DD，缺省从今天往回找' },
      product: { type: 'string', description: '只看某个品种（IO / MO / HO）' },
      limit: { type: 'integer', minimum: LIMIT_MIN, maximum: LIMIT_MAX, description: `最多几行，缺省 ${LIMIT_DEFAULT}` },
    },
    async read(ctx) {
      const params = dailyParamsOf(ctx.params);
      const port = portOf(ctx.port);
      for (const date of candidatesOf(params.date, now())) {
        const file = await fetchFile(port, dailyUrl(date), '中金所期权日行情');
        if (file.missing) continue;
        const parsed = parseDailyCsv(file.text);
        const rows = params.product === undefined
          ? parsed.options
          : parsed.options.filter((row) => row.product === params.product);
        if (rows.length === 0) continue;
        const { rows: out, total } = capped(rows, params.limit);
        return { date, rows: out, total } satisfies OptionDailyPayload;
      }
      throw new CffexError('not-covered', notCoveredMessage('期权日行情', params.date));
    },
  };

  const positionRank: DatasetProvider = {
    id: POSITION_RANK_DATASET,
    title: { zh: '中金所持仓排名', en: 'CFFEX member position ranking' },
    description: {
      zh: '中金所会员成交量 / 持买单 / 持卖单前 20 名（一行 = 一个合约在一个口径下的一个名次）',
      en: 'Top 20 CFFEX members by volume, long and short positions (one row per contract, kind and rank)',
    },
    minIntervalMs: MIN_INTERVAL_MS,
    cacheTtlMs: MIN_INTERVAL_MS,
    params: {
      date: { type: 'string', description: '交易日 YYYY-MM-DD，缺省从今天往回找' },
      product: { type: 'string', description: '只看某个品种；缺省读全部 11 个品种' },
      limit: { type: 'integer', minimum: LIMIT_MIN, maximum: LIMIT_MAX, description: `最多几行，缺省 ${LIMIT_DEFAULT}` },
    },
    async read(ctx) {
      const params = rankParamsOf(ctx.params);
      const port = portOf(ctx.port);
      const order = params.product === undefined
        ? [RANK_PROBE, ...CFFEX_PRODUCTS.filter((one) => one !== RANK_PROBE)]
        : [params.product as CffexProduct];
      for (const date of candidatesOf(params.date, now())) {
        const result = await readRankDate(port, date, order);
        if (result === undefined) continue;
        const { rows: out, total } = capped(result.rows, params.limit);
        return { date, products: result.products, rows: out, total } satisfies PositionRankPayload;
      }
      throw new CffexError('not-covered', notCoveredMessage('持仓排名', params.date));
    },
  };

  return [futuresDaily, optionDaily, positionRank];
}

/** 没找到数据时的说明：是「这几天都没有」还是「你给的那天没有」。 */
function notCoveredMessage(what: string, date: string | undefined): string {
  if (date !== undefined) return `中金所 ${date} 没有${what}：非交易日，或尚未发布。`;
  return `最近 ${LOOKBACK_DAYS} 天都没有中金所的${what}（连休，或上游尚未发布）。`;
}

/**
 * 读某一天的全部排名。
 *
 * 先读探路品种：它都没有数据，说明这一天不是交易日（或还没发布），直接返回 `undefined`
 * —— 否则一个周末要打 11 次 404。品种文件是同时发布的，这条判据由实测支撑
 * （2026-11-27 的 11 个文件交易日一致）。
 * @param port - 出站面。
 * @param date - 交易日。
 * @param products - 要读的品种（第一个是探路品种）。
 * @returns 合并后的排名行与读到的品种；整天没有数据时 undefined。
 */
async function readRankDate(
  port: Port,
  date: string,
  products: readonly CffexProduct[],
): Promise<{ rows: readonly RankEntry[]; products: readonly string[] } | undefined> {
  const rows: RankEntry[] = [];
  const seen: string[] = [];
  for (const [index, product] of products.entries()) {
    const file = await fetchFile(port, rankUrl(date, product), `中金所 ${product} 持仓排名`);
    if (file.missing) {
      if (index === 0) return undefined;
      continue;
    }
    const day = rankDayOf(file.text);
    if (day !== undefined && day !== compact(date)) {
      throw new CffexError('upstream-error', `请求 ${date} 的 ${product} 排名，却拿到 ${day} 的文件。`);
    }
    const parsed = parseRankCsv(file.text, product);
    if (parsed.length === 0) continue;
    rows.push(...parsed);
    seen.push(product);
  }
  return rows.length === 0 ? undefined : { rows, products: seen };
}
