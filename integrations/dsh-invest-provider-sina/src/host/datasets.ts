/**
 * 新浪全球行情 → `sina:global`。
 *
 * 上游是 `var hq_str_<symbol>="f0,f1,…";` 形式的 GBK 文本。本包**只读数值字段**：
 * 中文名在 UTF-8 解码后必然乱码，而这份 dataset 的消费者（行情卡）本来就按
 * `id` 自己写标签。
 *
 * 解析按**资产类型**分派，不按「第几列是收盘」猜：上证指数、港股/美股指数、
 * 韩国/日经、国际期货四种行的列序完全不同，混成一条规则一定会把某个字段读成
 * 另一个字段（既有实现也按这四类分开映射）。
 *
 * @module dsh-invest-provider-sina/host/datasets
 */

import type { DatasetProvider, DatasetReadContext, EgressPort, QuoteBatch, QuoteFacet, QuoteRow, QuoteTarget } from 'dsh-invest';
import { instrumentRefKey } from 'dsh-invest/identity';
import {
  ADJUST_FACTOR_BASE,
  ADJUST_FACTOR_MIN_INTERVAL_MS,
  ADJUST_KINDS,
  CONVERTIBLES_DEFAULT_LIMIT,
  CONVERTIBLES_MAX_LIMIT,
  CONVERTIBLE_SORTS,
  GLOBAL_ASSETS,
  GLOBAL_CACHE_TTL_MS,
  GLOBAL_MAX_BYTES,
  GLOBAL_MIN_INTERVAL_MS,
  LIST_CACHE_TTL_MS,
  LIST_MIN_INTERVAL_MS,
  QUOTE_CACHE_TTL_MS,
  QUOTE_MIN_INTERVAL_MS,
  SINA_COMPONENT_URL,
  SINA_CONVERTIBLES_DATASET,
  SINA_ADJUST_FACTOR_DATASET,
  SINA_A_SHARE_MOVERS_DATASET,
  SINA_CROSS_ASSET_ASSETS,
  SINA_CROSS_ASSET_DATASET,
  SINA_CROSS_ASSET_IDS,
  SINA_ETF_QUOTES_DATASET,
  SINA_FUTURES_ASSETS,
  SINA_FUTURES_DATASET,
  SINA_GLOBAL_DATASET,
  SINA_HK_ASSETS,
  SINA_HK_DATASET,
  SINA_INDEX_CONSTITUENTS_DATASET,
  SINA_LIST_URL,
  SINA_METALS_ASSETS,
  SINA_METALS_DATASET,
  SINA_OPTION_CHAIN_DATASET,
  OPTION_MONTHS_ALL_MAX,
  SINA_QUOTES_URL,
  SINA_REFERER,
  SINA_US_ASSETS,
  SINA_US_DATASET,
  SINA_WORLD_INDICES,
  SINA_WORLD_INDICES_DATASET,
  SNAPSHOT_MAX_BYTES,
  USER_AGENT,
  type ConvertibleSort,
  type GlobalAsset,
  type GlobalAssetId,
  type GlobalPayload,
  type GlobalQuote,
  type AdjustKind,
  type SinaAdjustFactorPayload,
  type SinaAdjustFactorRow,
  type SinaConstituentRow,
  type SinaConvertibleRow,
  type SinaConvertiblesPayload,
  type SinaCrossAssetId,
  type SinaCrossAssetQuote,
  type SinaEtfQuotesPayload,
  type SinaListRow,
  type SinaQuote,
  type SinaQuoteAsset,
  type SinaQuotesPayload,
  type OptionChainPayload,
  type OptionContract,
  type SinaIndexConstituentsPayload,
} from '../shared/datasets.ts';

/** 失败原因；`code` 会被 `datasetErrorOf` 折成客户端错误码。 */
export class DatasetError extends Error {
  readonly code: 'bad-args' | 'not-covered' | 'rate-limited' | 'upstream-error';

  constructor(code: 'bad-args' | 'not-covered' | 'rate-limited' | 'upstream-error', message: string) {
    super(message);
    this.name = 'DatasetError';
    this.code = code;
  }
}

/** 有限数（上游把所有数值都给成字符串）。 */
function numberOf(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const text = value.trim();
  if (text === '') return undefined;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** 正数；价格/昨收不可能是 0 或负数。 */
function positiveOf(value: string | undefined): number | undefined {
  const parsed = numberOf(value);
  return parsed !== undefined && parsed > 0 ? parsed : undefined;
}

/** 保留 6 位小数；上游有的字段给 4 位、有的给 2 位，统一成可比较的数。 */
function rounded(value: number): number {
  return Number(value.toFixed(6));
}

/**
 * 解 JavaScript 字符串字面量里的转义。
 *
 * 上游值里可能带 `\"` / `\\`；直接 `JSON.parse` 一次性还原，失败就按原文用。
 * @param value - 引号之间的原文。
 * @returns 解码后的文本。
 */
function decodeJavascriptString(value: string): string {
  try {
    return JSON.parse(`"${value}"`) as string;
  } catch {
    return value;
  }
}

/** 一行 `var hq_str_x="…";`。上游有 `gb_$dji` 这种带 `$` 的代码，所以字符集包含它。 */
const ASSIGNMENT = /var\s+hq_str_([A-Za-z0-9_$]+)="((?:\\.|[^"])*)";?/g;

/**
 * 把响应文本拆成 `symbol → 字段数组`。
 * @param body - 上游文本。
 * @returns 每个 symbol 的逗号分隔字段；没有可识别行时为空表。
 */
export function parseAssignments(body: string): ReadonlyMap<string, readonly string[]> {
  const rows = new Map<string, readonly string[]>();
  for (const match of body.matchAll(ASSIGNMENT)) {
    const symbol = match[1];
    const raw = match[2];
    if (symbol === undefined || raw === undefined) continue;
    rows.set(symbol, decodeJavascriptString(raw).split(','));
  }
  return rows;
}

/** 拼行情时间；两段都空时省略。 */
function marketTimeOf(date: string | undefined, time: string | undefined): string | undefined {
  const parts = [date, time]
    .map((one) => one?.trim() ?? '')
    .filter((one) => one !== '');
  return parts.length === 0 ? undefined : parts.join(' ');
}

/**
 * 从「价格 + 涨跌」推昨收；价格或涨跌缺失时给 `null`。
 * @param price - 最新价。
 * @param change - 涨跌额。
 * @returns 昨收，或 `null`。
 */
function previousCloseOf(price: number, change: number | undefined): number | null {
  if (change === undefined) return null;
  const previous = rounded(price - change);
  return previous > 0 ? previous : null;
}

/**
 * 解析一行行情。
 *
 * 四类行的列序来自上游（2026-11-18 的实测）：
 *  · 上证：`name, open, prevClose, price, high, low, … , date, time`；
 *  · 恒生/纳指：`name, price, change, changePct`；
 *  · 韩综/日经：`name, price, change, changePct, … , date, time, open, prevClose, high, low`；
 *  · 国际期货：`price, …, high, low, time, prevClose, open, …, date, name`。
 * @param id - 资产 id。
 * @param fields - 逗号分隔字段。
 * @returns 行情；关键字段缺失/非数时 undefined（由调用方记为 unavailable）。
 */
export function parseQuote(id: GlobalAssetId, fields: readonly string[]): GlobalQuote | undefined {
  if (id === 'sse') {
    const price = positiveOf(fields[3]);
    const previousClose = positiveOf(fields[2]);
    if (price === undefined || previousClose === undefined) return undefined;
    const change = rounded(price - previousClose);
    const marketTime = marketTimeOf(fields[30], fields[31]);
    return {
      id,
      price,
      previousClose,
      open: positiveOf(fields[1]) ?? null,
      high: positiveOf(fields[4]) ?? null,
      low: positiveOf(fields[5]) ?? null,
      change,
      changePct: rounded(change / previousClose * 100),
      ...(marketTime === undefined ? {} : { marketTime }),
    };
  }

  if (id === 'hangSeng' || id === 'nasdaq') {
    const price = positiveOf(fields[1]);
    const change = numberOf(fields[2]);
    const changePct = numberOf(fields[3]);
    if (price === undefined || change === undefined || changePct === undefined) return undefined;
    return {
      id,
      price,
      previousClose: previousCloseOf(price, change),
      open: null,
      high: null,
      low: null,
      change: rounded(change),
      changePct: rounded(changePct),
    };
  }

  if (id === 'kospi' || id === 'nikkei') {
    const price = positiveOf(fields[1]);
    const change = numberOf(fields[2]);
    const changePct = numberOf(fields[3]);
    if (price === undefined || change === undefined || changePct === undefined) return undefined;
    const marketTime = marketTimeOf(fields[6], fields[7]);
    return {
      id,
      price,
      previousClose: positiveOf(fields[9]) ?? previousCloseOf(price, change),
      open: positiveOf(fields[8]) ?? null,
      high: positiveOf(fields[10]) ?? null,
      low: positiveOf(fields[11]) ?? null,
      change: rounded(change),
      changePct: rounded(changePct),
      ...(marketTime === undefined ? {} : { marketTime }),
    };
  }

  const hf = parseHfQuote(fields);
  return hf === undefined ? undefined : { id, ...hf };
}

/** 外盘期货行（`hf_`）的数值面。 */
export interface SinaHfQuote {
  readonly price: number;
  readonly previousClose: number;
  readonly open: number | null;
  readonly high: number | null;
  readonly low: number | null;
  readonly change: number;
  readonly changePct: number;
  readonly marketTime?: string;
}

/**
 * 解析 `hf_` 期货行。
 *
 * 列序：`price, ?, 买一, 卖一, high, low, time, previousClose, open, …, date, name`。
 * @param fields - 逗号分隔字段。
 * @returns 数值面；关键字段缺失/非数时 undefined。
 */
export function parseHfQuote(fields: readonly string[]): SinaHfQuote | undefined {
  const price = positiveOf(fields[0]);
  const previousClose = positiveOf(fields[7]);
  if (price === undefined || previousClose === undefined) return undefined;
  const change = rounded(price - previousClose);
  const marketTime = marketTimeOf(fields[12], fields[6]);
  return {
    price,
    previousClose,
    open: positiveOf(fields[8]) ?? null,
    high: positiveOf(fields[4]) ?? null,
    low: positiveOf(fields[5]) ?? null,
    change,
    changePct: rounded(change / previousClose * 100),
    ...(marketTime === undefined ? {} : { marketTime }),
  };
}

