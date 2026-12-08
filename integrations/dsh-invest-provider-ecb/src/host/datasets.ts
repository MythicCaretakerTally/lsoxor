// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * ECB Data API → 三个 dataset：收益率曲线、关键利率、HICP 同比。
 *
 * 上游统一是 `/service/data/{flow}/{key}?format=csvdata`：一行一个观测，`TIME_PERIOD`
 * 是时间轴、`OBS_VALUE` 是百分数。响应前面挂着一整排 SDMX 维表列（`KEY` / `FREQ` /
 * `TITLE_COMPL` / …），我们只取那两列 —— 维表列的增删不该让载荷变形。
 *
 * 失败语义：
 *  - 参数错 → `bad-args`；429 → `rate-limited`；404/410 → `not-covered`（系列不存在）；
 *  - 5xx、非 CSV、缺 `TIME_PERIOD`/`OBS_VALUE`、日期形状变了 → `upstream-error`；
 *  - **0 字节 = 这段区间没有观测**（上游对无观测的查询就回空体），是合法的空 `points`。
 *
 * @module dsh-invest-provider-ecb/host/datasets
 */

import type { DatasetProvider, DatasetReadContext, EgressPort } from 'dsh-invest';
import {
  DAY_INTERVAL_MS,
  ECB_DATA_BASE,
  HICP_AREA_DEFAULT,
  HICP_AREA_PATTERN,
  HICP_DATASET,
  HICP_KEY_TAIL,
  LIMIT_DEFAULT,
  LIMIT_MAX,
  LIMIT_MIN,
  MONTH_INTERVAL_MS,
  POLICY_RATE_DATASET,
  POLICY_RATE_DEFAULT,
  POLICY_RATE_FREQ,
  POLICY_RATE_KEY,
  POLICY_RATE_LABELS,
  POLICY_RATE_SERIES,
  POLICY_RATES,
  USER_AGENT,
  YIELD_CURVE_DATASET,
  YIELD_CURVE_KEY,
  YIELD_MATURITY_DEFAULT,
  YIELD_MATURITIES,
  type Granularity,
  type MacroPayload,
  type PolicyRate,
  type Reading,
  type SeriesPoint,
  type YieldMaturity,
} from '../shared/datasets.ts';

/** 带数据面错误码的异常；核心按 `code` 折成客户端错误码。 */
export class DatasetError extends Error {
  readonly code: 'bad-args' | 'not-covered' | 'rate-limited' | 'upstream-error';

  constructor(
    code: 'bad-args' | 'not-covered' | 'rate-limited' | 'upstream-error',
    message: string,
  ) {
    super(message);
    this.name = 'DatasetError';
    this.code = code;
  }
}

/** 日频 `TIME_PERIOD` / `from` / `to` 的形状。 */
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** 月频 `TIME_PERIOD` / `from` / `to` 的形状。 */
const MONTH_PATTERN = /^\d{4}-\d{2}$/;

/** 只读这两列；其余维表列随上游增删。 */
const TIME_COLUMN = 'TIME_PERIOD';
const VALUE_COLUMN = 'OBS_VALUE';

/** 时间窗口 + 点数上限；三个 dataset 共用。 */
export interface TimeWindow {
  readonly from?: string;
  readonly to?: string;
  readonly limit: number;
}

/** `ecb:yield-curve` 的参数。 */
export interface YieldCurveParams extends TimeWindow {
  readonly maturity: YieldMaturity;
}

/** `ecb:policy-rate` 的参数。 */
export interface PolicyRateParams extends TimeWindow {
  readonly rate: PolicyRate;
}

/** `ecb:hicp` 的参数。 */
export interface HicpParams extends TimeWindow {
  readonly area: string;
}

/**
 * 校验 `limit`。
 * @param value - 原始参数。
 * @returns 合法整数，缺省 {@link LIMIT_DEFAULT}。
 * @throws DatasetError `bad-args`。
 */
function limitOf(value: unknown): number {
  if (value === undefined) return LIMIT_DEFAULT;
  if (typeof value !== 'number' || !Number.isInteger(value)
    || value < LIMIT_MIN || value > LIMIT_MAX) {
    throw new DatasetError('bad-args', `limit 必须是 ${LIMIT_MIN}–${LIMIT_MAX} 的整数。`);
  }
  return value;
}

