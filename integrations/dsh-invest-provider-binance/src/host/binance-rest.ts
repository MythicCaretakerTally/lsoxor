// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * Binance REST 的公共部分:签名、凭据解析、数字/行的宽松读取、交易对过滤器。
 *
 * 现货(`/api/v3`)与 USDⓈ-M 永续(`/fapi/v1`)的协议在**这四件事**上完全一致,
 * 差异只在路径、过滤器拼写与订单响应字段。把这些复制两份的代价是
 * **签名/精度/错误映射会各自漂移** —— 一边修了,另一边还是旧的。两个执行器因此
 * 共用这一层,各自只保留市场特有的映射。
 *
 * 凭据仍然只从环境变量或账户存储读取;这里不写盘、不日志。
 *
 * @module dsh-invest/host/trading/binance-rest
 */

import { createHmac } from 'node:crypto';
import type { OrderStatusView, TradingAccount } from 'dsh-invest';
import { executionError, type ExecutionErrorCode } from './execution-error.ts';

/** 最小 fetch 面,便于测试注入。 */
export interface BinanceFetchResponse {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
}

/** fetch 形状。 */
export type BinanceFetch = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; signal?: AbortSignal },
) => Promise<BinanceFetchResponse>;

/** 一个账户的凭据。 */
export interface BinanceCredentials {
  readonly key: string;
  readonly secret: string;
}

/** 环境变量前缀的出厂值(现货与永续各一套)。 */
export interface CredentialPrefixDefaults {
  readonly live: string;
  readonly testnet: string;
}

/**
 * Binance 业务码 / HTTP 状态 → 执行面封闭码。
 *
 * 401/403 与 -1021/-1022 是凭据/签名问题（unauthorized）；-2010/-2011/-2019
 * 是交易所明确拒单（rejected）；-1121 是标的不存在（not-covered）；其余 4xx
 * 与 5xx 都是上游/网关问题（venue-error）。私有串仍留在 message 里。
 * @param code - Binance 响应里的 `code`，没有时退回 HTTP 状态。
 * @returns 封闭执行错误码。
 */
function executionCodeOf(code: number): ExecutionErrorCode {
  if (code === 401 || code === 403 || code === -1021 || code === -1022) return 'unauthorized';
  // -2014/-2015 是 Binance 自己的「API-key 格式/权限无效」，常挂在 HTTP 401 下。
  if (code === -2014 || code === -2015) return 'unauthorized';
  if (code === -2010 || code === -2011 || code === -2019) return 'rejected';
  if (code === -1121) return 'not-covered';
  if (code === 400) return 'rejected';
  return 'venue-error';
}

/** 从账户里找凭据前缀:`credentialRef` 覆盖环境变量前缀。 */
export function credentialPrefixOf(account: TradingAccount, defaults: CredentialPrefixDefaults): string {
  const ref = account.credentialRef?.[account.mode === 'live' ? 'live' : 'testnet']?.trim();
  const fallback = account.mode === 'testnet' ? defaults.testnet : defaults.live;
  return ref === undefined || ref === '' ? fallback : ref;
}

/** 数字转成 Binance 接受的字符串,避免科学计数法。 */
export function numberText(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(12).replace(/0+$/, '').replace(/\.$/, '');
}

/**
 * 读一个可能是数字、也可能是数字字符串的字段。
 * @param record - 交易所返回的行。
 * @param key - 字段名。
 * @returns 有限数值；缺失或非数字时 undefined。
 */
export function fieldNumber(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key];
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/**
 * 交易所的订单状态 → 内部状态。认不出来的状态标 `unknown`，绝不猜成成交。
 * @param raw - `status` 字段的原文。
 * @returns 内部状态。
 */
export function orderStatusOf(raw: unknown): OrderStatusView['status'] {
  switch (raw) {
    case 'NEW':
    case 'PENDING_CANCEL':
      return 'open';
    case 'PARTIALLY_FILLED':
      return 'partial';
    case 'FILLED':
      return 'filled';
    case 'CANCELED':
      return 'canceled';
    case 'EXPIRED':
    case 'EXPIRED_IN_MATCH':
      return 'expired';
    case 'REJECTED':
      return 'rejected';
    default:
      return 'unknown';
  }
}