/**
 * 解析整份响应。
 *
 * 一个资产解析失败只记进 `unavailable`，不拖垮其余行；**全部**失败才当上游结构
 * 变了（抛 `upstream-error`）—— 那和「今天没有行情」不是一回事。
 * @param body - 上游响应体。
 * @param assets - 资产表（测试可换）。
 * @returns 行情 + 不可用资产。
 * @throws DatasetError 响应不是文本、没有可识别行、或所有资产都解析失败。
 */
export function parseGlobalPayload(
  body: unknown,
  assets: readonly GlobalAsset[] = GLOBAL_ASSETS,
): GlobalPayload {
  if (typeof body !== 'string') {
    throw new DatasetError('upstream-error', '新浪全球行情响应不是文本。');
  }
  const rows = parseAssignments(body);
  if (rows.size === 0) {
    throw new DatasetError('upstream-error', '新浪全球行情响应里没有 hq_str 行。');
  }

  const quotes: GlobalQuote[] = [];
  const unavailable: GlobalAssetId[] = [];
  for (const asset of assets) {
    const fields = rows.get(asset.symbol);
    const quote = fields === undefined ? undefined : parseQuote(asset.id, fields);
    if (quote === undefined) {
      unavailable.push(asset.id);
    } else {
      quotes.push(quote);
    }
  }
  if (quotes.length === 0) {
    throw new DatasetError('upstream-error', '新浪全球行情没有一行能解析，接口可能已变。');
  }
  return { quotes, unavailable };
}

/**
 * 美元指数（`DINIW`）。
 *
 * 列序：0 时间、1 最新、2 昨收、3 今开、4 成交量、5 昨结算、6 最高、7 最低、
 * 8 卖价、9 名称、10 日期。昨收优先取第 5 列：第 2 列在盘中常常跟进滞后，读它
 * 会让涨跌幅长期停在 0（2026-12-09 实测两者一致而官方前收是第 5 列）。
 * @param fields - 逗号分隔字段。
 * @returns 报价；关键字段缺失/非数时 undefined。
 */
export function parseDollarIndex(fields: readonly string[]): SinaCrossAssetQuote | undefined {
  const price = positiveOf(fields[1]);
  const previousClose = positiveOf(fields[5]) ?? positiveOf(fields[2]);
  if (price === undefined || previousClose === undefined) return undefined;
  const change = rounded(price - previousClose);
  const marketTime = marketTimeOf(fields[10], fields[0]);
  return {
    id: 'dxy',
    price,
    previousClose,
    change,
    changePct: rounded(change / previousClose * 100),
    ...(marketTime === undefined ? {} : { marketTime }),
  };
}

/**
 * 一格跨资产报价。
 * @param id - 资产 id。
 * @param fields - 上游字段。
 * @returns 报价；解析不出时 undefined。
 */
export function parseCrossAssetQuote(
  id: SinaCrossAssetId,
  fields: readonly string[],
): SinaCrossAssetQuote | undefined {
  if (id === 'dxy') return parseDollarIndex(fields);
  const hf = parseHfQuote(fields);
  return hf === undefined ? undefined : { id, ...hf };
}

/** 跨资产条的上游 URL。 */
export function crossAssetUrl(asset: { readonly symbol: string }): string {
  return `${SINA_QUOTES_URL}${asset.symbol}`;
}

/**
 * 校验参数：这些快照 dataset 没有参数。
 * @param params - 调用方参数（已过 `canonicalParams`）。
 * @param dataset - 报错文案里的 dataset id。
 * @throws DatasetError `bad-args`。
 */
export function paramsOf(
  params: Readonly<Record<string, unknown>>,
  dataset: string = SINA_GLOBAL_DATASET,
): void {
  const keys = Object.keys(params);
  if (keys.length > 0) {
    throw new DatasetError('bad-args', `${dataset} 不接受参数（收到 ${keys.join(', ')}）。`);
  }
}

/** 出站 URL。 */
export function sinaGlobalUrl(assets: readonly GlobalAsset[] = GLOBAL_ASSETS): string {
  return `${SINA_QUOTES_URL}${assets.map((one) => one.symbol).join(',')}`;
}

/** classifyError 只交核心认识的三分类；`bad-args` 交给结构化分类。 */
function classifyDatasetError(error: unknown): 'not-covered' | 'rate-limited' | 'upstream-error' | undefined {
  if (!(error instanceof DatasetError)) return undefined;
  return error.code === 'bad-args' ? undefined : error.code;
}

/** 造 dataset 的可注入面（测试用；生产用缺省值）。 */
export interface DatasetOptions {
  /** 出站可注入（测试）。 */
  readonly fetch?: EgressPort['fetchJson'];
}

/**
 * 造本包的全部 dataset。
 *
 * 全球、港股、美股、期货、黄金五个快照的轮询下限都显式声明 10s（既有实现的行情卡
 * 就是这个节奏；核心地板是 5s），可转债列表 30s —— 让 `/datasets` 的投影可读，
 * 而不是靠默认值。
 * @param options - 出站注入（测试）。
 * @returns dataset 列表；顺序即界面上的顺序。
 */
/** 首页 A 股涨幅榜缺省条数。 */
const A_SHARE_MOVERS_DEFAULT_LIMIT = 100;

/** 首页 A 股涨幅榜的载荷。 */
interface AShareMoversPayload {
  readonly rows: readonly SinaListRow[];
}

/**
 * 列表响应 → 行；全部丢光才算结构变了。
 * @param body - 上游响应。
 * @param what - 诊断名。
 * @returns 行。
 * @throws DatasetError 不是数组，或没有一行能解析。
 */
function parseAShareList(body: unknown, what: string): SinaListRow[] {
  if (!Array.isArray(body)) {
    throw new DatasetError('upstream-error', `新浪${what}响应不是 JSON 数组。`);
  }
  const rows: SinaListRow[] = [];
  for (const raw of body) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;
    const row = listRowOf(raw as Record<string, unknown>);
    if (row !== undefined) rows.push(row);
  }
  if (rows.length === 0) {
    throw new DatasetError('upstream-error', `新浪${what}没有一行能解析，接口可能已变。`);
  }
  return rows;
}

/**
 * 首页 A 股涨幅榜。只做涨幅方向：跌幅榜的契约要「主力净额」，新浪的列表没有。
 * @param options - 出站注入（测试）。
 * @returns dataset。
 */
function aShareMovers(options: DatasetOptions): DatasetProvider {
  return {
    id: SINA_A_SHARE_MOVERS_DATASET,
    title: { zh: 'A 股涨幅榜', en: 'A-share gainers' },
    description: {
      zh: '沪深京 A 股涨幅榜（新浪行情列表）',
      en: 'Mainland A-share gainers from the Sina quote list',
    },
    minIntervalMs: LIST_MIN_INTERVAL_MS,
    cacheTtlMs: LIST_CACHE_TTL_MS,
    maxBytes: SNAPSHOT_MAX_BYTES,
    classifyError: classifyDatasetError,
    params: {
      limit: {
        type: 'number',
        description: `1–${CONVERTIBLES_MAX_LIMIT}，缺省 ${A_SHARE_MOVERS_DEFAULT_LIMIT}`,
      },
    },
    async read(ctx: DatasetReadContext): Promise<AShareMoversPayload> {
      const raw = ctx.params['limit'];
      const limit = raw === undefined
        ? A_SHARE_MOVERS_DEFAULT_LIMIT
        : typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= CONVERTIBLES_MAX_LIMIT
          ? raw
          : undefined;
      if (limit === undefined) {
        throw new DatasetError('bad-args', `limit 必须是 1–${CONVERTIBLES_MAX_LIMIT} 的整数。`);
      }
      const body = await readSinaBody(ctx, sinaAShareMoversUrl(limit, 0), 'A 股涨幅榜', options);
      return { rows: parseAShareList(body, 'A 股涨幅榜') };
    },
  };
}

/** 6 位代码 → 新浪的 `sh` / `sz` / `bj` 前缀；显式前缀原样透传。 */
export function sinaAdjustCodeOf(ticker: string): string | undefined {
  const raw = ticker.trim().toLowerCase();
  if (/^(sh|sz|bj)\d{6}$/u.test(raw)) return raw;
  if (!/^\d{6}$/u.test(raw)) return undefined;
  // 92 必须先于 9 判：920xxx 是北交所，900xxx 才是沪 B 股。
  if (raw.startsWith('92') || /^[48]/u.test(raw)) return `bj${raw}`;
  if (/^[569]/u.test(raw)) return `sh${raw}`;
  return `sz${raw}`;
}

/** 因子文件的 URL。 */
export function adjustFactorUrl(
  symbol: string,
  kind: AdjustKind,
  base: string = ADJUST_FACTOR_BASE,
): string {
  return `${base}/${symbol}/${kind}.js`;
}

/**
 * 从 `start` 处的 `{` 截到配平的 `}`，跳过字符串里的括号与转义。
 *
 * 上游文件末尾挂着一段 base64 块注释，所以不能用「整串 JSON.parse」也不能用
 * 「最后一个 `}`」—— 只有配平处才是 JSON 的结尾。
 */
function balancedObjectAt(text: string, start: number): string {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }
    if (char === '"') {
      inString = true;
    } else if (char === '{') {
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, index + 1);
    }
  }
  throw new DatasetError('upstream-error', '新浪复权因子响应里的 JSON 没有闭合。');
}

/** 上游的数值字段可能是数字也可能是数字串。 */
function factorNumberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text === '' ? undefined : numberOf(text);
}

/**
 * 解析一份因子文件。
 *
 * 个股与基金走两套口径，且**不能混**：同一份表里一半带 `s`/`u`、一半不带，
 * 说明上游结构变了 —— 猜一个口径的结果是把份额折算当成比例因子，价格错几倍
 * 而不报错。所以混杂直接 `upstream-error`。
 * @param text - 上游文件全文。
 * @param symbol - 上游代码。
 * @param kind - qfq / hfq。
 * @returns 升序的因子序列。
 */
