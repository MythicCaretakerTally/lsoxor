// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 广期所日行情接口的纯解析：JSON → 行对象 → 载荷行。
 *
 * 上游是 `POST /u/interfacesWebTiDayQuotes/loadList` 的 JSON，`data` 里混着每个品种的
 * 小计与全市场总计。这里不碰网络：信封校验、汇总行剔除、字段形状都在这一层，
 * `datasets.ts` 负责取数与错误分类。
 *
 * @module dsh-invest-provider-gfex/host/parse
 */

import type { FuturesQuote, OptionQuote, Price, TradeType } from '../shared/datasets.ts';

/** 数据面错误码（核心按 `code` 折成客户端错误码）。 */
export class GfexError extends Error {
  readonly code: 'bad-args' | 'rate-limited' | 'upstream-error';

  constructor(code: 'bad-args' | 'rate-limited' | 'upstream-error', message: string) {
    super(message);
    this.name = 'GfexError';
    this.code = code;
  }
}

/** 上游的一行，字段名就是上游原文。 */
export type GfexRow = Readonly<Record<string, unknown>>;

/** 一次请求的标识：回显必须与它一致。 */
export interface DailyRequest {
  /** `YYYYMMDD`。 */
  readonly ymd: string;
  readonly tradeType: TradeType;
}

/** 期权合约代码：品种 + 交割年月 + 方向 + 行权价（`ps2701-C-27000`）。 */
const OPTION_CODE = /^([A-Za-z]+)(\d{3,4})-([CP])-(\d+(?:\.\d+)?)$/;

/** 非 null 且非数组的对象。 */
function isRow(value: unknown): value is GfexRow {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 汇总行：上游在每段末尾给「{品种}小计」，全市场再来一行「总计」。 */
function isSummary(row: GfexRow): boolean {
  const variety = row['variety'];
  return typeof variety === 'string' && (variety.endsWith('小计') || variety.endsWith('总计'));
}

/** 回显值：上游给的是单元素数组，也接受裸字符串。 */
function echoOf(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && value.length === 1 && typeof value[0] === 'string') return value[0];
  return undefined;
}

/**
 * `param` 回显必须与请求一致。
 *
 * 上游行里没有交易日字段，唯一能证明「这确实是这次请求的结果」的就是回显；不符时
 * 拿到的可能是别的日期的表。
 * @param param - 响应里的 `param`。
 * @param request - 这次请求的标识。
 * @throws GfexError `upstream-error`。
 */
function assertEcho(param: unknown, request: DailyRequest): void {
  if (!isRow(param)) {
    throw new GfexError('upstream-error', '广期所没有回显请求参数（param 不是对象）。');
  }
  const date = echoOf(param['trade_date']);
  if (date !== request.ymd) {
    throw new GfexError('upstream-error', `请求 ${request.ymd} 的广期所日行情，回显的交易日却是「${date ?? '空'}」。`);
  }
  const type = echoOf(param['trade_type']);
  if (type !== String(request.tradeType)) {
    throw new GfexError('upstream-error', `请求 trade_type=${request.tradeType} 的广期所日行情，回显的却是「${type ?? '空'}」。`);
  }
}

/** 合约行的身份字段；`delivMonth` 改名时若不报错，整张表会被当成「非交易日」。 */
function requireContract(row: GfexRow): void {
  if (typeof row['varietyOrder'] !== 'string' || row['varietyOrder'] === '') {
    throw new GfexError('upstream-error', '广期所合约行缺 varietyOrder，格式可能已变。');
  }
  if (typeof row['delivMonth'] !== 'string' || row['delivMonth'] === '') {
    throw new GfexError('upstream-error', '广期所合约行缺 delivMonth，格式可能已变。');
  }
}

/** 数值单元格；字符串、缺失都是格式变了，不折成 0。 */
function cellOf(row: GfexRow, key: string): number | null {
  const value = row[key];
  if (value === null) return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  throw new GfexError('upstream-error', `广期所日行情的 ${key} 不是数字（${JSON.stringify(value)}），格式可能已变。`);
}

