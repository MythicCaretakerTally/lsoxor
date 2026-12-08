/**
 * 腾讯行情侧栏 dataset：指数快照与两市成交额趋势。
 *
 * 上游是 GBK 文本（`qt.gtimg.cn`），但本包只读数值与 ASCII 时间；中文名会乱码，
 * 所以载荷不带名字，标签由界面自己写。
 *
 * 成交趋势走 `newfqkline` 的日线（**只有它带成交额**，下标 8、单位万元）：
 * 每次读固定两个请求（沪 `sh000001`、深 `sz399001`），按交易日取交集、把两市的
 * 当日成交额相加，再截取最近 N 个交易日。日频数据不需要秒级轮询，60s 只为了让
 * 「今天」那一根在盘中跟到最新累计。
 *
 * @module dsh-invest-provider-tencent-finance/host/datasets
 */

import type { DatasetProvider, DatasetReadContext, EgressPort, LocalizedText, QuoteBatch, QuoteFacet, QuoteRow, QuoteTarget } from 'dsh-invest';
import { instrumentRefKey } from 'dsh-invest/identity';
import { DAILY_BASE_URL, DAILY_FALLBACK_URL } from '../shared/descriptor.ts';
import {
  GLOBAL_CARD_ID,
  HK_SNAPSHOT_DATASET,
  OVERSEAS_SNAPSHOT_CACHE_TTL_MS,
  OVERSEAS_SNAPSHOT_MAX_BYTES,
  OVERSEAS_SNAPSHOT_MIN_INTERVAL_MS,
  TENCENT_GLOBAL_ASSETS,
  TENCENT_GLOBAL_DATASET,
  TENCENT_GLOBAL_UNAVAILABLE,
  TENCENT_HK_ASSETS,
  TENCENT_US_ASSETS,
  US_SNAPSHOT_DATASET,
  INDEX_CODES,
  INDEX_QUOTES_DATASET,
  INDEX_QUOTES_MIN_INTERVAL_MS,
  SIZE_INDEX_CODES,
  SIZE_STYLE_DATASET,
  QUOTE_URL,
  QUOTES_DATASET,
  QUOTES_MAX_SYMBOLS,
  QUOTES_MIN_INTERVAL_MS,
  TURNOVER_CACHE_TTL_MS,
  TURNOVER_CODES,
  TURNOVER_DATASET,
  TURNOVER_DEFAULT_LIMIT,
  TURNOVER_FETCH_SLACK,
  TURNOVER_LIMIT_MAX,
  TURNOVER_LIMIT_MIN,
  TURNOVER_MIN_INTERVAL_MS,
  TURNOVER_PATH,
  USER_AGENT,
  type GlobalAssetId,
  type GlobalQuote,
  type GlobalSnapshot,
  type IndexId,
  type IndexQuote,
  type SizeIndexId,
  type SizeIndexQuote,
  type SizeStylePayload,
  type OverseasSnapshotAsset,
  type OverseasSnapshotPayload,
  type OverseasSnapshotQuote,
  type RawOverseasQuote,
  type IndexQuotesPayload,
  type BatchQuote,
  type MarketStatus,
  type QuotesPayload,
  type TurnoverPayload,
  type TurnoverPoint,
} from '../shared/datasets.ts';
import { fetchWithHostFallback, type KlineHttp } from './kline-hosts.ts';
import { tencentTradableSymbolOf } from './symbol.ts';
import { ticksProvider } from './ticks-dataset.ts';

/** 失败原因；`code` 会被 `datasetErrorOf` 折成客户端错误码。 */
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

/** 有限数（腾讯把数值都给成字符串）。 */
function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/** 非空字符串。 */
function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

/** 上游 `YYYYMMDDHHMMSS` → `YYYY-MM-DD HH:MM:SS`。 */
function formatMarketTime(value: string | undefined): string | undefined {
  const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(value ?? '');
  if (match === null) return undefined;
  return `${match[1]}-${match[2]}-${match[3]} ${match[4]}:${match[5]}:${match[6]}`;
}

/** 一行 `v_<code>="…";`；港美代码是大小写混合（`v_hkHSI`），不能只认小写。 */
const ASSIGNMENT = /(?:^|[\r\n])\s*v_([A-Za-z0-9_]+)="([^"]*)";?/g;

/**
 * 拆出 `code → 字段数组`。
 * @param text - 上游文本。
 * @returns code 到 `~` 分隔字段的映射。
 */
export function parseAssignments(text: string): ReadonlyMap<string, readonly string[]> {
  const rows = new Map<string, readonly string[]>();
  for (const match of text.matchAll(ASSIGNMENT)) {
    const code = match[1];
    const raw = match[2];
    if (code === undefined || raw === undefined) continue;
    rows.set(code, raw.split('~'));
  }
  return rows;
}