export function parseAdjustFactor(
  text: string,
  symbol: string,
  kind: AdjustKind,
): SinaAdjustFactorPayload {
  const start = text.indexOf('{');
  if (start < 0) {
    throw new DatasetError('upstream-error', `新浪 ${symbol} 的 ${kind} 因子不是 JSON。`);
  }
  let payload: unknown;
  try {
    payload = JSON.parse(balancedObjectAt(text, start));
  } catch (error) {
    if (error instanceof DatasetError) throw error;
    throw new DatasetError('upstream-error', `新浪 ${symbol} 的 ${kind} 因子解析失败。`);
  }
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new DatasetError('upstream-error', `新浪 ${symbol} 的 ${kind} 因子不是对象。`);
  }
  const data = (payload as Record<string, unknown>)['data'];
  if (!Array.isArray(data)) {
    throw new DatasetError('upstream-error', `新浪 ${symbol} 的 ${kind} 因子缺 data 数组。`);
  }
  if (data.length === 0) {
    throw new DatasetError(
      'not-covered',
      `新浪没有 ${symbol} 的 ${kind} 因子（北交所与部分基金不提供）。`,
    );
  }

  const rows: SinaAdjustFactorRow[] = [];
  const seen = new Set<string>();
  let fundRows = 0;
  for (const raw of data) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new DatasetError('upstream-error', `新浪 ${symbol} 的 ${kind} 因子行不是对象。`);
    }
    const row = raw as Record<string, unknown>;
    const date = typeof row['d'] === 'string' ? row['d'].trim() : '';
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) {
      throw new DatasetError('upstream-error', `新浪 ${symbol} 的 ${kind} 因子日期认不出：${String(row['d'])}`);
    }
    if (seen.has(date)) {
      throw new DatasetError('upstream-error', `新浪 ${symbol} 的 ${kind} 因子日期 ${date} 出现两次。`);
    }
    seen.add(date);

    const hasFundFields = row['s'] !== undefined || row['u'] !== undefined;
    if (hasFundFields) {
      const split = factorNumberOf(row['s']);
      const dividend = factorNumberOf(row['u']);
      // 基金口径要求份额折算 > 0：0 会让前复权直接除零。
      if (split === undefined || split <= 0 || dividend === undefined) {
        throw new DatasetError('upstream-error', `新浪 ${symbol} 的基金因子 ${date} 缺 s / u。`);
      }
      fundRows += 1;
      const factor = factorNumberOf(row['f']);
      rows.push({ date, factor: factor ?? 1, split, dividend });
      continue;
    }
    const factor = factorNumberOf(row['f']);
    if (factor === undefined || factor <= 0) {
      throw new DatasetError('upstream-error', `新浪 ${symbol} 的因子 ${date} 不是正数：${String(row['f'])}`);
    }
    rows.push({ date, factor });
  }
  if (fundRows !== 0 && fundRows !== rows.length) {
    throw new DatasetError(
      'upstream-error',
      `新浪 ${symbol} 的 ${kind} 因子口径混杂（${fundRows}/${rows.length} 行带 s/u）。`,
    );
  }
  rows.sort((left, right) => left.date.localeCompare(right.date));
  return { symbol, kind, mode: fundRows === 0 ? 'stock' : 'fund', rows };
}

/**
 * 复权因子序列。个股换算要选对方向：qfq 是除数、hfq 是乘数，传错不会报错，
 * 只会把历史价格整体放大或缩小几倍。
 * @param options - 出站注入（测试）。
 * @returns dataset。
 */
