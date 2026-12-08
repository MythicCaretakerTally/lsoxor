// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 中债收益率曲线：一个 dataset，把「历史数据」页的 HTML 表格折成曲线行。
 *
 * 上游没有 API，也没有交易日历：某天整天缺失（非交易日或尚未发布）无法判定，
 * 按空数据处理，不报错。查询窗口由上游限制在 365 天（日期差），超出时页面
 * 只回一张空表，所以在请求前就折成 `bad-args`。
 *
 * @module dsh-invest-provider-chinabond/host/datasets
 */

import type { DatasetProvider, EgressPort } from 'dsh-invest';
import {
  CHINABOND_BASE,
  CURVE_QXID,
  CURVES,
  DEFAULT_WINDOW_DAYS,
  LIMIT_DEFAULT,
  LIMIT_MAX,
  LIMIT_MIN,
  MAX_SPAN_DAYS,
  MIN_INTERVAL_MS,
  USER_AGENT,
  YIELD_CURVE_DATASET,
  type Curve,
  type YieldCurvePayload,
  type YieldCurveRow,
} from '../shared/datasets.ts';
import { ChinabondError, parseHistoryTable } from './parse.ts';

/** 出站面只用到 fetchJson。 */
type Port = Pick<EgressPort, 'fetchJson'>;

/** 规范化后的参数。 */
export interface YieldCurveParams {
  /** 要哪条（或全部）。 */
  readonly curve: Curve;
  /** 起始日 `YYYY-MM-DD`，含。 */
  readonly from: string;
  /** 结束日 `YYYY-MM-DD`，含。 */
  readonly to: string;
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

/** 合法且真实存在的 `YYYY-MM-DD`。 */
export function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const at = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === value;
}

/** `curve` 取值白名单。 */
function curveOf(value: unknown): Curve {
  if (value === undefined) return 'all';
  if (typeof value !== 'string' || !(CURVES as readonly string[]).includes(value)) {
    throw new ChinabondError('bad-args', `curve 只能是 ${CURVES.join(' / ')}。`);
  }
  return value as Curve;
}

/** 日期参数。 */
function dayOf(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !isDay(value)) {
    throw new ChinabondError('bad-args', `${field} 必须是 YYYY-MM-DD。`);
  }
  return value;
}

/** 行数上限。 */
function limitOf(value: unknown): number {
  if (value === undefined) return LIMIT_DEFAULT;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < LIMIT_MIN || value > LIMIT_MAX) {
    throw new ChinabondError('bad-args', `limit 必须是 ${LIMIT_MIN}–${LIMIT_MAX} 的整数。`);
  }
  return value;
}

/**
 * 校验并补默认值。
 *
 * `to` 缺省是上海时区的今天；`from` 缺省是 `to` 往前 `DEFAULT_WINDOW_DAYS - 1` 天
 * （含首尾正好 {@link DEFAULT_WINDOW_DAYS} 个自然日）。窗口按日期差限制在
 * {@link MAX_SPAN_DAYS} 天内，否则上游只会回一张空表。
 *
 * @param params - 调用方参数（已过 `canonicalParams`）。
 * @param nowMs - 当前时刻（测试注入）。
 * @returns 规范化后的参数。
 * @throws ChinabondError `bad-args`。
 */
export function yieldCurveParams(params: Readonly<Record<string, unknown>>, nowMs: number): YieldCurveParams {
  const curve = curveOf(params['curve']);
  const limit = limitOf(params['limit']);
  const to = dayOf(params['to'], 'to') ?? shanghaiToday(nowMs);
  const from = dayOf(params['from'], 'from') ?? shiftDay(to, -(DEFAULT_WINDOW_DAYS - 1));
  if (from > to) {
    throw new ChinabondError('bad-args', `from(${from})不能晚于 to(${to})。`);
  }
  const span = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
  if (span > MAX_SPAN_DAYS) {
    throw new ChinabondError('bad-args', `查询窗口最多 ${MAX_SPAN_DAYS} 天，本次是 ${span} 天。`);
  }
  return { curve, from, to, limit };
}

/** 历史数据页的查询地址。 */
export function historyUrl(from: string, to: string, curve: Curve): string {
  const query = new URLSearchParams({
    startDate: from,
    endDate: to,
    gjqx: '0',
    qxId: CURVE_QXID[curve],
    locale: 'cn_ZH',
  });
  return `${CHINABOND_BASE}/cbweb-pbc-web/pbc/historyQuery?${query.toString()}`;
}

