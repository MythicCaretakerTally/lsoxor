/**
 * World Bank Pink Sheet → `worldbank:commodities`。
 *
 * 上游是一份 multi-sheet 的 xlsx（`Monthly Prices` / `Monthly Indices` / `Description` /
 * `Index Weights` / `Mismatch Details`），每个页签前面有若干行标题与表头（价格页签 6 行、
 * 指数页签 9 行），之后是 `1960M01` 起的月度行。所以解析**不写死行号**：按页签名找工作表，
 * 再以第一个月份单元格定位表头/数据的分界。
 *
 * 页签结构不一样，分组来源也不一样：
 *  - `Monthly Indices` 的分组就写在表头里（`Energy` / `Non-energy` / `Agriculture` /
 *    `Fertilizers` / `Metals & Minerals` + 子分组），按标签匹配。
 *  - `Monthly Prices` **没有分组列**：品种按「能源 → 饮料/食品/原料 → 化肥 → 金属」
 *    的块顺序排列，块名只写在 `Description` 页签的小标题里。分组只能由本包维护一张
 *    关键词表（见 {@link PRICE_GROUPS}）；没被任何组命中的列只在 `all` 下出现。
 *
 * 失败语义：
 *  - 429 → `rate-limited`
 *  - 5xx / xlsx 解析失败 / 表头形状变了 → `upstream-error`
 *  - 空匹配 → `{ readings: [] }`（合法，不是错误）
 *
 * @module dsh-invest-provider-worldbank/host/datasets
 */

import type { DatasetProvider, EgressPort } from 'dsh-invest';
import * as XLSX from 'dsh-invest-shared';
import {
  CACHE_TTL_MS,
  COMMODITIES_DATASET,
  COMMODITY_MAX,
  GROUP_DEFAULT,
  GROUPS,
  LIMIT_DEFAULT,
  LIMIT_MAX,
  LIMIT_MIN,
  MAX_READINGS,
  MIN_INTERVAL_MS,
  PAGE_URL,
  SHEETS,
  SHEET_DEFAULT,
  SHEET_NAME,
  UNIT,
  USER_AGENT,
  XLSX_FALLBACK_URL,
  isMonth,
  monthOfLabel,
  type CommodityGroup,
  type CommodityPayload,
  type Reading,
  type SeriesPoint,
  type Sheet,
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

/** 诊断消息里的异常文本。 */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 非空字符串（原样保留，仅去首尾空白）。 */
function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

/** 数值：数字原样，字符串去千分位后解析；`…` / `...` / 空串都不是数。 */
function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const text = value.replace(/,/g, '').trim();
  if (text === '') return undefined;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** 表头里的单位行：`($/bbl)` / `(2010=100)` / `(cents/sheet)`。 */
const UNIT_CELL = /^\(.*\)$/;

/** 脚注星号（`Coal, South African **`、`Beef **`）与多余空白。 */
function cleanLabel(text: string): string {
  return text.replace(/\s+/g, ' ').replace(/\s*\*+$/, '').trim();
}

/** 规范化后的参数。 */
export interface CommoditiesParams {
  readonly sheet: Sheet;
  readonly group: CommodityGroup;
  readonly limit: number;
  readonly commodity?: string;
  readonly from?: string;
  readonly to?: string;
}

/** 读一个月份参数（`YYYY-MM`）。 */
function monthParamOf(params: Readonly<Record<string, unknown>>, key: 'from' | 'to'): string | undefined {
  const raw = params[key];
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string' || !isMonth(raw)) {
    throw new DatasetError('bad-args', `${key} 必须是 YYYY-MM 的月份（如 2026-10）。`);
  }
  return raw;
}

/** 读 `commodity` 子串。 */
function commodityOf(raw: unknown): string | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string') {
    throw new DatasetError('bad-args', 'commodity 必须是字符串（品种名子串）。');
  }
  const text = raw.trim();
  if (text === '' || text.length > COMMODITY_MAX) {
    throw new DatasetError('bad-args', `commodity 必须是 1–${COMMODITY_MAX} 个字符的品种名子串。`);
  }
  return text;
}

/** 读 `limit`。 */
function limitOf(raw: unknown): number {
  if (raw === undefined) return LIMIT_DEFAULT;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < LIMIT_MIN || raw > LIMIT_MAX) {
    throw new DatasetError('bad-args', `limit 必须是 ${LIMIT_MIN}–${LIMIT_MAX} 的整数。`);
  }
  return raw;
}

/**
 * 校验参数。
 * @param params - 调用方参数（已过 `canonicalParams`）。
 * @returns 规范化后的参数。
 * @throws DatasetError `bad-args`。
 */