function adjustFactor(options: DatasetOptions): DatasetProvider {
  return {
    id: SINA_ADJUST_FACTOR_DATASET,
    title: { zh: '复权因子', en: 'Adjustment factors' },
    description: {
      zh: '个股 / 基金的 qfq / hfq 因子序列；个股是比例因子，基金是份额折算 + 分红',
      en: 'qfq/hfq factor series for stocks and funds; a ratio for stocks, split + dividend for funds',
    },
    minIntervalMs: ADJUST_FACTOR_MIN_INTERVAL_MS,
    cacheTtlMs: ADJUST_FACTOR_MIN_INTERVAL_MS,
    params: {
      ticker: { type: 'string', description: '6 位代码，或带 sh / sz / bj 前缀' },
      kind: { type: 'string', enum: [...ADJUST_KINDS], description: 'qfq 前复权（缺省）/ hfq 后复权' },
    },
    classifyError: classifyDatasetError,
    async read(ctx: DatasetReadContext): Promise<SinaAdjustFactorPayload> {
      const rawTicker = ctx.params['ticker'];
      const symbol = typeof rawTicker === 'string' ? sinaAdjustCodeOf(rawTicker) : undefined;
      if (symbol === undefined) {
        throw new DatasetError('bad-args', 'ticker 必须是 6 位代码，或带 sh / sz / bj 前缀。');
      }
      const rawKind = ctx.params['kind'];
      const kind = rawKind === undefined
        ? 'qfq'
        : typeof rawKind === 'string' && (ADJUST_KINDS as readonly string[]).includes(rawKind)
          ? rawKind as AdjustKind
          : undefined;
      if (kind === undefined) {
        throw new DatasetError('bad-args', `kind 只能是 ${ADJUST_KINDS.join(' / ')}。`);
      }

      const url = adjustFactorUrl(symbol, kind);
      let response: Awaited<ReturnType<EgressPort['fetchJson']>>;
      try {
        const init = { binary: true as const, headers: { 'user-agent': USER_AGENT, referer: SINA_REFERER } };
        response = options.fetch === undefined
          ? await ctx.port.fetchJson(url, init)
          : await options.fetch(url, init);
      } catch (error) {
        throw new DatasetError(
          'upstream-error',
          `新浪复权因子请求失败：${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (response.status === 404 || response.status === 410) {
        throw new DatasetError('not-covered', `新浪没有 ${symbol} 的 ${kind} 因子（北交所不提供）。`);
      }
      if (response.status === 429) {
        throw new DatasetError('rate-limited', '新浪复权因子被限速（HTTP 429）。');
      }
      if (response.status < 200 || response.status >= 300) {
        throw new DatasetError('upstream-error', `新浪复权因子返回 HTTP ${response.status}。`);
      }
      if (response.bytes === undefined) {
        throw new DatasetError('upstream-error', '新浪复权因子响应没有字节体。');
      }
      return parseAdjustFactor(new TextDecoder('utf-8').decode(response.bytes), symbol, kind);
    },
  };
}

/** 造 `sina:cross-asset`：一次只取参数点名的那一格。 */
function crossAsset(options: DatasetOptions = {}): DatasetProvider {
  return {
    id: SINA_CROSS_ASSET_DATASET,
    title: { zh: '跨资产报价', en: 'Cross-asset quotes' },
    description: {
      zh: '美元指数 / WTI / 布伦特 / 纽约金（新浪财经）',
      en: 'Dollar index, WTI, Brent and New York gold (Sina Finance)',
    },
    minIntervalMs: GLOBAL_MIN_INTERVAL_MS,
    cacheTtlMs: GLOBAL_CACHE_TTL_MS,
    maxBytes: GLOBAL_MAX_BYTES,
    classifyError: classifyDatasetError,
    params: { asset: { type: 'string', description: SINA_CROSS_ASSET_IDS.join(' / ') } },
    async read(ctx: DatasetReadContext): Promise<SinaCrossAssetQuote> {
      const raw = ctx.params['asset'];
      if (typeof raw !== 'string' || !(SINA_CROSS_ASSET_IDS as readonly string[]).includes(raw)) {
        throw new DatasetError('bad-args', `asset 只能是 ${SINA_CROSS_ASSET_IDS.join(' / ')}。`);
      }
      const id = raw as SinaCrossAssetId;
      const asset = SINA_CROSS_ASSET_ASSETS.find((one) => one.id === id);
      if (asset === undefined) throw new DatasetError('bad-args', `asset 不认识：${raw}。`);
      let response: { readonly status: number; readonly body: unknown };
      const init = {
        headers: {
          referer: SINA_REFERER,
          'user-agent': USER_AGENT,
        },
      };
      try {
        response = options.fetch === undefined
          ? await ctx.port.fetchJson(crossAssetUrl(asset), init)
          : await options.fetch(crossAssetUrl(asset), init);
      } catch (error) {
        throw new DatasetError(
          'upstream-error',
          `新浪 ${asset.symbol} 请求失败：${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (response.status < 200 || response.status >= 300) {
        throw new DatasetError('upstream-error', `新浪 ${asset.symbol} 返回 HTTP ${response.status}。`);
      }
      const rows = parseAssignments(typeof response.body === 'string' ? response.body : '');
      const fields = rows.get(asset.symbol);
      const quote = fields === undefined ? undefined : parseCrossAssetQuote(id, fields);
      if (quote === undefined) {
        throw new DatasetError('upstream-error', `新浪 ${asset.symbol} 没有可解析的行情，接口可能已变。`);
      }
      return quote;
    },
  };
}

export function sinaDatasets(options: DatasetOptions = {}): readonly DatasetProvider[] {
  const dataset: DatasetProvider = {
    id: SINA_GLOBAL_DATASET,
    title: { zh: '全球行情', en: 'Global quotes' },
    description: {
      zh: '上证 / 恒生 / 纳指 / 韩综 / 日经 / 布伦特 / 纽约金（新浪财经）',
      en: 'SSE, Hang Seng, Nasdaq, KOSPI, Nikkei, Brent and New York gold (Sina Finance)',
    },
    minIntervalMs: GLOBAL_MIN_INTERVAL_MS,
    cacheTtlMs: GLOBAL_CACHE_TTL_MS,
    maxBytes: GLOBAL_MAX_BYTES,
    classifyError: classifyDatasetError,
    async read(ctx: DatasetReadContext): Promise<GlobalPayload> {
      paramsOf(ctx.params);
      const url = sinaGlobalUrl();
      let response: { readonly status: number; readonly body: unknown };
      const init = {
        headers: {
          referer: SINA_REFERER,
          'user-agent': USER_AGENT,
        },
      };
      try {
        response = options.fetch === undefined
          ? await ctx.port.fetchJson(url, init)
          : await options.fetch(url, init);
      } catch (error) {
        throw new DatasetError(
          'upstream-error',
          `新浪全球行情请求失败：${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (response.status < 200 || response.status >= 300) {
        throw new DatasetError('upstream-error', `新浪全球行情返回 HTTP ${response.status}。`);
      }
      const payload = parseGlobalPayload(response.body);
      /*
       * 全部不可用已经在上面的解析里折成 upstream-error；这里是「部分可用」，
       * 原样交给卡片：它按 unavailable 画灰行，而不是把整张卡说成失败。
       */
      return payload;
    },
  };
  return [
    dataset,
    crossAsset(options),
    hkQuotes(options),
    usQuotes(options),
    worldIndicesQuotes(options),
    futuresQuotes(options),
    metalsQuotes(options),
    convertibles(options),
    etfQuotes(options),
    aShareMovers(options),
    indexConstituents(),
    optionChain(),
    adjustFactor(options),
  ];
}

/** 成分页最大页数；超过就 not-covered（不截断），大指数交给东财/交易所。 */
const MAX_COMPONENT_PAGES = 12;

/** 一页 40 行；四路并发足以在 8s 读超时内跑完 12 页。 */
const COMPONENT_CONCURRENCY = 4;

/** 解码一页 GBK HTML。 */
function decodeGbk(bytes: Uint8Array): string {
  return new TextDecoder('gbk').decode(bytes);
}

/** 解析一页的成分行。 */
export function parseComponentPage(html: string): {
  readonly rows: SinaConstituentRow[];
  readonly pages: number | undefined;
} {
  const rows: SinaConstituentRow[] = [];
  const seen = new Set<string>();
  const patterns = [
    /<td><div align="center">(\d{6})<\/div><\/td>\s*<td><div align="center"><a[^>]*>([^<]+)<\/a><\/div><\/td>\s*<td><div align="center">([^<]*)<\/div><\/td>/g,
    /<td><div align="center">(\d{6})<\/div><\/td>\s*<td><div align="center">([^<]*)<\/td>\s*<td><div align="center">([^<]*)<\/td>/g,
  ];
  for (const pattern of patterns) {
    for (const match of html.matchAll(pattern)) {
      const code = match[1];
      const name = match[2]?.trim();
      const includedAt = match[3]?.trim();
      if (code === undefined || name === undefined || name === '' || seen.has(code)) continue;
      seen.add(code);
      rows.push({
        code,
        name,
        ...(includedAt !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(includedAt) ? { includedAt } : {}),
      });
    }
  }
  const pages = /共(\d+)页/.exec(html)?.[1];
  return { rows, pages: pages === undefined ? undefined : Number(pages) };
}

/** 新版 JSON 成分接口：`getHQNodeDataSimple`（比 HTML 分页稳）。 */
async function fetchJsonConstituents(
  port: EgressPort,
  index: string,
): Promise<SinaConstituentRow[] | undefined> {
  const params = new URLSearchParams({
    page: '1',
    num: '5000',
    sort: 'symbol',
    asc: '1',
    node: `zhishu_${index}`,
    _s_r_a: 'setlen',
  });
  let response: Awaited<ReturnType<EgressPort['fetchJson']>>;
  try {
    response = await port.fetchJson(
      `https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeDataSimple?${params.toString()}`,
      { headers: { 'user-agent': USER_AGENT, referer: SINA_REFERER } },
    );
  } catch {
    return undefined;
  }
  if (response.status < 200 || response.status >= 300 || !Array.isArray(response.body)) {
    return undefined;
  }
  const rows: SinaConstituentRow[] = [];
  const seen = new Set<string>();
  for (const raw of response.body) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;
    const row = raw as Record<string, unknown>;
    const code = typeof row['code'] === 'string' ? row['code'].trim() : '';
    const name = typeof row['name'] === 'string' ? row['name'].trim() : '';
    const symbol = typeof row['symbol'] === 'string' ? row['symbol'].toLowerCase() : '';
    if (!/^\d{6}$/.test(code) || name === '' || seen.has(code)) continue;
    seen.add(code);
    rows.push({
      code,
      name,
      ...(symbol.startsWith('sh') ? { market: 1 } : symbol.startsWith('sz') ? { market: 0 } : {}),
    });
  }
  return rows;
}

/** 一页的成分 URL。 */
function componentUrl(index: string, page: number): string {
  return `${SINA_COMPONENT_URL}?page=${page}&indexid=${index}`;
}

/** 取一页的 GBK 字节。 */
async function fetchComponentPage(
  port: EgressPort,
  index: string,
  page: number,
): Promise<string> {
  let response: Awaited<ReturnType<EgressPort['fetchJson']>>;
  try {
    response = await port.fetchJson(componentUrl(index, page), {
      binary: true,
      headers: { 'user-agent': USER_AGENT, referer: SINA_REFERER },
    });
  } catch (error) {
    throw new DatasetError(
      'upstream-error',
      `新浪成分页请求失败：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (response.status === 404 || response.status === 410) {
    throw new DatasetError('not-covered', '新浪没有这个指数的成分页。');
  }
  if (response.status === 429) {
    throw new DatasetError('rate-limited', '新浪成分页被限速（HTTP 429）。');
  }
  if (response.status < 200 || response.status >= 300) {
    throw new DatasetError('upstream-error', `新浪成分页返回 HTTP ${response.status}。`);
  }
  if (!(response.bytes instanceof Uint8Array) || response.bytes.byteLength === 0) {
    throw new DatasetError('upstream-error', '新浪成分页没有返回字节。');
  }
  return decodeGbk(response.bytes);
}

/** 并发跑一组任务，结果按输入顺序返回；任一失败即抛。 */
async function mapLimited<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const output = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const at = next++;
      output[at] = await run(items[at]!);
    }
  });
  await Promise.all(workers);
  return output;
}

/** 造 `sina:index-constituents`。 */
function indexConstituents(): DatasetProvider {
  return {
    id: SINA_INDEX_CONSTITUENTS_DATASET,
    title: { zh: '指数成分（新浪回退）', en: 'Index constituents (Sina fallback)' },
    description: {
      zh: '新浪 GBK 成分页；最多 12 页，大指数返回 not-covered',
      en: 'Sina GBK constituent pages; max 12 pages, large indices are not-covered',
    },
    minIntervalMs: 60_000,
    cacheTtlMs: 600_000,
    classifyError: classifyDatasetError,
    params: { index: { type: 'string', description: '6 位指数代码，如 000300' } },
    async read(ctx) {
      const raw = ctx.params['index'];
      const index = typeof raw === 'string' ? raw.trim() : '';
      if (!/^\d{6}$/.test(index)) {
        throw new DatasetError('bad-args', 'index 必须是 6 位指数代码。');
      }
      // 先用 JSON 接口：它一次给全量（上证 2221 行），且没有 12 页上限。
      const jsonRows = await fetchJsonConstituents(ctx.port, index);
      if (jsonRows !== undefined && jsonRows.length > 0) {
        return { index, rows: jsonRows } satisfies SinaIndexConstituentsPayload;
      }
      const first = parseComponentPage(await fetchComponentPage(ctx.port, index, 1));
      if (first.pages === undefined && first.rows.length === 0) {
        throw new DatasetError('not-covered', '新浪没有这个指数的成分页。');
      }
      const pages = first.pages ?? 1;
      if (pages > MAX_COMPONENT_PAGES) {
        throw new DatasetError(
          'not-covered',
          `新浪成分页共 ${pages} 页，超过 ${MAX_COMPONENT_PAGES} 页上限；这个指数不由此来源覆盖。`,
        );
      }
      const rest = pages <= 1
        ? []
        : await mapLimited(
          Array.from({ length: pages - 1 }, (_, at) => at + 2),
          COMPONENT_CONCURRENCY,
          (page) => fetchComponentPage(ctx.port, index, page),
        );
      const rows = [...first.rows];
      for (const html of rest) rows.push(...parseComponentPage(html).rows);
      // 跨页去重（新浪有重复行会挤掉别的成分）。
      const seen = new Set<string>();
      const unique: SinaConstituentRow[] = [];
      for (const row of rows) {
        if (seen.has(row.code)) continue;
        seen.add(row.code);
        unique.push(row);
      }
      return { index, rows: unique } satisfies SinaIndexConstituentsPayload;
    },
  };
}


/** 期权标的 → 新浪 cate。 */
const OPTION_CATES: Readonly<Record<string, string>> = {
  '510050': '50ETF',
  '510300': '300ETF',
  '588000': '科创50ETF',
  '510500': '500ETF',
};

/** 解码新浪 GBK 文本（与成分页同一套）。 */
export function gbkText(bytes: Uint8Array): string {
  return new TextDecoder('gbk').decode(bytes);
}

/** 取一个 GBK 文本端点；非 2xx 分类。 */
async function fetchSinaText(port: EgressPort, url: string, what: string): Promise<string> {
  let response: Awaited<ReturnType<EgressPort['fetchJson']>>;
  try {
    response = await port.fetchJson(url, {
      binary: true,
      headers: { 'user-agent': USER_AGENT, referer: 'https://stock.finance.sina.com.cn/' },
    });
  } catch (error) {
    throw new DatasetError('upstream-error', `${what}请求失败：${error instanceof Error ? error.message : String(error)}`);
  }
  if (response.status === 429) throw new DatasetError('rate-limited', `${what}被限速（HTTP 429）。`);
  if (response.status < 200 || response.status >= 300) {
    throw new DatasetError('upstream-error', `${what}返回 HTTP ${response.status}。`);
  }
  if (!(response.bytes instanceof Uint8Array) || response.bytes.byteLength === 0) {
    throw new DatasetError('upstream-error', `${what}没有返回字节。`);
  }
  return gbkText(response.bytes);
}

/** 解析 `var hq_str_...="a,b,c";` 的字段。 */
function assignmentFields(text: string): string[] {
  const inside = /="([^"]*)"/.exec(text)?.[1];
  return inside === undefined || inside === '' ? [] : inside.split(',');
}

/**
 * 一份响应里的多个 `var hq_str_KEY="…";`（`KEY` 是 `CON_OP_10011426` 这种全名）。
 *
 * 新浪允许一次请求里逗号分隔多个代码，所以整条期权链只要两次请求：一次报价、
 * 一次希腊字母。按单条 `assignmentFields` 逐个取会退化成每合约一次请求。
 * @param text - GBK 解码后的响应文本。
 * @returns KEY → 字段数组。
 */
export function assignmentMap(text: string): Map<string, readonly string[]> {
  const map = new Map<string, readonly string[]>();
  for (const match of text.matchAll(/var\s+hq_str_([A-Za-z0-9_]+)\s*=\s*"([^"]*)";?/g)) {
    const key = match[1];
    const body = match[2];
    if (key === undefined || body === undefined) continue;
    map.set(key, body === '' ? [] : body.split(','));
  }
  return map;
}

