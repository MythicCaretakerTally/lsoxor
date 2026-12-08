// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * BIS SDMX → 四个宏观 dataset。
 *
 * 上游 `/api/v1/data/{flow}/{key}/all?format=csv` 的列随 flow 变（政策利率 15 列、
 * 信贷缺口 16 列），只有 `TIME_PERIOD` / `OBS_VALUE` 稳定，所以按表头定位、不按列序。
 *
 * 一个请求 key 常对应多条序列（`Q.US` 下信贷/GDP 有比率、趋势、缺口；房价有实际、
 * 名义），而 `lastNObservations` 是**按序列**算的。把它们的行混进同一个 points，同一
 * 日期就会出现三个值，所以载荷按序列分组：一条序列一个 reading，id 是能直接拿去
 * 上游核对的那个 series key。
 *
 * 旧 flow 名 `WS_CRD` / `WS_HP` / `WS_REER` 现在是 404。
 *
 * @module dsh-invest-provider-bis/host/datasets
 */

import type { DatasetProvider, EgressPort, LocalizedText } from 'dsh-invest';
import {
  AREA_DEFAULT,
  AREA_PATTERN,
  BIS_BASE,
  CREDIT_GAP_DATASET,
  DAILY_INTERVAL_MS,
  HOUSE_PRICE_DATASET,
  LIMIT_DEFAULT,
  LIMIT_MAX,
  LIMIT_MIN,
  POLICY_RATE_DATASET,
  REER_DATASET,
  SLOW_INTERVAL_MS,
  USER_AGENT,
  type MacroPayload,
  type MacroUnit,
} from '../shared/datasets.ts';

/** 带数据面错误码的异常；核心按 `code` 折成客户端错误码。 */
export class DatasetError extends Error {
  readonly code: 'bad-args' | 'rate-limited' | 'not-covered' | 'upstream-error';

  constructor(
    code: 'bad-args' | 'rate-limited' | 'not-covered' | 'upstream-error',
    message: string,
  ) {
    super(message);
    this.name = 'DatasetError';
    this.code = code;
  }
}

/** 一条序列在上游 CSV 里怎么认出来。 */
interface SeriesSpec {
  /** 拼在请求 key 之后，就是这个序列完整的上游 key 的剩余维度。 */
  readonly suffix: string;
  readonly label: string;
  /** 一行属于这条序列吗；不认识的维度组合一律不认。 */
  readonly match: (row: Readonly<Record<string, string>>) => boolean;
}

/** 一个 dataset 的上游映射。 */
interface DatasetSpec {
  readonly id: string;
  readonly flow: string;
  readonly title: LocalizedText;
  readonly description: LocalizedText;
  readonly unit: MacroUnit;
  readonly intervalMs: number;
  /** 区域 → 请求 key。 */
  readonly keyOf: (area: string) => string;
  readonly series: readonly SeriesSpec[];
}

/**
 * 上游维度取值。
 *
 * 信贷缺口：`CG_DTYPE` 的 A/B/C 是同一份信贷/GDP 的三个口径（BIS 的 codelist：
 * A=actual ratio、B=HP trend、C=actual−trend）。房价：只留 `UNIT_MEASURE=628`
 * （指数），`771` 是环比/同比百分比变化，不属于这个 unit 为 index 的 dataset。
 * 维度取值变了就要改这里 —— 认不出任何序列时整次读取按坏形状报错。
 */
const CREDIT_GAP_SERIES: readonly SeriesSpec[] = [
  {
    suffix: '.P.A.A.E',
    label: 'Credit-to-GDP ratio (actual)',
    match: (row) => row['CG_DTYPE'] === 'A',
  },
  {
    suffix: '.P.A.B.E',
    label: 'Credit-to-GDP trend (HP filter)',
    match: (row) => row['CG_DTYPE'] === 'B',
  },
  {
    suffix: '.P.A.C.E',
    label: 'Credit-to-GDP gap (actual − trend)',
    match: (row) => row['CG_DTYPE'] === 'C',
  },
];

/** 房价：实际 / 名义两条指数序列。 */
const HOUSE_PRICE_SERIES: readonly SeriesSpec[] = [
  {
    suffix: '.R.628',
    label: 'Real house price index',
    match: (row) => row['VALUE'] === 'R' && row['UNIT_MEASURE'] === '628',
  },
  {
    suffix: '.N.628',
    label: 'Nominal house price index',
    match: (row) => row['VALUE'] === 'N' && row['UNIT_MEASURE'] === '628',
  },
];

