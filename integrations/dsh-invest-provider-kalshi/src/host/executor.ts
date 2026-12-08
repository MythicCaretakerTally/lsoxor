// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * Kalshi 交易执行器（live / testnet）。
 *
 * 只走官方 v2 写端点：`/portfolio/events/orders` 的下单/撤单；旧
 * `/portfolio/orders` 的写端点已返回 410。读侧用 `/portfolio/orders`、
 * `/portfolio/balance`、`/portfolio/positions`、`/markets/{ticker}`。
 *
 * **方向**：核心的 `buy`/`sell` 是「买/卖 YES」。Kalshi 的 `book_side` 正是
 * YES 单边本：`bid` = 买 YES、`ask` = 卖 YES（卖 YES 等价于买 NO）。所以
 * buy → bid、sell → ask，价格永远直接送 YES 价格，不做 `1 - p` 换算。
 *
 * **持仓**：Kalshi 的 `position_fp` 是带符号的 YES 张数（正 = 多 YES，负 = 空
 * YES = 多 NO）。核心的 HoldingView 也接受带符号数量，这里原样保留，不拆成
 * 两行、不把负数翻成正的 NO 行 —— 交易所账本就是这一本。
 *
 * @module dsh-invest-provider-kalshi/host/executor
 */

import { Buffer } from 'node:buffer';
import type {
  CredentialTarget,
  HoldingView,
  OrderFill,
  OrderForm,
  OrderFormEntry,
  OrderIntent,
  OrderModification,
  OrderStatusView,
  ProviderCredentials,
  RestingOrder,
  TradingAccount,
  TradingExecutor,
} from 'dsh-invest';
import {
  API_PREFIX,
  MARKET_KEY,
  USER_AGENT,
  VENUE_ID,
  WS_PATH,
  WS_URL_DEMO,
  WS_URL_LIVE,
} from '../shared/descriptor.ts';
import { riskNotional, checkMarket } from './rules.ts';
import { parseFill, parseSettlement, balanceOfResponse, checkTradeScope, checkAccountRow, tradingOrigin } from './portfolio.ts';
import { parseTicker } from './ticker.ts';
import { executionError, type ExecutionErrorCode } from './execution-error.ts';
import {
  KALSHI_CREDENTIAL_FIELDS,
  MISSING_CREDENTIALS_MESSAGE,
  resolveKalshiCredentials,
} from './credentials.ts';
import { authHeadersOf, type KalshiCredentials } from './trading-auth.ts';
import { openKalshiSocket, type KalshiSocketFactory } from './websocket.ts';

/** 一次出站调用（已带签名头）。 */
export interface KalshiFetchInit {
  readonly signal?: AbortSignal;
  readonly redirect?: 'error';
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly body?: string;
}

/** 出站响应只需要状态与原文。 */
export interface KalshiFetchResponse {
  readonly status: number;
  text(): Promise<string>;
}

/** 执行器自己的出站面（宿主把 EgressFetch 折成这个形状）。 */
export type KalshiFetch = (url: string, init: KalshiFetchInit) => Promise<KalshiFetchResponse>;

/** 构造参数。 */
export interface KalshiExecutorOptions {
  readonly mode?: 'live' | 'testnet';
  /** provider 自己的凭据面；缺省时只读环境变量（live 或 demo 两组）。 */
  readonly credentials?: ProviderCredentials;
  /** 按账户取一次出站面（代理设置随时可改）。 */
  readonly fetchOf?: (account: TradingAccount) => Promise<KalshiFetch>;
  /** 注入的固定出站面（测试；与 `fetchOf` 二选一）。 */
  readonly fetch?: KalshiFetch;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly now?: () => number;
  /** 覆盖 REST origin（测试/镜像）。 */
  readonly origin?: string;
  /** 覆盖 WebSocket URL（测试）。 */
  readonly wsUrl?: string;
  /** 注入的 WebSocket 工厂（测试）。 */
  readonly connect?: KalshiSocketFactory;
  readonly warn?: (message: string) => void;
  readonly pageSize?: number;
  readonly maxOrderPages?: number;
  readonly maxPositionPages?: number;
  readonly pingIntervalMs?: number;
  readonly pongTimeoutMs?: number;
}

/** 账户私有推送的事件（与核心的 ExecutorAccountEvent 结构一致）。 */
export interface KalshiAccountEvent {
  readonly kind: 'account' | 'order';
  readonly at: number;
  readonly clientOrderId?: string;
}

/** 订阅的私有频道（文档里的名字是 `fill`，不是 `user_fills`）。 */
export const USER_CHANNELS = ['user_orders', 'fill', 'market_positions'] as const;

const ORDERS_WRITE_PATH = `${API_PREFIX}/portfolio/events/orders`;
const ORDERS_READ_PATH = `${API_PREFIX}/portfolio/orders`;
const BALANCE_PATH = `${API_PREFIX}/portfolio/balance`;
const POSITIONS_PATH = `${API_PREFIX}/portfolio/positions`;
const MARKETS_PATH = `${API_PREFIX}/markets`;

/** 执行器向接口报出的默认 TIF 字符串；核心的 GTC/IOC/FOK 与之同名不同形。 */
const TIF_API = {
  GTC: 'good_till_canceled',
  IOC: 'immediate_or_cancel',
  FOK: 'fill_or_kill',
} as const;

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/** 定时器 unref；DOM 类型里没有它。 */
function unref(handle: ReturnType<typeof setTimeout>): void {
  (handle as unknown as { unref?: () => void }).unref?.();
}

/** Kalshi 的固定小数点字符串 → 数字。 */
function fixedOf(value: unknown): number | undefined {
  return numberOf(value);
}

/** 请求 URL 的 query 拼法；undefined 的键省略。 */
function withQuery(path: string, query: Readonly<Record<string, string | number | undefined>> | undefined): string {
  if (query === undefined) return path;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === '') continue;
    params.set(key, String(value));
  }
  const text = params.toString();
  return text === '' ? path : `${path}?${text}`;
}

// 上游和代理可能在错误文本里回显请求头。只读影响幂等判定的封闭错误码。
function duplicateOrder(text: string): boolean {
  try {
    const envelope = recordOf(JSON.parse(text));
    const code = recordOf(envelope?.['error'])?.['code'] ?? envelope?.['code'];
    return code === 'order_in_progress' || code === 'order_already_exists';
  } catch {
    return false;
  }
}

/** HTTP 状态 → 封闭执行码。写单的 408/5xx 是「结果未知」，读请求的则只是上游故障。 */
function codeOfHttpStatus(status: number, orderWrite: boolean): ExecutionErrorCode {
  if (status === 401 || status === 403) return 'unauthorized';
  if (status === 404) return 'not-covered';
  if (status === 400 || status === 409 || status === 410 || status === 422) return 'rejected';
  if (status === 429) return 'venue-error';
  if (status === 408 || status >= 500) return orderWrite ? 'unknown' : 'venue-error';
  if (status >= 400) return 'rejected';
  return 'venue-error';
}