/** 价格列：上游的 0 是「没有成交」。 */
function priceOf(row: GfexRow, key: string): Price {
  const value = cellOf(row, key);
  return value === 0 ? null : value;
}

/**
 * 拆一次日行情响应。
 *
 * `trade_type` 已经把期货与期权分开（两条腿各打一次接口），所以这里不按行形状再分一次，
 * 只校验每一行都是合约行。非交易日上游只回合计行（或空表），结果就是空数组。
 * @param body - 响应 JSON（已解析）。
 * @param request - 这次请求的标识。
 * @returns 合约行（保持上游顺序）。
 * @throws GfexError `upstream-error` 当信封、回显或行形状不认识。
 */
export function parseDailyResponse(body: unknown, request: DailyRequest): readonly GfexRow[] {
  if (!isRow(body)) {
    throw new GfexError('upstream-error', '广期所日行情响应不是 JSON 对象。');
  }
  if (String(body['code']) !== '0') {
    throw new GfexError('upstream-error', `广期所返回错误(${String(body['msg'] ?? body['code'])}）。`);
  }
  assertEcho(body['param'], request);
  const data = body['data'];
  if (!Array.isArray(data)) {
    throw new GfexError('upstream-error', '广期所日行情的 data 不是数组。');
  }
  const rows: GfexRow[] = [];
  for (const one of data) {
    if (!isRow(one)) {
      throw new GfexError('upstream-error', `广期所日行情出现了不是对象的行：${JSON.stringify(one).slice(0, 120)}`);
    }
    if (isSummary(one)) continue;
    requireContract(one);
    rows.push(one);
  }
  return rows;
}

/** 一行的期货。 */
export function futuresOf(row: GfexRow): FuturesQuote {
  const product = row['varietyOrder'] as string;
  const deliveryMonth = row['delivMonth'] as string;
  const turnover = cellOf(row, 'turnover');
  return {
    symbol: `${product}${deliveryMonth}`,
    product,
    deliveryMonth,
    open: priceOf(row, 'open'),
    high: priceOf(row, 'high'),
    low: priceOf(row, 'low'),
    close: priceOf(row, 'close'),
    settle: priceOf(row, 'clearPrice'),
    prevSettle: priceOf(row, 'lastClear'),
    volume: cellOf(row, 'volumn'),
    openInterest: cellOf(row, 'openInterest'),
    openInterestChange: cellOf(row, 'diffI'),
    turnover: turnover === null ? null : turnover * 10_000,
  };
}

/** 一行的期权。 */
export function optionOf(row: GfexRow): OptionQuote {
  const symbol = row['delivMonth'] as string;
  const match = OPTION_CODE.exec(symbol);
  if (match === null) {
    throw new GfexError('upstream-error', `广期所期权代码「${symbol}」解析不了，格式可能已变。`);
  }
  const turnover = cellOf(row, 'turnover');
  const impliedVolatility = row['impliedVolatility'] === undefined ? undefined : cellOf(row, 'impliedVolatility');
  return {
    symbol,
    product: row['varietyOrder'] as string,
    underlying: `${match[1] ?? ''}${match[2] ?? ''}`,
    right: match[3] === 'P' ? 'put' : 'call',
    strike: Number(match[4]),
    open: priceOf(row, 'open'),
    high: priceOf(row, 'high'),
    low: priceOf(row, 'low'),
    close: priceOf(row, 'close'),
    settle: priceOf(row, 'clearPrice'),
    prevSettle: priceOf(row, 'lastClear'),
    volume: cellOf(row, 'volumn'),
    openInterest: cellOf(row, 'openInterest'),
    openInterestChange: cellOf(row, 'diffI'),
    turnover: turnover === null ? null : turnover * 10_000,
    delta: cellOf(row, 'delta'),
    ...(impliedVolatility === undefined ? {} : { impliedVolatility }),
  };
}