/** 一份快照的数值面（与指数 id 无关）。 */
export interface RawQuote {
  readonly price: number;
  readonly previousClose: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly change: number;
  readonly changePct: number;
  readonly amount: number;
  readonly marketTime: string;
  /** 换手率（百分数）；上游没给时缺省。 */
  readonly turnover?: number;
  /** 量比；上游没给时缺省。 */
  readonly vr?: number;
  /** 市盈率 TTM；亏损或上游没给时缺省（`0` 不是有效的 PE）。 */
  readonly pe?: number;
  /** 市盈率（静态）；口径同上。 */
  readonly peStatic?: number;
  /** 市净率；口径同上。 */
  readonly pb?: number;
  /** 总市值（亿元）；口径同上。 */
  readonly marketCapYi?: number;
  /** 流通市值（亿元）；口径同上。 */
  readonly floatCapYi?: number;
}

/** 有效的估值/规模数：腾讯对亏损或缺失一律给 0，`0` 不能当成一个值。 */
function positiveOf(value: unknown): number | undefined {
  const parsed = numberOf(value);
  return parsed === undefined || parsed <= 0 ? undefined : parsed;
}

/**
 * 解析一份 `v_` 快照。
 *
 * 列序（腾讯公开报价的固定位置）：`3` 最新价、`4` 昨收、`5` 今开、`30` 行情时间、
 * `31` 涨跌额、`32` 涨跌幅、`33` 最高、`34` 最低；成交额优先取 `35` 的
 * `价格/成交量/成交额` 第三段，没有再退到 `37`（万元）。估值与规模：`39` PE(TTM)、
 * `46` PB、`45` 总市值（亿元）、`44` 流通市值（亿元）、`52` PE(静)。
 * @param fields - `~` 分隔字段。
 * @returns 快照；关键字段缺失/非数时 undefined。
 */
export function parseQuoteFields(fields: readonly string[]): RawQuote | undefined {
  const price = numberOf(fields[3]);
  const previousClose = numberOf(fields[4]);
  const open = numberOf(fields[5]);
  const change = numberOf(fields[31]);
  const changePct = numberOf(fields[32]);
  const high = numberOf(fields[33]);
  const low = numberOf(fields[34]);
  const preciseAmount = numberOf(fields[35]?.split('/')[2]);
  const amountInTenThousands = numberOf(fields[37]);
  const amount = preciseAmount ?? (amountInTenThousands === undefined ? undefined : amountInTenThousands * 10_000);
  const marketTime = formatMarketTime(fields[30]);
  const turnover = numberOf(fields[38]);
  const vr = numberOf(fields[49]);
  const pe = positiveOf(fields[39]);
  const peStatic = positiveOf(fields[52]);
  const pb = positiveOf(fields[46]);
  const marketCapYi = positiveOf(fields[45]);
  const floatCapYi = positiveOf(fields[44]);
  if (
    price === undefined || price <= 0
    || previousClose === undefined || previousClose <= 0
    || open === undefined
    || change === undefined
    || changePct === undefined
    || high === undefined
    || low === undefined
    || amount === undefined || amount < 0
    || marketTime === undefined
  ) return undefined;
  return {
    price, previousClose, open, high, low, change, changePct, amount, marketTime,
    ...(turnover === undefined ? {} : { turnover }),
    ...(vr === undefined ? {} : { vr }),
    ...(pe === undefined ? {} : { pe }),
    ...(peStatic === undefined ? {} : { peStatic }),
    ...(pb === undefined ? {} : { pb }),
    ...(marketCapYi === undefined ? {} : { marketCapYi }),
    ...(floatCapYi === undefined ? {} : { floatCapYi }),
  };
}

/**
 * 港美快照的数值面。
 *
 * 列序与 A 股相同（`3` 价、`4` 昨收、`5` 开、`30` 时间、`31` 涨跌、`32` 涨跌幅、
 * `33` 高、`34` 低），但成交额不在这里读：A 股在 `35` 的复合段、`37` 是万元，
 * 港股 `37` 已是元、美股 `35` 是币种；这张板不需要成交额。
 * @param fields - `~` 分隔字段。
 * @returns 数值面；关键字段缺失/非数时 undefined。
 */
export function parseOverseasQuoteFields(fields: readonly string[]): RawOverseasQuote | undefined {
  const price = numberOf(fields[3]);
  const previousClose = numberOf(fields[4]);
  const open = numberOf(fields[5]);
  const change = numberOf(fields[31]);
  const changePct = numberOf(fields[32]);
  const high = numberOf(fields[33]);
  const low = numberOf(fields[34]);
  const marketTime = overseasMarketTime(fields[30]);
  if (
    price === undefined || price <= 0
    || previousClose === undefined || previousClose <= 0
    || open === undefined || open < 0
    || change === undefined || changePct === undefined
    || high === undefined || low === undefined
  ) return undefined;
  return {
    price, previousClose, open, high, low, change, changePct,
    ...(marketTime === undefined ? {} : { marketTime }),
  };
}

/** 行情时间只做分隔符归一；认不出的形状返回 undefined。 */
function globalMarketTime(value: string | undefined): string | undefined {
  const text = value?.trim();
  if (text === undefined || text === '') return undefined;
  return text.replaceAll('/', '-');
}