/** 订单/成交对象里的方向（book_side 是 YES 单边本）→ 核心的 buy/sell。 */
function sideOfOrder(row: Record<string, unknown>): 'buy' | 'sell' | undefined {
  const book = textOf(row['book_side'])?.toLowerCase();
  if (book === 'bid') return 'buy';
  if (book === 'ask') return 'sell';
  const action = textOf(row['action'])?.toLowerCase();
  const outcome = textOf(row['outcome_side'])?.toLowerCase() ?? textOf(row['side'])?.toLowerCase();
  if (outcome !== 'yes' && outcome !== 'no') return undefined;
  if (action === 'buy') return outcome === 'yes' ? 'buy' : 'sell';
  if (action === 'sell') return outcome === 'no' ? 'buy' : 'sell';
  return undefined;
}

/**
 * Kalshi 的 Order 状态 → 核心状态。
 *
 * 只认 `resting` / `canceled` / `executed`；其余（含缺 status）一律 `unknown`，
 * 绝不默认成成交。`resting` 且有成交量是 `partial`。
 * @param raw - Order 对象或状态字符串。
 * @returns 核心的订单状态。
 */
export function orderStatusOf(raw: unknown): OrderStatusView['status'] {
  const row = recordOf(raw);
  const status = (typeof raw === 'string' ? raw : textOf(row?.['status']))?.toLowerCase();
  if (status === 'executed') return 'filled';
  if (status === 'canceled' || status === 'cancelled') return 'canceled';
  if (status === 'resting') {
    const filled = fixedOf(row?.['fill_count_fp']);
    return filled !== undefined && filled > 0 ? 'partial' : 'open';
  }
  return 'unknown';
}

/**
 * 把一张 Kalshi Order 折成 OrderStatusView。
 *
 * `filledNotional` 用 `filledQty × yes_price_dollars`：Order 没有均价字段，
 * `taker_fill_cost_dollars` / `maker_fill_cost_dollars` 是「成本」口径（卖单的
 * 方向相反），不能直接当收入/名义用。价格优先取订单自己的 yes 价，缺省用传进来
 * 的挂单价。字段不全时返回 `unknown`，不把未知说成成交。
 * @param raw - Order 对象。
 * @param fallback - 缺字段时的本地基准（通常来自 RestingOrder）。
 * @returns 订单状态视图。
 */
export function orderStatusViewOf(
  raw: unknown,
  fallback: {
    readonly price?: number;
    readonly filledQty?: number;
    readonly filledNotional?: number;
    readonly venueOrderId?: string;
  } = {},
): OrderStatusView {
  const previous = {
    status: 'unknown' as const,
    filledQty: fallback.filledQty ?? 0,
    filledNotional: fallback.filledNotional ?? (fallback.filledQty ?? 0) * (fallback.price ?? 0),
    ...(fallback.venueOrderId === undefined ? {} : { venueOrderId: fallback.venueOrderId }),
  };
  const row = recordOf(raw);
  if (row === undefined) return previous;
  const filled = fixedOf(row['fill_count_fp']);
  if (filled === undefined || filled < 0) return previous;
  const status = orderStatusOf(row);
  if (status === 'unknown') return previous;
  if (status === 'filled' && filled === 0) return previous;
  const yesPrice = fixedOf(row['yes_price_dollars']);
  const price = yesPrice !== undefined && yesPrice > 0 ? yesPrice : (fallback.price ?? 0);
  const filledNotional = filled > 0 ? filled * price : 0;
  const takerFee = fixedOf(row['taker_fees_dollars']);
  const makerFee = fixedOf(row['maker_fees_dollars']);
  const feeNotional = takerFee === undefined && makerFee === undefined
    ? undefined
    : (takerFee ?? 0) + (makerFee ?? 0);
  const venueOrderId = textOf(row['order_id']) ?? fallback.venueOrderId;
  return {
    status,
    filledQty: filled,
    filledNotional,
    ...(feeNotional === undefined ? {} : { feeNotional }),
    ...(venueOrderId === undefined ? {} : { venueOrderId }),
  };
}

/**
 * 挂单行 → 核心的 `openOrders` 行（同时给 `orderId` 与 `venueOrderId`）。
 * @param raw - Kalshi Order 对象。
 * @returns 行；缺关键字段时 undefined。
 */
export function openOrderRowOf(raw: unknown): Record<string, unknown> | undefined {
  const row = recordOf(raw);
  if (row === undefined) return undefined;
  const orderId = textOf(row['order_id']);
  const ticker = textOf(row['ticker']);
  if (orderId === undefined || ticker === undefined) return undefined;
  const filled = fixedOf(row['fill_count_fp']) ?? 0;
  const qty = fixedOf(row['initial_count_fp']);
  const price = fixedOf(row['yes_price_dollars']);
  const side = sideOfOrder(row);
  const type = textOf(row['type']);
  const status = orderStatusOf(row);
  if (status !== 'open' && status !== 'partial') return undefined;
  return {
    // 我们的单同时写 client_order_id；别的系统下的单可能没有，就退回交易所 id。
    clientOrderId: textOf(row['client_order_id']) ?? orderId,
    id: orderId,
    orderId,
    venueOrderId: orderId,
    instrument: { venue: VENUE_ID, ticker, market: MARKET_KEY },
    ...(side === undefined ? {} : { side }),
    ...(qty === undefined ? {} : { qty }),
    ...(price === undefined ? {} : { price }),
    filledQty: filled,
    status,
    ...(type === 'limit' || type === 'market' ? { type } : {}),
  };
}

/** 下单意图规整后的字段（校验与 body 共用一份）。 */
interface OrderTerms {
  readonly ticker: string;
  readonly side: 'bid' | 'ask';
  readonly count: string;
  readonly countValue: number;
  readonly price: string;
  readonly priceValue: number;
  readonly type: 'limit' | 'market';
  readonly timeInForce: 'GTC' | 'IOC' | 'FOK';
  readonly tifApi: (typeof TIF_API)[keyof typeof TIF_API];
  readonly postOnly: boolean;
  readonly reduceOnly: boolean;
}

/**
 * 校验并规整一张订单。不碰网络、不读凭据。
 * @param intent - 核心订单意图。
 * @returns 规整后的字段。
 */
