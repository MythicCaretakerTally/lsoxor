// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * CFTC 持仓报告（COT）→ `cftc:cot`。
 *
 * 上游是 Socrata 的公开报表：一份报表一张表，每周二发布。整周的全市场切片约
 * 1.8 MB（2026-11-28 实测），所以查询必须用 `$where` 圈市场、`$select` 圈列，
 * 不能把整周拉回来再过滤。
 *
 * @module dsh-invest-provider-cftc/host/datasets
 */

import type { DatasetProvider, EgressPort } from 'dsh-invest';
import {
  COT_BASE,
  COT_DATASET,
  COT_LIMIT_DEFAULT,
  COT_LIMIT_MAX,
  COT_LIMIT_MIN,
  COT_MARKET_MAX,
  COT_MIN_INTERVAL_MS,
  COT_REPORTS,
  COT_RESOURCE,
  USER_AGENT,
  type CotMarket,
  type CotPayload,
  type CotPosition,
  type CotReport,
} from '../shared/datasets.ts';

/** 带数据面错误码的异常；核心按 `code` 折成客户端错误码。 */
export class DatasetError extends Error {
  readonly code: 'bad-args' | 'rate-limited' | 'upstream-error';

  constructor(code: 'bad-args' | 'rate-limited' | 'upstream-error', message: string) {
    super(message);
    this.name = 'DatasetError';
    this.code = code;
  }
}

/** 一个分类在上游三份报表里的列名。 */
interface PositionColumns {
  readonly category: string;
  readonly long?: string;
  readonly short?: string;
  readonly spread?: string;
  readonly changeLong?: string;
  readonly changeShort?: string;
}

/**
 * 列名映射。
 *
 * 上游的列名不能猜：`noncomm_postions_spread_all`（少一个 i）、
 * `swap__positions_short_all`（双下划线）都是原文；`prod_merc_positions_long`
 * 这类又没有 `_all` 后缀。改动这里之前先跑一次真实查询。
 */
const COLUMNS: Readonly<Record<CotReport, readonly PositionColumns[]>> = {
  legacy: [
    {
      category: 'non-commercial',
      long: 'noncomm_positions_long_all',
      short: 'noncomm_positions_short_all',
      spread: 'noncomm_postions_spread_all',
      changeLong: 'change_in_noncomm_long_all',
      changeShort: 'change_in_noncomm_short_all',
    },
    {
      category: 'commercial',
      long: 'comm_positions_long_all',
      short: 'comm_positions_short_all',
      changeLong: 'change_in_comm_long_all',
      changeShort: 'change_in_comm_short_all',
    },
    {
      category: 'non-reportable',
      long: 'nonrept_positions_long_all',
      short: 'nonrept_positions_short_all',
      changeLong: 'change_in_nonrept_long_all',
      changeShort: 'change_in_nonrept_short_all',
    },
  ],
  disaggregated: [
    { category: 'producer-merchant', long: 'prod_merc_positions_long', short: 'prod_merc_positions_short' },
    {
      category: 'swap-dealer',
      long: 'swap_positions_long_all',
      short: 'swap__positions_short_all',
      spread: 'swap__positions_spread_all',
    },
    {
      category: 'managed-money',
      long: 'm_money_positions_long_all',
      short: 'm_money_positions_short_all',
      spread: 'm_money_positions_spread',
    },
    {
      category: 'other-reportable',
      long: 'other_rept_positions_long',
      short: 'other_rept_positions_short',
      spread: 'other_rept_positions_spread',
    },
    { category: 'non-reportable', long: 'nonrept_positions_long_all', short: 'nonrept_positions_short_all' },
  ],
  tff: [
    {
      category: 'dealer-intermediary',
      long: 'dealer_positions_long_all',
      short: 'dealer_positions_short_all',
      spread: 'dealer_positions_spread_all',
    },
    {
      category: 'asset-manager',
      long: 'asset_mgr_positions_long',
      short: 'asset_mgr_positions_short',
      spread: 'asset_mgr_positions_spread',
    },
    {
      category: 'leveraged-funds',
      long: 'lev_money_positions_long',
      short: 'lev_money_positions_short',
      spread: 'lev_money_positions_spread',
    },
    {
      category: 'other-reportable',
      long: 'other_rept_positions_long',
      short: 'other_rept_positions_short',
      spread: 'other_rept_positions_spread',
    },
    { category: 'non-reportable', long: 'nonrept_positions_long_all', short: 'nonrept_positions_short_all' },
  ],
};

/** 每份报表都有的公共列。 */
const COMMON_COLUMNS = ['market_and_exchange_names', 'report_date_as_yyyy_mm_dd', 'contract_market_name', 'cftc_contract_market_code', 'open_interest_all'] as const;

/**
 * 市场名只允许这些字符。
 *
 * 上游 `like` 区分大小写（小写查询返回空），所以我们把输入大写；
 * 排除 `%` 与 `_`（LIKE 通配符）与 `'`（SoQL 字符串），注入面就此关闭。
 */