/**
 * 一条全球快照。`hf_` 是外盘期货（列序不同），其余走股票指数的列序。
 * @param id - 场景 id。
 * @param fields - `~` 分隔字段。
 * @returns 行情；关键字段缺失时 undefined。
 */
export function parseGlobalQuote(
  id: GlobalAssetId,
  fields: readonly string[],
): { readonly id: GlobalAssetId; readonly price: number; readonly previousClose: number | null; readonly open: number | null; readonly high: number | null; readonly low: number | null; readonly change: number; readonly changePct: number; readonly marketTime?: string } | undefined {
  if (id === 'brent' || id === 'newYorkGold') {
    // `v_` 行按 `~` 拆过一次，外盘期货的整行仍是逗号分隔的一格。
    const cells = fields.length === 1 ? (fields[0] ?? '').split(',') : fields;
    const price = numberOf(cells[0]);
    const change = numberOf(cells[1]);
    const high = numberOf(cells[4]);
    const low = numberOf(cells[5]);
    const previousClose = numberOf(cells[7]);
    const open = numberOf(cells[8]);
    const date = textOf(cells[12]);
    const clock = textOf(cells[6]);
    if (price === undefined || price <= 0 || change === undefined) return undefined;
    if (previousClose === undefined || previousClose <= 0) return undefined;
    const marketTime = date !== undefined && clock !== undefined ? `${date} ${clock}` : undefined;
    return {
      id,
      price,
      previousClose,
      open: open ?? null,
      high: high ?? null,
      low: low ?? null,
      change,
      changePct: (change / previousClose) * 100,
      ...(marketTime === undefined ? {} : { marketTime }),
    };
  }
  const price = numberOf(fields[3]);
  const previousClose = numberOf(fields[4]);
  const open = numberOf(fields[5]);
  const high = numberOf(fields[33]);
  const low = numberOf(fields[34]);
  const change = numberOf(fields[31]);
  const changePct = numberOf(fields[32]);
  if (price === undefined || price <= 0) return undefined;
  if (previousClose === undefined || previousClose <= 0) return undefined;
  if (change === undefined && changePct === undefined) return undefined;
  const marketTime = globalMarketTime(fields[30]);
  return {
    id,
    price,
    previousClose,
    open: open ?? null,
    high: high ?? null,
    low: low ?? null,
    change: change ?? (changePct === undefined ? 0 : (changePct / 100) * previousClose),
    changePct: changePct ?? ((change ?? 0) / previousClose) * 100,
    ...(marketTime === undefined ? {} : { marketTime }),
  };
}

/** 港美行情时间：`2026/11/27 16:09:04` 或 `2026-11-27 13:00:01`，只做分隔符归一。 */
function overseasMarketTime(value: string | undefined): string | undefined {
  const text = value?.trim();
  if (text === undefined || text === '') return undefined;
  return text.replaceAll('/', '-');
}

/** 造一份港美快照 dataset（固定标的表、零参）。 */
function overseasSnapshotProvider(
  id: string,
  label: LocalizedText,
  description: LocalizedText,
  assets: readonly OverseasSnapshotAsset[],
): DatasetProvider {
  return {
    id,
    title: label,
    description,
    minIntervalMs: OVERSEAS_SNAPSHOT_MIN_INTERVAL_MS,
    cacheTtlMs: OVERSEAS_SNAPSHOT_CACHE_TTL_MS,
    maxBytes: OVERSEAS_SNAPSHOT_MAX_BYTES,
    classifyError: classifyDatasetError,
    async read(ctx: DatasetReadContext): Promise<OverseasSnapshotPayload> {
      const text = await getText(ctx.port, quoteUrl(assets.map((asset) => asset.symbol)), `腾讯${label.zh}`);
      const rows = parseAssignments(text);
      if (rows.size === 0) {
        throw new DatasetError('upstream-error', `腾讯${label.zh}响应里没有 v_ 行。`);
      }
      // 上游的 `v_` 键大小写跟着请求走，但不保证；查不到时按小写再试一次。
      const folded = new Map<string, readonly string[]>();
      for (const [code, fields] of rows) folded.set(code.toLowerCase(), fields);
      const quotes: OverseasSnapshotQuote[] = [];
      const unavailable: string[] = [];
      for (const asset of assets) {
        const fields = rows.get(asset.symbol) ?? folded.get(asset.symbol.toLowerCase());
        const raw = fields === undefined ? undefined : parseOverseasQuoteFields(fields);
        if (raw === undefined) {
          unavailable.push(asset.id);
          continue;
        }
        quotes.push({ id: asset.id, ...raw });
      }
      if (quotes.length === 0) {
        throw new DatasetError('upstream-error', `腾讯${label.zh}没有一行能解析，接口可能已变。`);
      }
      return { quotes, unavailable };
    },
  };
}

