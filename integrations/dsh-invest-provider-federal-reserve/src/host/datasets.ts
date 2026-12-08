// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 美联储 H.15 与纽约联储 SOFR/EFFR → `fed:h15` / `fed:sofr`。
 *
 * 两个上游的坑各不相同：
 *
 * - H.15 的 CSV 前 5 行是元数据、第 6 行才是表头；期限只写在**第 1 行的描述**里
 *   （`at 10-year   constant maturity, quoted on investment basis`），所以列序不能写死。
 *   `from`/`to` 只认 MM/DD/YYYY：写成 ISO 会回 **HTTP 200 + 0 字节**（2026-11-28 实测），
 *   而 0 字节长得和「这个区间没有观测」一模一样 —— 只能靠 URL 构造正确来防。
 * - NY Fed 的 `refRates` 是**倒序**；区间内没有观测时回 `{ "refRates": [] }` 而不是 404。
 *
 * @module dsh-invest-provider-federal-reserve/host/datasets
 */

import type { DatasetProvider, DatasetReadContext, EgressPort } from 'dsh-invest';
import {
  DEFAULT_WINDOW_DAYS,
  H15_BASE,
  H15_DATASET,
  H15_LIMIT_DEFAULT,
  H15_LIMIT_MAX,
  H15_LIMIT_MIN,
  H15_MATURITIES,
  H15_MATURITY_DEFAULT,
  H15_REL,
  H15_SERIES,
  H15_SERIES_ID,
  MACRO_MIN_INTERVAL_MS,
  NYFED_BASE,
  NYFED_GROUP,
  NYFED_LABEL,
  NYFED_RATE_DEFAULT,
  NYFED_RATES,
  SOFR_DATASET,
  SOFR_LIMIT_DEFAULT,
  SOFR_LIMIT_MAX,
  SOFR_LIMIT_MIN,
  USER_AGENT,
  type H15Maturity,
  type MacroPayload,
  type NyfedRate,
  type SeriesPoint,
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

/** 有限数；上游偶尔把数值给成字符串。 */
function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/** 合法且真实存在的 `YYYY-MM-DD`。 */
function isIsoDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}

/** `2026-01-31` → `01/31/2026`（H.15 只认这种）。 */
function usDate(iso: string): string {
  return `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}`;
}

/** `10y` → `10-year`，`3m` → `3-month`。 */
function maturityLabelOf(maturity: H15Maturity): string {
  return `${maturity.slice(0, -1)}-${maturity.endsWith('m') ? 'month' : 'year'}`;
}

/** 一个区间参数（两端都可缺）。 */
interface DateWindow {
  readonly from?: string;
  readonly to?: string;
}

/**
 * 把区间补成两端都有的 ISO 日。
 *
 * 缺 `to` 用今天、缺 `from` 用「向前一年」：整表 H.15 是 1 MB 级，默认拉全历史既慢
 * 又没必要。（`now` 可注入，测试不依赖运行日期。）
 * @param window - 参数里的区间。
 * @param now - 当前时刻（epoch ms）。
 * @returns 升序两端都有的区间。
 */
function windowOf(window: DateWindow, now: number): { from: string; to: string } {
  const to = window.to ?? new Date(now).toISOString().slice(0, 10);
  const from = window.from
    ?? new Date(Date.parse(`${to}T00:00:00Z`) - DEFAULT_WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10);
  return { from, to };
}

/** 读一个 `from` / `to` 参数。 */
function dayParamOf(params: Readonly<Record<string, unknown>>, key: 'from' | 'to'): string | undefined {
  const raw = params[key];
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string' || !isIsoDay(raw)) {
    throw new DatasetError('bad-args', `${key} 必须是 YYYY-MM-DD 的合法日期。`);
  }
  return raw;
}

/** 读 `limit` 参数。 */
function limitOf(raw: unknown, min: number, max: number, fallback: number): number {
  if (raw === undefined) return fallback;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < min || raw > max) {
    throw new DatasetError('bad-args', `limit 必须是 ${min}–${max} 的整数。`);
  }
  return raw;
}