/** 上游失败时保留宿主给出的限流码（否则界面会把「稍后再试」说成「源坏了」）。 */
function rethrowFetch(error: unknown): never {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
  const message = error instanceof Error ? error.message : String(error);
  if (code === 'rate-limited') throw new ChinabondError('rate-limited', `中债收益率曲线被限流：${message}`);
  throw new ChinabondError('upstream-error', `中债收益率曲线请求失败：${message}`);
}

/** 一次出站读取；传输层异常折成数据面码。 */
async function request(port: Port, url: string): Promise<Awaited<ReturnType<EgressPort['fetchJson']>>> {
  try {
    return await port.fetchJson(url, {
      headers: { 'user-agent': USER_AGENT, accept: 'text/html,application/xhtml+xml' },
    });
  } catch (error) {
    rethrowFetch(error);
  }
}

/**
 * 造数据集面。
 * @param options - 时钟与出站可注入（测试）。
 * @returns 只含这一项的 dataset 列表。
 */
export function chinabondDatasets(
  options: {
    readonly fetch?: EgressPort['fetchJson'];
    readonly now?: () => number;
  } = {},
): readonly DatasetProvider[] {
  const now = options.now ?? (() => Date.now());
  const portOf = (port: Port): Port => (options.fetch === undefined ? port : { fetchJson: options.fetch });

  const yieldCurve: DatasetProvider = {
    id: YIELD_CURVE_DATASET,
    title: { zh: '中债收益率曲线', en: 'ChinaBond yield curve' },
    description: {
      zh: '中央结算公司（中债）国债 / 商业银行 AAA / 中短期票据 AAA 的 3月–30年 到期收益率（横截面，一行 = 一个日期的一条曲线）',
      en: 'ChinaBond treasury, bank-AAA and MTN-AAA yields from 3 months to 30 years, one row per date and curve',
    },
    minIntervalMs: MIN_INTERVAL_MS,
    cacheTtlMs: MIN_INTERVAL_MS,
    params: {
      curve: { type: 'string', description: 'all（三条都要）/ treasury（国债）/ bank_aaa（商业银行 AAA）/ mtn_aaa（中短期票据 AAA），缺省 all' },
      from: { type: 'string', description: `起始日 YYYY-MM-DD（含），缺省 to 往前 ${DEFAULT_WINDOW_DAYS - 1} 天` },
      to: { type: 'string', description: '结束日 YYYY-MM-DD（含），缺省今天（上海时区）' },
      limit: { type: 'integer', minimum: LIMIT_MIN, maximum: LIMIT_MAX, description: `最多几行，缺省 ${LIMIT_DEFAULT}` },
    },
    async read(ctx) {
      const params = yieldCurveParams(ctx.params, now());
      const port = portOf(ctx.port);
      const response = await request(port, historyUrl(params.from, params.to, params.curve));
      if (response.status === 429) {
        throw new ChinabondError('rate-limited', '中债收益率曲线被限流（HTTP 429），请稍后再读。');
      }
      if (response.status < 200 || response.status >= 300) {
        throw new ChinabondError('upstream-error', `中债收益率曲线返回 HTTP ${response.status}。`);
      }
      const html = typeof response.body === 'string' ? response.body : '';
      if (html.trim() === '') {
        throw new ChinabondError('upstream-error', '中债收益率曲线返回了空响应。');
      }

      const rows: YieldCurveRow[] = [];
      for (const row of parseHistoryTable(html)) {
        if (!isDay(row.date)) {
          throw new ChinabondError('upstream-error', `中债收益率曲线出现了不存在的日期「${row.date}」。`);
        }
        if (row.date < params.from || row.date > params.to) {
          throw new ChinabondError('upstream-error', `中债收益率曲线返回了请求区间之外的 ${row.date}。`);
        }
        if (params.curve !== 'all' && row.curve !== params.curve) {
          throw new ChinabondError('upstream-error', `请求 ${params.curve}，却拿到 ${row.curve} 的曲线。`);
        }
        rows.push(row);
      }
      return { curve: params.curve, rows: rows.slice(0, params.limit) } satisfies YieldCurvePayload;
    },
  };

  return [yieldCurve];
}