/** 把一份 `v_` 快照映射成指数行。 */
function indexQuoteOf(id: IndexId, ticker: string, quote: RawQuote): IndexQuote {
  return {
    id,
    ticker,
    price: quote.price,
    previousClose: quote.previousClose,
    open: quote.open,
    high: quote.high,
    low: quote.low,
    change: quote.change,
    changePct: quote.changePct,
    amount: quote.amount,
    marketTime: quote.marketTime,
  };
}

/**
 * 解析四个指数。
 * @param text - 上游文本。
 * @returns 指数行 + 缺失的 id。
 * @throws DatasetError 没有一行能解析。
 */
export function parseIndexQuotes(text: string): Omit<IndexQuotesPayload, 'marketStatus'> {
  const rows = parseAssignments(text);
  if (rows.size === 0) {
    throw new DatasetError('upstream-error', '腾讯指数行情响应里没有 v_ 行。');
  }
  const quotes: IndexQuote[] = [];
  const unavailable: IndexId[] = [];
  for (const { id, code } of INDEX_CODES) {
    const fields = rows.get(code);
    const raw = fields === undefined ? undefined : parseQuoteFields(fields);
    if (raw === undefined) {
      unavailable.push(id);
    } else {
      quotes.push(indexQuoteOf(id, code, raw));
    }
  }
  if (quotes.length === 0) {
    throw new DatasetError('upstream-error', '腾讯指数行情没有一行能解析，接口可能已变。');
  }
  return { quotes, unavailable };
}

/**
 * 解析四个规模指数。
 * @param text - 上游文本。
 * @returns 规模行 + 缺失的 id。
 * @throws DatasetError 没有一行能解析。
 */
export function parseSizeStyle(text: string): SizeStylePayload {
  const rows = parseAssignments(text);
  if (rows.size === 0) {
    throw new DatasetError('upstream-error', '腾讯规模指数响应里没有 v_ 行。');
  }
  const quotes: SizeIndexQuote[] = [];
  const unavailable: SizeIndexId[] = [];
  for (const { id, ticker, code } of SIZE_INDEX_CODES) {
    const fields = rows.get(code);
    const raw = fields === undefined ? undefined : parseQuoteFields(fields);
    if (raw === undefined) {
      unavailable.push(id);
      continue;
    }
    quotes.push({ id, ticker, price: raw.price, changePct: raw.changePct });
  }
  if (quotes.length === 0) {
    throw new DatasetError('upstream-error', '腾讯规模指数没有一行能解析，接口可能已变。');
  }
  return { quotes, unavailable };
}

/**
 * 交易状态：以**行情时间里的交易日**与上海墙钟为准。
 *
 * 只用工作日与 09:15/09:30/11:30/13:00/15:00 五条边界；节假日由
 * 「最新交易日期 != 今天」折成 `closed`，不在这里维护一份日历。
 * @param now - 当前 epoch ms。
 * @param quotes - 至少一行指数行情。
 * @returns 交易状态。
 */
export function resolveMarketStatus(now: number, quotes: readonly IndexQuote[]): MarketStatus {
  const clock = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    weekday: 'short',
  }).formatToParts(new Date(now));
  const part = (type: Intl.DateTimeFormatPartTypes): string =>
    clock.find((one) => one.type === type)?.value ?? '';
  const today = `${part('year')}-${part('month')}-${part('day')}`;
  const latestTradeDate = quotes.map((one) => one.marketTime.slice(0, 10)).sort().at(-1);
  const weekday = part('weekday');
  if (latestTradeDate !== today || weekday === 'Sat' || weekday === 'Sun') return 'closed';
  const minutes = Number(part('hour')) * 60 + Number(part('minute'));
  if (minutes < 9 * 60 + 15) return 'preopen';
  if (minutes < 9 * 60 + 30) return 'auction';
  if (minutes < 11 * 60 + 30) return 'trading';
  if (minutes < 13 * 60) return 'break';
  if (minutes < 15 * 60) return 'trading';
  return 'closed';
}

/** 一份文本；HTTP 失败折成 `DatasetError`。 */
async function getText(port: EgressPort, url: string, what: string): Promise<string> {
  let response: { readonly status: number; readonly body: unknown };
  try {
    response = await port.fetchJson(url, { headers: { 'user-agent': USER_AGENT } });
  } catch (error) {
    throw new DatasetError('upstream-error', `${what}请求失败：${error instanceof Error ? error.message : String(error)}`);
  }
  if (response.status === 429) throw new DatasetError('rate-limited', `${what}被上游限速（HTTP 429）。`);
  if (response.status < 200 || response.status >= 300) {
    throw new DatasetError('upstream-error', `${what}返回 HTTP ${response.status}。`);
  }
  if (typeof response.body !== 'string') throw new DatasetError('upstream-error', `${what}返回的不是文本。`);
  return response.body;
}

/** 腾讯报价 URL。 */
export function quoteUrl(codes: readonly string[]): string {
  return `${QUOTE_URL}${codes.join(',')}`;
}

/**
 * 成交趋势的日线 URL。
 * @param host - origin（主/备，由 `fetchWithHostFallback` 决定）。
 * @param code - `sh000001` / `sz399001`。
 * @param count - 请求根数。
 * @returns 上游 URL。
 */