/** 规范化后的 H.15 参数。 */
export interface H15Params extends DateWindow {
  readonly maturity: H15Maturity;
  readonly limit: number;
}

/**
 * 校验 `fed:h15` 的参数。
 * @param params - 调用方参数（已过 `canonicalParams`）。
 * @returns 规范化后的参数。
 * @throws DatasetError `bad-args`。
 */
export function h15ParamsOf(params: Readonly<Record<string, unknown>>): H15Params {
  const rawMaturity = params['maturity'];
  if (rawMaturity !== undefined && !H15_MATURITIES.includes(rawMaturity as H15Maturity)) {
    throw new DatasetError('bad-args', `maturity 只能是 ${H15_MATURITIES.join(' / ')}。`);
  }
  const from = dayParamOf(params, 'from');
  const to = dayParamOf(params, 'to');
  const limit = limitOf(params['limit'], H15_LIMIT_MIN, H15_LIMIT_MAX, H15_LIMIT_DEFAULT);
  return {
    maturity: (rawMaturity ?? H15_MATURITY_DEFAULT) as H15Maturity,
    limit,
    ...(from === undefined ? {} : { from }),
    ...(to === undefined ? {} : { to }),
  };
}

/** 规范化后的 SOFR/EFFR 参数。 */
export interface SofrParams extends DateWindow {
  readonly rate: NyfedRate;
  readonly limit: number;
}

/**
 * 校验 `fed:sofr` 的参数。
 * @param params - 调用方参数（已过 `canonicalParams`）。
 * @returns 规范化后的参数。
 * @throws DatasetError `bad-args`。
 */
export function sofrParamsOf(params: Readonly<Record<string, unknown>>): SofrParams {
  const rawRate = params['rate'];
  if (rawRate !== undefined && !NYFED_RATES.includes(rawRate as NyfedRate)) {
    throw new DatasetError('bad-args', `rate 只能是 ${NYFED_RATES.join(' / ')}。`);
  }
  const from = dayParamOf(params, 'from');
  const to = dayParamOf(params, 'to');
  const limit = limitOf(params['limit'], SOFR_LIMIT_MIN, SOFR_LIMIT_MAX, SOFR_LIMIT_DEFAULT);
  return {
    rate: (rawRate ?? NYFED_RATE_DEFAULT) as NyfedRate,
    limit,
    ...(from === undefined ? {} : { from }),
    ...(to === undefined ? {} : { to }),
  };
}

/**
 * 造 H.15 的 CSV 下载 URL。
 *
 * 刻意**不用** `URL` + `searchParams`：它会把日期里的 `/` 编码成 `%2F`，而上游不解码
 * 它 —— `from=03%2F01%2F2026` 回 HTTP 200 + 0 字节，和写 ISO 日期同一个症状
 * （2026-11-28 实测）。所以查询串手拼，值只可能是常量或校验过的数字与斜杠。
 *
 * @param params - 规范化参数。
 * @param now - 当前时刻（缺省 `Date.now()`；缺区间时用它算默认窗口）。
 * @returns 带 MM/DD/YYYY 区间的 URL。
 */
export function h15Url(params: H15Params, now: number = Date.now()): string {
  const { from, to } = windowOf(params, now);
  return `${H15_BASE}/datadownload/Output.aspx`
    + `?rel=${H15_REL}&series=${H15_SERIES_ID}`
    + `&from=${usDate(from)}&to=${usDate(to)}`
    + '&filetype=csv&label=include&layout=seriescolumn&type=package';
}

/**
 * 造 SOFR/EFFR 的 search URL。
 * @param params - 规范化参数。
 * @param now - 当前时刻（缺省 `Date.now()`；缺区间时用它算默认窗口）。
 * @returns 带 `startDate` / `endDate` 的 URL。
 */