/** 期权希腊字母（`CON_SO_`）；上游缺的格子不补 0。 */
export interface OptionGreeks {
  readonly delta?: number;
  readonly gamma?: number;
  readonly theta?: number;
  readonly vega?: number;
  /** 隐含波动率（百分数，`10.67` 即 10.67%）。 */
  readonly ivPct?: number;
}

/**
 * 解析 `CON_SO_` 的希腊字母。
 *
 * 列序：`0` 名称、`1`–`3` 恒为空串、`4` 成交量、`5` Delta、`6` Gamma、`7` Theta、
 * `8` Vega、`9` 隐含波动率（小数）、`12` 交易代码、`13` 行权价。
 * 四个希腊字母与 IV 视为一组：任一格认不出就整组不返回，避免把半份数据画成曲线。
 * @param fields - `,` 分隔字段。
 * @returns 希腊字母；形状不足时 `{}`。
 */
export function greeksOf(fields: readonly string[]): OptionGreeks {
  if (fields.length < 14) return {};
  const numberAt = (at: number): number | undefined => {
    const parsed = Number(fields[at]);
    return Number.isFinite(parsed) ? parsed : undefined;
  };
  const delta = numberAt(5);
  const gamma = numberAt(6);
  const theta = numberAt(7);
  const vega = numberAt(8);
  const iv = numberAt(9);
  if (delta === undefined || gamma === undefined || theta === undefined
    || vega === undefined || iv === undefined) return {};
  // 0.1346 * 100 = 13.459999999999999：IV 给两位小数就够了
  return { delta, gamma, theta, vega, ivPct: Math.round(iv * 10_000) / 100 };
}

/** 解析期权 T 报价。 */
function optionOf(code: string, type: 'call' | 'put', fields: readonly string[]): Omit<OptionContract, 'month'> | undefined {
  if (fields.length < 43) return undefined;
  const numberAt = (at: number): number | undefined => {
    const parsed = Number(fields[at]);
    return Number.isFinite(parsed) ? parsed : undefined;
  };
  const strike = numberAt(7);
  const name = fields[37]?.trim();
  if (strike === undefined || name === undefined || name === '') return undefined;
  return {
    code: code.replace(/^CON_OP_/, ''),
    name,
    type,
    strike,
    ...(numberAt(2) === undefined ? {} : { last: numberAt(2) }),
    ...(numberAt(6) === undefined ? {} : { changePct: numberAt(6) }),
    ...(numberAt(5) === undefined ? {} : { openInterest: numberAt(5) }),
    ...(numberAt(41) === undefined ? {} : { volume: numberAt(41) }),
  };
}

/** 每侧缺省取几档行权价。 */
export const OPTION_STRIKES_DEFAULT = 5;

/** 每侧最多取几档（再宽就不是 T 型报价了，而且表格读不完）。 */
export const OPTION_STRIKES_MAX = 10;

/** 期权清单值里的合约代码（`CON_OP_10011426`）；其余元素（空串）丢掉。 */
function contractCodesOf(fields: readonly string[] | undefined): string[] {
  return (fields ?? []).filter((one) => /^CON_OP_\d+$/.test(one));
}

/**
 * 每侧取 `count` 个合约，按行权价离清单中位数最近取。
 *
 * 新浪的合约清单按行权价升序、从深度实值开始，直接取前 N 个会全落在实值一侧
 * （Delta≈1），T 型报价里看不到平值附近那几档。
 * @param rows - 全部可解析合约。
 * @param count - 每侧档数。
 * @returns 认购在前、认沽在后，各自行权价升序。
 */
export function centeredContracts(rows: readonly OptionContract[], count: number): OptionContract[] {
  const out: OptionContract[] = [];
  for (const type of ['call', 'put'] as const) {
    const side = rows.filter((one) => one.type === type).sort((left, right) => left.strike - right.strike);
    if (side.length === 0) continue;
    const middle = side[Math.floor((side.length - 1) / 2)]!.strike;
    const picked = [...side]
      .sort((left, right) => Math.abs(left.strike - middle) - Math.abs(right.strike - middle)
        || left.strike - right.strike)
      .slice(0, count);
    picked.sort((left, right) => left.strike - right.strike);
    out.push(...picked);
  }
  return out;
}

/** 一个合约的希腊字母；行权价对不上（列序变了/拿错合约）时整组不返回。 */
function greeksOfFor(map: Map<string, readonly string[]>, contract: OptionContract): OptionGreeks {
  const fields = map.get(`CON_SO_${contract.code}`);
  if (fields === undefined) return {};
  const strike = Number(fields[13]);
  if (!Number.isFinite(strike) || Math.abs(strike - contract.strike) > 1e-6) return {};
  return greeksOf(fields);
}

/** 期权月份：清单里的 `YYYY-MM` 与新浪合约代码里的 `YYMM`。 */
export interface OptionMonth {
  readonly label: string;
  readonly yymm: string;
}

/**
 * 上游月份 → `YYYY-MM` + `YYMM`；认不出时 undefined。
 *
 * 清单里偶尔混着非月份元素（表头 / 空串），按「认不出就跳过」处理，不让一行脏数据
 * 把整条链打成 `upstream-error`。
 * @param value - 清单里的一个元素。
 * @returns 月份；认不出时 undefined。
 */
export function optionMonthOf(value: unknown): OptionMonth | undefined {
  if (typeof value !== 'string') return undefined;
  const match = /^(\d{4})-(\d{2})$/u.exec(value.trim());
  if (match === null) return undefined;
  const month = Number(match[2]);
  if (month < 1 || month > 12) return undefined;
  return { label: `${match[1]}-${match[2]}`, yymm: `${match[1]!.slice(2)}${match[2]}` };
}

/**
 * 取一个月份的整条链（合约清单 → 报价 → 希腊字母），每侧按中位行权价取 `count` 档。
 *
 * 三个请求是该端点的最小代价：清单一次、整条链报价一次（新浪支持逗号分隔多代码）、
 * 希腊字母一次。
 * @param ctx - 读取上下文（只用出站面）。
 * @param underlying - ETF 代码（`510050`）。
 * @param month - 月份。
 * @param count - 每侧档数。
 * @returns 该月份的合约行；空表表示上游没有这个月的合约。
 */
async function chainOfMonth(
  ctx: DatasetReadContext,
  underlying: string,
  month: OptionMonth,
  count: number,
): Promise<OptionContract[]> {
  const listText = await fetchSinaText(
    ctx.port,
    `https://hq.sinajs.cn/list=OP_UP_${underlying}${month.yymm},OP_DOWN_${underlying}${month.yymm}`,
    '新浪期权合约清单',
  );
  const lists = assignmentMap(listText);
  const callCodes = contractCodesOf(lists.get(`OP_UP_${underlying}${month.yymm}`));
  const putCodes = contractCodesOf(lists.get(`OP_DOWN_${underlying}${month.yymm}`));
  if (callCodes.length === 0 || putCodes.length === 0) return [];

  const wanted = [
    ...callCodes.map((code) => ({ code, type: 'call' as const })),
    ...putCodes.map((code) => ({ code, type: 'put' as const })),
  ];
  const quoteText = await fetchSinaText(
    ctx.port,
    `https://hq.sinajs.cn/list=${wanted.map((one) => one.code).join(',')}`,
    '新浪期权报价',
  );
  const quotes = assignmentMap(quoteText);
  const all: OptionContract[] = [];
  for (const one of wanted) {
    const built = optionOf(one.code, one.type, quotes.get(one.code) ?? []);
    if (built !== undefined) all.push({ ...built, month: month.label });
  }
  if (all.length === 0) return [];

  const window = centeredContracts(all, count);
  const greeksText = await fetchSinaText(
    ctx.port,
    `https://hq.sinajs.cn/list=${window.map((one) => `CON_SO_${one.code}`).join(',')}`,
    '新浪期权希腊字母',
  );
  const greeks = assignmentMap(greeksText);
  return window.map((one) => ({ ...one, ...greeksOfFor(greeks, one) }));
}