export function turnoverUrl(host: string, code: string, count: number): string {
  return `${host}${TURNOVER_PATH}?param=${code},day,,,${count},`;
}

/**
 * 解析一份 `newfqkline` 日线响应里的每日成交额。
 *
 * 行是 `[date, open, close, high, low, volume, {}, turnoverRate, amountWan, …]`：
 * 下标 8 的成交额单位是**万元**（`65023168.81` 即 6502.32 亿元），换算成元时乘
 * 10^4 并取整。没有这一列就是接口变了，不能拿成交量自己乘价格冒充成交额。
 *
 * @param body - 响应 JSON。
 * @param code - 请求的 symbol（错误文案与节点键都用它）。
 * @returns 按上游顺序的交易日；`day` 为空数组时返回空数组。
 * @throws DatasetError 包络/节点/行结构不可用。
 */
export function parseTurnoverRows(body: unknown, code: string): TurnoverPoint[] {
  const root = recordOf(body);
  if (root === undefined) throw new DatasetError('upstream-error', '腾讯成交额历史返回的不是 JSON 对象。');
  const status = root['code'];
  if (status !== undefined && status !== 0 && status !== '0') {
    throw new DatasetError('upstream-error', `腾讯成交额历史返回 code=${String(status)}。`);
  }
  const data = recordOf(root['data']);
  const node = recordOf(data?.[code]);
  const rows = node?.['day'];
  if (!Array.isArray(rows)) {
    throw new DatasetError('upstream-error', `腾讯成交额历史缺少 ${code} 的 day 序列，接口可能已变。`);
  }

  const points: TurnoverPoint[] = [];
  let parsed = 0;
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const date = textOf(row[0]);
    const amountWan = numberOf(row[8]);
    if (date === undefined || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    if (amountWan === undefined || amountWan < 0) continue;
    points.push({ date, amount: Math.round(amountWan * 10_000) });
    parsed += 1;
  }
  if (rows.length > 0 && parsed === 0) {
    throw new DatasetError('upstream-error', `腾讯成交额历史 ${code} 的 day 行缺少成交额，接口可能已变。`);
  }
  return points;
}

/**
 * 按交易日取交集，把各市场的当日成交额相加，再截取最近 `limit` 天。
 * @param series - 每个市场的日成交额（顺序无关）。
 * @param limit - 最多保留几天。
 * @returns 按日期升序的合计序列。
 */
export function combineTurnoverPoints(
  series: readonly (readonly TurnoverPoint[])[],
  limit: number,
): TurnoverPoint[] {
  const maps = series.map((points) => new Map(points.map((one) => [one.date, one.amount])));
  const [first] = maps;
  if (first === undefined) return [];
  const dates = [...first.keys()]
    .filter((date) => maps.every((map) => map.has(date)))
    .sort();
  return dates.slice(-limit).map((date) => ({
    date,
    amount: maps.reduce((total, map) => total + (map.get(date) ?? 0), 0),
  }));
}

/**
 * 读一份日线响应；网络/WAF 换主机，429 不换（换一台还是被限速）。
 * @param port - 出站面。
 * @param code - 指数代码。
 * @param count - 请求根数。
 * @param what - 诊断用的动作名。
 * @returns 响应体。
 */
async function readTurnoverBody(
  port: EgressPort,
  code: string,
  count: number,
  what: string,
): Promise<unknown> {
  const http: KlineHttp = async (url) => {
    const response = await port.fetchJson(url, {
      headers: { 'user-agent': USER_AGENT, referer: 'https://gu.qq.com/' },
    });
    return { status: response.status, body: response.body };
  };
  let response: { readonly status: number; readonly body: unknown };
  try {
    response = await fetchWithHostFallback(
      http,
      DAILY_BASE_URL,
      'turnover',
      (host) => turnoverUrl(host, code, count),
    );
  } catch (error) {
    throw new DatasetError('upstream-error', `${what}请求失败：${error instanceof Error ? error.message : String(error)}`);
  }
  if (response.status === 429) throw new DatasetError('rate-limited', `${what}被上游限速（HTTP 429）。`);
  if (response.status < 200 || response.status >= 300) {
    throw new DatasetError('upstream-error', `${what}返回 HTTP ${response.status}（已尝试 ${DAILY_BASE_URL} / ${DAILY_FALLBACK_URL}）。`);
  }
  return response.body;
}

/** 没有参数：这几张表的资产表都是固定的。 */
function noParams(ctx: DatasetReadContext, dataset: string = INDEX_QUOTES_DATASET): void {
  const keys = Object.keys(ctx.params);
  if (keys.length > 0) {
    throw new DatasetError('bad-args', `${dataset} 不接受参数（收到 ${keys.join(', ')}）。`);
  }
}