/** 四个 dataset 的上游映射。 */
const SPECS: readonly DatasetSpec[] = [
  {
    id: POLICY_RATE_DATASET,
    flow: 'WS_CBPOL',
    title: { zh: 'BIS 政策利率', en: 'BIS policy rate' },
    description: {
      zh: '各国央行政策利率（日频，期末值）',
      en: 'Central bank policy rates, daily, end of period',
    },
    unit: 'percent',
    intervalMs: DAILY_INTERVAL_MS,
    keyOf: (area) => `D.${area}`,
    series: [{ suffix: '', label: 'Central bank policy rate (end of period)', match: () => true }],
  },
  {
    id: CREDIT_GAP_DATASET,
    flow: 'WS_CREDIT_GAP',
    title: { zh: 'BIS 信贷/GDP 缺口', en: 'BIS credit-to-GDP gap' },
    description: {
      zh: '私人非金融部门的信贷/GDP：实际比率、HP 趋势与缺口（季频）',
      en: 'Credit-to-GDP for the private non-financial sector: actual ratio, HP trend and gap (quarterly)',
    },
    unit: 'percent',
    intervalMs: SLOW_INTERVAL_MS,
    keyOf: (area) => `Q.${area}`,
    series: CREDIT_GAP_SERIES,
  },
  {
    id: HOUSE_PRICE_DATASET,
    flow: 'WS_SPP',
    title: { zh: 'BIS 住宅价格指数', en: 'BIS residential property prices' },
    description: {
      zh: '实际与名义住宅价格指数（季频）',
      en: 'Real and nominal residential property price indices (quarterly)',
    },
    unit: 'index',
    intervalMs: SLOW_INTERVAL_MS,
    keyOf: (area) => `Q.${area}`,
    series: HOUSE_PRICE_SERIES,
  },
  {
    id: REER_DATASET,
    flow: 'WS_EER',
    title: { zh: 'BIS 实际有效汇率', en: 'BIS real effective exchange rate' },
    description: {
      zh: '宽口径（broad）实际有效汇率指数（月频）',
      en: 'Broad-basket real effective exchange rate index, monthly',
    },
    unit: 'index',
    intervalMs: SLOW_INTERVAL_MS,
    keyOf: (area) => `M.R.B.${area}`,
    series: [{ suffix: '', label: 'Real effective exchange rate (broad)', match: () => true }],
  },
];

/**
 * `YYYY` / `YYYY-MM` / `YYYY-MM-DD` / `YYYY-Qn` —— 原样进载荷，不做日期换算。
 *
 * 季频被写成 `YYYY-Qn` 是 BIS 的原始写法；把它变成某一天会让「同一季度的三个值」
 * 看上去像三个交易日。
 */
const PERIOD = /^\d{4}(?:-Q[1-4]|-(?:0[1-9]|1[0-2])(?:-\d{2})?)?$/;

/** 规范化后的参数。 */
export interface BisParams {
  readonly area: string;
  readonly limit: number;
}

/**
 * 校验参数。
 * @param params - 调用方参数（已过 `canonicalParams`）。
 * @returns 规范化后的参数。
 * @throws DatasetError `bad-args`。
 */
export function paramsOf(params: Readonly<Record<string, unknown>>): BisParams {
  const rawArea = params['area'];
  if (rawArea !== undefined && typeof rawArea !== 'string') {
    throw new DatasetError('bad-args', 'area 必须是字符串（如 US、JP、XM）。');
  }
  const area = (rawArea ?? AREA_DEFAULT).trim().toUpperCase();
  if (!AREA_PATTERN.test(area)) {
    throw new DatasetError(
      'bad-args',
      'area 只允许 2–3 位字母的区域代码（如 US、JP、XM；XM 是欧元区）。',
    );
  }

  const rawLimit = params['limit'];
  let limit = LIMIT_DEFAULT;
  if (rawLimit !== undefined) {
    if (typeof rawLimit !== 'number' || !Number.isInteger(rawLimit)
      || rawLimit < LIMIT_MIN || rawLimit > LIMIT_MAX) {
      throw new DatasetError('bad-args', `limit 必须是 ${LIMIT_MIN}–${LIMIT_MAX} 的整数。`);
    }
    limit = rawLimit;
  }

  return { area, limit };
}

/**
 * 造请求 URL。
 *
 * `lastNObservations` 必须显式给：不给时上游回**整段历史**（政策利率能到 2 MB）。
 * @param flow - 上游 flow，如 `WS_CBPOL`。
 * @param key - SDMX 序列 key，如 `D.US`。
 * @param limit - 每条序列的观测数上限。
 * @returns 带 CSV 格式与观测数上限的 URL。
 */
export function bisUrl(flow: string, key: string, limit: number): string {
  const url = new URL(`${BIS_BASE}${flow}/${key}/all`);
  url.searchParams.set('format', 'csv');
  url.searchParams.set('lastNObservations', String(limit));
  return url.toString();
}

/**
 * 按 RFC 4180 拆 CSV（SDMX 的标题字段带逗号时会被引号包起来）。
 * @param text - CSV 原文。
 * @returns 行 × 列。
 */