/**
 * 从成交流水里汇总手续费。
 *
 * 折不出来时返回 undefined 而不是 0：用 BNB 抵扣、或换成第三种资产结算的佣金，
 * 都是「不知道」，把它记成 0 会让 PnL 悄悄偏乐观。
 * @param rows - `myTrades` / `userTrades` 的行。
 * @param baseAsset - 基础资产。
 * @param quoteAsset - 计价资产。
 * @returns 折成计价币的手续费；有折不了的佣金时 undefined。
 */
export function feesFromTrades(
  rows: readonly Record<string, unknown>[],
  baseAsset: string,
  quoteAsset: string,
): number | undefined {
  if (rows.length === 0) return undefined;
  let total = 0;
  for (const row of rows) {
    const commission = fieldNumber(row, 'commission');
    if (commission === undefined) return undefined;
    if (commission === 0) continue;
    const asset = row['commissionAsset'];
    const price = fieldNumber(row, 'price') ?? 0;
    if (asset === quoteAsset) total += commission;
    else if (asset === baseAsset && price > 0) total += commission * price;
    else return undefined;
  }
  return total;
}

/** 一个交易对的精度约束。两个市场的过滤器拼写不同,这里归一到同一形状。 */
export interface SymbolFilters {
  readonly stepSize?: string;
  readonly marketStepSize?: string;
  readonly tickSize?: string;
  readonly minQty?: number;
  readonly marketMinQty?: number;
  readonly minNotional?: number;
  /**
   * COIN-M 的每张合约价值(USD)。数量按「张」计,所以名义价值必须乘它;
   * 现货与 USDⓈ-M 的 exchangeInfo 没有这个字段,保持 undefined。
   */
  readonly contractSize?: number;
}

/**
 * 按交易所步长向下取整。
 *
 * 商先收敛到 15 位有效数字再 floor:`1.9 / 0.001` 在二进制浮点里是
 * `1899.9999999999998`,直接 floor 会**少一个步长**(`1.899`),而 15 位有效数字
 * 足够远在 IEEE-754 噪声之外,不会把真正不足一格的 `1.9009` 抬成 `1.901`。
 */
export function formatStep(value: number, step: string | undefined): string {
  if (step === undefined) return numberText(value);
  const unit = Number(step);
  if (!Number.isFinite(unit) || unit <= 0) return numberText(value);
  const decimals = (step.split('.')[1] ?? '').length;
  const steps = Math.floor(Number((value / unit).toPrecision(15)));
  return (steps * unit).toFixed(Math.min(decimals, 12));
}

/** 构造参数。 */
export interface BinanceRestOptions {
  readonly env?: Record<string, string | undefined>;
  readonly fetch?: BinanceFetch;
  /**
   * 按账户取一次出站面。
   *
   * 每次请求都取,而不是在构造时定死:代理是**用户随时会改的设置**,而执行器
   * 是按工作区常驻的。构造时定死会让「改完代理要重启宿主」变成一条隐形的坑。
   */
  readonly fetchOf?: (account: TradingAccount) => Promise<BinanceFetch>;
  readonly now?: () => number;
  /** 单次请求时限;缺省 15 秒。挂住的上游不能把 probe/下单永远留在 pending。 */
  readonly timeoutMs?: number;
  /** 某个账户的接口 origin(现货/永续各一个)。 */
  readonly baseUrlOf: (account: TradingAccount) => string;
  /** 某个账户缺省的环境变量前缀。 */
  readonly credentialPrefixOf: (account: TradingAccount) => string;
}

/**
 * `exchangeInfo` 响应 → 一个标的的 {@link SymbolFilters}。
 *
 * 必须按 symbol 挑那一行:永续的 `exchangeInfo` **不认** `?symbol=`,无论请求
 * 哪个标的都回整张表,而表是按字母/上架顺序排的,第一行永远是 BTCUSDT。
 * 拿第一行当答案会让 DOGE 的步长(1)变成 BTC 的 0.001、价格被 0.1 的 tick
 * 取整成 0,并且最小名义按 50 判 —— 除了 BTC 什么都下不出去,报错还是
 * 误导性的 `binance-order-too-small`。现货会回单行,所以匹配不到时回退第一行。
 * @param body - `exchangeInfo` 的 JSON。
 * @param symbol - 交易面 symbol。
 * @returns 该标的的过滤器；只容许省略 symbol 的单行响应。
 */