/** 成交趋势的 `limit`：1–100，缺省 30；小数向下取整，越界夹住。 */
function turnoverLimit(ctx: DatasetReadContext): number {
  const raw = ctx.params['limit'];
  if (raw === undefined) return TURNOVER_DEFAULT_LIMIT;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    throw new DatasetError('bad-args', `limit 必须是 ${TURNOVER_LIMIT_MIN}–${TURNOVER_LIMIT_MAX} 的整数。`);
  }
  return Math.min(TURNOVER_LIMIT_MAX, Math.max(TURNOVER_LIMIT_MIN, Math.floor(raw)));
}

/** 造 `tencent:index-quotes`。 */
function indexQuotesProvider(now: () => number): DatasetProvider {
  return {
    id: INDEX_QUOTES_DATASET,
    title: { zh: '指数快照', en: 'Index quotes' },
    description: { zh: '上证/深成/创业板/科创综指的最新价与交易状态', en: 'Latest SSE, SZSE, ChiNext and STAR index quotes with market status' },
    minIntervalMs: INDEX_QUOTES_MIN_INTERVAL_MS,
    cacheTtlMs: INDEX_QUOTES_MIN_INTERVAL_MS,
    classifyError: classifyDatasetError,
    async read(ctx) {
      noParams(ctx);
      const text = await getText(ctx.port, quoteUrl(INDEX_CODES.map((one) => one.code)), '腾讯指数行情');
      const parsed = parseIndexQuotes(text);
      return { marketStatus: resolveMarketStatus(now(), parsed.quotes), ...parsed } satisfies IndexQuotesPayload;
    },
  };
}

/**
 * 造 `tencent:size-style`。
 *
 * 一次请求四个规模指数；与 `tencent:index-quotes` 同一个报价端点与同一套列序，
 * 只是不解析交易状态与成交额。
 * @returns dataset。
 */
function sizeStyleProvider(): DatasetProvider {
  return {
    id: SIZE_STYLE_DATASET,
    title: { zh: '大小盘对比', en: 'Large vs small caps' },
    description: {
      zh: '沪深300 / 中证500 / 中证1000 / 国证2000 的同刻涨跌幅',
      en: 'Same-moment change for CSI 300, CSI 500, CSI 1000 and CNI 2000',
    },
    minIntervalMs: INDEX_QUOTES_MIN_INTERVAL_MS,
    cacheTtlMs: INDEX_QUOTES_MIN_INTERVAL_MS,
    classifyError: classifyDatasetError,
    async read(ctx) {
      noParams(ctx, SIZE_STYLE_DATASET);
      const text = await getText(ctx.port, quoteUrl(SIZE_INDEX_CODES.map((one) => one.code)), '腾讯规模指数');
      return parseSizeStyle(text);
    },
  };
}

/**
 * `tencent:quotes` 的 `symbols`：逗号分隔、去重、最多 100 只。
 *
 * 去重要在数量检查之前：一页里重复一只不该被当成「超过 100 只」拒绝。
 * 大小写统一成小写，腾讯的 `v_` 键也全是小写。
 * @param ctx - dataset 读上下文。
 * @returns 去重后的带前缀代码。
 * @throws DatasetError 参数不合法。
 */
function quoteSymbols(ctx: DatasetReadContext): string[] {
  const raw = ctx.params['symbols'];
  if (typeof raw !== 'string') {
    throw new DatasetError('bad-args', 'symbols 必须是逗号分隔的带市场前缀代码（如 sh600519,sz000001）。');
  }
  const seen = new Set<string>();
  for (const piece of raw.split(',')) {
    const symbol = piece.trim().toLowerCase();
    if (symbol === '') continue;
    if (!/^(sh|sz|bj)\d{6}$/.test(symbol)) {
      throw new DatasetError('bad-args', `symbols 里的 ${symbol || '(空)'} 不是 sh/sz/bj 开头的 6 位代码。`);
    }
    seen.add(symbol);
  }
  if (seen.size === 0) throw new DatasetError('bad-args', 'symbols 不能为空。');
  if (seen.size > QUOTES_MAX_SYMBOLS) {
    throw new DatasetError('bad-args', `symbols 一次最多 ${QUOTES_MAX_SYMBOLS} 只（收到 ${seen.size} 只）。`);
  }
  return [...seen];
}

/** 造 `tencent:quotes`：一页代码一次请求。 */
function quotesProvider(): DatasetProvider {
  return {
    id: QUOTES_DATASET,
    title: { zh: '批量行情', en: 'Batch quotes' },
    description: {
      zh: '一页标的的最新价/涨跌幅/成交额（最多 100 只）',
      en: 'Latest price, change and turnover for one page of symbols (up to 100)',
    },
    minIntervalMs: QUOTES_MIN_INTERVAL_MS,
    cacheTtlMs: QUOTES_MIN_INTERVAL_MS,
    params: { symbols: { type: 'string', description: `逗号分隔的 sh/sz/bj 代码，最多 ${QUOTES_MAX_SYMBOLS} 只` } },
    classifyError: classifyDatasetError,
    async read(ctx) {
      const symbols = quoteSymbols(ctx);
      const text = await getText(ctx.port, quoteUrl(symbols), '腾讯批量行情');
      const rows = parseAssignments(text);
      if (rows.size === 0) {
        throw new DatasetError('upstream-error', '腾讯批量行情响应里没有 v_ 行。');
      }
      const quotes: BatchQuote[] = [];
      const unavailable: string[] = [];
      for (const symbol of symbols) {
        const fields = rows.get(symbol);
        const raw = fields === undefined ? undefined : parseQuoteFields(fields);
        if (raw === undefined) {
          unavailable.push(symbol);
          continue;
        }
        quotes.push({ symbol, ...raw });
      }
      return { quotes, unavailable } satisfies QuotesPayload;
    },
  };
}