/** 造 `sina:option-chain`（近月、每侧按中位行权价取 `count` 档）。 */
function optionChain(): DatasetProvider {
  return {
    id: SINA_OPTION_CHAIN_DATASET,
    title: { zh: 'ETF 期权链', en: 'ETF option chain' },
    description: {
      zh: '新浪近月 T 型报价 + 希腊字母/隐含波动率（50/300/500/科创50ETF）',
      en: 'Sina near-month quotes with greeks and implied volatility',
    },
    minIntervalMs: 60_000,
    cacheTtlMs: 300_000,
    classifyError: classifyDatasetError,
    params: {
      underlying: { type: 'string', description: '510050 / 510300 / 588000 / 510500' },
      month: { type: 'string', description: `YYYY-MM，或 all 取前 ${OPTION_MONTHS_ALL_MAX} 个月；缺省近月` },
      count: { type: 'number', description: `每侧档数 1–${OPTION_STRIKES_MAX}，缺省 ${OPTION_STRIKES_DEFAULT}` },
    },
    async read(ctx) {
      const raw = ctx.params['underlying'];
      const underlying = typeof raw === 'string' ? raw.trim() : '';
      const cate = OPTION_CATES[underlying];
      if (cate === undefined) {
        throw new DatasetError('bad-args', 'underlying 必须是 510050/510300/588000/510500。');
      }
      const rawCount = ctx.params['count'];
      const count = rawCount === undefined
        ? OPTION_STRIKES_DEFAULT
        : typeof rawCount === 'number' && Number.isInteger(rawCount)
          && rawCount >= 1 && rawCount <= OPTION_STRIKES_MAX
          ? rawCount
          : undefined;
      if (count === undefined) {
        throw new DatasetError('bad-args', `count 必须是 1–${OPTION_STRIKES_MAX} 的整数。`);
      }
      const monthsUrl = 'https://stock.finance.sina.com.cn/futures/api/openapi.php/'
        + `StockOptionService.getStockName?exchange=null&cate=${encodeURIComponent(cate)}`;
      const monthsBody = await (async () => {
        try {
          const response = await ctx.port.fetchJson(monthsUrl, {
            headers: { 'user-agent': USER_AGENT, referer: 'https://stock.finance.sina.com.cn/' },
          });
          if (response.status < 200 || response.status >= 300) {
            throw new DatasetError('upstream-error', `新浪期权月份返回 HTTP ${response.status}。`);
          }
          return response.body;
        } catch (error) {
          if (error instanceof DatasetError) throw error;
          throw new DatasetError('upstream-error', `新浪期权月份请求失败：${error instanceof Error ? error.message : String(error)}`);
        }
      })();
      const rawMonths = (monthsBody as { result?: { data?: { contractMonth?: unknown } } } | undefined)
        ?.result?.data?.contractMonth;
      const available: OptionMonth[] = [];
      for (const one of Array.isArray(rawMonths) ? rawMonths : []) {
        const parsed = optionMonthOf(one);
        if (parsed !== undefined) available.push(parsed);
      }
      if (available.length === 0) {
        throw new DatasetError('not-covered', '新浪没有返回这个 ETF 的期权月份。');
      }

      const rawMonth = ctx.params['month'];
      let wanted: readonly OptionMonth[];
      if (rawMonth === undefined) {
        wanted = [available[0]!];
      } else if (rawMonth === 'all') {
        // 每多一个月是 3 次上游请求，所以 `all` 有上限；更远的月份点名要。
        wanted = available.slice(0, OPTION_MONTHS_ALL_MAX);
      } else {
        const asked = typeof rawMonth === 'string' ? optionMonthOf(rawMonth) : undefined;
        if (asked === undefined) {
          throw new DatasetError('bad-args', 'month 必须是 YYYY-MM 或 all。');
        }
        const found = available.find((one) => one.label === asked.label);
        if (found === undefined) {
          throw new DatasetError(
            'not-covered',
            `新浪没有 ${underlying} ${asked.label} 的期权；可选 ${available.map((one) => one.label).join(' / ')}。`,
          );
        }
        wanted = [found];
      }

      const rows: OptionContract[] = [];
      for (const one of wanted) {
        rows.push(...await chainOfMonth(ctx, underlying, one, count));
      }
      if (rows.length === 0) {
        throw new DatasetError('upstream-error', '新浪期权报价没有一行能解析，接口可能已变。');
      }
      return {
        underlying,
        month: wanted[0]!.label,
        months: wanted.map((one) => one.label),
        rows,
      } satisfies OptionChainPayload;
    },
  };
}

/**
 * 组装一行快照。
 *
 * 涨跌额/涨跌幅优先用上游字段（同一份响应里上游自己的口径），缺了才按
 * price - previousClose 推。
 * @param id - 载荷里的稳定 id。
 * @param price - 最新价。
 * @param previousClose - 昨收。
 * @param extra - 开高低、涨跌与行情时间；缺省落成 `null` 或不出现。
 * @returns 一行行情。
 */
function quoteOf(
  id: string,
  price: number,
  previousClose: number,
  extra: {
    readonly open?: number | undefined;
    readonly high?: number | undefined;
    readonly low?: number | undefined;
    readonly change?: number | undefined;
    readonly changePct?: number | undefined;
    readonly marketTime?: string | undefined;
  },
): SinaQuote {
  const change = rounded(extra.change ?? price - previousClose);
  const changePct = rounded(extra.changePct ?? change / previousClose * 100);
  return {
    id,
    price,
    previousClose,
    open: extra.open ?? null,
    high: extra.high ?? null,
    low: extra.low ?? null,
    change,
    changePct,
    ...(extra.marketTime === undefined ? {} : { marketTime: extra.marketTime }),
  };
}

/** 港股（`rt_hk*`）：字段 0 英文名、1 中文名。 */
function hkQuote(id: string, fields: readonly string[]): SinaQuote | undefined {
  const price = positiveOf(fields[6]);
  const previousClose = positiveOf(fields[3]);
  if (price === undefined || previousClose === undefined) return undefined;
  return quoteOf(id, price, previousClose, {
    open: positiveOf(fields[2]),
    high: positiveOf(fields[4]),
    low: positiveOf(fields[5]),
    change: numberOf(fields[7]),
    changePct: numberOf(fields[8]),
    marketTime: marketTimeOf(fields[17], fields[18]),
  });
}

/** 美股（`gb_*`）：行情时间已经是 `YYYY-MM-DD HH:MM:SS`。 */
function usQuote(id: string, fields: readonly string[]): SinaQuote | undefined {
  const price = positiveOf(fields[1]);
  // 昨收在美东时间文本（`Nov 20 11:42AM EST`，第 25 列）之后；第 25 列不是数字。
  const previousClose = positiveOf(fields[26]);
  if (price === undefined || previousClose === undefined) return undefined;
  const marketTime = fields[3]?.trim();
  return quoteOf(id, price, previousClose, {
    open: positiveOf(fields[5]),
    high: positiveOf(fields[6]),
    low: positiveOf(fields[7]),
    change: numberOf(fields[4]),
    changePct: numberOf(fields[2]),
    marketTime: marketTime === '' ? undefined : marketTime,
  });
}

/** 外盘（`hf_*`）：价格在第 0 列，昨收在第 7 列。 */
function hfQuote(id: string, fields: readonly string[]): SinaQuote | undefined {
  const price = positiveOf(fields[0]);
  const previousClose = positiveOf(fields[7]);
  if (price === undefined || previousClose === undefined) return undefined;
  return quoteOf(id, price, previousClose, {
    open: positiveOf(fields[8]),
    high: positiveOf(fields[4]),
    low: positiveOf(fields[5]),
    marketTime: marketTimeOf(fields[12], fields[6]),
  });
}

/** 国内商品（`nf_*`）。 */
function nfQuote(id: string, fields: readonly string[]): SinaQuote | undefined {
  /*
   * 中金所 nf_ 的列序与商品不同（字段 0 就是最新价），本包暂不接股指期货；
   * 按「字段 0 是纯数字」把它们挡在外面，而不是把价格读成名字。
   */
  if (numberOf(fields[0]) !== undefined) return undefined;
  const price = positiveOf(fields[8]);
  const previousClose = positiveOf(fields[10]);
  if (price === undefined || previousClose === undefined) return undefined;
  return quoteOf(id, price, previousClose, {
    open: positiveOf(fields[2]),
    high: positiveOf(fields[3]),
    low: positiveOf(fields[4]),
    marketTime: marketTimeOf(fields[17], undefined),
  });
}

/** 沪深个股 / 场内基金（`sh*` / `sz*`）：与上证指数同列序，日期时间在第 30/31 列。 */
function cnStockQuote(id: string, fields: readonly string[]): SinaQuote | undefined {
  const price = positiveOf(fields[3]);
  const previousClose = positiveOf(fields[2]);
  if (price === undefined || previousClose === undefined) return undefined;
  return quoteOf(id, price, previousClose, {
    open: positiveOf(fields[1]),
    high: positiveOf(fields[4]),
    low: positiveOf(fields[5]),
    marketTime: marketTimeOf(fields[30], fields[31]),
  });
}

/** 指数（`int_*` 与 `b_*`）：名字之后的四列就是 价格 / 涨跌 / 涨跌幅。 */
function simpleIndexQuote(id: string, fields: readonly string[]): SinaQuote | undefined {
  const price = positiveOf(fields[1]);
  const change = numberOf(fields[2]);
  const changePct = numberOf(fields[3]);
  if (price === undefined || change === undefined || changePct === undefined) return undefined;
  const previousClose = rounded(price - change);
  if (previousClose <= 0) return undefined;
  return quoteOf(id, price, previousClose, { change, changePct });
}

/**
 * 中金所股指期货（`nf_*`，字段 0 是数字）。
 *
 * 与商品期货的列序完全不同：open=0, high=1, low=2, price=3, 成交量=4, 持仓=6,
 * 结算=7, 昨收=14, 日期=36, 时间=37。Change 用「最新 - 昨收」算：昨结算（第 48 列）
 * 与昨收不是一回事，拿错会把涨跌画成结算价差。
 */
function nfIndexQuote(id: string, fields: readonly string[]): SinaQuote | undefined {
  const price = positiveOf(fields[3]);
  const previousClose = positiveOf(fields[14]);
  if (price === undefined || previousClose === undefined) return undefined;
  return quoteOf(id, price, previousClose, {
    open: positiveOf(fields[0]),
    high: positiveOf(fields[1]),
    low: positiveOf(fields[2]),
    marketTime: marketTimeOf(fields[36], fields[37]),
  });
}

/**
 * 解析一行快照。
 *
 * 列序按 symbol 前缀分派，不按「第几列是收盘」猜（2026-11-21 抓取核实）：
 *  · 港股 `rt_hk*`：open=2, prevClose=3, high=4, low=5, price=6, change=7, changePct=8,
 *    date=17, time=18；
 *  · 美股 `gb_*`：price=1, changePct=2, marketTime=3, change=4, open=5, high=6, low=7,
 *    prevClose=26；
 *  · 外盘 `hf_*`：price=0, high=4, low=5, time=6, prevClose=7, open=8, date=12；
 *  · 国内商品 `nf_*`（字段 0 是名字）：open=2, high=3, low=4, price=8, prevClose=10, date=17；
 *  · 中金所股指 `nf_*`（字段 0 是数字）：open=0, high=1, low=2, price=3, prevClose=14, date=36, time=37；
 *  · 指数 `int_*` / `b_*`：price=1, change=2, changePct=3。
 * @param id - 载荷里的稳定 id。
 * @param symbol - 上游代码（`parseAssignments` 的 key），前缀决定格式。
 * @param fields - 逗号分隔字段。
 * @returns 行情；关键字段缺失/非数时 undefined（由调用方记为 unavailable）。
 */