export function symbolFiltersOf(body: unknown, symbol: string): SymbolFilters {
  const record = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {};
  const symbols = Array.isArray(record['symbols']) ? record['symbols'] : [];
  const wanted = symbol.toUpperCase();
  const matched = symbols.find((row): row is Record<string, unknown> => typeof row === 'object' && row !== null
    && String(row['symbol'] ?? '').toUpperCase() === wanted);
  const first = matched ?? (symbols.length === 1
    ? symbols.find((row): row is Record<string, unknown> => typeof row === 'object' && row !== null && row['symbol'] === undefined)
    : undefined);
  if (first === undefined) return {};
  let filters: SymbolFilters = {};
  const contractSize = fieldNumber(first, 'contractSize');
  if (contractSize !== undefined && contractSize > 0) filters = { ...filters, contractSize };
  const rows = Array.isArray(first['filters']) ? first['filters'] : [];
  for (const row of rows) {
    if (typeof row !== 'object' || row === null) continue;
    const filter = row as Record<string, unknown>;
    const type = filter['filterType'];
    if (type === 'LOT_SIZE') {
      filters = {
        ...filters,
        ...(typeof filter['stepSize'] === 'string' ? { stepSize: filter['stepSize'] } : {}),
        ...(typeof filter['minQty'] === 'string' ? { minQty: Number(filter['minQty']) } : {}),
      };
    }
    if (type === 'MARKET_LOT_SIZE') {
      filters = {
        ...filters,
        ...(typeof filter['stepSize'] === 'string' ? { marketStepSize: filter['stepSize'] } : {}),
        ...(typeof filter['minQty'] === 'string' ? { marketMinQty: Number(filter['minQty']) } : {}),
      };
    }
    if (type === 'PRICE_FILTER' && typeof filter['tickSize'] === 'string') filters = { ...filters, tickSize: filter['tickSize'] };
    // 现货叫 NOTIONAL/minNotional,永续叫 MIN_NOTIONAL/notional;两者都认。
    if (type === 'NOTIONAL' || type === 'MIN_NOTIONAL') {
      const minimum = fieldNumber(filter, 'minNotional') ?? fieldNumber(filter, 'notional');
      if (minimum !== undefined) filters = { ...filters, minNotional: minimum };
    }
  }
  return filters;
}

/** 共享的 REST 面。 */
export interface BinanceRest {
  credentialsOf(account: TradingAccount, supplied?: Readonly<Record<string, string>>): BinanceCredentials | undefined;
  request(account: TradingAccount, method: string, path: string, params?: Record<string, string>, credentials?: BinanceCredentials): Promise<unknown>;
  rowsOf(value: unknown, key: string): Record<string, unknown>[];
  arrayOf(value: unknown): Record<string, unknown>[];
  numberField(record: Record<string, unknown>, key: string): number | undefined;
  filtersFor(account: TradingAccount, symbol: string, path: string): Promise<SymbolFilters>;
}

const RECV_WINDOW = 5000;

/**
 * 造一个 Binance REST 面。
 * @param options - 注入点;生产环境用默认值。
 * @returns 共享的请求/解析面。
 */