/** 造 `tencent:turnover`。 */
function turnoverProvider(): DatasetProvider {
  return {
    id: TURNOVER_DATASET,
    title: { zh: '成交趋势', en: 'Turnover trend' },
    description: {
      zh: '近 N 个交易日两市成交额（沪 + 深，按日合计，单位元）',
      en: 'Daily Shanghai + Shenzhen turnover for the last N trading days (yuan)',
    },
    minIntervalMs: TURNOVER_MIN_INTERVAL_MS,
    cacheTtlMs: TURNOVER_CACHE_TTL_MS,
    params: { limit: { type: 'number', description: `${TURNOVER_LIMIT_MIN}–${TURNOVER_LIMIT_MAX}，缺省 ${TURNOVER_DEFAULT_LIMIT}` } },
    classifyError: classifyDatasetError,
    async read(ctx) {
      const limit = turnoverLimit(ctx);
      // 多取几根再做交易日交集，避免上游缺一根时少画一天。上游单次最多 640 根，
      // 但 `limit` 上限 100，加 5 根后仍在 640 以内，所以不需要再夹一次。
      const count = limit + TURNOVER_FETCH_SLACK;
      const series = await Promise.all(TURNOVER_CODES.map(async (code) => (
        parseTurnoverRows(await readTurnoverBody(ctx.port, code, count, '腾讯成交额历史'), code)
      )));
      return { points: combineTurnoverPoints(series, limit) } satisfies TurnoverPayload;
    },
  };
}

/** classifyError 只交核心认识的三分类；`bad-args` 交给结构化分类。 */
function classifyDatasetError(error: unknown): 'rate-limited' | 'upstream-error' | undefined {
  if (!(error instanceof DatasetError)) return undefined;
  return error.code === 'bad-args' ? undefined : error.code;
}

/** 造 dataset 的可注入面（测试用；生产用缺省值）。 */
export interface DatasetOptions {
  /** 当前毫秒；交易状态用它。 */
  readonly now?: () => number;
}

/**
 * 全球快照：`market:global` 的第二家。
 *
 * 腾讯只有五个资产（缺韩综/日经），缺的进 `unavailable`，不补假数。
 * @returns dataset。
 */
function tencentGlobalProvider(): DatasetProvider {
  return {
    id: TENCENT_GLOBAL_DATASET,
    title: { zh: '全球快照', en: 'Global snapshot' },
    description: { zh: '上证 / 恒生 / 纳指 / 布伦特 / 纽约金（腾讯）', en: 'SSE, Hang Seng, Nasdaq, Brent and New York gold (Tencent)' },
    minIntervalMs: 10_000,
    cacheTtlMs: 10_000,
    maxBytes: 64 * 1024,
    classifyError: classifyDatasetError,
    async read(ctx) {
      const keys = Object.keys(ctx.params);
      if (keys.length > 0) {
        throw new DatasetError('bad-args', `tencent:global 不接受参数（收到 ${keys.join(', ')}）。`);
      }
      const text = await getText(ctx.port, quoteUrl(TENCENT_GLOBAL_ASSETS.map((one) => one.symbol)), '腾讯全球行情');
      const rows = parseAssignments(text);
      const folded = new Map<string, readonly string[]>();
      for (const [code, fields] of rows) folded.set(code.toLowerCase(), fields);
      const quotes: GlobalQuote[] = [];
      const unavailable: GlobalAssetId[] = [...TENCENT_GLOBAL_UNAVAILABLE];
      for (const asset of TENCENT_GLOBAL_ASSETS) {
        const fields = rows.get(asset.symbol) ?? folded.get(asset.symbol.toLowerCase());
        const quote = fields === undefined ? undefined : parseGlobalQuote(asset.id, fields);
        if (quote === undefined) {
          if (!unavailable.includes(asset.id)) unavailable.push(asset.id);
          continue;
        }
        quotes.push(quote);
      }
      if (quotes.length === 0) {
        throw new DatasetError('upstream-error', '腾讯全球行情没有一行能解析，接口可能已变。');
      }
      return { quotes, unavailable } satisfies GlobalSnapshot;
    },
  };
}

/**
 * 腾讯的两个行情 / 发现页 dataset。
 * @param options - 时钟（测试注入）。
 * @returns 两个 read-only provider。
 */