export function sofrUrl(params: SofrParams, now: number = Date.now()): string {
  const { from, to } = windowOf(params, now);
  const url = new URL(`/api/rates/${NYFED_GROUP[params.rate]}/${params.rate}/search.json`, NYFED_BASE);
  url.searchParams.set('startDate', from);
  url.searchParams.set('endDate', to);
  return url.toString();
}

/**
 * 拆一行 CSV。
 *
 * 上游用引号包住带逗号的描述（第 1、2 行），所以不能直接 `split(',')`。
 * @param line - 一行原文。
 * @returns 各字段（引号已去掉）。
 */
export function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line.charAt(index);
    if (quoted) {
      if (char !== '"') {
        field += char;
        continue;
      }
      if (line.charAt(index + 1) === '"') {
        field += '"';
        index += 1;
        continue;
      }
      quoted = false;
      continue;
    }
    if (char === '"') {
      quoted = true;
      continue;
    }
    if (char === ',') {
      fields.push(field);
      field = '';
      continue;
    }
    field += char;
  }
  fields.push(field);
  return fields;
}

/** 描述行里的期限（`at 1-month` / `at 10-year`）。 */
const MATURITY_IN_DESCRIPTION = /\bat\s+(\d+)-(month|year)\s+constant\s+maturity/i;

/**
 * 从第 1 行的描述里读出期限。
 *
 * 上游在单词之间塞了多个空格（`at 10-year   constant maturity`），所以用 `\s+`。
 * @param description - 一列的描述原文。
 * @returns 期限；读不出来时为 undefined。
 */
export function maturityOfDescription(description: string): H15Maturity | undefined {
  const match = MATURITY_IN_DESCRIPTION.exec(description);
  if (match === null) return undefined;
  const token = `${match[1] ?? ''}${match[2]?.toLowerCase() === 'month' ? 'm' : 'y'}`;
  return H15_MATURITIES.includes(token as H15Maturity) ? token as H15Maturity : undefined;
}

/** 一条 reading 的骨架（无点时也要有 id 与 label）。 */
function h15Reading(maturity: H15Maturity, points: readonly SeriesPoint[]): MacroPayload {
  return {
    readings: [{
      id: `${H15_REL}/${H15_SERIES[maturity]}`,
      label: `US Treasury ${maturityLabelOf(maturity)} constant maturity`,
      unit: 'percent',
      points,
    }],
  };
}

/**
 * 解析 H.15 的 CSV。
 *
 * 只取选中期限的那一列：整份 CSV 11 列，混在一起会让「收益率曲线」变成猜列名。
 *
 * @param body - 上游 CSV 原文（核心把非 JSON 响应按文本交给 provider）。
 * @param maturity - 期限。
 * @param limit - 最多保留几个点（取末尾）。
 * @returns 载荷；表头/描述行不认识时 undefined。0 字节是合法的空序列。
 */
export function parseH15(body: unknown, maturity: H15Maturity, limit: number): MacroPayload | undefined {
  // 该区间没有观测时上游回 HTTP 200 + 空 body：合法空序列，不是坏形状。
  if (body === undefined) return h15Reading(maturity, []);
  if (typeof body !== 'string') return undefined;

  const rows = body.split(/\r\n|\n|\r/);
  while (rows.length > 0 && rows[rows.length - 1]?.trim() === '') rows.pop();
  if (rows.length === 0) return h15Reading(maturity, []);
  // 前 5 行元数据 + 第 6 行表头，一行都不能少。
  if (rows.length < 6) return undefined;

  const descriptions = parseCsvLine(rows[0] ?? '');
  const header = parseCsvLine(rows[5] ?? '');
  if (header[0]?.trim() !== 'Time Period') return undefined;

  let column: number | undefined;
  for (let index = 1; index < descriptions.length; index += 1) {
    if (maturityOfDescription(descriptions[index] ?? '') === maturity) {
      column = index;
      break;
    }
  }
  if (column === undefined || column >= header.length) return undefined;

  const points: SeriesPoint[] = [];
  for (let index = 6; index < rows.length; index += 1) {
    const fields = parseCsvLine(rows[index] ?? '');
    const date = fields[0]?.trim() ?? '';
    if (!isIsoDay(date)) continue;
    const raw = fields[column]?.trim() ?? '';
    // 非交易日是 ND（也可能是空串）：跳过，绝不当 0。
    if (raw === '' || raw.toUpperCase() === 'ND') continue;
    const value = Number(raw);
    if (!Number.isFinite(value)) continue;
    points.push({ date, value });
  }
  points.sort((left, right) => (left.date < right.date ? -1 : left.date > right.date ? 1 : 0));
  return h15Reading(maturity, points.slice(-limit));
}