export function createBinanceRest(options: BinanceRestOptions): BinanceRest {
  const env = options.env ?? process.env;
  const defaultFetch = options.fetch ?? (globalThis.fetch as unknown as BinanceFetch);
  const now = options.now ?? (() => Date.now());
  const timeoutMs = options.timeoutMs ?? 15_000;
  const filterCache = new Map<string, SymbolFilters>();
  /**
   * 本机时钟与交易所的偏差(按 origin 缓存)。
   *
   * Binance 用 `timestamp + recvWindow` 拒签:-1021 的成因是本机时钟偏了
   * 几秒。把 -1021 当权限错误会让一次本来能成功的 probe 看起来像密钥坏了。
   */
  const timeOffsets = new Map<string, { offset: number; at: number }>();
  const TIME_CACHE_MS = 5 * 60_000;

  async function fetchFor(account: TradingAccount): Promise<BinanceFetch> {
    return options.fetchOf === undefined ? defaultFetch : await options.fetchOf(account);
  }

  function credentialsOf(account: TradingAccount, supplied?: Readonly<Record<string, string>>): BinanceCredentials | undefined {
    if (supplied?.['apiKey'] !== undefined && supplied['apiSecret'] !== undefined
      && supplied['apiKey'] !== '' && supplied['apiSecret'] !== '') {
      return { key: supplied['apiKey'], secret: supplied['apiSecret'] };
    }
    const prefix = options.credentialPrefixOf(account);
    const key = env[`${prefix}_API_KEY`];
    const secret = env[`${prefix}_API_SECRET`];
    return key === undefined || key === '' || secret === undefined || secret === '' ? undefined : { key, secret };
  }

  /** 读一次服务器时间,得到「本机 → 交易所」的偏移。失败时 0(退回本机时钟)。 */
  async function timeOffsetFor(account: TradingAccount, requestPath: string): Promise<number> {
    const origin = options.baseUrlOf(account);
    const cached = timeOffsets.get(origin);
    if (cached !== undefined && now() - cached.at < TIME_CACHE_MS) return cached.offset;
    /*
     * COIN-M 与 USDⓈ-M 共用 testnet 主机,只看 origin 分不出来。时间端点跟着
     * 刚才失败的那条请求的 API 前缀走,那比从账户 id 里读市场更直接。
     */
    const timePath = requestPath.startsWith('/dapi')
      ? '/dapi/v1/time'
      : requestPath.startsWith('/fapi')
        ? '/fapi/v1/time'
        : '/api/v3/time';
    try {
      const response = await (await fetchFor(account))(`${origin}${timePath}`, {
        method: 'GET',
        signal: AbortSignal.timeout(timeoutMs),
      });
      const body = await response.json().catch(() => undefined);
      const record = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {};
      const serverTime = typeof record['serverTime'] === 'number' ? record['serverTime'] : undefined;
      if (!response.ok || serverTime === undefined) return cached?.offset ?? 0;
      const offset = serverTime - now();
      timeOffsets.set(origin, { offset, at: now() });
      return offset;
    } catch {
      return cached?.offset ?? 0;
    }
  }

  async function request(
    account: TradingAccount,
    method: string,
    path: string,
    params: Record<string, string> = {},
    credentials?: BinanceCredentials,
  ): Promise<unknown> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const query = new URLSearchParams(params);
      if (credentials !== undefined) {
        // 先按已知偏移签;没有偏移就用本机时钟。-1021 才去对时,正常路径不多打一次
        // `/time`(交易所对签名请求本来就有频率限制)。
        const offset = timeOffsets.get(options.baseUrlOf(account))?.offset ?? 0;
        query.set('timestamp', String(now() + offset));
        query.set('recvWindow', String(RECV_WINDOW));
        const signature = createHmac('sha256', credentials.secret).update(query.toString()).digest('hex');
        query.set('signature', signature);
      }
      const url = `${options.baseUrlOf(account)}${path}?${query.toString()}`;
      const headers: Record<string, string> = {};
      if (credentials !== undefined) headers['X-MBX-APIKEY'] = credentials.key;
      const response = await (await fetchFor(account))(url, { method, headers, signal: AbortSignal.timeout(timeoutMs) });
      const body = await response.json().catch(() => undefined);
      if (!response.ok) {
        const record = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {};
        const code = typeof record['code'] === 'number' ? record['code'] : response.status;
        const message = typeof record['msg'] === 'string' ? record['msg'] : 'request failed';
        // -1021 = timestamp 落在 recvWindow 之外。丢缓存、重新对时,只重试一次。
        if (code === -1021 && credentials !== undefined && attempt === 0) {
          timeOffsets.delete(options.baseUrlOf(account));
          await timeOffsetFor(account, path);
          continue;
        }
        throw executionError(executionCodeOf(code), `binance-error-${code}: ${message}`);
      }
      return body;
    }
    throw executionError('unauthorized', 'binance-error--1021: timestamp outside recvWindow');
  }

  function rowsOf(value: unknown, key: string): Record<string, unknown>[] {
    const record = typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};
    return arrayOf(record[key]);
  }

  function arrayOf(value: unknown): Record<string, unknown>[] {
    return Array.isArray(value)
      ? value.filter((row): row is Record<string, unknown> => typeof row === 'object' && row !== null)
      : [];
  }

  function numberField(record: Record<string, unknown>, key: string): number | undefined {
    return fieldNumber(record, key);
  }

  async function filtersFor(account: TradingAccount, symbol: string, path: string): Promise<SymbolFilters> {
    const cacheKey = `${account.mode}:${path}:${symbol}`;
    const cached = filterCache.get(cacheKey);
    if (cached !== undefined) return cached;
    let filters: SymbolFilters = {};
    try {
      filters = symbolFiltersOf(await request(account, 'GET', path, { symbol }), symbol);
    } catch {
      // 拿不到 exchangeInfo 时保留旧行为,由交易所自己校验精度。
    }
    if (Object.keys(filters).length > 0) filterCache.set(cacheKey, filters);
    return filters;
  }

  return { credentialsOf, request, rowsOf, arrayOf, numberField, filtersFor };
}