/**
 * 校验 `from` / `to`。
 *
 * 粒度按 dataset 定：日频只要 `YYYY-MM-DD`，月频只要 `YYYY-MM` —— 月频序列上
 * 接受「某一天」会让同一个区间有两种写法，也让「这个月」被读成那一天。
 *
 * @param value - 原始参数。
 * @param name - 参数名（错误消息用）。
 * @param granularity - 该 dataset 的粒度。
 * @returns 合法的时间段，缺省 undefined。
 * @throws DatasetError `bad-args`。
 */
function periodOf(value: unknown, name: string, granularity: Granularity): string | undefined {
  if (value === undefined) return undefined;
  const day = granularity === 'day';
  const pattern = day ? DAY_PATTERN : MONTH_PATTERN;
  if (typeof value !== 'string' || !pattern.test(value)) {
    throw new DatasetError('bad-args', `${name} 必须是 ${day ? 'YYYY-MM-DD' : 'YYYY-MM'}。`);
  }
  if (day) {
    // Date.parse 会把 2026-02-30 滚到 3 月，回写一遍再比才认得出这种「合法形状、非法日期」。
    const parsed = Date.parse(`${value}T00:00:00Z`);
    if (Number.isNaN(parsed) || new Date(parsed).toISOString().slice(0, 10) !== value) {
      throw new DatasetError('bad-args', `${name} 不是合法日期：${value}。`);
    }
  } else {
    const month = Number(value.slice(5));
    if (month < 1 || month > 12) {
      throw new DatasetError('bad-args', `${name} 的月份必须在 01–12：${value}。`);
    }
  }
  return value;
}

/**
 * 校验公共的 `from` / `to` / `limit`。
 * @param params - 调用方参数（已过 `canonicalParams`）。
 * @param granularity - 该 dataset 的粒度。
 * @returns 规范化后的时间窗口。
 * @throws DatasetError `bad-args`。
 */
function windowOf(
  params: Readonly<Record<string, unknown>>,
  granularity: Granularity,
): TimeWindow {
  const from = periodOf(params['from'], 'from', granularity);
  const to = periodOf(params['to'], 'to', granularity);
  if (from !== undefined && to !== undefined && from > to) {
    // 同一个形状的字符串可直接比较大小：ISO 年月日/年月的字典序就是时间序。
    throw new DatasetError('bad-args', `from 不能晚于 to（${from} > ${to}）。`);
  }
  return {
    limit: limitOf(params['limit']),
    ...(from === undefined ? {} : { from }),
    ...(to === undefined ? {} : { to }),
  };
}

/** 大小写不敏感地匹配一个白名单取值。 */
function choiceOf<T extends string>(
  value: unknown,
  name: string,
  allowed: readonly T[],
  fallback: T,
): T {
  if (value === undefined) return fallback;
  const normalized = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (!allowed.includes(normalized as T)) {
    throw new DatasetError('bad-args', `${name} 只能是 ${allowed.join(' / ')}。`);
  }
  return normalized as T;
}

/**
 * 校验 `ecb:yield-curve` 的参数。
 * @param params - 调用方参数。
 * @returns 规范化后的参数。
 * @throws DatasetError `bad-args`。
 */
export function yieldCurveParamsOf(params: Readonly<Record<string, unknown>>): YieldCurveParams {
  return {
    maturity: choiceOf(params['maturity'], 'maturity', YIELD_MATURITIES, YIELD_MATURITY_DEFAULT),
    ...windowOf(params, 'day'),
  };
}

/**
 * 校验 `ecb:policy-rate` 的参数。
 * @param params - 调用方参数。
 * @returns 规范化后的参数。
 * @throws DatasetError `bad-args`。
 */
export function policyRateParamsOf(params: Readonly<Record<string, unknown>>): PolicyRateParams {
  return {
    rate: choiceOf(params['rate'], 'rate', POLICY_RATES, POLICY_RATE_DEFAULT),
    ...windowOf(params, 'day'),
  };
}

/**
 * 校验 `ecb:hicp` 的参数。
 *
 * `area` 只做形状白名单（`U2` 是欧元区、不是国家码，`EA19` 这类历史口径也用过），
 * 不认识的地区由上游回 404 → `not-covered`。
 * @param params - 调用方参数。
 * @returns 规范化后的参数。
 * @throws DatasetError `bad-args`。
 */