/**
 * 解析 NY Fed 的 `refRates`。
 *
 * 上游倒序，这里转成升序；`revisionIndicator` 非空的修正值按原样保留（上游只给一份
 * 生效值，没有第二列可选）。
 *
 * @param body - 上游 JSON。
 * @param rate - 利率种类。
 * @param limit - 最多保留几个点（取末尾 = 最近的那几个）。
 * @returns 载荷；`refRates` 缺失/不是数组时 undefined。空数组是合法的空序列。
 */
export function parseSofr(body: unknown, rate: NyfedRate, limit: number): MacroPayload | undefined {
  const record = recordOf(body);
  if (record === undefined) return undefined;
  const raw = record['refRates'];
  if (!Array.isArray(raw)) return undefined;

  const points: SeriesPoint[] = [];
  for (const item of raw) {
    const row = recordOf(item);
    if (row === undefined) continue;
    const date = textOf(row['effectiveDate']);
    const value = numberOf(row['percentRate']);
    if (date === undefined || !isIsoDay(date) || value === undefined) continue;
    points.push({ date, value });
  }
  const empty: MacroPayload = {
    readings: [{ id: rate.toUpperCase(), label: NYFED_LABEL[rate], unit: 'percent', points: [] }],
  };
  // 非空但一行都认不出 = 形状变了；空数组才是「这个区间没有观测」。
  if (points.length === 0) return raw.length === 0 ? empty : undefined;

  points.sort((left, right) => (left.date < right.date ? -1 : left.date > right.date ? 1 : 0));
  return {
    readings: [{
      id: rate.toUpperCase(),
      label: NYFED_LABEL[rate],
      unit: 'percent',
      points: points.slice(-limit),
    }],
  };
}

/**
 * 打一次上游。
 * @param url - 请求 URL。
 * @param ctx - 读取上下文（拿 `ctx.port`）。
 * @param fetch - 出站面（测试可注入）。
 * @param what - 错误消息里的上游名。
 * @returns 状态码与 body。
 * @throws DatasetError `rate-limited` / `upstream-error`。
 */
