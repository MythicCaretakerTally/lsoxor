// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 通达信官网每日盘后包：全市场（沪 / 深 / 京）的日行情横截面。
 *
 * 上游是官网 `products/data/data/g4day/YYYYMMDD.zip` 的静态文件（约 2.7 MB），
 * 一个 zip 里每个市场一对：`<market><YYMMDD>.cod`（代码表）与 `.md1`（行情块）。
 * 非交易日 / 当日包未发布时上游 404 —— 折成 `not-covered`，**不返回空表**：
 * 调用方要能区分「今天没发布」与「今天真是空的」。
 *
 * @module dsh-invest-provider-tdx/host/datasets
 */

import type { DatasetProvider, EgressPort } from 'dsh-invest';
import {
  BJ_FIRST_DATE,
  DAILY_PACKAGE_DATASET,
  LIMIT_DEFAULT,
  LIMIT_MAX,
  MARKETS,
  MAX_BYTES,
  MIN_INTERVAL_MS,
  type DailyOrder,
  type DailyPackagePayload,
  type DailyRow,
  type Market,
} from '../shared/datasets.ts';
import { packageRows, readPackage, shanghaiToday, stampOf } from './package.ts';
import { TdxError } from './parse.ts';

export { packageUrl, shanghaiToday } from './package.ts';

/** 出站面只用到 fetchJson。 */
type Port = Pick<EgressPort, 'fetchJson'>;

/** 规范化后的参数。 */
export interface DailyParams {
  readonly date: string;
  readonly market?: Market;
  readonly limit: number;
  readonly order: DailyOrder;
}


/** 合法且真实存在的 `YYYY-MM-DD`。 */
function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const at = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === value;
}


/** `market` 参数。 */
function marketOf(value: unknown): Market | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new TdxError('bad-args', 'market 只能是 sh / sz / bj。');
  const market = value.trim().toLowerCase();
  if (!(MARKETS as readonly string[]).includes(market)) {
    throw new TdxError('bad-args', 'market 只能是 sh / sz / bj。');
  }
  return market as Market;
}

/** `order` 参数。 */
function orderOf(value: unknown): DailyOrder {
  if (value === undefined) return 'amount';
  if (value !== 'amount' && value !== 'code') {
    throw new TdxError('bad-args', 'order 只能是 amount（成交额降序）或 code（代码升序）。');
  }
  return value;
}

/** `limit` 参数：缺省 {@link LIMIT_DEFAULT}，在 `[1, LIMIT_MAX]` 上夹取。 */
function limitOf(value: unknown): number {
  if (value === undefined) return LIMIT_DEFAULT;
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new TdxError('bad-args', 'limit 必须是整数。');
  }
  return Math.min(LIMIT_MAX, Math.max(1, value));
}

/**
 * 校验并规范化参数。
 * @param params - 调用方参数（已过 `canonicalParams`）。
 * @param nowMs - 当前时刻（测试注入）。
 * @returns 日期、市场、行数与排序。
 * @throws TdxError `bad-args`。
 */
export function dailyParamsOf(params: Readonly<Record<string, unknown>>, nowMs: number): DailyParams {
  const value = params['date'];
  if (value !== undefined && (typeof value !== 'string' || !isDay(value))) {
    throw new TdxError('bad-args', 'date 必须是 YYYY-MM-DD。');
  }
  const date = value === undefined ? shanghaiToday(nowMs) : value;
  const market = marketOf(params['market']);
  return {
    date,
    limit: limitOf(params['limit']),
    order: orderOf(params['order']),
    ...(market === undefined ? {} : { market }),
  };
}


/** 代码升序；同代码（沪深各有一只）时按市场。 */
function byCode(a: DailyRow, b: DailyRow): number {
  if (a.code !== b.code) return a.code < b.code ? -1 : 1;
  return a.market < b.market ? -1 : a.market > b.market ? 1 : 0;
}