export function orderTermsOf(intent: OrderIntent): OrderTerms {
  if (intent.instrument.venue.toLowerCase() !== VENUE_ID || (intent.instrument.market && intent.instrument.market !== MARKET_KEY)) {
    throw executionError('not-covered', `kalshi-instrument-venue-invalid: ${intent.instrument.venue}`);
  }
  const ticker = parseTicker(intent.instrument.ticker);
  if (ticker === undefined) {
    throw executionError('not-covered', `kalshi-instrument-invalid: ${intent.instrument.ticker}`);
  }
  if (intent.side !== 'buy' && intent.side !== 'sell') {
    throw executionError('rejected', `kalshi-order-side-invalid: ${String(intent.side)}`);
  }
  if (!/^[A-Za-z0-9_:+=/\-]{1,64}$/.test(intent.clientOrderId)) throw executionError('rejected', 'kalshi-client-order-id-invalid');
  if (intent.notional !== undefined || intent.session !== undefined || (intent.leverage !== undefined && intent.leverage !== 1)) {
    throw executionError('not-covered', 'kalshi-order-feature-unsupported');
  }
  if (!Number.isFinite(intent.qty) || intent.qty <= 0) {
    throw executionError('rejected', 'kalshi-order-qty-invalid');
  }
  // 合约数量最小粒度 0.01；不做隐式取整，免得实际下单量与用户意图不同。
  const scaledQty = Math.round(intent.qty * 100);
  if (!Number.isSafeInteger(scaledQty) || scaledQty <= 0 || Math.abs(intent.qty * 100 - scaledQty) > 1e-9) {
    throw executionError('rejected', 'kalshi-order-qty-precision: 合约数量最多两位小数');
  }
  const countValue = scaledQty / 100;
  if (intent.trailingStop !== undefined || (Number.isFinite(intent.stopPrice) && (intent.stopPrice ?? 0) > 0)) {
    throw executionError('rejected', 'kalshi-conditional-order-unsupported');
  }
  const rawPrice = intent.type === 'limit' ? intent.limitPrice : intent.referencePrice;
  if (!Number.isFinite(rawPrice) || rawPrice <= 0 || rawPrice >= 1) {
    throw executionError('rejected', 'kalshi-order-price-invalid: YES 价格必须在 (0,1) 美元之间');
  }
  const priceText = rawPrice.toFixed(4);
  const priceValue = Number(priceText);
  if (priceValue <= 0 || priceValue >= 1 || Math.abs(priceValue - rawPrice) > 1e-12) {
    throw executionError('rejected', 'kalshi-order-price-precision: 价格最多四位小数');
  }
  const requestedTif = intent.type === 'market' ? 'IOC' : (intent.timeInForce ?? 'GTC');
  if (requestedTif !== 'GTC' && requestedTif !== 'IOC' && requestedTif !== 'FOK') {
    throw executionError('rejected', `kalshi-order-tif-invalid: ${String(requestedTif)}`);
  }
  const postOnly = intent.postOnly === true;
  if (postOnly && (intent.type !== 'limit' || requestedTif !== 'GTC')) {
    throw executionError('rejected', 'kalshi-post-only-requires-gtc-limit');
  }
  const reduceOnly = intent.reduceOnly === true;
  if (reduceOnly && requestedTif !== 'IOC') {
    throw executionError('rejected', 'kalshi-reduce-only-requires-ioc');
  }
  return {
    ticker,
    side: intent.side === 'buy' ? 'bid' : 'ask',
    count: countValue.toFixed(2),
    countValue,
    price: priceText,
    priceValue,
    type: intent.type,
    timeInForce: requestedTif,
    tifApi: TIF_API[requestedTif],
    postOnly,
    reduceOnly,
  };
}

/** 一次请求的客户端（凭据 + 出站面 + origin）。 */
interface Client {
  readonly account: TradingAccount;
  readonly credentials: KalshiCredentials & { readonly subaccount: number };
  readonly fetch: KalshiFetch;
  readonly origin: string;
  readonly now: () => number;
}

/** 订单对象的匹配 key（client_order_id 或 order_id）。 */
function isOurOrder(row: Record<string, unknown>, clientOrderId: string, venueOrderId?: string): boolean {
  const own = textOf(row['client_order_id']);
  const id = textOf(row['order_id']);
  // 客户单号只在同一分片的挂单期间唯一，已知场内号时不允许回退到另一张同名单。
  if (venueOrderId !== undefined) return id === venueOrderId;
  return (own ?? id) === clientOrderId;
}

export interface KalshiExecutor extends TradingExecutor {
  portfolioHistory(account: TradingAccount, range: { from: number; to: number; ticker?: string }): Promise<{
    fills: ReturnType<typeof parseFill>[];
    settlements: ReturnType<typeof parseSettlement>[];
  }>;
}

/**
 * 造 Kalshi 的 live/testnet 执行器。
 *
 * `id` / `mode` / `modes` / `venue` / `marketType` 由切面覆盖；这里给的是与
 * 模式无关的能力声明。构造本身不读凭据、不发请求、不建连接。
 * @param options - 出站面、凭据、时钟与测试注入。
 * @returns 执行器。
 */