async function request(
  url: string,
  ctx: DatasetReadContext,
  fetch: EgressPort['fetchJson'],
  what: string,
): Promise<{ readonly status: number; readonly body: unknown }> {
  let response: { readonly status: number; readonly body: unknown };
  try {
    response = await fetch(url, { headers: { 'user-agent': USER_AGENT } });
  } catch (error) {
    throw new DatasetError(
      'upstream-error',
      `${what}请求失败：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (response.status === 429) {
    throw new DatasetError('rate-limited', `${what}限流（HTTP 429），请稍后再读。`);
  }
  if (response.status < 200 || response.status >= 300) {
    throw new DatasetError('upstream-error', `${what}返回 HTTP ${response.status}。`);
  }
  return response;
}

/**
 * 造 dataset 面。
 * @param options - 出站可注入（测试）。
 * @returns dataset 列表。
 */
export function fedDatasets(options: { readonly fetch?: EgressPort['fetchJson'] } = {}): readonly DatasetProvider[] {
  const fetchOf = (ctx: DatasetReadContext): EgressPort['fetchJson'] => options.fetch ?? ctx.port.fetchJson;

  const h15: DatasetProvider = {
    id: H15_DATASET,
    title: { zh: '美国国债收益率曲线（H.15）', en: 'US Treasury Yield Curve (H.15)' },
    description: {
      zh: '美联储 H.15 常数到期收益率：1m–30y 任选一个期限的日频序列（百分数）',
      en: 'Fed H.15 constant-maturity yields: a daily percent series for one tenor, 1m through 30y',
    },
    minIntervalMs: MACRO_MIN_INTERVAL_MS,
    cacheTtlMs: MACRO_MIN_INTERVAL_MS,
    params: {
      maturity: {
        type: 'string',
        enum: [...H15_MATURITIES],
        description: `期限，缺省 ${H15_MATURITY_DEFAULT}`,
      },
      from: { type: 'string', description: '起始日 YYYY-MM-DD，缺省一年前' },
      to: { type: 'string', description: '结束日 YYYY-MM-DD，缺省今天' },
      limit: {
        type: 'integer',
        minimum: H15_LIMIT_MIN,
        maximum: H15_LIMIT_MAX,
        description: `最多几个点（取末尾），缺省 ${H15_LIMIT_DEFAULT}`,
      },
    },
    async read(ctx) {
      const params = h15ParamsOf(ctx.params);
      const url = h15Url(params);
      const egress = fetchOf(ctx);
      /*
       * 上游偶发先回 0 字节（2026-11-28 真实读取时遇到过一例），而空载荷会被核心当成功
       * 缓存一小时 —— 一张空曲线挂一小时比多重打一次上游糟得多。所以空 body 再问一次，
       * 两次都空才认「这个区间没有观测」。
       */
      let body = (await request(url, ctx, egress, '美联储 H.15 ')).body;
      if (body === undefined || (typeof body === 'string' && body.trim() === '')) {
        body = (await request(url, ctx, egress, '美联储 H.15 ')).body;
      }
      const payload = parseH15(body, params.maturity, params.limit);
      if (payload === undefined) {
        throw new DatasetError('upstream-error', 'H.15 的 CSV 形状不认识（表头或描述行变了），接口可能已改。');
      }
      return payload;
    },
  };

  const sofr: DatasetProvider = {
    id: SOFR_DATASET,
    title: { zh: 'SOFR / EFFR 日频利率', en: 'SOFR / EFFR Daily Rates' },
    description: {
      zh: '纽约联储 SOFR（有担保）与 EFFR（无担保）隔夜利率的日频序列（百分数）',
      en: 'NY Fed overnight rates: SOFR (secured) or EFFR (unsecured), daily percent series',
    },
    minIntervalMs: MACRO_MIN_INTERVAL_MS,
    cacheTtlMs: MACRO_MIN_INTERVAL_MS,
    params: {
      rate: {
        type: 'string',
        enum: [...NYFED_RATES],
        description: `利率，缺省 ${NYFED_RATE_DEFAULT}`,
      },
      from: { type: 'string', description: '起始日 YYYY-MM-DD，缺省一年前' },
      to: { type: 'string', description: '结束日 YYYY-MM-DD，缺省今天' },
      limit: {
        type: 'integer',
        minimum: SOFR_LIMIT_MIN,
        maximum: SOFR_LIMIT_MAX,
        description: `最多几个点（取末尾），缺省 ${SOFR_LIMIT_DEFAULT}`,
      },
    },
    async read(ctx) {
      const params = sofrParamsOf(ctx.params);
      const response = await request(sofrUrl(params), ctx, fetchOf(ctx), '纽约联储利率 ');
      const payload = parseSofr(response.body, params.rate, params.limit);
      if (payload === undefined) {
        throw new DatasetError('upstream-error', 'NY Fed 的 refRates 形状不认识，接口可能已改。');
      }
      return payload;
    },
  };

  return [h15, sofr];
}