export function hicpParamsOf(params: Readonly<Record<string, unknown>>): HicpParams {
  const raw = params['area'];
  let area = HICP_AREA_DEFAULT;
  if (raw !== undefined) {
    const normalized = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
    if (!HICP_AREA_PATTERN.test(normalized)) {
      throw new DatasetError('bad-args', 'area 是 ECB 的 REF_AREA：2–4 位大写字母或数字（如 U2 / DE / EA19）。');
    }
    area = normalized;
  }
  return { area, ...windowOf(params, 'month') };
}

/** 上游 series key 的路径形式（`YC/B.U2.../SR_10Y`）。 */
export function yieldCurvePath(params: YieldCurveParams): string {
  return `${YIELD_CURVE_KEY}.SR_${params.maturity}`;
}

/** 上游 series key 的路径形式（`FM/B.U2.EUR.4F.KR.DFR.LEV`）。 */
export function policyRatePath(params: PolicyRateParams): string {
  return `FM/${POLICY_RATE_FREQ}.${POLICY_RATE_KEY}.${POLICY_RATE_SERIES[params.rate]}.LEV`;
}

/** 上游 series key 的路径形式（`ICP/M.U2.N.000000.4.ANR`）。 */
export function hicpPath(params: HicpParams): string {
  return `ICP/M.${params.area}.${HICP_KEY_TAIL}`;
}

/**
 * 路径形式 → 载荷里的 `reading.id`。
 *
 * 上游 CSV 的 `KEY` 列就是这个形式（`YC.B.U2.EUR.4F.G_N_A.SV_C_YM.SR_10Y`），
 * 拿它当 id 才能从载荷反查到 ECB 的 series 页。
 * @param path - 路径形式。
 * @returns 点分形式。
 */
export function seriesIdOf(path: string): string {
  return path.replaceAll('/', '.');
}

/**
 * 造读取 URL。
 *
 * `lastNObservations` 是必须的：不带它时上游回**整段历史**（10Y 日频约 5 MB），
 * 既慢又可能撞上 512 KiB 的载荷上限。它与 `startPeriod`/`endPeriod` 叠加时表示
 * 「区间内最新的 N 个观测」—— 正是 `limit` 想要的语义。
 * @param path - series key 的路径形式。
 * @param window - 时间窗口。
 * @returns 带 `format=csvdata` 的 URL。
 */
export function seriesUrl(path: string, window: TimeWindow): string {
  const url = new URL(`${ECB_DATA_BASE}${path}`);
  url.searchParams.set('format', 'csvdata');
  url.searchParams.set('lastNObservations', String(window.limit));
  if (window.from !== undefined) url.searchParams.set('startPeriod', window.from);
  if (window.to !== undefined) url.searchParams.set('endPeriod', window.to);
  return url.toString();
}

/**
 * 拆一行 CSV。
 *
 * 上游的 `TITLE_COMPL` / `OBS_COM` 里有逗号且被引号包住（真实数据里就有），
 * 直接 `split(',')` 会让这些行后面的列全部错位。字段内的换行不支持：我们读的两列
 * 排在描述性字段之前，真出现带换行的描述时也只是那条记录的后半段被跳过。
 * @param line - 一行 CSV。
 * @returns 字段（已去掉引号、还原双写引号）。
 */
function fieldsOf(line: string): string[] {
  const fields: string[] = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]!;
    if (quoted) {
      if (char !== '"') field += char;
      else if (line[index + 1] === '"') {
        field += '"';
        index += 1;
      } else quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === ',') {
      fields.push(field);
      field = '';
    } else field += char;
  }
  fields.push(field);
  return fields;
}

/**
 * 把一个字段读成有限数；空串、`ND`、无法解析都是「没有值」而不是 0。
 * @param value - 字段原文。
 * @returns 数值，或 undefined。
 */