const MARKET_PATTERN = /^[A-Z0-9 #$&(),./-]{2,64}$/;

/** 对象但不是数组。 */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** 非空字符串。 */
function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

/** 有限数；Socrata 把数值给成字符串。 */
function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/** `2026-11-17T00:00:00.000` → `2026-11-17`。 */
function dayOf(value: unknown): string | undefined {
  const text = textOf(value);
  return text !== undefined && /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : undefined;
}

/** 规范化后的参数。 */
export interface CotParams {
  readonly market: string;
  readonly report: CotReport;
  readonly date?: string;
  readonly limit: number;
}

/**
 * 校验参数。
 * @param params - 调用方参数（已过 `canonicalParams`）。
 * @returns 规范化后的参数。
 * @throws DatasetError `bad-args`。
 */
export function paramsOf(params: Readonly<Record<string, unknown>>): CotParams {
  const rawMarket = params['market'];
  if (typeof rawMarket !== 'string') {
    throw new DatasetError('bad-args', 'market 必填：取 CFTC 市场名的一段（如 CRUDE OIL、S&P 500）。');
  }
  const market = rawMarket.trim().toUpperCase();
  if (market.length === 0 || market.length > COT_MARKET_MAX || !MARKET_PATTERN.test(market)) {
    throw new DatasetError(
      'bad-args',
      'market 只允许字母、数字、空格与 # $ & ( ) , . / -（2–64 字符）。',
    );
  }

  const rawReport = params['report'];
  if (rawReport !== undefined && !COT_REPORTS.includes(rawReport as CotReport)) {
    throw new DatasetError('bad-args', `report 只能是 ${COT_REPORTS.join(' / ')}。`);
  }
  const report = (rawReport ?? 'legacy') as CotReport;

  const rawDate = params['date'];
  if (rawDate !== undefined) {
    if (typeof rawDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
      throw new DatasetError('bad-args', 'date 必须是 YYYY-MM-DD（报告日，周二）。');
    }
    const parsed = Date.parse(`${rawDate}T00:00:00Z`);
    if (Number.isNaN(parsed) || new Date(parsed).toISOString().slice(0, 10) !== rawDate) {
      throw new DatasetError('bad-args', `date 不是合法日期：${rawDate}。`);
    }
  }

  const rawLimit = params['limit'];
  const limit = rawLimit === undefined
    ? COT_LIMIT_DEFAULT
    : (typeof rawLimit === 'number' && Number.isInteger(rawLimit)
      && rawLimit >= COT_LIMIT_MIN && rawLimit <= COT_LIMIT_MAX)
      ? rawLimit
      : undefined;
  if (limit === undefined) {
    throw new DatasetError('bad-args', `limit 必须是 ${COT_LIMIT_MIN}–${COT_LIMIT_MAX} 的整数。`);
  }

  return {
    market,
    report,
    limit,
    ...(rawDate === undefined ? {} : { date: rawDate }),
  };
}

/** 该报表要选的列（去重、去空）。 */
function selectOf(report: CotReport): string[] {
  const columns: string[] = [...COMMON_COLUMNS];
  for (const position of COLUMNS[report]) {
    for (const column of [position.long, position.short, position.spread, position.changeLong, position.changeShort]) {
      if (column !== undefined && !columns.includes(column)) columns.push(column);
    }
  }
  return columns;
}

/**
 * 造查询 URL。
 *
 * `$limit` 取 `limit * 5`：同一市场名会匹配同一周的多个合约（CRUDE OIL 一周十来个），
 * 多取几周才能保证「只保留最新一期」之后仍有 `limit` 个合约。
 * @param params - 规范化参数。
 * @returns 带 SoQL 的 URL。
 */
export function cotUrl(params: CotParams): string {
  const url = new URL(`${COT_BASE}/resource/${COT_RESOURCE[params.report]}.json`);
  const where = [`upper(market_and_exchange_names) like '%${params.market}%'`];
  if (params.date !== undefined) {
    where.push(`report_date_as_yyyy_mm_dd = '${params.date}T00:00:00.000'`);
  }
  url.searchParams.set('$where', where.join(' AND '));
  url.searchParams.set('$order', 'report_date_as_yyyy_mm_dd DESC');
  url.searchParams.set('$limit', String(params.limit * 5));
  url.searchParams.set('$select', selectOf(params.report).join(','));
  return url.toString();
}

/**
 * 解析一周的持仓。
 *
 * 一页载荷只装**最新一期**：同一市场名跨周会回多期，混在一起会让「本周增了多少仓」
 * 变成猜时间轴。`date` 参数由调用方决定，这里只负责取结果里的最大日期。
 *
 * @param body - 上游 JSON（数组）。
 * @param report - 报表种类。
 * @param limit - 最多保留几个合约。
 * @returns 载荷；结构不符时 undefined。空数组是合法的「这周没有匹配的合约」。
 */
export function parseCot(body: unknown, report: CotReport, limit: number): CotPayload | undefined {
  if (!Array.isArray(body)) return undefined;
  const rows: Array<{ date: string; market: string; record: Record<string, unknown> }> = [];
  for (const item of body) {
    const record = recordOf(item);
    if (record === undefined) continue;
    const market = textOf(record['market_and_exchange_names']);
    const date = dayOf(record['report_date_as_yyyy_mm_dd']);
    if (market === undefined || date === undefined) continue;
    rows.push({ date, market, record });
  }
  // 非空但一行都认不出 = 形状变了；非空数组里全是坏行不能当成「没有数据」。
  if (rows.length === 0) {
    return body.length === 0 ? { report, markets: [] } : undefined;
  }

  const latest = rows.reduce((max, row) => (row.date > max ? row.date : max), rows[0]!.date);
  const markets: CotMarket[] = [];
  const current = rows
    .filter((row) => row.date === latest)
    .sort((a, b) => (a.market < b.market ? -1 : a.market > b.market ? 1 : 0));
  for (const row of current) {
    const categories: CotPosition[] = [];
    const numeric = (column: string | undefined): number | undefined =>
      column === undefined ? undefined : numberOf(row.record[column]);
    for (const columns of COLUMNS[report]) {
      const long = numeric(columns.long);
      const short = numeric(columns.short);
      const spread = numeric(columns.spread);
      const changeLong = numeric(columns.changeLong);
      const changeShort = numeric(columns.changeShort);
      if (long === undefined && short === undefined && spread === undefined) continue;
      categories.push({
        category: columns.category,
        ...(long === undefined ? {} : { long }),
        ...(short === undefined ? {} : { short }),
        ...(spread === undefined ? {} : { spread }),
        ...(changeLong === undefined ? {} : { changeLong }),
        ...(changeShort === undefined ? {} : { changeShort }),
      });
    }
    if (categories.length === 0) continue;
    const contract = textOf(row.record['contract_market_name']);
    const code = textOf(row.record['cftc_contract_market_code']);
    const openInterest = numberOf(row.record['open_interest_all']);
    markets.push({
      market: row.market,
      ...(contract === undefined ? {} : { contract }),
      ...(code === undefined ? {} : { code }),
      ...(openInterest === undefined ? {} : { openInterest }),
      categories,
    });
    if (markets.length >= limit) break;
  }
  return { report, date: latest, markets };
}

/**
 * 造 dataset 面。
 * @param options - 出站可注入（测试）。
 * @returns dataset 列表。
 */
export function cftcDatasets(options: { readonly fetch?: EgressPort['fetchJson'] } = {}): readonly DatasetProvider[] {
  const cot: DatasetProvider = {
    id: COT_DATASET,
    title: { zh: 'CFTC 持仓报告', en: 'CFTC Commitments of Traders' },
    description: {
      zh: '期货持仓周报：商业 / 非商业 / 管理基金的多空、价差与周变化',
      en: 'Weekly futures positioning: commercial, non-commercial and managed-money long/short, spreads and changes',
    },
    minIntervalMs: COT_MIN_INTERVAL_MS,
    cacheTtlMs: COT_MIN_INTERVAL_MS,
    params: {
      market: { type: 'string', description: 'CFTC 市场名的一段，如 CRUDE OIL / S&P 500（必填）' },
      report: { type: 'string', enum: [...COT_REPORTS], description: '报表种类，缺省 legacy' },
      date: { type: 'string', description: '报告日 YYYY-MM-DD（周二），缺省最新一期' },
      limit: {
        type: 'integer',
        minimum: COT_LIMIT_MIN,
        maximum: COT_LIMIT_MAX,
        description: `最多几个合约，缺省 ${COT_LIMIT_DEFAULT}`,
      },
    },
    async read(ctx) {
      const params = paramsOf(ctx.params);
      const url = cotUrl(params);
      let response: { readonly status: number; readonly body: unknown };
      try {
        response = options.fetch === undefined
          ? await ctx.port.fetchJson(url, { headers: { 'user-agent': USER_AGENT } })
          : await options.fetch(url, { headers: { 'user-agent': USER_AGENT } });
      } catch (error) {
        throw new DatasetError(
          'upstream-error',
          `CFTC 持仓报告请求失败：${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (response.status === 429) {
        throw new DatasetError('rate-limited', 'CFTC 限流（HTTP 429），请稍后再读。');
      }
      if (response.status < 200 || response.status >= 300) {
        throw new DatasetError('upstream-error', `CFTC 持仓报告返回 HTTP ${response.status}。`);
      }
      const payload = parseCot(response.body, params.report, params.limit);
      if (payload === undefined) {
        throw new DatasetError('upstream-error', 'CFTC 持仓报告响应不认识，接口可能已变。');
      }
      return payload.date === undefined && params.date !== undefined
        ? { ...payload, date: params.date }
        : payload;
    },
  };
  return [cot];
}