export function paramsOf(params: Readonly<Record<string, unknown>>): CommoditiesParams {
  const rawSheet = params['sheet'];
  if (rawSheet !== undefined && !SHEETS.includes(rawSheet as Sheet)) {
    throw new DatasetError('bad-args', `sheet 只能是 ${SHEETS.join(' / ')}。`);
  }
  const rawGroup = params['group'];
  if (rawGroup !== undefined && !GROUPS.includes(rawGroup as CommodityGroup)) {
    throw new DatasetError('bad-args', `group 只能是 ${GROUPS.join(' / ')}。`);
  }
  const commodity = commodityOf(params['commodity']);
  const from = monthParamOf(params, 'from');
  const to = monthParamOf(params, 'to');
  if (from !== undefined && to !== undefined && from > to) {
    throw new DatasetError('bad-args', `from（${from}）不能晚于 to（${to}）。`);
  }
  return {
    sheet: (rawSheet ?? SHEET_DEFAULT) as Sheet,
    group: (rawGroup ?? GROUP_DEFAULT) as CommodityGroup,
    limit: limitOf(params['limit']),
    ...(commodity === undefined ? {} : { commodity }),
    ...(from === undefined ? {} : { from }),
    ...(to === undefined ? {} : { to }),
  };
}

/** 一条「关键词 → 组」的规则。 */
interface GroupRule {
  readonly group: Exclude<CommodityGroup, 'all'>;
  readonly pattern: RegExp;
}

/**
 * `Monthly Prices` 的分组关键词（上游没有分组列）。
 *
 * 顺序即优先级：`Crude oil` 先被 `energy` 拿走，农业里的 `\boil\b` 才不会把它抢过去。
 * 关键词都带词边界，`Lead` 不会命中 `Salad` 这类子串。2026-11 的真表共 71 列，
 * 按这张表落到 能源 10 / 农业 46 / 化肥 5 / 金属 10，没有未归属的列。
 */
const PRICE_GROUPS: readonly GroupRule[] = [
  { group: 'energy', pattern: /\bcrude\b|\bcoal\b|\bnatural gas\b|\bliquefied natural gas\b/i },
  { group: 'fertilizers', pattern: /\bfertiliz|\bphosphate\b|\bdap\b|\btsp\b|\burea\b|\bpotassium\b|\bpotash\b/i },
  {
    group: 'metals',
    pattern: /\bmetal|\bmineral|\balumin(?:um|ium)\b|\biron ore\b|\bcopper\b|\blead\b|\btin\b|\bnickel\b|\bzinc\b|\bgold\b|\bplatinum\b|\bsilver\b|\bsteel\b/i,
  },
  {
    group: 'agriculture',
    pattern: /\boil\b|\bcoffee\b|\bcocoa\b|\btea\b|\bcoconut\b|\bgroundnut|\bpeanut|\bfish meal\b|\bpalm\b|\bsoybean|\brapeseed\b|\bsunflower\b|\bbarley\b|\bmaize\b|\bsorghum\b|\brice\b|\bwheat\b|\bbanana\b|\borange\b|\bbeef\b|\bchicken\b|\blamb\b|\bshrimp|\bsugar\b|\btobacco\b|\blogs?\b|\bsawnwood\b|\bplywood\b|\bcotton\b|\brubber\b/i,
  },
];

/**
 * `Monthly Indices` 的分组关键词（分组名来自上游表头）。
 *
 * `Energy` 用行首锚点：`Non-energy` 是「非能源」总指数，不能被归进能源组；
 * `Other Raw Mat.` 是上游的缩略写法，不能用 `raw material` 匹配。2026-11 的真表共
 * 16 列，其中 `Total Index` 与 `Non-energy` 两个总指数没有组归属（只在 `all` 下出现）。
 */
const INDEX_GROUPS: readonly GroupRule[] = [
  { group: 'energy', pattern: /^energy\b/i },
  { group: 'fertilizers', pattern: /^fertiliz/i },
  { group: 'metals', pattern: /\bmetals?\b|\bminerals?\b/i },
  { group: 'agriculture', pattern: /^agricultur|\bbeverage|\bfood\b|\bgrain|\boils?\b|\braw mat|\btimber/i },
];

/** 第一张命中的组；没有命中返回 undefined（只在 `all` 下出现）。 */
function groupOf(rules: readonly GroupRule[], label: string): Exclude<CommodityGroup, 'all'> | undefined {
  for (const rule of rules) {
    if (rule.pattern.test(label)) return rule.group;
  }
  return undefined;
}

/**
 * 价格页签里的列属于哪个组（关键词表，见 {@link PRICE_GROUPS}）。
 * @param label - 上游列名（已去掉脚注星号）。
 * @returns 组；上游新增的品种可能没有归属。
 */
export function priceGroupOf(label: string): Exclude<CommodityGroup, 'all'> | undefined {
  return groupOf(PRICE_GROUPS, label);
}