function numberOf(value: string | undefined): number | undefined {
  const text = value?.trim();
  if (text === undefined || text === '') return undefined;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * 解析 `csvdata`：只取 `TIME_PERIOD` / `OBS_VALUE`。
 *
 * 空体（上游对「这段区间没有观测」就回 0 字节）与只有表头都是合法的空 `points`；
 * 表头缺列、或数据行的 `TIME_PERIOD` 形状全不对，是上游改了形状 —— 那时回
 * undefined 让 `read` 折成 `upstream-error`，绝不静默返回空序列。
 *
 * @param text - CSV 正文。
 * @param granularity - 该 dataset 的粒度（决定 `TIME_PERIOD` 要长什么样）。
 * @returns 升序点列；形状不认识时为 undefined。
 */
export function parseCsvSeries(
  text: string,
  granularity: Granularity,
): SeriesPoint[] | undefined {
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== '');
  if (lines.length === 0) return [];
  const header = fieldsOf(lines[0]!).map((name) => name.trim().toUpperCase());
  const timeIndex = header.indexOf(TIME_COLUMN);
  const valueIndex = header.indexOf(VALUE_COLUMN);
  if (timeIndex < 0 || valueIndex < 0) return undefined;

  const pattern = granularity === 'day' ? DAY_PATTERN : MONTH_PATTERN;
  const points = new Map<string, number>();
  let dated = 0;
  for (const line of lines.slice(1)) {
    const fields = fieldsOf(line);
    const date = fields[timeIndex]?.trim();
    if (date === undefined || !pattern.test(date)) continue;
    dated += 1;
    const value = numberOf(fields[valueIndex]);
    // 缺值是缺值（OBS_STATUS 可能标 A/E 而 OBS_VALUE 空着），跳过而不是写 0。
    if (value === undefined) continue;
    points.set(date, value);
  }
  // 有数据行、却没有一行的时间形状认得 —— 宁可报形状变化，也别把变化演成「没数据」。
  if (dated === 0 && lines.length > 1) return undefined;
  return [...points.keys()].sort().map((date) => ({ date, value: points.get(date)! }));
}

/**
 * 按状态码折失败；成功返回 undefined。
 * @param status - HTTP 状态码。
 * @returns 失败，或 undefined。
 */
function failureOf(status: number): DatasetError | undefined {
  if (status === 429) return new DatasetError('rate-limited', 'ECB 限流（HTTP 429），请稍后再读。');
  if (status === 404 || status === 410) {
    // 系列 key 由白名单拼出，404 只可能是上游把这个系列搬走/改名了。
    return new DatasetError('not-covered', `ECB 没有这个序列（HTTP ${status}）。`);
  }
  if (status < 200 || status >= 300) {
    return new DatasetError('upstream-error', `ECB 返回 HTTP ${status}。`);
  }
  return undefined;
}

/**
 * 读一次 CSV 正文。
 * @param ctx - 读取上下文（出站面）。
 * @param fetch - 注入的出站面（测试）；不给时走 `ctx.port`。
 * @param url - 请求 URL。
 * @returns CSV 正文；0 字节回空串。
 */