function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (quoted) {
      if (char !== '"') {
        field += char;
      } else if (text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else {
        quoted = false;
      }
      continue;
    }
    if (char === '"') quoted = true;
    else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (char !== '\r') field += char;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/**
 * 有限数；上游把缺测值写成 `NaN`（实测印度政策利率），空串同理不当 0。
 * @param text - 一个 CSV 字段。
 * @returns 有限数，或 undefined。
 */
function numberOf(text: string | undefined): number | undefined {
  if (text === undefined) return undefined;
  const trimmed = text.trim();
  if (trimmed === '' || trimmed === 'NaN' || trimmed === '.') return undefined;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : undefined;
}

/**
 * 解析一次 SDMX CSV 读取。
 *
 * @param datasetId - dataset id（决定认哪几条序列）。
 * @param area - 区域（用来拼 reading id 与 label）。
 * @param text - CSV 原文。
 * @returns 载荷；表头缺列、或**有数据行却一行都认不出**时 undefined（形状变了）。
 *   表头齐全但没有数据行是合法的空序列：各条 reading 都出现，`points` 为空。
 */
export function parseBisCsv(datasetId: string, area: string, text: string): MacroPayload | undefined {
  const spec = SPECS.find((one) => one.id === datasetId);
  if (spec === undefined) return undefined;

  const rows = csvRows(text.replace(/^\uFEFF/, ''));
  const header = rows[0]?.map((cell) => cell.trim()) ?? [];
  const timeAt = header.indexOf('TIME_PERIOD');
  const valueAt = header.indexOf('OBS_VALUE');
  if (timeAt < 0 || valueAt < 0) return undefined;

  const buckets = spec.series.map(() => new Map<string, number>());
  let dated = 0;
  let matched = 0;
  for (const row of rows.slice(1)) {
    if (row.length !== header.length) continue;
    const date = row[timeAt]!.trim();
    if (!PERIOD.test(date)) continue;
    dated += 1;
    const record: Record<string, string> = {};
    for (let index = 0; index < header.length; index += 1) record[header[index]!] = row[index]!;
    const at = spec.series.findIndex((series) => series.match(record));
    if (at < 0) continue;
    matched += 1;
    const value = numberOf(row[valueAt]);
    if (value === undefined) continue;
    // 同一期重复出现（上游修订）时留最后一行。
    buckets[at]!.set(date, value);
  }

  if (rows.length > 1 && dated === 0) return undefined;
  if (dated > 0 && matched === 0) return undefined;

  const key = spec.keyOf(area);
  return {
    readings: spec.series.map((series, index) => ({
      id: `${key}${series.suffix}`,
      label: `${series.label} — ${area}`,
      unit: spec.unit,
      points: [...buckets[index]!.entries()]
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([date, value]) => ({ date, value })),
    })),
  };
}

/** 四个 dataset 共用的参数表。 */
const PARAMS = {
  area: { type: 'string', description: 'BIS 区域代码（ISO 3166-1 两位；XM = 欧元区），缺省 US' },
  limit: {
    type: 'integer',
    minimum: LIMIT_MIN,
    maximum: LIMIT_MAX,
    description: `每条序列最多几个观测，缺省 ${LIMIT_DEFAULT}`,
  },
};

/**
 * 造一个 dataset 的 provider 面。
 * @param spec - 上游映射。
 * @param options - 出站可注入（测试）。
 * @returns provider。
 */
function providerOf(
  spec: DatasetSpec,
  options: { readonly fetch?: EgressPort['fetchJson'] },
): DatasetProvider {
  return {
    id: spec.id,
    title: spec.title,
    description: spec.description,
    minIntervalMs: spec.intervalMs,
    cacheTtlMs: spec.intervalMs,
    params: { ...PARAMS },
    async read(ctx) {
      const params = paramsOf(ctx.params);
      const key = spec.keyOf(params.area);
      const url = bisUrl(spec.flow, key, params.limit);
      let response: { readonly status: number; readonly body: unknown };
      try {
        response = options.fetch === undefined
          ? await ctx.port.fetchJson(url, { headers: { 'user-agent': USER_AGENT } })
          : await options.fetch(url, { headers: { 'user-agent': USER_AGENT } });
      } catch (error) {
        throw new DatasetError(
          'upstream-error',
          `BIS ${spec.flow} 请求失败：${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (response.status === 404) {
        // 404 有两种：flow 改名（整份数据没了）与区域不在这个 flow 的覆盖范围。
        throw new DatasetError(
          'not-covered',
          `BIS 没有 ${spec.flow} / ${key}（HTTP 404）：${params.area} 可能不在这个 flow 的覆盖范围。`,
        );
      }
      if (response.status === 429) {
        throw new DatasetError('rate-limited', 'BIS 限流（HTTP 429），请稍后再读。');
      }
      if (response.status < 200 || response.status >= 300) {
        throw new DatasetError('upstream-error', `BIS ${spec.flow} 返回 HTTP ${response.status}。`);
      }
      if (typeof response.body !== 'string') {
        throw new DatasetError('upstream-error', `BIS ${spec.flow} 的响应不是 CSV。`);
      }
      const payload = parseBisCsv(spec.id, params.area, response.body);
      if (payload === undefined) {
        throw new DatasetError('upstream-error', `BIS ${spec.flow} 的 CSV 形状不认识，接口可能已变。`);
      }
      return payload;
    },
  };
}

/**
 * 造 dataset 面。
 * @param options - 出站可注入（测试）。
 * @returns 四个 dataset。
 */
export function bisDatasets(
  options: { readonly fetch?: EgressPort['fetchJson'] } = {},
): readonly DatasetProvider[] {
  return SPECS.map((spec) => providerOf(spec, options));
}