/**
 * 指数页签里的列属于哪个组（标签来自上游表头）。
 * @param label - 上游表头标签（叶节点，已去掉脚注星号）。
 * @returns 组；`Total Index` / `Non-energy` 这类总指数没有归属。
 */
export function indexGroupOf(label: string): Exclude<CommodityGroup, 'all'> | undefined {
  return groupOf(INDEX_GROUPS, label);
}

/** 页面里 xlsx 链接的绝对地址。 */
const XLSX_LINK = /https?:\/\/[^\s"'<>\\]*CMO-Historical-Data-Monthly\.xlsx/i;

/**
 * 先在页面上找 xlsx 链接，找不到/读不到就回退常量。
 *
 * 页面的 xlsx 地址带一个会随改版变化的 doc hash，所以不能只写死。页面本身失败
 * **不**让整次读取失败：常量仍是一份可用的文件地址，真有问题的会是下一步的下载。
 * @param fetch - 出站面。
 * @returns xlsx 的绝对地址。
 */
export async function discoverXlsxUrl(fetch: EgressPort['fetchJson']): Promise<string> {
  try {
    const response = await fetch(PAGE_URL, { headers: { 'user-agent': USER_AGENT } });
    if (response.status >= 200 && response.status < 300 && typeof response.body === 'string') {
      const match = XLSX_LINK.exec(response.body);
      if (match !== null) return match[0];
    }
  } catch {
    // 页面读不到就走常量：这里不吞掉下游的失败语义。
  }
  return XLSX_FALLBACK_URL;
}

/**
 * 下载 xlsx，只要字节。
 * @param fetch - 出站面。
 * @param url - 文件地址。
 * @returns 原始字节。
 * @throws DatasetError `rate-limited` / `upstream-error`。
 */
async function fetchBytes(fetch: EgressPort['fetchJson'], url: string): Promise<Uint8Array> {
  let response: Awaited<ReturnType<EgressPort['fetchJson']>>;
  try {
    response = await fetch(url, { binary: true, headers: { 'user-agent': USER_AGENT } });
  } catch (error) {
    throw new DatasetError('upstream-error', `Pink Sheet 文件请求失败：${messageOf(error)}`);
  }
  if (response.status === 429) {
    throw new DatasetError('rate-limited', 'World Bank 限流（HTTP 429），请稍后再读。');
  }
  if (response.status < 200 || response.status >= 300) {
    throw new DatasetError('upstream-error', `Pink Sheet 文件返回 HTTP ${response.status}。`);
  }
  if (!(response.bytes instanceof Uint8Array) || response.bytes.byteLength === 0) {
    throw new DatasetError('upstream-error', 'Pink Sheet 没有返回文件字节。');
  }
  return response.bytes;
}

/** 按页签名取工作表（容忍大小写与首尾空白）。 */
function sheetOf(workbook: XLSX.WorkBook, wanted: string): XLSX.WorkSheet | undefined {
  const exact = workbook.Sheets[wanted];
  if (exact !== undefined) return exact;
  const lower = wanted.toLowerCase();
  const name = workbook.SheetNames.find((one) => one.trim().toLowerCase() === lower);
  return name === undefined ? undefined : workbook.Sheets[name];
}

/**
 * 一个列的表头标签 = 该列最下面一个非单位行的表头文本。
 *
 * 价格页签是「品种名 + 单位」两行；指数页签是阶梯式分组表头（父标签在左上、叶标签
 * 在右下），叶标签正好是这一列的序列名。两种形状都能被这一条规则覆盖，所以不用
 * 逐页签写行号。
 */
function labelOf(headers: readonly unknown[][], column: number): string | undefined {
  let label: string | undefined;
  for (const row of headers) {
    const text = textOf(row?.[column]);
    if (text === undefined || UNIT_CELL.test(text)) continue;
    label = text;
  }
  return label === undefined ? undefined : cleanLabel(label);
}

/** 把工作表读成二维数组（保留了空白行，索引与上游行号一致）。 */
function gridOf(sheet: XLSX.WorkSheet): unknown[][] {
  return XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: null,
    raw: true,
    blankrows: true,
  });
}

/**
 * 解析一份 Pink Sheet xlsx。
 *
 * @param bytes - 文件字节。
 * @param params - 规范化参数。
 * @returns 载荷；空匹配是 `{ readings: [] }`。
 * @throws DatasetError `upstream-error`（解析失败 / 页签消失 / 表头形状变了）。
 */