export function parseSinaQuote(
  id: string,
  symbol: string,
  fields: readonly string[],
): SinaQuote | undefined {
  if (symbol.startsWith('rt_hk')) return hkQuote(id, fields);
  if (symbol.startsWith('gb_')) return usQuote(id, fields);
  if (symbol.startsWith('hf_')) return hfQuote(id, fields);
  if (symbol.startsWith('nf_')) {
    return numberOf(fields[0]) === undefined ? nfQuote(id, fields) : nfIndexQuote(id, fields);
  }
  if (symbol.startsWith('int_') || symbol.startsWith('b_')) return simpleIndexQuote(id, fields);
  if (symbol.startsWith('sh') || symbol.startsWith('sz')) return cnStockQuote(id, fields);
  return undefined;
}

/**
 * 解析整份快照。
 *
 * 与 `parseGlobalPayload` 同义：一个 id 解析失败只记进 `unavailable`，不拖垮其余行；
 * **全部**失败才当上游结构变了（抛 `upstream-error`）。
 * @param body - 上游响应体。
 * @param assets - id ↔ 上游代码表（测试可换）。
 * @returns 行情 + 不可用 id。
 * @throws DatasetError 响应不是文本、没有可识别行、或所有 id 都解析失败。
 */
export function parseQuotesPayload(
  body: unknown,
  assets: readonly SinaQuoteAsset[],
): SinaQuotesPayload {
  if (typeof body !== 'string') {
    throw new DatasetError('upstream-error', '新浪行情响应不是文本。');
  }
  const rows = parseAssignments(body);
  if (rows.size === 0) {
    throw new DatasetError('upstream-error', '新浪行情响应里没有 hq_str 行。');
  }
  const quotes: SinaQuote[] = [];
  const unavailable: string[] = [];
  for (const asset of assets) {
    const fields = rows.get(asset.symbol);
    const quote = fields === undefined
      ? undefined
      : parseSinaQuote(asset.id, asset.symbol, fields);
    if (quote === undefined) {
      unavailable.push(asset.id);
    } else {
      quotes.push(quote);
    }
  }
  if (quotes.length === 0) {
    throw new DatasetError('upstream-error', '新浪行情没有一行能解析，接口可能已变。');
  }
  return { quotes, unavailable };
}

/** 快照的出站 URL；一次请求拿全部代码。 */
export function sinaQuotesUrl(assets: readonly SinaQuoteAsset[]): string {
  return `${SINA_QUOTES_URL}${assets.map((one) => one.symbol).join(',')}`;
}

/**
 * 一次带 Referer/UA 的 GET。
 *
 * 上游对行情端点要 Referer，缺了会回空/风控；列表端点同一套。
 * @param ctx - 读取上下文。
 * @param url - 出站 URL。
 * @param what - 错误文案里的名字。
 * @param options - 出站注入（测试）。
 * @returns 响应体。
 * @throws DatasetError 网络失败或非 2xx。
 */