async function readCsv(
  ctx: DatasetReadContext,
  fetch: EgressPort['fetchJson'] | undefined,
  url: string,
): Promise<string> {
  const call = fetch ?? ((target: string, init?: Parameters<EgressPort['fetchJson']>[1]) =>
    ctx.port.fetchJson(target, init));
  let response: Awaited<ReturnType<EgressPort['fetchJson']>>;
  try {
    response = await call(url, { headers: { 'user-agent': USER_AGENT } });
  } catch (error) {
    throw new DatasetError(
      'upstream-error',
      `ECB 请求失败：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const failure = failureOf(response.status);
  if (failure !== undefined) throw failure;
  // 200 + 空体：上游明确表示这段区间没有观测，不是坏形状。
  if (response.body === undefined) return '';
  if (typeof response.body !== 'string') {
    throw new DatasetError('upstream-error', 'ECB 没有返回 CSV 文本，接口可能已变。');
  }
  return response.body;
}

/**
 * 读一条序列并折成载荷。
 * @param ctx - 读取上下文。
 * @param fetch - 注入的出站面（测试）。
 * @param series - 路径、标签、粒度与时间窗口。
 * @returns 只含一条 reading 的载荷。
 */
async function readSeries(
  ctx: DatasetReadContext,
  fetch: EgressPort['fetchJson'] | undefined,
  series: {
    readonly path: string;
    readonly label: string;
    readonly granularity: Granularity;
    readonly window: TimeWindow;
  },
): Promise<MacroPayload> {
  const text = await readCsv(ctx, fetch, seriesUrl(series.path, series.window));
  const points = parseCsvSeries(text, series.granularity);
  if (points === undefined) {
    throw new DatasetError('upstream-error', 'ECB 响应不认识（缺 TIME_PERIOD/OBS_VALUE 或日期形状变了），接口可能已变。');
  }
  const reading: Reading = {
    id: seriesIdOf(series.path),
    label: series.label,
    unit: 'percent',
    points,
  };
  return { readings: [reading] };
}

/**
 * 造 dataset 面。
 * @param options - 出站可注入（测试）。
 * @returns 三个 dataset。
 */
export function ecbDatasets(
  options: { readonly fetch?: EgressPort['fetchJson'] } = {},
): readonly DatasetProvider[] {
  const yieldCurve: DatasetProvider = {
    id: YIELD_CURVE_DATASET,
    title: { zh: '欧元区 AAA 收益率曲线', en: 'Euro area AAA yield curve' },
    description: {
      zh: '欧元区政府债 AAA 即期利率（Svensson 模型），可按 2Y / 5Y / 10Y 期限取一条',
      en: 'Euro area AAA government bond spot rates (Svensson model), one maturity at a time',
    },
    minIntervalMs: DAY_INTERVAL_MS,
    cacheTtlMs: DAY_INTERVAL_MS,
    params: {
      maturity: { type: 'string', enum: [...YIELD_MATURITIES], description: `期限，缺省 ${YIELD_MATURITY_DEFAULT}` },
      from: { type: 'string', description: '起始日 YYYY-MM-DD（映射到 startPeriod）' },
      to: { type: 'string', description: '结束日 YYYY-MM-DD（映射到 endPeriod）' },
      limit: {
        type: 'integer',
        minimum: LIMIT_MIN,
        maximum: LIMIT_MAX,
        description: `最多保留最新几个点，缺省 ${LIMIT_DEFAULT}`,
      },
    },
    async read(ctx) {
      const params = yieldCurveParamsOf(ctx.params);
      return readSeries(ctx, options.fetch, {
        path: yieldCurvePath(params),
        label: `AAA euro area yield curve - ${params.maturity} spot rate`,
        granularity: 'day',
        window: params,
      });
    },
  };

  const policyRate: DatasetProvider = {
    id: POLICY_RATE_DATASET,
    title: { zh: 'ECB 关键利率', en: 'ECB key interest rates' },
    description: {
      zh: '欧洲央行三大关键利率（主要再融资 / 存款便利 / 边际贷款便利），只在政策变动日有新观测',
      en: 'The three ECB key rates (main refinancing, deposit facility, marginal lending), a point per change',
    },
    minIntervalMs: DAY_INTERVAL_MS,
    cacheTtlMs: DAY_INTERVAL_MS,
    params: {
      rate: { type: 'string', enum: [...POLICY_RATES], description: `利率，缺省 ${POLICY_RATE_DEFAULT}` },
      from: { type: 'string', description: '起始日 YYYY-MM-DD（映射到 startPeriod）' },
      to: { type: 'string', description: '结束日 YYYY-MM-DD（映射到 endPeriod）' },
      limit: {
        type: 'integer',
        minimum: LIMIT_MIN,
        maximum: LIMIT_MAX,
        description: `最多保留最新几个点，缺省 ${LIMIT_DEFAULT}`,
      },
    },
    async read(ctx) {
      const params = policyRateParamsOf(ctx.params);
      return readSeries(ctx, options.fetch, {
        path: policyRatePath(params),
        label: `ECB key interest rate - ${POLICY_RATE_LABELS[params.rate]}`,
        granularity: 'day',
        window: params,
      });
    },
  };

  const hicp: DatasetProvider = {
    id: HICP_DATASET,
    title: { zh: '欧元区 HICP 同比', en: 'Euro area HICP inflation' },
    description: {
      zh: '消费者价格协调指数（HICP）总指数同比，月度；地区缺省欧元区 U2',
      en: 'Harmonised Index of Consumer Prices, overall index, annual rate of change (monthly)',
    },
    minIntervalMs: MONTH_INTERVAL_MS,
    cacheTtlMs: MONTH_INTERVAL_MS,
    params: {
      area: { type: 'string', description: `地区 REF_AREA，缺省 ${HICP_AREA_DEFAULT}（欧元区）` },
      from: { type: 'string', description: '起始月 YYYY-MM（映射到 startPeriod）' },
      to: { type: 'string', description: '结束月 YYYY-MM（映射到 endPeriod）' },
      limit: {
        type: 'integer',
        minimum: LIMIT_MIN,
        maximum: LIMIT_MAX,
        description: `最多保留最新几个点，缺省 ${LIMIT_DEFAULT}`,
      },
    },
    async read(ctx) {
      const params = hicpParamsOf(ctx.params);
      return readSeries(ctx, options.fetch, {
        path: hicpPath(params),
        label: `HICP overall index - annual rate (${params.area})`,
        granularity: 'month',
        window: params,
      });
    },
  };

  return [yieldCurve, policyRate, hicp];
}