export function parseCommodities(bytes: Uint8Array, params: CommoditiesParams): CommodityPayload {
  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(bytes, { type: 'array' });
  } catch (error) {
    throw new DatasetError('upstream-error', `Pink Sheet 不是可解析的 Excel：${messageOf(error)}`);
  }

  const wanted = SHEET_NAME[params.sheet];
  const sheet = sheetOf(workbook, wanted);
  if (sheet === undefined) {
    throw new DatasetError('upstream-error', `Pink Sheet 里没有「${wanted}」页签（上游改版？）`);
  }

  let grid: unknown[][];
  try {
    grid = gridOf(sheet);
  } catch (error) {
    throw new DatasetError('upstream-error', `「${wanted}」页签读取失败：${messageOf(error)}`);
  }

  const dataStart = grid.findIndex((row) => monthOfLabel(row?.[0]) !== undefined);
  if (dataStart <= 0) {
    throw new DatasetError('upstream-error', `「${wanted}」页签找不到月份列（表头形状变了）。`);
  }
  const headers = grid.slice(0, dataStart);
  const width = grid.reduce((max, row) => Math.max(max, row.length), 0);
  const columns = new Map<number, string>();
  for (let column = 1; column < width; column += 1) {
    const label = labelOf(headers, column);
    if (label !== undefined) columns.set(column, label);
  }
  if (columns.size === 0) {
    throw new DatasetError('upstream-error', `「${wanted}」页签没有品种列（表头形状变了）。`);
  }

  const groupOfLabel = params.sheet === 'indices' ? indexGroupOf : priceGroupOf;
  const needle = params.commodity?.toLowerCase();
  const selected: Array<{ column: number; label: string }> = [];
  for (const [column, label] of columns) {
    if (params.group !== 'all' && groupOfLabel(label) !== params.group) continue;
    if (needle !== undefined && !label.toLowerCase().includes(needle)) continue;
    selected.push({ column, label });
    if (selected.length >= MAX_READINGS) break;
  }

  const readings: Reading[] = selected.map(({ column, label }) => {
    const points: SeriesPoint[] = [];
    for (let index = dataStart; index < grid.length; index += 1) {
      const row = grid[index];
      const date = monthOfLabel(row?.[0]);
      if (date === undefined) continue;
      const value = numberOf(row?.[column]);
      // `…` / `...` / 空单元格 = 该月没有报价，跳过，绝不当 0。
      if (value === undefined) continue;
      points.push({ date, value });
    }
    // 上游本来就是升序；排序是为了让 from/to 与 limit 的切片不依赖行序。
    points.sort((left, right) => (left.date < right.date ? -1 : left.date > right.date ? 1 : 0));
    const windowed = points.filter((point) => (params.from === undefined || point.date >= params.from)
      && (params.to === undefined || point.date <= params.to));
    return {
      id: label,
      label,
      unit: UNIT[params.sheet],
      points: windowed.slice(-params.limit),
    };
  });

  return { readings };
}

/**
 * 造 dataset 面。
 * @param options - 出站可注入（测试）。
 * @returns 只有一个 dataset 的列表。
 */
export function worldbankDatasets(
  options: { readonly fetch?: EgressPort['fetchJson'] } = {},
): readonly DatasetProvider[] {
  const commodities: DatasetProvider = {
    id: COMMODITIES_DATASET,
    title: { zh: 'World Bank 商品价格（Pink Sheet）', en: 'World Bank Commodity Prices (Pink Sheet)' },
    description: {
      zh: '商品月度价（名义美元）与 2010=100 指数，1960 至今，按组 / 品种 / 月份区间取',
      en: 'Monthly commodity prices (nominal USD) and 2010=100 indices since 1960, by group, commodity and month range',
    },
    minIntervalMs: MIN_INTERVAL_MS,
    cacheTtlMs: CACHE_TTL_MS,
    params: {
      sheet: {
        type: 'string',
        enum: [...SHEETS],
        description: `页签：prices = 名义美元价格（缺省），indices = 2010=100 指数`,
      },
      group: {
        type: 'string',
        enum: [...GROUPS],
        description: `商品组，缺省 ${GROUP_DEFAULT}；all = 不过滤（受 ${MAX_READINGS} 条上限约束）`,
      },
      commodity: { type: 'string', description: '品种名子串（大小写不敏感），如 Brent / gold' },
      from: { type: 'string', description: '起始月 YYYY-MM（含）' },
      to: { type: 'string', description: '结束月 YYYY-MM（含）' },
      limit: {
        type: 'integer',
        minimum: LIMIT_MIN,
        maximum: LIMIT_MAX,
        description: `每个品种保留最新几个点，缺省 ${LIMIT_DEFAULT}`,
      },
    },
    async read(ctx) {
      const params = paramsOf(ctx.params);
      const egress = options.fetch ?? ctx.port.fetchJson;
      const url = await discoverXlsxUrl(egress);
      // 一次 read 只下载一次 xlsx：解析全在内存里，过滤与裁剪都不回上游。
      const bytes = await fetchBytes(egress, url);
      return parseCommodities(bytes, params);
    },
  };
  return [commodities];
}