async function readSinaBody(
  ctx: DatasetReadContext,
  url: string,
  what: string,
  options: DatasetOptions,
): Promise<unknown> {
  const init = {
    headers: {
      referer: SINA_REFERER,
      'user-agent': USER_AGENT,
    },
  };
  let response: { readonly status: number; readonly body: unknown };
  try {
    response = options.fetch === undefined
      ? await ctx.port.fetchJson(url, init)
      : await options.fetch(url, init);
  } catch (error) {
    throw new DatasetError(
      'upstream-error',
      `新浪${what}请求失败：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (response.status < 200 || response.status >= 300) {
    throw new DatasetError('upstream-error', `新浪${what}返回 HTTP ${response.status}。`);
  }
  return response.body;
}

/**
 * 造一个「一次读多个上游代码」的快照 dataset（港股/美股/期货/黄金共用）。
 * @param id - dataset id。
 * @param title - 双语标题；中文也用作错误文案里的名字。
 * @param description - 双语描述。
 * @param assets - id ↔ 上游代码表。
 * @param options - 出站注入（测试）。
 * @returns 一个 dataset。
 */
function quoteDataset(
  id: string,
  title: { readonly zh: string; readonly en: string },
  description: { readonly zh: string; readonly en: string },
  assets: readonly SinaQuoteAsset[],
  options: DatasetOptions,
): DatasetProvider {
  return {
    id,
    title,
    description,
    minIntervalMs: QUOTE_MIN_INTERVAL_MS,
    cacheTtlMs: QUOTE_CACHE_TTL_MS,
    maxBytes: SNAPSHOT_MAX_BYTES,
    classifyError: classifyDatasetError,
    async read(ctx: DatasetReadContext): Promise<SinaQuotesPayload> {
      paramsOf(ctx.params, id);
      const body = await readSinaBody(ctx, sinaQuotesUrl(assets), title.zh, options);
      return parseQuotesPayload(body, assets);
    },
  };
}

/** 造 `sina:hk`。 */
function hkQuotes(options: DatasetOptions): DatasetProvider {
  return quoteDataset(
    SINA_HK_DATASET,
    { zh: '港股行情', en: 'Hong Kong quotes' },
    {
      zh: '恒生指数 / 国企指数 / 恒生科技 / 腾讯 / 阿里 / 美团 / 小米 / 建行 / 中国平安 / 港交所（新浪财经）',
      en: 'Hang Seng, HSCEI, Hang Seng Tech, Tencent, Alibaba, Meituan, Xiaomi, CCB, Ping An and HKEX (Sina Finance)',
    },
    SINA_HK_ASSETS,
    options,
  );
}

/** 造 `sina:us`。 */
function usQuotes(options: DatasetOptions): DatasetProvider {
  return quoteDataset(
    SINA_US_DATASET,
    { zh: '美股行情', en: 'US quotes' },
    {
      zh: '道指 / 纳指 / 标普 500 / 苹果 / 微软 / 英伟达 / 特斯拉 / 亚马逊 / 谷歌 / Meta（新浪财经）',
      en: 'Dow, Nasdaq, S&P 500, Apple, Microsoft, Nvidia, Tesla, Amazon, Google and Meta (Sina Finance)',
    },
    SINA_US_ASSETS,
    options,
  );
}

/** 造 `sina:world-indices`。 */
function worldIndicesQuotes(options: DatasetOptions): DatasetProvider {
  return quoteDataset(
    SINA_WORLD_INDICES_DATASET,
    { zh: '全球指数', en: 'World indices' },
    {
      zh: '恒生 / 国企 / 日经 / 富时 / DAX / CAC / 道指 / 纳指 / 标普 500（新浪财经）',
      en: 'Hang Seng, HSCEI, Nikkei, FTSE, DAX, CAC, Dow, Nasdaq and S&P 500 (Sina Finance)',
    },
    SINA_WORLD_INDICES,
    options,
  );
}

/** 造 `sina:futures`。 */
function futuresQuotes(options: DatasetOptions): DatasetProvider {
  return quoteDataset(
    SINA_FUTURES_DATASET,
    { zh: '期货行情', en: 'Futures quotes' },
    {
      zh: '股指期货（A50 / 恒生 / 迷你道指 / 日经 / 沪深300 / 中证500 / 上证50 / 中证1000）+ 国内商品（金/银/铜/螺纹/铁矿/原油/橡胶/豆粕）+ 外盘（黄金/白银/原油/布伦特）（新浪财经）',
      en: 'Index futures (A50, Hang Seng, mini Dow, Nikkei, CSI 300/500/50/1000), Chinese commodity futures and overseas contracts (Sina Finance)',
    },
    SINA_FUTURES_ASSETS,
    options,
  );
}

/** 造 `sina:metals`。 */
function metalsQuotes(options: DatasetOptions): DatasetProvider {
  return quoteDataset(
    SINA_METALS_DATASET,
    { zh: '黄金白银', en: 'Gold and silver' },
    {
      zh: '伦敦金 / 伦敦银 / 纽约金 / 纽约银 / 沪金 / 沪银（新浪财经）',
      en: 'London spot gold and silver, New York gold and silver, Shanghai gold and silver (Sina Finance)',
    },
    SINA_METALS_ASSETS,
    options,
  );
}

/**
 * 校验可转债的 `limit`。
 *
 * 越界是拒绝而不是夹取：夹取会让调用方以为自己拿到了请求的条数。
 * @param params - 调用方参数（已过 `canonicalParams`）。
 * @returns 1–100 之间的条数；缺省 20。
 * @throws DatasetError `bad-args`（未知参数、非整数、越界）。
 */
function listLimitOf(params: DatasetReadContext['params'], datasetId: string): number {
  for (const key of Object.keys(params)) {
    if (key !== 'limit' && key !== 'sort') {
      throw new DatasetError('bad-args', `${datasetId} 只接受 limit / sort 参数（收到 ${key}）。`);
    }
  }
  const raw = params['limit'];
  if (raw === undefined) return CONVERTIBLES_DEFAULT_LIMIT;
  if (typeof raw !== 'number' || !Number.isInteger(raw)
    || raw < 1 || raw > CONVERTIBLES_MAX_LIMIT) {
    throw new DatasetError('bad-args', `limit 必须是 1–${CONVERTIBLES_MAX_LIMIT} 的整数。`);
  }
  return raw;
}

export function convertiblesLimitOf(params: DatasetReadContext['params']): number {
  return listLimitOf(params, SINA_CONVERTIBLES_DATASET);
}

export function etfQuotesLimitOf(params: DatasetReadContext['params']): number {
  return listLimitOf(params, SINA_ETF_QUOTES_DATASET);
}

/** 列表接口的排序参数：`sort` 字段 + 升降序。 */
function listSortQuery(sort: ConvertibleSort): [string, string] {
  if (sort === 'amount') return ['amount', '0'];
  return sort === 'gainers' ? ['changepercent', '0'] : ['changepercent', '1'];
}

/** 可转债列表 URL。 */
export function sinaConvertiblesUrl(limit: number, sort: ConvertibleSort = 'amount'): string {
  const [field, asc] = listSortQuery(sort);
  return `${SINA_LIST_URL}?page=1&num=${limit}&sort=${field}&asc=${asc}&node=hskzz_z`;
}

/**
 * A 股涨 / 跌榜的 URL：同一个列表端点，`node=hs_a`（沪深京全部 A 股）。
 * @param limit - 条数。
 * @param asc - `0` 从高到低（涨幅），`1` 从低到高（跌幅）。
 * @returns 上游 URL。
 */
export function sinaAShareMoversUrl(limit: number, asc: 0 | 1): string {
  return `${SINA_LIST_URL}?page=1&num=${limit}&sort=changepercent&asc=${asc}&node=hs_a`;
}

/** 场内 ETF 榜单 URL；与可转债同一个端点，只换 `node`。 */
export function sinaEtfQuotesUrl(limit: number, sort: ConvertibleSort = 'amount'): string {
  const [field, asc] = listSortQuery(sort);
  return `${SINA_LIST_URL}?page=1&num=${limit}&sort=${field}&asc=${asc}&node=etf_hq_fund`;
}

/**
 * 校验可转债的 `sort`。
 * @param params - 调用方参数。
 * @returns 三种口径之一；缺省成交额。
 */
function listSortOf(params: DatasetReadContext['params']): ConvertibleSort {
  const raw = params['sort'];
  if (raw === undefined) return 'amount';
  const found = CONVERTIBLE_SORTS.find((one) => one === raw);
  if (found === undefined) {
    throw new DatasetError('bad-args', `sort 必须是 amount / gainers / losers（收到 ${String(raw)}）。`);
  }
  return found;
}

export function convertiblesSortOf(params: DatasetReadContext['params']): ConvertibleSort {
  return listSortOf(params);
}

export function etfQuotesSortOf(params: DatasetReadContext['params']): ConvertibleSort {
  return listSortOf(params);
}

/** JSON 里的数字；上游两张表类型不一致（`trade` 是字符串、`pricechange` 是数字）。 */
function numberValueOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string') return numberOf(value);
  return undefined;
}

/** JSON 里的正数；价格类字段不可能是 0 或负数。 */
function positiveValueOf(value: unknown): number | undefined {
  const parsed = numberValueOf(value);
  return parsed !== undefined && parsed > 0 ? parsed : undefined;
}

/** 解析列表接口的一行；关键字段缺失时 undefined（整行丢弃）。 */
function listRowOf(raw: Record<string, unknown>): SinaListRow | undefined {
  const code = typeof raw['code'] === 'string' ? raw['code'].trim() : '';
  const name = typeof raw['name'] === 'string' ? raw['name'].trim() : '';
  const price = positiveValueOf(raw['trade']);
  const change = numberValueOf(raw['pricechange']);
  const changePct = numberValueOf(raw['changepercent']);
  if (!/^\d{6}$/.test(code) || name === ''
    || price === undefined || change === undefined || changePct === undefined) {
    return undefined;
  }
  const open = positiveValueOf(raw['open']);
  const high = positiveValueOf(raw['high']);
  const low = positiveValueOf(raw['low']);
  const amount = numberValueOf(raw['amount']);
  const volume = numberValueOf(raw['volume']);
  const ticktime = typeof raw['ticktime'] === 'string' ? raw['ticktime'].trim() : '';
  return {
    code,
    name,
    price: rounded(price),
    change: rounded(change),
    changePct: rounded(changePct),
    ...(open === undefined ? {} : { open: rounded(open) }),
    ...(high === undefined ? {} : { high: rounded(high) }),
    ...(low === undefined ? {} : { low: rounded(low) }),
    ...(amount === undefined ? {} : { amount }),
    ...(volume === undefined ? {} : { volume }),
    ...(ticktime === '' ? {} : { marketTime: ticktime }),
  };
}

/**
 * 解析可转债列表。
 *
 * 上游偶尔把整表的数值给成 `null` / `-`；那几行丢掉，全部丢光才是结构变了。
 * @param body - 上游响应体（JSON 数组）。
 * @returns 可转债行，顺序即上游的成交额序。
 * @throws DatasetError 不是数组，或没有一行能解析。
 */
export function parseConvertiblesPayload(body: unknown): SinaConvertiblesPayload {
  if (!Array.isArray(body)) {
    throw new DatasetError('upstream-error', '新浪可转债响应不是 JSON 数组。');
  }
  const rows: SinaConvertibleRow[] = [];
  for (const raw of body) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;
    const row = listRowOf(raw as Record<string, unknown>);
    if (row !== undefined) rows.push(row);
  }
  if (rows.length === 0) {
    throw new DatasetError('upstream-error', '新浪可转债没有一行能解析，接口可能已变。');
  }
  return { rows };
}

/**
 * 解析场内 ETF 榜单。与可转债共用一个列表端点与一套行解析，全部丢光才是结构变了。
 * @param body - 上游响应体（JSON 数组）。
 * @returns ETF 行，顺序即上游的排序序。
 * @throws DatasetError 不是数组，或没有一行能解析。
 */
export function parseEtfQuotesPayload(body: unknown): SinaEtfQuotesPayload {
  if (!Array.isArray(body)) {
    throw new DatasetError('upstream-error', '新浪 ETF 榜单响应不是 JSON 数组。');
  }
  const rows: SinaListRow[] = [];
  for (const raw of body) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;
    const row = listRowOf(raw as Record<string, unknown>);
    if (row !== undefined) rows.push(row);
  }
  if (rows.length === 0) {
    throw new DatasetError('upstream-error', '新浪 ETF 榜单没有一行能解析，接口可能已变。');
  }
  return { rows };
}

/** 造 `sina:convertibles`。 */
function convertibles(options: DatasetOptions): DatasetProvider {
  return {
    id: SINA_CONVERTIBLES_DATASET,
    title: { zh: '可转债', en: 'Convertible bonds' },
    description: {
      zh: '按成交额排序的可转债列表（新浪财经）',
      en: 'Convertible bonds ranked by turnover (Sina Finance)',
    },
    minIntervalMs: LIST_MIN_INTERVAL_MS,
    cacheTtlMs: LIST_CACHE_TTL_MS,
    maxBytes: SNAPSHOT_MAX_BYTES,
    classifyError: classifyDatasetError,
    params: {
      limit: {
        type: 'number',
        description: `1–${CONVERTIBLES_MAX_LIMIT}，缺省 ${CONVERTIBLES_DEFAULT_LIMIT}`,
      },
      sort: { type: 'string', description: 'amount / gainers / losers，缺省 amount' },
    },
    async read(ctx: DatasetReadContext): Promise<SinaConvertiblesPayload> {
      const limit = convertiblesLimitOf(ctx.params);
      const sort = convertiblesSortOf(ctx.params);
      const body = await readSinaBody(
        ctx,
        sinaConvertiblesUrl(limit, sort),
        '可转债',
        options,
      );
      return parseConvertiblesPayload(body);
    },
  };
}

/** 造 `sina:etf-quotes`。 */
function etfQuotes(options: DatasetOptions): DatasetProvider {
  return {
    id: SINA_ETF_QUOTES_DATASET,
    title: { zh: 'ETF 榜单', en: 'ETF ranking' },
    description: {
      zh: '按成交额或涨跌幅排序的场内 ETF（新浪基金列表）',
      en: 'Exchange-traded funds ranked by turnover or change (Sina fund list)',
    },
    minIntervalMs: LIST_MIN_INTERVAL_MS,
    cacheTtlMs: LIST_CACHE_TTL_MS,
    maxBytes: SNAPSHOT_MAX_BYTES,
    classifyError: classifyDatasetError,
    params: {
      limit: {
        type: 'number',
        description: `1–${CONVERTIBLES_MAX_LIMIT}，缺省 ${CONVERTIBLES_DEFAULT_LIMIT}`,
      },
      sort: { type: 'string', description: 'amount / gainers / losers，缺省 amount' },
    },
    async read(ctx: DatasetReadContext): Promise<SinaEtfQuotesPayload> {
      const limit = etfQuotesLimitOf(ctx.params);
      const sort = etfQuotesSortOf(ctx.params);
      const body = await readSinaBody(ctx, sinaEtfQuotesUrl(limit, sort), 'ETF 榜单', options);
      return parseEtfQuotesPayload(body);
    },
  };
}


/** 新浪期货批量报价切面（固定资产集合内按 ticker 匹配）。 */
export function createSinaQuoteFacet(): QuoteFacet {
  return {
    caps: { markets: ['stock'], batch: SINA_FUTURES_ASSETS.length, fields: ['open', 'high', 'low'] },
    async quote(targets, port, options): Promise<QuoteBatch> {
      const requested = new Set(options?.fields ?? []);
      const wanted = new Map<string, { readonly target: QuoteTarget; readonly asset: typeof SINA_FUTURES_ASSETS[number] }>();
      const missing: QuoteTarget[] = [];
      for (const target of targets) {
        const ticker = target.ticker.trim().toLowerCase();
        const asset = SINA_FUTURES_ASSETS.find((one) =>
          one.id.toLowerCase() === ticker || one.symbol.toLowerCase().endsWith(ticker));
        if (asset === undefined) missing.push(target);
        else wanted.set(instrumentRefKey(target), { target, asset });
      }
      if (wanted.size === 0) return { rows: [], asOf: Date.now(), missing };
      const assets = [...new Set([...wanted.values()].map((one) => one.asset))];
      const response = await port.fetchJson(sinaQuotesUrl(assets), {
        headers: { referer: SINA_REFERER, 'user-agent': USER_AGENT },
      });
      if (response.status < 200 || response.status >= 300) {
        throw Object.assign(new Error(`新浪批量报价 HTTP ${response.status}`), { code: 'upstream-error' });
      }
      const parsed = parseQuotesPayload(response.body, assets);
      const byId = new Map(parsed.quotes.map((quote) => [quote.id, quote]));
      const rows: QuoteRow[] = [];
      for (const { target, asset } of wanted.values()) {
        const quote = byId.get(asset.id);
        if (quote === undefined) {
          missing.push(target);
          continue;
        }
        const timestamp = quote.marketTime === undefined
          ? Date.now()
          : (Date.parse(quote.marketTime.replace(' ', 'T')) || Date.now());
        const cells: Record<string, number> = {};
        if (requested.has('open') && quote.open !== null) cells['open'] = quote.open;
        if (requested.has('high') && quote.high !== null) cells['high'] = quote.high;
        if (requested.has('low') && quote.low !== null) cells['low'] = quote.low;
        rows.push({
          ...target,
          price: quote.price,
          ...(quote.previousClose === null ? {} : { prevClose: quote.previousClose }),
          pct: quote.changePct,
          chg: quote.change,
          ...(Object.keys(cells).length === 0 ? {} : { cells }),
          timestamp,
        });
      }
      return { rows, asOf: Date.now(), ...(missing.length === 0 ? {} : { missing }) };
    },
  };
}