export function createKalshiExecutor(options: KalshiExecutorOptions = {}): KalshiExecutor {
  const now = options.now ?? (() => Date.now());
  const env = options.env ?? process.env;
  const pageSize = Math.max(1, Math.min(1000, options.pageSize ?? 200));
  const maxOrderPages = Math.max(1, options.maxOrderPages ?? 10);
  const maxPositionPages = Math.max(1, options.maxPositionPages ?? 10);
  const warn = options.warn ?? (() => { /* 静默 */ });

  const fetchFor = async (account: TradingAccount): Promise<KalshiFetch> => {
    if (options.fetchOf !== undefined) return await options.fetchOf(account);
    if (options.fetch !== undefined) return options.fetch;
    throw executionError('venue-error', 'kalshi-fetch-missing: 执行器没有出站面');
  };

  const credentialValuesOf = async (account: TradingAccount): Promise<Readonly<Record<string, string>> | undefined> => {
    if (options.credentials === undefined) return undefined;
    const target: CredentialTarget = {
      id: account.id,
      mode: account.mode,
      ...(account.connectionId === undefined ? {} : { connectionId: account.connectionId }),
    };
    try {
      return await options.credentials.read(target);
    } catch {
      throw executionError('venue-error', 'kalshi-credentials-read-failed');
    }
  };

  const credentialsOf = async (account: TradingAccount) => {
    if ((account.mode !== 'live' && account.mode !== 'testnet') ||
        (options.mode !== undefined && account.mode !== options.mode) ||
        account.executorId !== `${account.mode}:${VENUE_ID}:${MARKET_KEY}`) {
      throw executionError('unauthorized', 'kalshi-account-mode-mismatch');
    }
    const values = await credentialValuesOf(account);
    return resolveKalshiCredentials(values, account.mode, env);
  };

  async function clientFor(account: TradingAccount): Promise<Client> {
    const credentials = await credentialsOf(account);
    if (credentials === undefined) throw executionError('unauthorized', MISSING_CREDENTIALS_MESSAGE);
    return {
      account,
      credentials,
      fetch: await fetchFor(account),
      origin: tradingOrigin(account.mode === 'testnet' ? 'testnet' : 'live', options.origin),
      now,
    };
  }

  /**
   * 发一次签名请求并解析 JSON。
   *
   * 签名错/密钥坏折成 unauthorized；写单的 408/5xx 折成 `unknown`（请求可能
   * 已到交易所，调用方不得自动重发）。
   */
  async function apiRequest(
    client: Client,
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    query?: Readonly<Record<string, string | number | undefined>>,
    body?: unknown,
  ): Promise<unknown> {
    const subaccount = client.credentials.subaccount;
    const scoped = path.startsWith(API_PREFIX + '/portfolio/') || path === API_PREFIX + '/historical/fills';
    const params = scoped && path !== ORDERS_WRITE_PATH ? { ...query, subaccount } : query;
    const url = `${client.origin}${withQuery(path, params)}`;
    if (path === ORDERS_WRITE_PATH && method === 'POST' && subaccount !== 0) body = { ...recordOf(body), subaccount };
    let headers: Record<string, string>;
    try {
      headers = authHeadersOf({
        credentials: client.credentials,
        method,
        path,
        timestampMs: client.now(),
      });
    } catch (error) {
      throw executionError('unauthorized', error instanceof Error ? error.message : 'kalshi-auth-failed');
    }
    const orderWrite = method !== 'GET' && path.startsWith(ORDERS_WRITE_PATH);
    const init: KalshiFetchInit = {
      method, signal: AbortSignal.timeout(10_000), redirect: 'error',
      headers: {
        ...headers,
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    };
    let response: KalshiFetchResponse;
    let text: string;
    try {
      response = await client.fetch(url, init);
      text = await response.text();
    } catch {
      throw executionError(orderWrite ? 'unknown' : 'venue-error', 'kalshi-request-failed: fetch failed');
    }
    if (response.status < 200 || response.status >= 300) {
      const code = orderWrite && response.status === 409 && duplicateOrder(text)
        ? 'unknown'
        : codeOfHttpStatus(response.status, orderWrite);
      const prefix = code === 'unknown' ? 'kalshi-order-outcome-unknown' : 'kalshi-http-error';
      throw executionError(code, `${prefix}: HTTP ${response.status}`);
    }
    if (text.trim() === '') return {};
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw executionError(orderWrite ? 'unknown' : 'venue-error', 'kalshi-response-invalid-json');
    }
  }

  /** 读一页订单，返回 `{ rows, nextCursor }`；形状不对就抛。 */
  async function orderPage(
    client: Client,
    query: Readonly<Record<string, string | number | undefined>>,
  ): Promise<{ rows: Record<string, unknown>[]; nextCursor?: string }> {
    const data = await apiRequest(client, 'GET', ORDERS_READ_PATH, query);
    const envelope = recordOf(data);
    const list = envelope?.['orders'];
    if (envelope === undefined || !Array.isArray(list)) {
      throw executionError('venue-error', 'kalshi-orders-response-invalid');
    }
    const rows: Record<string, unknown>[] = [];
    for (const item of list) {
      const row = recordOf(item);
      checkAccountRow(row, client.credentials.subaccount);
      rows.push(row);
    }
    const nextCursor = textOf(envelope['cursor']);
    return { rows, ...(nextCursor === undefined ? {} : { nextCursor }) };
  }

  /**
   * 找一张单。按 client_order_id 在列表里翻（有界分页）；不额外发单条 GET，
   * 这样「刚下的单读侧还看不到」时返回 undefined，由调用方按 unknown 处理。
   */
  async function findOrder(
    client: Client,
    match: (row: Record<string, unknown>) => boolean,
    ticker?: string,
  ): Promise<Record<string, unknown> | undefined> {
    let cursor: string | undefined;
    for (let page = 0; page < maxOrderPages; page += 1) {
      const { rows, nextCursor } = await orderPage(client, {
        limit: pageSize,
        ...(ticker === undefined ? {} : { ticker }),
        ...(cursor === undefined ? {} : { cursor }),
      });
      const found = rows.find(match);
      if (found !== undefined) return found;
      if (nextCursor === undefined || nextCursor === cursor) break;
      cursor = nextCursor;
    }
    return undefined;
  }

  /** 读余额并取出可用现金 / 组合价值。缺字段就抛（不能把读不到说成 0）。 */
  async function balanceOf(client: Client): Promise<{ cash: number; equity: number }> {
    const data = await apiRequest(client, 'GET', BALANCE_PATH);
    const balance = balanceOfResponse(recordOf(data));
    if (!balance) {
      throw executionError('venue-error', 'kalshi-balance-invalid: 缺少 balance_dollars / portfolio_value_dollars');
    }
    return balance;
  }

  async function authorize(client: Client): Promise<void> {
    const payload = await apiRequest(client, 'GET', API_PREFIX + '/api_keys');
    checkTradeScope(payload, client.credentials.keyId, client.credentials.subaccount, now());
  }

  async function preflight(client: Client, ticker: string, side: 'buy' | 'sell', qty: number, price: number, reduceOnly: boolean): Promise<void> {
    const risk = riskNotional(ticker, side, qty, price);
    await authorize(client);
    const response = await apiRequest(client, 'GET', MARKETS_PATH + '/' + encodeURIComponent(ticker));
    checkMarket(recordOf(recordOf(response)?.['market']), ticker, price, qty, now());
    const { cash } = await balanceOf(client);
    if (!reduceOnly && cash >= risk) return;

    // 平掉反向持仓不增加风险。以委托量为上界，跨市场净额和最终费用由撮合引擎裁定。
    const rows = await positionsOf(client, ticker);
    const row = rows.find((entry) => entry['ticker'] === ticker);
    const held = row === undefined ? 0 : fixedOf(row['position_fp']);
    if (held === undefined) throw executionError('venue-error', 'kalshi-position-invalid');
    const closing = Math.max(0, side === 'buy' ? -held : held);
    if (reduceOnly && qty > closing) throw executionError('rejected', 'kalshi-insufficient-position');
    if (qty > closing && cash < riskNotional(ticker, side, qty - closing, price)) {
      throw executionError('rejected', 'kalshi-insufficient-balance');
    }
  }

  /** 读全部持仓页（有界）。 */
  async function positionsOf(client: Client, ticker?: string): Promise<Record<string, unknown>[]> {
    const rows: Record<string, unknown>[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < maxPositionPages; page += 1) {
      const data = await apiRequest(client, 'GET', POSITIONS_PATH, {
        count_filter: 'position', ticker,
        limit: pageSize,
        ...(cursor === undefined ? {} : { cursor }),
      });
      const envelope = recordOf(data);
      const list = envelope?.['market_positions'];
      if (envelope === undefined || !Array.isArray(list)) {
        throw executionError('venue-error', 'kalshi-positions-response-invalid');
      }
      for (const item of list) {
        const row = recordOf(item);
        checkAccountRow(row, client.credentials.subaccount);
        rows.push(row);
      }
      const next = textOf(envelope['cursor']);
      if (next === undefined) break;
      if (next === cursor || page + 1 === maxPositionPages) throw executionError('venue-error', 'kalshi-positions-incomplete');
      cursor = next;
    }
    return rows;
  }

  /**
   * 当前 YES 价（只用于展示的 markPrice）。缺行情时返回 undefined，由调用方
   * 退回 avgPrice；行情失败不能让整份账户快照失败。
   */
  async function markPriceOf(client: Client, ticker: string): Promise<number | undefined> {
    try {
      const data = await apiRequest(client, 'GET', `${MARKETS_PATH}/${encodeURIComponent(ticker)}`);
      const market = recordOf(recordOf(data)?.['market']);
      if (market === undefined) return undefined;
      const last = fixedOf(market['last_price_dollars']);
      if (last !== undefined && last > 0) return last;
      const bid = fixedOf(market['yes_bid_dollars']);
      const ask = fixedOf(market['yes_ask_dollars']);
      if (bid !== undefined && ask !== undefined && bid > 0 && ask > 0 && ask >= bid) {
        return (bid + ask) / 2;
      }
      return undefined;
    } catch {
      return undefined;
    }
  }

  /** 一条订单的凭证来源：自己下的单用 client_order_id；外部单退回 venue id。 */
  async function cancelOrderRow(client: Client, target: Record<string, unknown>): Promise<boolean> {
    const orderId = textOf(target['order_id']);
    const ticker = textOf(target['ticker']);
    const status = textOf(target['status'])?.toLowerCase();
    if (orderId === undefined || ticker === undefined) return false;
    if (status !== undefined && status !== 'resting') return false;
    try {
      await authorize(client);
      const canceled = recordOf(await apiRequest(client, 'DELETE', `${ORDERS_WRITE_PATH}/${encodeURIComponent(orderId)}`, {
        // 自动路由分片的关键：只给 order_id 不够（docs 明确要求 market_ticker）。
        market_ticker: ticker,
      }));
      const reduced = fixedOf(canceled?.['reduced_by']);
      const remaining = fixedOf(target['remaining_count_fp']);
      if (textOf(canceled?.['order_id']) !== orderId || reduced === undefined || reduced <= 0 || reduced !== remaining) {
        throw executionError('unknown', 'kalshi-cancel-unconfirmed');
      }
      return true;
    } catch (error) {
      // 404 可能是「已经没了」也可能是「发到了错的分片」；两种都不能说撤成功。
      if (error instanceof Error && (error as { code?: unknown }).code === 'not-covered') return false;
      throw error;
    }
  }

  async function readActivity<T>(client: Client, kind: 'fills' | 'settlements',
    query: Record<string, string | number | undefined>, parse: (row: Record<string, unknown>) => T,
    source: 'portfolio' | 'historical' = 'portfolio',
  ): Promise<T[]> {
    const result: T[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < maxOrderPages; page += 1) {
      const data = await apiRequest(client, 'GET', API_PREFIX + '/' + source + '/' + kind, { ...query, cursor, limit: pageSize });
      const envelope = recordOf(data);
      const rows = envelope?.[kind];
      if (!Array.isArray(rows)) throw executionError('venue-error', 'kalshi-activity-invalid');
      for (const item of rows) {
        const row = recordOf(item);
        checkAccountRow(row, client.credentials.subaccount);
        result.push(parse(row));
      }
      const rawCursor = envelope?.['cursor'];
      if (typeof rawCursor !== 'string' && (kind === 'fills' || rawCursor !== undefined)) {
        throw executionError('venue-error', 'kalshi-activity-cursor-invalid');
      }
      const next = textOf(rawCursor);
      if (!next) return result;
      if (next === cursor) break;
      cursor = next;
    }
    throw executionError('venue-error', 'kalshi-activity-incomplete');
  }

  async function fillsOf(client: Client, query: Record<string, string | number | undefined>, archiveUntil?: number) {
    const rows = await readActivity(client, 'fills', query, parseFill);
    if (archiveUntil !== undefined) {
      const archived = await readActivity(client, 'fills', { ...query, max_ts: archiveUntil }, parseFill, 'historical');
      rows.push(...archived);
    }
    const unique = new Map<string, ReturnType<typeof parseFill>>();
    for (const row of rows) {
      const previous = unique.get(row.fillId);
      if (previous && JSON.stringify(previous) !== JSON.stringify(row)) {
        throw executionError('venue-error', 'kalshi-fill-conflict');
      }
      unique.set(row.fillId, row);
    }
    return [...unique.values()].sort((a, b) => a.at - b.at);
  }

  async function confirmedStatus(client: Client, order: RestingOrder, row: Record<string, unknown>): Promise<OrderStatusView> {
    const unknown = orderStatusViewOf(undefined, order);
    const view = orderStatusViewOf(row, order);
    const ticker = parseTicker(order.instrument.ticker);
    if (!view.venueOrderId || view.filledQty > order.qty || view.filledQty < order.filledQty || view.status === 'unknown' ||
      row['ticker'] !== ticker || sideOfOrder(row) !== order.side) return unknown;
    if (view.filledQty === 0) return view;

    // 订单上的 YES 价是委托价。只对账真实逐笔，读侧落后或成交数量不符时不推进台账。
    const fills = await fillsOf(client, { order_id: view.venueOrderId });
    let qty = 0;
    let amount = 0;
    let fees = 0;
    for (const fill of fills) {
      if (fill.venueOrderId !== view.venueOrderId || fill.ticker !== ticker || fill.side !== order.side) return unknown;
      const lots = Math.round(fill.qty * 100);
      qty += lots;
      amount += lots * Math.round(fill.price * 10_000);
      fees += Math.round(fill.fee * 1_000_000);
    }
    if (qty / 100 !== view.filledQty || ![qty, amount, fees].every(Number.isSafeInteger)) return unknown;
    return { ...view, filledNotional: amount / 1_000_000, feeNotional: fees / 1_000_000 };
  }

  async function openOrders(account: TradingAccount): Promise<readonly unknown[]> {
    const client = await clientFor(account);
    const out: Record<string, unknown>[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < maxOrderPages; page += 1) {
      const { rows, nextCursor } = await orderPage(client, {
        status: 'resting',
        limit: pageSize,
        ...(cursor === undefined ? {} : { cursor }),
      });
      for (const row of rows) {
        if (textOf(row['status'])?.toLowerCase() !== 'resting') continue;
        const view = openOrderRowOf(row);
        if (!view) throw executionError('venue-error', 'kalshi-open-order-invalid');
        out.push(view);
      }
      if (nextCursor === undefined) break;
      if (nextCursor === cursor || page + 1 === maxOrderPages) throw executionError('venue-error', 'kalshi-open-orders-incomplete');
      cursor = nextCursor;
    }
    return out;
  }

  return {
    id: VENUE_ID,
    riskNotional,
    modes: ['live', 'testnet'],
    credentials: options.credentials,
    venue: VENUE_ID,
    marketType: MARKET_KEY,
    market: 'spot',
    accountKind: 'cash',
    supportsLeverage: false,
    // 卖 YES 在 Kalshi 上直接开 NO 仓（等价于做空 YES），不需要先持有合约。
    supportsShort: true,
    supportsTpSl: false,
    settleCurrency: 'USD',
    orderTypes: ['limit', 'market'],
    orderEntryTypes: ['limit', 'market'],
    timeInForces: ['GTC', 'IOC', 'FOK'],
    postOnly: true,
    credentialFields: KALSHI_CREDENTIAL_FIELDS,
    description: {
      zh: 'Kalshi 预测市场（testnet/live）',
      en: 'Kalshi prediction markets (testnet/live)',
    },

    async orderForm(input): Promise<OrderForm> {
      const ticker = parseTicker(input.ticker);
      if (ticker === undefined) throw executionError('not-covered', `kalshi-instrument-invalid: ${input.ticker}`);
      const entries: OrderFormEntry[] = [
        {
          type: 'limit',
          fields: ['price', 'timeInForce', 'postOnly', 'reduceOnly'],
          timeInForces: ['GTC', 'IOC', 'FOK'],
        },
        { type: 'market', reference: 'last', fields: ['reduceOnly'] },
      ];
      return {
        currency: 'USD',
        entries,
        quantity: { unit: 'share', minQty: 0.01, step: 0.01, precision: 2 },
        price: {},
        settlement: { days: 0 },
        feeds: ['book', 'ticker'],
        hints: [
          {
            zh: '价格是 YES 的美元价（0–1）；买 YES 用 bid，卖 YES 用 ask。',
            en: 'Price is the YES price in USD (0–1); buying YES uses bid and selling YES uses ask.',
          },
          {
            zh: '市价单按 IOC 提交；post-only 仅限 GTC 限价单，reduce-only 仅限 IOC。',
            en: 'Market orders are sent as IOC; post-only requires a GTC limit order and reduce-only requires IOC.',
          },
        ],
      };
    },

    previewOrder(intent) {
      try {
        const terms = orderTermsOf(intent);
        return Promise.resolve({
          qty: terms.countValue,
          price: terms.priceValue,
          notional: riskNotional(terms.ticker, intent.side, terms.countValue, terms.priceValue),
          issues: [],
        });
      } catch (error) {
        const price = intent.type === 'limit' ? intent.limitPrice : intent.referencePrice;
        return Promise.resolve({
          qty: Number.isFinite(intent.qty) ? intent.qty : 0,
          price: Number.isFinite(price) ? price : 0,
          notional: 0,
          issues: [error instanceof Error ? error.message : String(error)],
        });
      }
    },

    async place(intent: OrderIntent, account: TradingAccount): Promise<unknown> {
      if (intent.accountId !== account.id) throw executionError('unauthorized', 'kalshi-account-mismatch');
      const terms = orderTermsOf(intent);
      const client = await clientFor(account);
      await preflight(client, terms.ticker, intent.side, terms.countValue, terms.priceValue, terms.reduceOnly);
      const body = {
        ticker: terms.ticker,
        client_order_id: intent.clientOrderId,
        side: terms.side,
        count: terms.count,
        price: terms.price,
        time_in_force: terms.tifApi,
        // 当前没有 self-trade 偏好设置能给用户选；交易所默认是 taker_at_cross。
        self_trade_prevention_type: 'taker_at_cross',
        ...(terms.postOnly ? { post_only: true } : {}),
        ...(terms.reduceOnly ? { reduce_only: true } : {}),
      };
      const data = await apiRequest(client, 'POST', ORDERS_WRITE_PATH, undefined, body);
      const response = recordOf(data);
      const orderId = textOf(response?.['order_id']);
      const fillQty = fixedOf(response?.['fill_count']);
      const remaining = fixedOf(response?.['remaining_count']);
      if (response === undefined || orderId === undefined ||
        (response['client_order_id'] !== undefined && response['client_order_id'] !== intent.clientOrderId) || fillQty === undefined || remaining === undefined
        || fillQty < 0 || remaining < 0 || fillQty > terms.countValue + 1e-6
        || fillQty + remaining > terms.countValue + 1e-6) {
        // 201 但响应缺关键字段：单可能已经下出去了，绝不能说成交/挂单。
        throw executionError('unknown', 'kalshi-order-outcome-unknown: 下单响应缺少 order_id / fill_count / remaining_count');
      }
      const timestamp = numberOf(response['ts_ms']);
      const at = timestamp !== undefined && timestamp > 0 ? timestamp : client.now();
      const avgPrice = fillQty > 0 ? fixedOf(response['average_fill_price']) : undefined;
      if (fillQty > 0 && (avgPrice === undefined || avgPrice <= 0 || avgPrice >= 1)) {
        throw executionError('unknown', 'kalshi-order-outcome-unknown: 有成交但缺少 average_fill_price');
      }
      const avgFee = fixedOf(response['average_fee_paid']);
      const feeNotional = fillQty > 0 && avgFee !== undefined && avgFee >= 0 ? fillQty * avgFee : undefined;
      const filledNotional = fillQty > 0 && avgPrice !== undefined ? fillQty * avgPrice : 0;
      // reduce_only 可能把请求量压到当前持仓，交易所接受的量是 fill + remaining。
      const acceptedQty = Math.round((fillQty + remaining) * 100) / 100;

      if (remaining > 0 && terms.timeInForce !== 'GTC') throw executionError('unknown', 'kalshi-unexpected-resting');
      if (remaining > 0) {
        const resting: RestingOrder = {
          resting: true,
          clientOrderId: intent.clientOrderId,
          accountId: account.id,
          instrument: intent.instrument,
          side: intent.side,
          type: terms.type,
          entryType: terms.type,
          qty: acceptedQty,
          price: terms.priceValue,
          timeInForce: terms.timeInForce,
          ...(terms.postOnly ? { postOnly: true } : {}),
          filledQty: fillQty,
          filledNotional,
          ...(fillQty > 0 && avgPrice !== undefined ? { filledPrice: avgPrice } : {}),
          ...(feeNotional === undefined ? {} : { feeNotional }),
          venueOrderId: orderId,
          createdAt: at,
        };
        return resting;
      }

      if (fillQty > 0 && avgPrice !== undefined) {
        const fill: OrderFill = {
          clientOrderId: intent.clientOrderId,
          venueOrderId: orderId,
          accountId: account.id,
          instrument: intent.instrument,
          side: intent.side,
          qty: fillQty,
          price: avgPrice,
          notional: filledNotional,
          ...(feeNotional === undefined ? {} : { feeNotional }),
          at,
        };
        return fill;
      }

      // 201 且 fill_count=remaining_count=0：IOC/FOK 未成交。这是「明确没成交」，
      // 不是异常，但也不能当成成交 —— 交给核心按 rejected 收口。
      throw executionError(
        'rejected',
        `kalshi-order-unfilled: ${terms.type} ${terms.timeInForce} 没有成交`,
      );
    },

    async orderStatus(account: TradingAccount, order: RestingOrder): Promise<OrderStatusView> {
      if (order.accountId !== account.id) throw executionError('unauthorized', 'kalshi-account-mismatch');
      const client = await clientFor(account);
      const ticker = parseTicker(order.instrument.ticker);
      if (!ticker || order.instrument.venue.toLowerCase() !== VENUE_ID) throw executionError('not-covered', 'kalshi-instrument-invalid');
      const row = await findOrder(
        client,
        (item) => isOurOrder(item, order.clientOrderId, order.venueOrderId),
        ticker,
      );
      if (row === undefined) {
        // 读侧异步：刚下的单可能还没出现。保留上次已知的累计值，状态明确为
        // unknown，调用方不得据此写成成交或撤销。
        return {
          status: 'unknown',
          filledQty: order.filledQty,
          filledNotional: order.filledNotional ?? order.filledQty * order.price,
          ...(order.venueOrderId === undefined ? {} : { venueOrderId: order.venueOrderId }),
        };
      }
      return confirmedStatus(client, order, row);
    },

    async portfolioHistory(account, range) {
      if (!Number.isSafeInteger(range.from) || !Number.isSafeInteger(range.to) || range.from > range.to) {
        throw executionError('rejected', 'kalshi-history-range-invalid');
      }
      const ticker = range.ticker === undefined ? undefined : parseTicker(range.ticker);
      if (range.ticker !== undefined && !ticker) throw executionError('rejected', 'kalshi-history-ticker-invalid');
      const client = await clientFor(account);
      const query = { min_ts: Math.floor(range.from / 1000), max_ts: Math.ceil(range.to / 1000), ticker };
      const inRange = (row: { at: number; ticker: string }) => row.at >= range.from && row.at <= range.to &&
        (!ticker || row.ticker === ticker);
      const archive = recordOf(await apiRequest(client, 'GET', API_PREFIX + '/historical/cutoff'));
      const cutoff = Date.parse(textOf(archive?.['trades_created_ts']) ?? '');
      if (!Number.isFinite(cutoff)) throw executionError('venue-error', 'kalshi-history-cutoff-invalid');
      const archiveUntil = range.from < cutoff ? Math.min(query.max_ts, Math.ceil(cutoff / 1000)) : undefined;
      const fills = (await fillsOf(client, query, archiveUntil)).filter(inRange);
      const settlements = (await readActivity(client, 'settlements', query, parseSettlement)).filter(inRange);
      return { fills, settlements };
    },

    openOrders,

    async cancel(account: TradingAccount, clientOrderId: string, venueOrderId?: string): Promise<boolean> {
      const client = await clientFor(account);
      const target = await findOrder(client, (row) => isOurOrder(row, clientOrderId, venueOrderId));
      if (target === undefined) return false;
      return await cancelOrderRow(client, target);
    },

    async modify(
      account: TradingAccount,
      order: RestingOrder,
      change: OrderModification,
    ): Promise<OrderStatusView> {
      if (change.qty !== undefined && change.qty <= order.filledQty) {
        throw executionError('rejected', 'kalshi-modify-no-remaining');
      }
      if (change.postOnly === true) throw executionError('not-covered', 'kalshi-modify-post-only-unsupported');
      if (change.triggerPrice !== undefined) throw executionError('not-covered', 'kalshi-modify-trigger-unsupported');
      if (change.timeInForce !== undefined) throw executionError('not-covered', 'kalshi-modify-tif-unsupported');
      if (order.accountId !== account.id) throw executionError('unauthorized', 'kalshi-account-mismatch');
      const client = await clientFor(account);
      const ticker = parseTicker(order.instrument.ticker);
      if (!ticker || order.instrument.venue.toLowerCase() !== VENUE_ID) throw executionError('not-covered', 'kalshi-instrument-invalid');
      const target = await findOrder(
        client,
        (row) => isOurOrder(row, order.clientOrderId, order.venueOrderId),
        ticker,
      );
      if (target === undefined) throw executionError('rejected', 'kalshi-modify-order-not-found');
      const orderId = textOf(target['order_id']);
      const targetTicker = textOf(target['ticker']) ?? ticker;
      if (orderId === undefined || targetTicker === undefined) {
        throw executionError('venue-error', 'kalshi-modify-order-invalid');
      }
      const status = orderStatusOf(target);
      if (status !== 'open' && status !== 'partial') {
        throw executionError('rejected', 'kalshi-modify-order-not-open');
      }
      const side = sideOfOrder(target);
      if (side === undefined) throw executionError('venue-error', 'kalshi-modify-side-unknown');
      const current = await confirmedStatus(client, order, target);
      if (current.status === 'unknown') throw executionError('unknown', 'kalshi-modify-baseline-unknown');
      const filled = current.filledQty;
      const oldPrice = fixedOf(target['yes_price_dollars']) ?? order.price;
      const oldTotal = fixedOf(target['initial_count_fp']) ?? order.qty;
      const price = change.price ?? oldPrice;
      const total = change.qty ?? oldTotal;
      if (!Number.isFinite(price) || price <= 0 || price >= 1) {
        throw executionError('rejected', 'kalshi-modify-price-invalid: YES 价格必须在 (0,1) 美元之间');
      }
      if (!Number.isFinite(total) || total <= 0 || Math.abs(total * 100 - Math.round(total * 100)) > 1e-6) {
        throw executionError('rejected', 'kalshi-modify-count-invalid: 合约数量必须为正且最多两位小数');
      }
      if (total + 1e-9 < filled) throw executionError('rejected', 'kalshi-modify-count-below-filled');
      if (side !== order.side || targetTicker !== ticker) throw executionError('rejected', 'kalshi-modify-target-mismatch');
      if (total <= filled) throw executionError('rejected', 'kalshi-modify-no-remaining');
      await preflight(client, ticker, side, total - filled, price, false);
      const body = {
        ticker: targetTicker,
        side: side === 'buy' ? 'bid' : 'ask',
        price: price.toFixed(4),
        count: total.toFixed(2),
      };
      const data = await apiRequest(
        client,
        'POST',
        `${ORDERS_WRITE_PATH}/${encodeURIComponent(orderId)}/amend`,
        undefined,
        body,
      );
      const response = recordOf(data);
      if (response === undefined) throw executionError('unknown', 'kalshi-modify-response-invalid');
      // 只改价格并且未发生成交时，V2 允许省略两个数量字段。
      const priceOnly = total === oldTotal && response['fill_count'] == null && response['remaining_count'] == null;
      const fillDelta = priceOnly ? 0 : fixedOf(response['fill_count']);
      const remaining = priceOnly ? total - filled : fixedOf(response['remaining_count']);
      if (textOf(response['order_id']) !== orderId || fillDelta === undefined || remaining === undefined ||
          fillDelta < 0 || remaining < 0 || Math.abs(filled + fillDelta + remaining - total) > 1e-9) {
        throw executionError('unknown', 'kalshi-modify-unconfirmed');
      }
      const filledAfter = filled + fillDelta;
      const avgFill = fixedOf(response['average_fill_price']);
      if (fillDelta > 0 && (avgFill === undefined || avgFill <= 0 || avgFill >= 1)) {
        throw executionError('unknown', 'kalshi-modify-fill-invalid');
      }
      const prior = current.filledNotional;
      const filledNotional = Number((prior + fillDelta * (avgFill ?? 0)).toFixed(8));
      const deltaFee = fixedOf(response['average_fee_paid']);
      const priorFee = current.feeNotional ?? (filled === 0 ? 0 : undefined);
      const fee = priorFee !== undefined && (deltaFee !== undefined || !fillDelta)
        ? Number((priorFee + (deltaFee ?? 0) * fillDelta).toFixed(8)) : undefined;
      const finalStatus: OrderStatusView['status'] = remaining > 0
        ? (filledAfter > 0 ? 'partial' : 'open')
        : (filledAfter > 0 ? 'filled' : 'canceled');
      const responseOrderId = textOf(response['order_id']);
      return {
        status: finalStatus,
        filledQty: filledAfter,
        filledNotional,
        ...(fee === undefined ? {} : { feeNotional: fee }),
        ...(filled === order.filledQty && fillDelta > 0 && avgFill !== undefined && avgFill > 0 ? { incrementalPrice: avgFill } : {}),
        ...(responseOrderId === undefined && order.venueOrderId === undefined
          ? {}
          : { venueOrderId: responseOrderId ?? order.venueOrderId! }),
      };
    },

    async snapshot(account: TradingAccount): Promise<{ cash: number; availableCash: number; positions: readonly HoldingView[]; equity: number }> {
      const client = await clientFor(account);
      const balance = await balanceOf(client);
      const rows = await positionsOf(client);
      const positions: HoldingView[] = [];
      for (const row of rows) {
        const ticker = textOf(row['ticker']);
        const qty = fixedOf(row['position_fp']);
        const exposure = fixedOf(row['market_exposure_dollars']);
        if (ticker === undefined || qty === undefined || exposure === undefined) {
          throw executionError('venue-error', 'kalshi-position-invalid: 缺少 ticker / position_fp / market_exposure_dollars');
        }
        if (qty === 0) continue;
        // markPrice 与 avgPrice 都折成 YES 价：position_fp 是带符号的 YES 张数，
        // 核心用 (mark - avg) * qty 算浮盈。qty<0（空 YES = 多 NO）时
        // market_exposure_dollars/|qty| 是 NO 成本，折算成 YES 价是 1 - NO 成本；
        // 直接拿 NO 成本当 avgPrice 会让浮盈符号相反。固定点美元最多 6 位，
        // 折成 number 后收一次浮点尾巴。
        const avgPrice = qty < 0
          ? Number((1 - exposure / Math.abs(qty)).toFixed(6))
          : Number((exposure / Math.abs(qty)).toFixed(6));
        const markPrice = (await markPriceOf(client, ticker)) ?? avgPrice;
        positions.push({
          instrument: { venue: VENUE_ID, ticker, market: MARKET_KEY },
          qty,
          avgPrice,
          markPrice,
          // 名义敞口取绝对值（与 Binance 永续一致）；方向由 qty 的符号表达。
          notional: Number(((qty < 0 ? 1 - markPrice : markPrice) * Math.abs(qty)).toFixed(8)),
        });
      }
      return { cash: balance.cash, availableCash: balance.cash, equity: balance.equity, positions };
    },

    async probe(account: TradingAccount): Promise<{ state: 'connected' | 'unauthorized' | 'unreachable'; message?: string }> {
      try {
        const client = await clientFor(account);
        await balanceOf(client);
        await authorize(client);
        return { state: 'connected' };
      } catch (error) {
        const code = (error as { code?: unknown } | null)?.code;
        return {
          state: code === 'unauthorized' ? 'unauthorized' : 'unreachable',
          message: error instanceof Error ? error.message : 'kalshi probe failed',
        };
      }
    },

    async reconcile(account: TradingAccount): Promise<{ ok: boolean; message?: string }> {
      try {
        const client = await clientFor(account);
        await authorize(client);
        await balanceOf(client);
        await positionsOf(client);
        await openOrders(account);
        return { ok: true };
      } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : 'kalshi reconcile failed' };
      }
    },

    watch(account: TradingAccount, onEvent: (event: KalshiAccountEvent) => void): () => void {
      // 本地 HTTP 夹具不能把签名发到场内 WS；无效或跨环境的覆盖值也在取凭据前拦下。
      if (options.origin) {
        try {
          const origin = tradingOrigin(account.mode === 'testnet' ? 'testnet' : 'live', options.origin);
          if (origin.startsWith('http:')) return () => {};
        } catch {
          warn('kalshi-watch: 交易环境与连接地址不匹配');
          return () => {};
        }
      }
      let disposed = false;
      let cleanup: (() => void) | undefined;

      void (async () => {
        let credentials: KalshiCredentials | undefined;
        try {
          credentials = await credentialsOf(account);
        } catch (error) {
          warn(`kalshi-watch: 读取交易凭据失败: ${error instanceof Error ? error.message : String(error)}`);
          return;
        }
        if (disposed) return;
        if (credentials === undefined) {
          warn('kalshi-watch: 没有交易凭据，用户数据流未启动');
          return;
        }
        const url = options.wsUrl ?? (account.mode === 'testnet' ? WS_URL_DEMO : WS_URL_LIVE);
        const factory = options.connect ?? openKalshiSocket;
        let socket: Awaited<ReturnType<KalshiSocketFactory>> | undefined;
        let reconnect: ReturnType<typeof setTimeout> | undefined;
        let attempts = 0;

        const stop = (): void => {
          disposed = true;
          if (reconnect !== undefined) { clearTimeout(reconnect); reconnect = undefined; }
          try { socket?.close(); } catch { /* 已断开 */ }
          socket = undefined;
        };

        const schedule = (): void => {
          if (disposed || reconnect !== undefined) return;
          const delay = Math.min(30_000, 1_000 * 2 ** Math.min(attempts, 5));
          attempts += 1;
          reconnect = setTimeout(() => {
            reconnect = undefined;
            void open();
          }, delay);
          unref(reconnect);
        };

        const open = async (): Promise<void> => {
          if (disposed) return;
          let headers: Record<string, string>;
          try {
            headers = authHeadersOf({
              credentials,
              method: 'GET',
              path: WS_PATH,
              timestampMs: now(),
            });
          } catch (error) {
            warn(`kalshi-watch: 握手签名失败: ${error instanceof Error ? error.message : String(error)}`);
            return;
          }
          let connected: Awaited<ReturnType<KalshiSocketFactory>>;
          try {
            connected = await factory(url, headers);
          } catch {
            warn('kalshi-watch: 连接失败');
            schedule();
            return;
          }
          if (disposed) {
            try { connected.close(); } catch { /* 已断开 */ }
            return;
          }
          socket = connected;
          connected.onopen = () => {
            attempts = 0;
            try {
              connected.send(JSON.stringify({
                id: 1,
                cmd: 'subscribe',
                params: { channels: [...USER_CHANNELS] },
              }));
            } catch {
              warn('kalshi-watch: 订阅失败');
              try { connected.close(); } catch { /* 已断开 */ }
            }
          };
          connected.onmessage = (event) => {
            const text = typeof event.data === 'string'
              ? event.data
              : event.data instanceof Uint8Array
                ? Buffer.from(event.data).toString('utf8')
                : undefined;
            if (text === undefined || text === '') return;
            let frame: unknown;
            try {
              frame = JSON.parse(text) as unknown;
            } catch {
              return;
            }
            const parsed = accountEventOf(frame, now());
            if (parsed !== undefined) onEvent(parsed);
          };
          connected.onerror = () => {
            if (socket === connected) socket = undefined;
            try { connected.close(); } catch { /* 已断开 */ }
            schedule();
          };
          connected.onclose = () => {
            if (disposed) return;
            if (socket === connected) socket = undefined;
            schedule();
          };
        };

        cleanup = stop;
        void open();
      })();

      return () => {
        disposed = true;
        cleanup?.();
      };
    },
  };
}