export function tencentDatasets(options: DatasetOptions = {}): readonly DatasetProvider[] {
  const now = options.now ?? Date.now;
  return [
    indexQuotesProvider(now),
    sizeStyleProvider(),
    ticksProvider(),
    turnoverProvider(),
    tencentGlobalProvider(),
    quotesProvider(),
    overseasSnapshotProvider(
      HK_SNAPSHOT_DATASET,
      { zh: '港股快照', en: 'HK snapshot' },
      { zh: '港股指数与 12 只个股的固定快照（腾讯）', en: 'Fixed HK index and stock snapshot (Tencent)' },
      TENCENT_HK_ASSETS,
    ),
    overseasSnapshotProvider(
      US_SNAPSHOT_DATASET,
      { zh: '美股快照', en: 'US snapshot' },
      { zh: '美股指数与 12 只个股的固定快照（腾讯）', en: 'Fixed US index and stock snapshot (Tencent)' },
      TENCENT_US_ASSETS,
    ),
  ];
}

/** 本地化标题（导出给测试/未来卡片用）。 */
export const DATASET_TITLES: Readonly<Record<string, LocalizedText>> = {
  [INDEX_QUOTES_DATASET]: { zh: '指数快照', en: 'Index quotes' },
  [TURNOVER_DATASET]: { zh: '成交趋势', en: 'Turnover trend' },
  [QUOTES_DATASET]: { zh: '批量行情', en: 'Batch quotes' },
  [HK_SNAPSHOT_DATASET]: { zh: '港股快照', en: 'HK snapshot' },
  [US_SNAPSHOT_DATASET]: { zh: '美股快照', en: 'US snapshot' },
};


/** 亿元 → 元；市值字段与东财 `f20`（元）同一口径。 */
function yuanOfYi(value: number | undefined): number | undefined {
  return value === undefined ? undefined : value * 1e8;
}

/**
 * 批量报价能填的非基础字段：字段 id 与取值一一对应。
 *
 * `caps.fields` 与 `cells` 用同一份表：两处分别写一个字段 id 时，漏改一处的表现是
 * 「列在菜单里、永远显示 —」，而前端看不到任何报错。
 */
const QUOTE_CELLS: ReadonlyArray<readonly [string, (raw: RawQuote) => number | undefined]> = [
  ['open', (raw) => raw.open],
  ['high', (raw) => raw.high],
  ['low', (raw) => raw.low],
  ['turnover', (raw) => raw.turnover],
  ['vr', (raw) => raw.vr],
  ['pe', (raw) => raw.pe],
  ['pe-static', (raw) => raw.peStatic],
  ['pb', (raw) => raw.pb],
  ['market-cap', (raw) => yuanOfYi(raw.marketCapYi)],
  ['float-market-cap', (raw) => yuanOfYi(raw.floatCapYi)],
];

/** A 股批量报价切面：复用 `tencent:quotes` 的解析。 */
export function createTencentQuoteFacet(): QuoteFacet {
  return {
    caps: {
      markets: ['stock', 'etf'],
      batch: QUOTES_MAX_SYMBOLS,
      fields: QUOTE_CELLS.map(([field]) => field),
    },
    async quote(targets, port, options): Promise<QuoteBatch> {
      const requested = new Set(options?.fields ?? []);
      const symbols: string[] = [];
      const byKey = new Map<string, { readonly target: QuoteTarget; readonly symbol: string }>();
      const missing: QuoteTarget[] = [];
      for (const target of targets) {
        const symbol = tencentTradableSymbolOf(target.ticker);
        if (symbol === undefined) {
          missing.push(target);
          continue;
        }
        const key = instrumentRefKey(target);
        if (!byKey.has(key)) symbols.push(symbol);
        byKey.set(key, { target, symbol });
      }
      if (symbols.length === 0) return { rows: [], asOf: Date.now(), missing };
      const text = await getText(port, quoteUrl(symbols), '腾讯批量行情');
      const parsed = parseAssignments(text);
      const rows: QuoteRow[] = [];
      for (const { target, symbol } of byKey.values()) {
        const fields = parsed.get(symbol);
        const raw = fields === undefined ? undefined : parseQuoteFields(fields);
        if (raw === undefined) {
          missing.push(target);
          continue;
        }
        const timestamp = Date.parse(`${raw.marketTime.replace(' ', 'T')}+08:00`);
        const cells: Record<string, number> = {};
        for (const [field, valueOf] of QUOTE_CELLS) {
          if (!requested.has(field)) continue;
          const value = valueOf(raw);
          if (value !== undefined) cells[field] = value;
        }
        rows.push({
          ...target,
          price: raw.price,
          prevClose: raw.previousClose,
          pct: raw.changePct,
          chg: raw.change,
          amount: raw.amount,
          ...(Object.keys(cells).length === 0 ? {} : { cells }),
          timestamp: Number.isFinite(timestamp) ? timestamp : Date.now(),
        });
      }
      return { rows, asOf: Date.now(), ...(missing.length === 0 ? {} : { missing }) };
    },
  };
}