/**
 * 包 → 载荷。
 *
 * 京市只在 {@link BJ_FIRST_DATE} 起进包：之前不读，之后缺文件按 `upstream-error`
 * 处理（缺文件是包残缺，不是「那天京市没开」）。
 *
 * @param files - 解压后的包内容。
 * @param date - 交易日 `YYYY-MM-DD`。
 * @param market - 只看某个市场；缺省三个都读。
 * @param limit - 实际返回的最多行数。
 * @param order - 排序口径。
 * @returns 载荷。
 * @throws TdxError `upstream-error`（文件缺失 / 布局不对）与 `not-covered`（京市未入包）。
 */
export function dailyPayloadOf(
  files: ReadonlyMap<string, Uint8Array>,
  date: string,
  market: Market | undefined,
  limit: number,
  order: DailyOrder,
): DailyPackagePayload {
  const hasBj = date >= BJ_FIRST_DATE;
  if (market === 'bj' && !hasBj) {
    throw new TdxError('not-covered', `通达信 ${date} 的盘后包还不含京市（${BJ_FIRST_DATE} 起才有）。`);
  }
  if (hasBj) {
    const ymd = stampOf(date);
    for (const suffix of ['cod', 'md1'] as const) {
      if (!files.has(`bj${ymd}.${suffix}`)) {
        throw new TdxError('upstream-error', `通达信 ${date} 的盘后包缺京市文件 bj${ymd}.${suffix}。`);
      }
    }
  }

  const markets: readonly Market[] = market === undefined
    ? (hasBj ? ['sh', 'sz', 'bj'] : ['sh', 'sz'])
    : [market];
  const rows: DailyRow[] = packageRows(files, date, markets);

  rows.sort(order === 'amount' ? (a, b) => b.amount - a.amount || byCode(a, b) : byCode);
  const total = rows.length;
  return { date, total, rows: rows.length > limit ? rows.slice(0, limit) : rows };
}

/**
 * 造 dataset 面。
 * @param options - 时钟与出站可注入（测试）。
 * @returns dataset 列表。
 */
export function tdxDatasets(
  options: {
    readonly fetch?: EgressPort['fetchJson'];
    readonly now?: () => number;
  } = {},
): readonly DatasetProvider[] {
  const now = options.now ?? (() => Date.now());
  const portOf = (port: Port): Port => (options.fetch === undefined ? port : { fetchJson: options.fetch });

  const dailyPackage: DatasetProvider = {
    id: DAILY_PACKAGE_DATASET,
    title: { zh: '通达信全市场日行情', en: 'TDX whole-market daily quotes' },
    description: {
      zh: '通达信官网盘后包：沪深京全市场某交易日的开高低收、成交量与成交额（横截面，一行一只证券）',
      en: 'TDX end-of-day package: one row per Shanghai, Shenzhen and Beijing security for a trading day',
    },
    minIntervalMs: MIN_INTERVAL_MS,
    cacheTtlMs: MIN_INTERVAL_MS,
    maxBytes: MAX_BYTES,
    params: {
      date: { type: 'string', description: '交易日 YYYY-MM-DD，缺省北京时间今天' },
      market: { type: 'string', description: 'sh / sz / bj，缺省三个市场全读' },
      limit: { type: 'integer', minimum: 1, maximum: LIMIT_MAX, description: `最多几行，缺省 ${LIMIT_DEFAULT}；超过 ${LIMIT_MAX} 按 ${LIMIT_MAX} 夹取` },
      order: { type: 'string', description: 'amount 成交额降序（缺省）/ code 代码升序' },
    },
    async read(ctx) {
      const params = dailyParamsOf(ctx.params, now());
      if (params.market === 'bj' && params.date < BJ_FIRST_DATE) {
        throw new TdxError('not-covered', `通达信 ${params.date} 的盘后包还不含京市（${BJ_FIRST_DATE} 起才有）。`);
      }
      const files = await readPackage(portOf(ctx.port), params.date);
      return dailyPayloadOf(files, params.date, params.market, params.limit, params.order);
    },
  };

  return [dailyPackage];
}