/**
 * WebSocket 帧 → 账户事件。
 *
 * 只粗粒度地告诉 runtime「去拉一次最新状态」：`user_order` / `fill` 是订单变了，
 * 其余含 `position` 的帧是账户变了；`subscribed` / `ok` / `error` 等控制帧忽略。
 * 不在这里解析成交金额，避免造出第二本账。
 * @param payload - 已解析的 JSON 帧。
 * @param now - 没有时间戳时用的本地时刻。
 * @returns 事件或 undefined。
 */
export function accountEventOf(payload: unknown, now: number): KalshiAccountEvent | undefined {
  const frame = recordOf(payload);
  if (frame === undefined) return undefined;
  const type = textOf(frame['type'])?.toLowerCase();
  if (type === undefined) return undefined;
  if (type === 'subscribed' || type === 'ok' || type === 'unsubscribed' || type === 'error') return undefined;
  const message = recordOf(frame['msg']) ?? frame;
  const clientOrderId = textOf(message['client_order_id']) ?? textOf(message['clientOrderId']);
  const at = numberOf(message['ts_ms'])
    ?? numberOf(message['last_updated_ts_ms'])
    ?? numberOf(message['created_ts_ms'])
    ?? numberOf(frame['ts_ms'])
    ?? now;
  if (type === 'user_order' || type === 'fill' || type.includes('order')) {
    return { kind: 'order', at, ...(clientOrderId === undefined ? {} : { clientOrderId }) };
  }
  if (type.includes('position') || type.includes('balance')) {
    return { kind: 'account', at };
  }
  return undefined;
}
