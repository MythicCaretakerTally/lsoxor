// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Alpaca 股票交易执行器。
 *
 * `testnet` 对应 Alpaca 官方的 Paper Trading 环境（券商模拟成交，端点与 Live 不同），
 * `live` 是真实账户；本地 `paper`（K 线撮合）由 `dsh-invest-executor-paper` 提供，
 * 二者是不同的模式，不能互相冒充。
 *
 * 协议（2026-12-22 的官方 v2 reference）：
 * - `POST /v2/orders`、`GET /v2/orders:by_client_order_id?client_order_id=…`、
 *   `GET /v2/orders/{id}`、`PATCH /v2/orders/{id}`、`DELETE /v2/orders/{id}`；
 * - `GET /v2/account`、`GET /v2/positions`、`GET /v2/assets/{symbol}`；
 * - 用户数据流 `wss://api.alpaca.markets/stream`（Paper 为
 *   `wss://paper-api.alpaca.markets/stream`）：先发 `auth`，收到
 *   `authorized` 后 `listen` `trade_updates`。
 *
 * 数量与价格都是十进制字符串；碎股最多 9 位小数。Alpaca 不支持原生
 * post-only / reduce-only，也不支持独立止盈单，本执行器对这些请求**明确拒绝**，
 * 不把它们偷偷改写成别的订单。
 *
 * @module dsh-invest-provider-alpaca/host/executor
 */

import { createHash } from 'node:crypto';
import type {
  CredentialTarget,
  HoldingView,
  OrderForm,
  OrderIntent,
  OrderModification,
  OrderStatusView,
  ProviderCredentials,
  RestingOrder,
  TradingAccount,
  TradingExecutor,
} from 'dsh-invest';
import { alpacaCredentialFields } from './trading-credentials.ts';
import { AlpacaExecutionError, executionError } from './execution-error.ts';
import { alpacaSymbolOf } from './symbol.ts';
import { checkIncrement, checkOrder, decimalText, numberOf, priceText, product, requireAccount, requireTradable } from './rules.ts';
export { decimalText } from './rules.ts';

export const ALPACA_MARKET = 'stock';
export const ALPACA_VENUE = 'alpaca';
export const ALPACA_LIVE_BASE = 'https://api.alpaca.markets';
export const ALPACA_PAPER_BASE = 'https://paper-api.alpaca.markets';
export const ALPACA_LIVE_STREAM = 'wss://api.alpaca.markets/stream';
export const ALPACA_PAPER_STREAM = 'wss://paper-api.alpaca.markets/stream';

/** 出站响应：只需要状态码与文本。 */
export interface AlpacaResponse {
  readonly status: number;
  text(): Promise<string>;
}

/** 出站面（可直接包 `EgressFetch`）。 */
export type AlpacaFetch = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<AlpacaResponse>;

/** 用户数据流只需要的最小 socket 面（不 import 核心 host 内部类型）。 */
export interface AlpacaSocket {
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: unknown) => void) | null;
  send(data: string): void;
  close(): void;
}

export interface AlpacaExecutorOptions {
  /** provider 自己的凭据存储；核心不读密钥。 */
  readonly mode?: 'live' | 'testnet';
  readonly credentials?: ProviderCredentials;
  readonly fetch?: AlpacaFetch;
  readonly fetchOf?: (account: TradingAccount) => Promise<AlpacaFetch>;
  readonly now?: () => number;
  /** 模式对应的 REST origin；缺省是 Alpaca 的两个真实 origin。 */
  readonly baseUrl?: (mode: 'live' | 'testnet') => string;
  /** 模式对应的私有 WS 地址；缺省是 Alpaca 的两个真实地址。 */
  readonly streamUrl?: (mode: 'live' | 'testnet') => string;
  /** 建 WebSocket（宿主已按代理设置包装）。没有它时 watch 不连接。 */
  readonly connectOf?: (url: string) => AlpacaSocket | Promise<AlpacaSocket>;
  readonly timeoutMs?: number;
  readonly maxPositions?: number;
  readonly maxOpenOrderPages?: number;
  readonly warn?: (message: string) => void;
}

/** 一次对 Alpaca 的 HTTP 调用结果。 */
interface HttpResult {
  readonly status: number;
  readonly body: unknown;
  readonly text: string;
}

/** 账户快照：cash / equity / 持仓，以及购买力、保证金与当日盈亏。 */
interface AlpacaAccountSnapshot {
  readonly cash: number;
  readonly positions: readonly HoldingView[];
  readonly equity?: number;
  readonly buyingPower?: number;
  readonly margin?: number;
  readonly maintenanceMargin?: number;
  readonly dayPnl?: number;
  readonly unrealizedPnl?: number;
}

/** 上游 HTTP 错误；字段名避开 order-gate 认识的 `code`，避免误判成拒单。 */
class AlpacaHttpError extends Error {
  readonly status: number;
  readonly apiCode: string | undefined;

  constructor(status: number, message: string, apiCode?: string) {
    super(message);
    this.name = 'AlpacaHttpError';
    this.status = status;
    this.apiCode = apiCode;
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function timeOf(value: unknown): number | undefined {
  if (typeof value !== 'string') return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * Alpaca 的 client_order_id 最多 128 字符。更长的本地 id 折成稳定 hash：
 * 下单与按 id 回查用同一个函数，重启后也能找到同一张单。
 */
export function alpacaClientOrderIdOf(clientOrderId: string): string {
  if (clientOrderId.length <= 128) return clientOrderId;
  return 'alpaca-' + createHash('sha256').update(clientOrderId).digest('hex');
}

/** Alpaca 的订单状态 → 核心的有限状态。未知字符串一律 `unknown`。 */
export function alpacaOrderStatusOf(raw: unknown): OrderStatusView['status'] {
  switch (typeof raw === 'string' ? raw.trim().toLowerCase() : '') {
    case 'filled':
      return 'filled';
    case 'partially_filled':
      return 'partial';
    case 'canceled':
      return 'canceled';
    case 'expired':
      return 'expired';
    case 'rejected':
      return 'rejected';
    case 'new':
    case 'accepted':
    case 'pending_new':
    case 'accepted_for_bidding':
    case 'pending_review':
    case 'stopped':
    case 'held':
    case 'pending_cancel':
    case 'pending_replace':
    case 'done_for_day':
    case 'calculated':
      return 'open';
    default:
      return 'unknown';
  }
}

/** 订单方向 / 类型的人读映射（给挂单快照用）。 */
function coreOrderTypeOf(raw: unknown): 'limit' | 'market' {
  const type = typeof raw === 'string' ? raw.toLowerCase() : '';
  return type === 'limit' || type === 'stop_limit' ? 'limit' : 'market';
}

function entryTypeOf(intent: OrderIntent): NonNullable<RestingOrder['entryType']> {
  if (intent.orderClass !== undefined) return intent.orderClass;
  if (intent.notional !== undefined) return 'notional';
  if (intent.trailingStop !== undefined) return 'trailing-stop';
  const trigger = Number.isFinite(intent.stopPrice) && (intent.stopPrice ?? 0) > 0;
  if (intent.type === 'market') {
    if (!trigger) return 'market';
    return intent.stopKind === 'take-profit' ? 'take-profit-market' : 'stop-market';
  }
  if (!trigger) return 'limit';
  return intent.stopKind === 'take-profit' ? 'take-profit-limit' : 'stop-limit';
}

/** live 仍然只接受限价入场；带市价入场的 bracket / oto 和普通市价一样拦。 */
function isLiveMarketEntry(intent: OrderIntent): boolean {
  const entry = entryTypeOf(intent);
  return entry === 'market' || entry === 'notional'
    || ((entry === 'bracket' || entry === 'oto') && intent.type === 'market');
}

const TIME_IN_FORCE: Readonly<Record<string, string>> = {
  GTC: 'gtc',
  IOC: 'ioc',
  FOK: 'fok',
};

/** Alpaca 的 USD 金额单最多两位小数；多给精度会直接 400。 */
export function alpacaNotionalText(value: number): string {
  if (!Number.isFinite(value) || value <= 0) throw executionError('rejected', 'alpaca-notional-invalid');
  const cents = Math.round(value * 100);
  if (Math.abs(value * 100 - cents) > 1e-6) throw executionError('rejected', 'alpaca-notional-precision');
  return (cents / 100).toFixed(2);
}

/**
 * 把核心的订单意图翻成 Alpaca `POST /v2/orders` 的 body。
 *
 * 未实现的原生语义（post-only / reduce-only / 独立止盈）在这里明确拒绝；
 * 不会把它们静默降级成普通限价单。
 */
export function alpacaOrderBody(intent: OrderIntent, symbol: string): Record<string, unknown> {
  const qty = intent.qty;
  if (!Number.isFinite(qty) || qty <= 0) throw executionError('rejected', 'alpaca-order-qty-invalid');
  const limit = intent.type === 'limit';
  const price = limit ? intent.limitPrice : intent.referencePrice;
  if (!Number.isFinite(price) || price <= 0) throw executionError('rejected', 'alpaca-order-price-invalid');
  if (intent.postOnly === true) throw executionError('not-covered', 'alpaca-post-only-unsupported');
  if (intent.reduceOnly === true) throw executionError('not-covered', 'alpaca-reduce-only-unsupported');
  if (intent.session !== undefined && intent.session !== 'regular' && intent.session !== 'extended') {
    throw executionError('rejected', `alpaca-session-unsupported: ${intent.session}`);
  }
  if (intent.session === 'extended') {
    if (intent.type !== 'limit' || intent.stopPrice !== undefined || intent.trailingStop !== undefined) {
      throw executionError('not-covered', 'alpaca-extended-hours-limit-only');
    }
    if (intent.timeInForce === 'IOC' || intent.timeInForce === 'FOK') {
      throw executionError('not-covered', 'alpaca-extended-hours-tif-unsupported');
    }
  }
  const stopPrice = intent.stopPrice;
  if (intent.stopKind === 'take-profit') throw executionError('not-covered', 'alpaca-take-profit-unsupported');
  if (intent.stopKind && stopPrice === undefined) throw executionError('rejected', 'alpaca-stop-price-missing');
  if (stopPrice !== undefined) priceText(stopPrice);
  if (limit) priceText(intent.limitPrice);
  if (intent.side !== 'buy' && intent.side !== 'sell') throw executionError('rejected', 'alpaca-side-invalid');
  if (!intent.clientOrderId.trim()) throw executionError('rejected', 'alpaca-client-id-required');
  if (intent.leverage !== undefined && intent.leverage !== 1) throw executionError('not-covered', 'alpaca-leverage-unsupported');
  if (intent.timeInForce && !Object.hasOwn(TIME_IN_FORCE, intent.timeInForce)) throw executionError('rejected', 'alpaca-tif-invalid');
  if ((stopPrice !== undefined || intent.trailingStop) && (intent.timeInForce === 'IOC' || intent.timeInForce === 'FOK')) {
    throw executionError('not-covered', 'alpaca-stop-tif-unsupported');
  }
  if (intent.notional === undefined && !Number.isInteger(qty) && (intent.timeInForce || intent.trailingStop)) {
    throw executionError('not-covered', 'alpaca-fractional-day-only');
  }
  if (intent.orderClass !== undefined) {
    const orderClass = intent.orderClass;
    if (intent.notional !== undefined) throw executionError('not-covered', 'alpaca-order-class-notional-unsupported');
    if (intent.session === 'extended') throw executionError('not-covered', 'alpaca-order-class-extended-hours-unsupported');
    if (stopPrice !== undefined || intent.trailingStop !== undefined) {
      throw executionError('rejected', 'alpaca-order-class-stop-conflict');
    }
    if (orderClass === 'oco') {
      if (!limit || intent.takeProfit === undefined || intent.stopLoss === undefined
        || intent.takeProfit.limitPrice !== intent.limitPrice) {
        throw executionError('rejected', 'alpaca-oco-requires-limit-with-take-profit-and-stop-loss');
      }
    } else if (orderClass === 'bracket') {
      if (intent.takeProfit === undefined || intent.stopLoss === undefined) {
        throw executionError('rejected', 'alpaca-bracket-requires-take-profit-and-stop-loss');
      }
    } else if (orderClass === 'oto') {
      if (Number(intent.takeProfit !== undefined) + Number(intent.stopLoss !== undefined) !== 1) {
        throw executionError('rejected', 'alpaca-oto-requires-one-leg');
      }
    } else {
      throw executionError('rejected', 'alpaca-order-class-invalid');
    }
    if (intent.takeProfit !== undefined) priceText(intent.takeProfit.limitPrice);
    if (intent.stopLoss !== undefined) {
      priceText(intent.stopLoss.stopPrice);
      if (intent.stopLoss.limitPrice !== undefined) priceText(intent.stopLoss.limitPrice);
    }
    // 出场方向：bracket / oto 的腿与入场相反；oco 的顶层单本身就是出场单。
    const exitSide = orderClass === 'oco' ? intent.side : (intent.side === 'buy' ? 'sell' : 'buy');
    if (intent.takeProfit !== undefined && intent.stopLoss !== undefined
      && (exitSide === 'sell'
        ? intent.takeProfit.limitPrice <= intent.stopLoss.stopPrice
        : intent.takeProfit.limitPrice >= intent.stopLoss.stopPrice)) {
      throw executionError('rejected', 'alpaca-take-profit-stop-order-invalid');
    }
    if (intent.stopLoss?.limitPrice !== undefined
      && (exitSide === 'sell'
        ? intent.stopLoss.limitPrice > intent.stopLoss.stopPrice
        : intent.stopLoss.limitPrice < intent.stopLoss.stopPrice)) {
      throw executionError('rejected', 'alpaca-stop-limit-order-invalid');
    }
    // 止损腿必须离基准价至少 0.01；限价入场时基准就是入场限价，市价入场的基准是当时市价（交给交易所）。
    if (intent.type === 'limit' && intent.stopLoss !== undefined
      && (exitSide === 'sell'
        ? intent.stopLoss.stopPrice > intent.limitPrice - 0.01 + 1e-9
        : intent.stopLoss.stopPrice < intent.limitPrice + 0.01 - 1e-9)) {
      throw executionError('rejected', 'alpaca-stop-loss-threshold');
    }
    if (intent.timeInForce !== undefined && intent.timeInForce !== 'GTC') {
      throw executionError('not-covered', 'alpaca-order-class-day-or-gtc-only');
    }
  } else if (intent.takeProfit !== undefined || intent.stopLoss !== undefined) {
    throw executionError('rejected', 'alpaca-order-class-required');
  }
  if (intent.trailingStop !== undefined) {
    if (intent.notional !== undefined) {
      throw executionError('not-covered', 'alpaca-notional-trailing-stop-unsupported');
    }
    if (limit || stopPrice !== undefined) throw executionError('rejected', 'alpaca-trailing-stop-conflicts-with-price');
    if (intent.trailingStop.activationPrice !== undefined) {
      throw executionError('not-covered', 'alpaca-trailing-activation-unsupported');
    }
    const percent = intent.trailingStop.percent;
    if (!Number.isFinite(percent) || percent <= 0) throw executionError('rejected', 'alpaca-trail-percent-invalid');
    return {
      symbol,
      side: intent.side,
      type: 'trailing_stop',
      time_in_force: intent.timeInForce === undefined ? 'day' : TIME_IN_FORCE[intent.timeInForce],
      qty: decimalText(qty),
      trail_percent: decimalText(percent),
      client_order_id: alpacaClientOrderIdOf(intent.clientOrderId),
    };
  }
  const type = limit ? (stopPrice === undefined ? 'limit' : 'stop_limit') : (stopPrice === undefined ? 'market' : 'stop');
  if (intent.orderClass !== undefined) {
    const groupBody: Record<string, unknown> = {
      symbol,
      side: intent.side,
      type,
      time_in_force: intent.timeInForce === undefined ? 'day' : TIME_IN_FORCE[intent.timeInForce],
      qty: decimalText(qty),
      client_order_id: alpacaClientOrderIdOf(intent.clientOrderId),
      order_class: intent.orderClass,
    };
    if (limit) groupBody['limit_price'] = decimalText(intent.limitPrice);
    if (intent.takeProfit !== undefined) groupBody['take_profit'] = { limit_price: decimalText(intent.takeProfit.limitPrice) };
    if (intent.stopLoss !== undefined) {
      groupBody['stop_loss'] = {
        stop_price: decimalText(intent.stopLoss.stopPrice),
        ...(intent.stopLoss.limitPrice === undefined ? {} : { limit_price: decimalText(intent.stopLoss.limitPrice) }),
      };
    }
    return groupBody;
  }
  if (intent.notional !== undefined) {
    // 官方 fractional 文档：notional 支持 market / limit / stop / stop_limit，
    // 且 time_in_force 必须是 day；盘前盘后只对 limit 单开放。
    if (intent.timeInForce !== undefined) throw executionError('not-covered', 'alpaca-notional-day-only');
    if (intent.session === 'extended' && !limit) throw executionError('not-covered', 'alpaca-extended-hours-limit-only');
    const notionalBody: Record<string, unknown> = {
      symbol,
      side: intent.side,
      type,
      time_in_force: 'day',
      notional: alpacaNotionalText(intent.notional),
      client_order_id: alpacaClientOrderIdOf(intent.clientOrderId),
    };
    if (limit) notionalBody['limit_price'] = decimalText(intent.limitPrice);
    if (stopPrice !== undefined) notionalBody['stop_price'] = decimalText(stopPrice);
    if (intent.session === 'extended') notionalBody['extended_hours'] = true;
    return notionalBody;
  }
  const body: Record<string, unknown> = {
    symbol,
    side: intent.side,
    type,
    time_in_force: intent.timeInForce === undefined ? 'day' : TIME_IN_FORCE[intent.timeInForce],
    qty: decimalText(qty),
    client_order_id: alpacaClientOrderIdOf(intent.clientOrderId),
  };
  if (limit) body['limit_price'] = decimalText(intent.limitPrice);
  if (stopPrice !== undefined) body['stop_price'] = decimalText(stopPrice);
  if (intent.session === 'extended') body['extended_hours'] = true;
  return body;
}

/** 原生条件单组的 legs 折成核心的附属挂单：每条腿是独立订单，有自己的 clientOrderId。 */
export function alpacaLegRestingOrdersOf(raw: Record<string, unknown>, intent: OrderIntent): RestingOrder[] {
  const legs = raw['legs'];
  if (!Array.isArray(legs)) return [];
  const result: RestingOrder[] = [];
  for (const entry of legs) {
    const leg = asRecord(entry);
    if (leg === undefined) continue;
    const clientOrderId = textOf(leg['client_order_id']);
    const venueOrderId = textOf(leg['id']);
    const side = leg['side'] === 'sell' ? 'sell' as const : leg['side'] === 'buy' ? 'buy' as const : undefined;
    if (clientOrderId === undefined || venueOrderId === undefined || side === undefined) continue;
    const limitPrice = numberOf(leg['limit_price']);
    const stopPrice = numberOf(leg['stop_price']);
    const isLimit = typeof leg['order_type'] === 'string' && leg['order_type'].toLowerCase() === 'limit';
    const role = textOf(leg['group_role']);
    const entryType = role === 'take_profit'
      ? 'take-profit-limit' as const
      : isLimit ? 'stop-limit' as const : 'stop-market' as const;
    result.push({
      resting: true,
      clientOrderId,
      accountId: intent.accountId,
      instrument: intent.instrument,
      side,
      type: isLimit ? 'limit' : 'market',
      entryType,
      qty: numberOf(leg['qty']) ?? intent.qty,
      price: limitPrice ?? stopPrice ?? 0,
      ...(stopPrice === undefined ? {} : { triggerPrice: stopPrice }),
      filledQty: numberOf(leg['filled_qty']) ?? 0,
      venueOrderId,
      createdAt: timeOf(leg['created_at']) ?? 0,
    });
  }
  return result;
}

/** 把上游订单行翻成核心的 `OrderStatusView`；成交均价缺失时不给假价格。 */
export function alpacaOrderViewOf(raw: Record<string, unknown>): OrderStatusView {
  const filledQty = numberOf(raw['filled_qty']) ?? -1;
  const avg = numberOf(raw['filled_avg_price']);
  const status = alpacaOrderStatusOf(raw['status']);
  const venueOrderId = textOf(raw['id']);
  const knownPrice = filledQty === 0
    ? status !== 'filled' && status !== 'partial'
    : filledQty > 0 && avg !== undefined && avg > 0;
  const result: OrderStatusView = {
    status: knownPrice ? status : 'unknown',
    filledQty: Math.max(0, filledQty),
    filledNotional: filledQty > 0 && avg !== undefined && avg > 0 ? product(filledQty, avg) : 0,
    ...(venueOrderId === undefined ? {} : { venueOrderId }),
  };
  return result;
}

/**
 * 造 Alpaca 交易执行器。
 * @param options - 凭据、出站面与时钟。
 * @returns 执行器；`id` 由 execution facet 覆盖。
 */
export function createAlpacaExecutor(options: AlpacaExecutorOptions = {}): TradingExecutor {
  const now = options.now ?? (() => Date.now());
  const timeoutMs = options.timeoutMs ?? 15_000;
  const maxPositions = options.maxPositions ?? 5000;
  const maxOpenOrderPages = options.maxOpenOrderPages ?? 5;
  /**
   * Alpaca 的 replace 会给新订单生成新的 client_order_id；本地仍按原
   * clientOrderId 作为主键，因此把 upstream id ↔ 本地 id 的映射持久化在
   * executor 状态里（随 checkpoint 一起落盘）。
   */
  type Alias = { owner: string; local: string; upstream: string; session?: string };
  const aliases = new Map<string, Alias>();
  const ownerOf = (account: TradingAccount) => JSON.stringify([account.mode, account.connectionId, account.id]);
  const keyOf = (owner: string, local: string) => JSON.stringify([owner, local]);
  const upstreamClientIdOf = (account: TradingAccount, local: string): string =>
    aliases.get(keyOf(ownerOf(account), local))?.upstream ?? alpacaClientOrderIdOf(local);
  const localClientIdOf = (account: TradingAccount, upstream: string): string | undefined => {
    const owner = ownerOf(account);
    for (const item of aliases.values()) {
      if (item.owner === owner && item.upstream === upstream) return item.local;
    }
    return undefined;
  };
  const noteAlias = (account: TradingAccount, local: string, upstream: string, session?: string): void => {
    const owner = ownerOf(account);
    const key = keyOf(owner, local);
    aliases.set(key, { owner, local, upstream, session: session ?? aliases.get(key)?.session });
  };
  const baseUrlOf = (mode: 'live' | 'testnet'): string => {
    if (options.baseUrl !== undefined) return options.baseUrl(mode);
    if (mode === 'testnet') return process.env['DSH_INVEST_ALPACA_PAPER_BASE'] ?? ALPACA_PAPER_BASE;
    return process.env['DSH_INVEST_ALPACA_LIVE_BASE'] ?? ALPACA_LIVE_BASE;
  };
  const streamUrlOf = (mode: 'live' | 'testnet'): string | undefined => {
    // 自定义 REST（含本地回放）不能携带同一凭据去连接默认的远端交易流。
    const base = baseUrlOf(mode).replace(/\/+$/, '');
    if (base !== (mode === 'testnet' ? ALPACA_PAPER_BASE : ALPACA_LIVE_BASE)) return undefined;
    return options.streamUrl?.(mode) ?? (mode === 'testnet' ? ALPACA_PAPER_STREAM : ALPACA_LIVE_STREAM);
  };

  async function fetchFor(account: TradingAccount): Promise<AlpacaFetch> {
    if (options.fetchOf !== undefined) return await options.fetchOf(account);
    if (options.fetch !== undefined) return options.fetch;
    throw executionError('venue-error', 'alpaca-fetch-missing: 执行器没有出站面');
  }

  async function readCredentials(account: TradingAccount): Promise<{ apiKey: string; apiSecret: string } | undefined> {
    if ((account.mode !== 'live' && account.mode !== 'testnet')
      || (options.mode !== undefined && account.mode !== options.mode)
      || account.executorId !== `${account.mode}:alpaca:stock`) {
      throw executionError('unauthorized', 'alpaca-account-mode-mismatch');
    }
    if (options.credentials === undefined) return undefined;
    const target: CredentialTarget = {
      id: account.id,
      mode: account.mode,
      ...(account.connectionId === undefined ? {} : { connectionId: account.connectionId }),
    };
    const values = await options.credentials.read(target).catch(() => {
      throw executionError('unauthorized', 'alpaca-credentials-unavailable');
    });
    const apiKey = values?.['apiKey']?.trim();
    const apiSecret = values?.['apiSecret']?.trim();
    if (apiKey === undefined || apiKey === '' || apiSecret === undefined || apiSecret === '') return undefined;
    return { apiKey, apiSecret };
  }

  async function call(
    account: TradingAccount,
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    path: string,
    spec: {
      readonly query?: Readonly<Record<string, string | number | undefined>>;
      readonly body?: Record<string, unknown>;
      readonly credentials?: { apiKey: string; apiSecret: string };
    } = {},
  ): Promise<HttpResult> {
    const credentials = spec.credentials ?? await readCredentials(account);
    if (credentials === undefined) {
      throw executionError('unauthorized', 'alpaca-credentials-missing: 配置 API Key / API Secret');
    }
    const fetchImpl = await fetchFor(account);
    const query = spec.query === undefined
      ? ''
      : Object.entries(spec.query)
        .filter((entry): entry is [string, string | number] => entry[1] !== undefined)
        .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
        .join('&');
    const url = `${baseUrlOf(account.mode === 'testnet' ? 'testnet' : 'live')}${path}${query === '' ? '' : `?${query}`}`;
    const headers: Record<string, string> = {
      'APCA-API-KEY-ID': credentials.apiKey,
      'APCA-API-SECRET-KEY': credentials.apiSecret,
      Accept: 'application/json',
    };
    if (spec.body !== undefined) headers['Content-Type'] = 'application/json';

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response: AlpacaResponse;
    let text: string;
    try {
      response = await fetchImpl(url, {
        method,
        headers,
        ...(spec.body === undefined ? {} : { body: JSON.stringify(spec.body) }),
        signal: controller.signal,
      });
      text = await response.text();
    } catch {
      // 超时/断线时上游可能已经收到单：这类结果未知，不是拒单。
      throw executionError('unknown', 'alpaca-request-failed');
    } finally {
      clearTimeout(timer);
    }


    let body: unknown;
    if (text.trim() !== '') {
      try {
        body = JSON.parse(text);
      } catch {
        body = undefined;
      }
    }
    if (response.status < 200 || response.status >= 300) {
      const row = asRecord(body);
      const apiCode = Number.isSafeInteger(row?.['code']) ? String(row?.['code']) : undefined;
      throw new AlpacaHttpError(response.status, `alpaca-http-${response.status}`, apiCode);
    }
    return { status: response.status, body, text };
  }

  /** 把上游 HTTP 错误折成执行面的封闭码。 */
  function placeFailure(error: unknown): never {
    if (error instanceof AlpacaExecutionError) throw error;
    if (error instanceof AlpacaHttpError) {
      if (error.status === 401 || error.status === 403) throw executionError('unauthorized', error.message);
      if (error.status === 400 || error.status === 422 || error.status === 404) throw executionError('rejected', error.message);
      throw executionError('unknown', error.message);
    }
    throw executionError('unknown', 'alpaca-place-failed');
  }

  function symbolOfIntent(intent: OrderIntent): string {
    if (intent.instrument.venue !== ALPACA_VENUE || (intent.instrument.market && intent.instrument.market !== 'stock')) {
      throw executionError('not-covered', `alpaca-instrument-invalid: ${intent.instrument.venue}`);
    }
    const symbol = alpacaSymbolOf(intent.instrument.ticker);
    if (symbol === undefined) throw executionError('not-covered', `alpaca-instrument-invalid: ${intent.instrument.ticker}`);
    return symbol;
  }

  async function preflight(account: TradingAccount, symbol: string, intent: OrderIntent) {
    const credentials = await readCredentials(account);
    if (!credentials) throw executionError('unauthorized', 'alpaca-credentials-missing');
    const [info, asset] = await Promise.all([
      call(account, 'GET', '/v2/account', { credentials }).then(r => asRecord(r.body)),
      call(account, 'GET', '/v2/assets/' + encodeURIComponent(symbol), { credentials }).then(r => asRecord(r.body)),
    ]);
    requireAccount(info);
    requireTradable(asset, symbol);
    let position: Record<string, unknown> | undefined;
    if (intent.side === 'sell') {
      try {
        position = asRecord((await call(account, 'GET', '/v2/positions/' + encodeURIComponent(symbol), { credentials })).body);
        if (position?.['symbol'] !== symbol || !['long', 'short'].includes(String(position['side']))) {
          throw executionError('venue-error', 'alpaca-position-invalid');
        }
      } catch (error) {
        if (!(error instanceof AlpacaHttpError && error.status === 404)) throw error;
      }
    }
    checkOrder(intent, asset, info, position);
    return credentials;
  }

  // 同一账户的外部改单或网络中断也会更换订单号。只跟随券商明确给出的替换关系。
  async function lookup(account: TradingAccount, local: string, venueId?: string, order?: RestingOrder) {
    const upstream = upstreamClientIdOf(account, local);
    async function get(id?: string): Promise<Record<string, unknown> | undefined> {
      try {
        const result = id === undefined
          ? await call(account, 'GET', '/v2/orders:by_client_order_id', { query: { client_order_id: upstream } })
          : await call(account, 'GET', '/v2/orders/' + encodeURIComponent(id));
        const row = asRecord(result.body);
        if (!row || !textOf(row['id']) || (id !== undefined && row['id'] !== id)
          || (row['asset_class'] && row['asset_class'] !== 'us_equity')) throw executionError('unknown', 'alpaca-order-id-mismatch');
        return row;
      } catch (error) {
        if (error instanceof AlpacaHttpError && error.status === 404) return undefined;
        if (error instanceof AlpacaHttpError && (error.status === 401 || error.status === 403)) {
          throw executionError('unauthorized', error.message);
        }
        throw error;
      }
    }
    let row = await get();
    if (!row && venueId) row = await get(venueId);
    if (!row) return undefined;
    if (row['client_order_id'] !== upstream) throw executionError('unknown', 'alpaca-client-id-mismatch');
    if (venueId && row['id'] !== venueId && upstream === alpacaClientOrderIdOf(local)) {
      // 客户端编号可能被再次使用，不能用另一订单覆盖已知券商编号。
      row = await get(venueId);
      if (!row || row['client_order_id'] !== upstream) throw executionError('unknown', 'alpaca-order-id-mismatch');
    }
    const symbol = order ? alpacaSymbolOf(order.instrument.ticker) : textOf(row['symbol']);
    const side = order?.side ?? row['side'];
    const seen = new Set<unknown>();
    while (row && seen.size < 12 && !seen.has(row['id'])) {
      if (!symbol || row['symbol'] !== symbol || row['side'] !== side) throw executionError('unknown', 'alpaca-order-mismatch');
      seen.add(row['id']);
      const link = row['status'] === 'replaced' ? textOf(row['replaced_by'])
        : row['status'] === 'rejected' ? textOf(row['replaces']) : undefined;
      if (!link) {
        const client = textOf(row['client_order_id']);
        if (client && client !== upstream) noteAlias(account, local, client);
        return row;
      }
      row = await get(link);
    }
    throw executionError('unknown', 'alpaca-replacement-unresolved');
  }

  async function fetchOpenOrders(account: TradingAccount): Promise<Record<string, unknown>[]> {
    const rows: Record<string, unknown>[] = [];
    const seen = new Set<string>();
    let until: string | undefined;
    for (let page = 0; page < maxOpenOrderPages; page += 1) {
      const result = await call(account, 'GET', '/v2/orders', {
        query: {
          status: 'open',
          limit: 500,
          direction: 'desc',
          nested: 'false',
          ...(until === undefined ? {} : { until }),
        },
      });
      if (!Array.isArray(result.body)) throw executionError('venue-error', 'alpaca-orders-response-invalid');
      const batch = result.body.map(asRecord).filter((row): row is Record<string, unknown> => row !== undefined);
      if (batch.length !== result.body.length || batch.some(row => !textOf(row['id']))) {
        throw executionError('venue-error', 'alpaca-orders-response-invalid');
      }
      for (const row of batch) {
        const id = textOf(row['id']);
        if (id !== undefined) {
          if (seen.has(id)) continue;
          seen.add(id);
        }
        rows.push(row);
      }
      if (batch.length < 500) return rows;
      const oldest = batch[batch.length - 1];
      const createdAt = textOf(oldest?.['submitted_at']) ?? textOf(oldest?.['created_at']);
      if (createdAt === undefined || createdAt === until) break;
      until = createdAt;
    }
    throw executionError('venue-error', 'alpaca-orders-incomplete');
  }

  return {
    id: 'alpaca',
    modes: ['testnet', 'live'],
    market: 'spot',
    accountKind: 'cash',
    supportsLeverage: false,
    supportsShort: true,
    supportsTpSl: false,
    venue: ALPACA_VENUE,
    marketType: ALPACA_MARKET,
    settleCurrency: 'USD',
    orderTypes: options.mode === 'live' ? ['limit'] : ['limit', 'market'],
    orderEntryTypes: options.mode === 'live'
      ? ['limit', 'stop-limit', 'stop-market', 'trailing-stop', 'bracket', 'oco', 'oto']
      : ['limit', 'market', 'stop-limit', 'stop-market', 'trailing-stop', 'notional', 'bracket', 'oco', 'oto'],
    timeInForces: ['GTC', 'IOC', 'FOK'],
    postOnly: false,
    ...(options.credentials === undefined ? {} : { credentials: options.credentials }),
    credentialFields: alpacaCredentialFields('live'),
    settlementDays: 1,
    description: { zh: 'Alpaca 美股（testnet=官方 Paper，live=实盘）', en: 'Alpaca US equities (testnet=Paper, live=live)' },

    async orderForm(input): Promise<OrderForm> {
      const symbol = alpacaSymbolOf(input.ticker);
      if (symbol === undefined) throw executionError('not-covered', `alpaca-instrument-invalid: ${input.ticker}`);
      const asset = asRecord((await call(input.account, 'GET', '/v2/assets/' + encodeURIComponent(symbol))).body);
      requireTradable(asset, symbol);
      const fractionable = asset?.['fractionable'] === true;
      const minOrderSize = numberOf(asset?.['min_order_size']);
      const minIncrement = numberOf(asset?.['min_trade_increment']);
      const priceIncrement = numberOf(asset?.['price_increment']);
      return {
        currency: 'USD',
        entries: [
          {
            type: 'limit',
            fields: ['price', 'session'],
            sessions: [
              { value: 'regular', label: { zh: '常规时段', en: 'Regular hours' } },
              { value: 'extended', label: { zh: '盘前盘后', en: 'Extended hours' } },
            ],
          },
          ...(input.account.mode === 'live' ? [] : [{ type: 'market', reference: 'last' as const, fields: [] }]),
          ...(fractionable && input.account.mode !== 'live'
            ? [{
              type: 'notional',
              label: { zh: '金额市价', en: 'Notional market' },
              fields: [] as const,
              reference: 'last' as const,
              quantityUnit: 'quote' as const,
            }]
            : []),
          { type: 'stop-limit', fields: ['price', 'triggerPrice'] },
          { type: 'stop-market', fields: ['triggerPrice'] },
          { type: 'trailing-stop', fields: ['trailingPercent'] },
          {
            type: 'bracket',
            label: { zh: '括号单', en: 'Bracket' },
            fields: ['price', 'takeProfitPrice', 'stopLossPrice', 'stopLossLimitPrice'],
          },
          {
            type: 'oco',
            label: { zh: '二选一止盈止损', en: 'OCO' },
            fields: ['price', 'stopLossPrice', 'stopLossLimitPrice'],
          },
          {
            type: 'oto',
            label: { zh: '一触发一', en: 'OTO' },
            fields: ['price', 'takeProfitPrice', 'stopLossPrice', 'stopLossLimitPrice'],
          },
        ],
        quantity: {
          unit: 'share',
          minQty: minOrderSize ?? 0,
          step: fractionable ? (minIncrement ?? 0.000000001) : 1,
          ...(fractionable && minIncrement !== undefined
            ? { precision: Math.min(9, Math.max(0, decimalText(minIncrement).split('.')[1]?.length ?? 0)) }
            : {}),
        },
        price: {
          ...(priceIncrement === undefined ? {} : { tick: priceIncrement }),
        },
        settlement: { days: 1 },
        hints: [{
          zh: '默认当日有效。碎股买入至少 1 美元，不能卖空。费用以券商结算为准。',
          en: 'Day by default. Fractional buys start at $1. No fractional short sales. Fees settle at the broker.',
        }],
      };
    },

    async previewOrder(intent: OrderIntent, account) {
      const issues: string[] = [];
      const limit = intent.type === 'limit';
      const price = limit ? intent.limitPrice : intent.referencePrice;
      if (!Number.isFinite(intent.qty) || intent.qty <= 0) issues.push('qty must be positive');
      if (!Number.isFinite(price) || price <= 0) issues.push('price must be positive');
      if (intent.postOnly === true) issues.push('post-only is not supported by Alpaca');
      if (intent.reduceOnly === true) issues.push('reduce-only is not supported by Alpaca');
      if (intent.session !== undefined && intent.session !== 'regular' && intent.session !== 'extended') {
        issues.push(`unsupported trading session: ${intent.session}`);
      }
      if (intent.session === 'extended') {
        if (!limit) issues.push('extended hours is only supported on limit orders');
        else if (intent.stopPrice !== undefined || intent.trailingStop !== undefined) issues.push('extended hours is only supported on plain limit orders');
        else if (intent.timeInForce === 'IOC' || intent.timeInForce === 'FOK') issues.push('extended hours does not support IOC/FOK');
      }
      if (intent.stopKind === 'take-profit') issues.push('standalone take-profit is not supported by Alpaca');
      if (intent.trailingStop !== undefined && intent.stopPrice !== undefined) {
        issues.push('trailingStop conflicts with stopPrice');
      }
      if (intent.notional !== undefined) {
        if (!Number.isFinite(intent.notional) || intent.notional <= 0) issues.push('notional must be positive');
        else if (Math.abs(intent.notional * 100 - Math.round(intent.notional * 100)) > 1e-6) {
          issues.push('notional has more than 2 decimal places');
        }
        if (intent.timeInForce !== undefined) issues.push('notional orders require day time in force');
        if (intent.trailingStop !== undefined) issues.push('notional orders do not support trailing stops');
      }
      let notional = 0;
      try {
        alpacaOrderBody(intent, symbolOfIntent(intent));
        if (intent.accountId !== account.id) throw executionError('unauthorized', 'alpaca-account-mismatch');
        if (account.mode === 'live' && isLiveMarketEntry(intent)) {
          throw executionError('not-covered', 'market-not-allowed-live');
        }
        notional = intent.notional ?? product(intent.qty, price);
      } catch (error) {
        if (!issues.length) issues.push(error instanceof AlpacaExecutionError ? error.message : 'alpaca-order-invalid');
      }
      return {
        qty: intent.qty,
        price: Number.isFinite(price) ? price : 0,
        notional,
        ...(issues.length === 0 ? {} : { issues }),
      };
    },

    async place(intent: OrderIntent, account: TradingAccount): Promise<unknown> {
      if (intent.accountId !== account.id) throw executionError('unauthorized', 'alpaca-account-mismatch');
      const symbol = symbolOfIntent(intent);
      const body = alpacaOrderBody(intent, symbol);
      if (account.mode === 'live' && isLiveMarketEntry(intent)) {
        throw executionError('not-covered', 'market-not-allowed-live');
      }
      let result: HttpResult;
      try {
        const credentials = await preflight(account, symbol, intent);
        result = await call(account, 'POST', '/v2/orders', { body, credentials });
      } catch (error) {
        placeFailure(error);
      }
      const raw = asRecord(result.body);
      if (!raw || !textOf(raw['id']) || raw['symbol'] !== symbol || raw['side'] !== intent.side) {
        throw executionError('unknown', 'alpaca-order-response-invalid');
      }
      const upstreamClientId = textOf(raw['client_order_id']);
      if (upstreamClientId !== undefined) noteAlias(account, intent.clientOrderId, upstreamClientId, intent.executorSessionId);
      const view = alpacaOrderViewOf(raw);
      if (view.status === 'unknown') throw executionError('unknown', 'alpaca-order-status-unknown');
      const filledQty = view.filledQty;
      const avg = numberOf(raw['filled_avg_price']);
      const legs = alpacaLegRestingOrdersOf(raw, intent);

      if (view.status === 'rejected') {
        throw executionError('rejected', 'alpaca-order-rejected');
      }
      if (filledQty === 0 && (view.status === 'canceled' || view.status === 'expired')) {
        throw executionError('rejected', `alpaca-order-${view.status}: 未成交且已终结`);
      }
      if (view.status === 'filled' && filledQty > 0 && avg !== undefined && avg > 0) {
        return {
          clientOrderId: intent.clientOrderId,
          venueOrderId: view.venueOrderId,
          accountId: account.id,
          instrument: intent.instrument,
          side: intent.side,
          qty: filledQty,
          price: avg,
          notional: view.filledNotional,
          at: timeOf(raw['filled_at']) ?? now(),
          ...(legs.length === 0 ? {} : { legs }),
        };
      }
      const resting: RestingOrder = {
        resting: true,
        clientOrderId: intent.clientOrderId,
        accountId: account.id,
        instrument: intent.instrument,
        side: intent.side,
        type: intent.type,
        entryType: entryTypeOf(intent),
        qty: intent.qty,
        price: intent.type === 'limit' ? intent.limitPrice : (intent.referencePrice ?? avg ?? 0),
        ...(intent.stopPrice === undefined ? {} : { triggerPrice: intent.stopPrice }),
        ...(intent.timeInForce === undefined ? {} : { timeInForce: intent.timeInForce }),
        ...(intent.trailingStop === undefined ? {} : { trailingStop: intent.trailingStop }),
        filledQty,
        ...(filledQty > 0 && view.filledNotional > 0 ? { filledNotional: view.filledNotional } : {}),
        ...(filledQty > 0 && avg !== undefined && avg > 0 ? { filledPrice: avg } : {}),
        ...(view.venueOrderId === undefined ? {} : { venueOrderId: view.venueOrderId }),
        createdAt: timeOf(raw['created_at']) ?? now(),
        ...(legs.length === 0 ? {} : { legs }),
      };
      return resting;
    },

    async orderStatus(account: TradingAccount, order: RestingOrder): Promise<OrderStatusView> {
      if (order.accountId !== account.id) throw executionError('unauthorized', 'alpaca-account-mismatch');
      const raw = await lookup(account, order.clientOrderId, order.venueOrderId, order);
      const view = raw ? alpacaOrderViewOf(raw) : undefined;
      if (!view || view.filledQty < order.filledQty) {
        return { status: 'unknown', filledQty: order.filledQty, filledNotional: order.filledNotional ?? 0 };
      }
      return view;
    },

    async openOrders(account: TradingAccount): Promise<readonly unknown[]> {
      const rows = await fetchOpenOrders(account);
      const mapped: Record<string, unknown>[] = [];
      for (const row of rows) {
        if (row['asset_class'] && row['asset_class'] !== 'us_equity') continue;
        const symbol = textOf(row['symbol']);
        const id = textOf(row['id']);
        const upstreamClientId = textOf(row['client_order_id']);
        const clientOrderId = (upstreamClientId === undefined ? undefined : localClientIdOf(account, upstreamClientId))
          ?? upstreamClientId
          ?? id;
        if (clientOrderId === undefined) continue;
        const status = alpacaOrderStatusOf(row['status']);
        if (status === 'filled' || status === 'canceled' || status === 'expired' || status === 'rejected') continue;
        const side = row['side'] === 'sell' ? 'sell' : row['side'] === 'buy' ? 'buy' : undefined;
        const qty = numberOf(row['qty']);
        const limitPrice = numberOf(row['limit_price']);
        const stopPrice = numberOf(row['stop_price']);
        const avg = numberOf(row['filled_avg_price']);
        mapped.push({
          clientOrderId,
          ...(symbol === undefined ? {} : { instrument: { venue: ALPACA_VENUE, ticker: symbol, market: ALPACA_MARKET } }),
          ...(side === undefined ? {} : { side }),
          ...(qty === undefined ? {} : { qty }),
          price: limitPrice ?? stopPrice ?? avg ?? 0,
          filledQty: numberOf(row['filled_qty']) ?? 0,
          status,
          ...(id === undefined ? {} : { venueOrderId: id }),
          type: coreOrderTypeOf(row['type']),
          ...(stopPrice === undefined ? {} : { triggerPrice: stopPrice }),
        });
      }
      return mapped;
    },

    async cancel(account: TradingAccount, clientOrderId: string, venueOrderId?: string): Promise<boolean> {
      const raw = await lookup(account, clientOrderId, venueOrderId);
      if (!raw) return false;
      if (raw['status'] === 'pending_cancel') return true;
      const status = alpacaOrderStatusOf(raw['status']);
      if ((status !== 'open' && status !== 'partial') || raw['status'] === 'pending_replace') return false;
      const orderId = textOf(raw['id']);
      if (orderId === undefined) return false;
      try {
        await call(account, 'DELETE', `/v2/orders/${encodeURIComponent(orderId)}`);
        return true;
      } catch (error) {
        // 已终结/已无法撤的单返回 false；撤单请求成功也只代表受理，终态靠 orderStatus。
        if (error instanceof AlpacaHttpError && (error.status === 404 || error.status === 422 || error.status === 400)) {
          return false;
        }
        if (error instanceof AlpacaHttpError && (error.status === 401 || error.status === 403)) {
          throw executionError('unauthorized', error.message);
        }
        throw error;
      }
    },

    async modify(
      account: TradingAccount,
      order: RestingOrder,
      change: OrderModification,
    ): Promise<OrderStatusView> {
      if (order.accountId !== account.id) throw executionError('unauthorized', 'alpaca-account-mismatch');
      if (change.postOnly === true) throw executionError('not-covered', 'alpaca-post-only-unsupported');
      const raw = await lookup(account, order.clientOrderId, order.venueOrderId, order);
      if (!raw || !['new', 'partially_filled'].includes(String(raw['status']))) {
        throw executionError('rejected', 'alpaca-modify-order-not-open');
      }
      const orderClass = textOf(raw['order_class']);
      if (orderClass === 'oto') throw executionError('not-covered', 'alpaca-modify-order-class-unsupported');
      if ((orderClass === 'bracket' || orderClass === 'oco')
        && (change.qty !== undefined || change.timeInForce !== undefined)) {
        throw executionError('not-covered', 'alpaca-modify-order-class-price-only');
      }
      const qty = numberOf(raw['qty']);
      if (raw['notional'] != null || !qty || qty <= 0) throw executionError('rejected', 'alpaca-modify-notional-unsupported');
      if (change.qty !== undefined && (!Number.isInteger(qty) || !Number.isInteger(change.qty))) {
        throw executionError('rejected', 'alpaca-modify-fractional-qty');
      }
      if (change.price !== undefined && !['limit', 'stop_limit'].includes(String(raw['type']))) {
        throw executionError('rejected', 'alpaca-modify-limit-invalid');
      }
      if (change.triggerPrice !== undefined && !['stop', 'stop_limit'].includes(String(raw['type']))) {
        throw executionError('rejected', 'alpaca-modify-trigger-invalid');
      }
      if (change.timeInForce && (!Number.isInteger(qty) || !Object.hasOwn(TIME_IN_FORCE, change.timeInForce)
        || (change.timeInForce !== 'GTC' && (raw['extended_hours'] || raw['type'] !== 'limit')))) {
        throw executionError('rejected', 'alpaca-modify-tif-invalid');
      }
      const orderId = textOf(raw['id']);
      if (orderId === undefined) throw executionError('venue-error', 'alpaca-modify-missing-order-id');
      const filledQty = numberOf(raw['filled_qty']);
      if (filledQty === undefined || filledQty < order.filledQty) throw executionError('unknown', 'alpaca-fill-unknown');
      if (change.qty !== undefined) {
        if (!Number.isFinite(change.qty) || change.qty <= 0) throw executionError('rejected', 'alpaca-modify-qty-invalid');
        if (change.qty <= filledQty) throw executionError('rejected', 'alpaca-modify-qty-below-filled');
      }
      if (change.price !== undefined && (!Number.isFinite(change.price) || change.price <= 0)) {
        throw executionError('rejected', 'alpaca-modify-price-invalid');
      }
      if (change.triggerPrice !== undefined && (!Number.isFinite(change.triggerPrice) || change.triggerPrice <= 0)) {
        throw executionError('rejected', 'alpaca-modify-stop-invalid');
      }
      const body: Record<string, unknown> = {};
      if (change.qty !== undefined) body['qty'] = decimalText(change.qty);
      if (change.price !== undefined) body['limit_price'] = priceText(change.price);
      if (change.triggerPrice !== undefined) body['stop_price'] = priceText(change.triggerPrice);
      if (change.timeInForce !== undefined) body['time_in_force'] = TIME_IN_FORCE[change.timeInForce];
      if (Object.keys(body).length === 0) throw executionError('rejected', 'alpaca-modify-empty');
      let result: HttpResult;
      try {
        const credentials = await readCredentials(account);
        if (!credentials) throw executionError('unauthorized', 'alpaca-credentials-missing');
        const info = asRecord((await call(account, 'GET', '/v2/account', { credentials })).body);
        requireAccount(info);
        const symbol = alpacaSymbolOf(order.instrument.ticker)!;
        const asset = asRecord((await call(account, 'GET', '/v2/assets/' + encodeURIComponent(symbol), { credentials })).body);
        requireTradable(asset, symbol);
        if (change.price) checkIncrement(change.price, asset['price_increment']);
        if (change.triggerPrice) checkIncrement(change.triggerPrice, asset['price_increment']);
        if (change.qty) checkIncrement(change.qty, asset['min_trade_increment']);
        result = await call(account, 'PATCH', `/v2/orders/${encodeURIComponent(orderId)}`, { body, credentials });
      } catch (error) {
        if (error instanceof AlpacaExecutionError) throw error;
        if (error instanceof AlpacaHttpError) {
          if (error.status === 401 || error.status === 403) throw executionError('unauthorized', error.message);
          if (error.status === 400 || error.status === 404 || error.status === 409 || error.status === 422) {
            throw executionError('rejected', error.message);
          }
          throw executionError('unknown', error.message);
        }
        throw executionError('unknown', 'alpaca-modify-failed');
      }
      const next = asRecord(result.body);
      if (!next || !textOf(next['id']) || next['symbol'] !== raw['symbol'] || next['side'] !== raw['side']
        || (next['replaces'] && next['replaces'] !== orderId)) throw executionError('unknown', 'alpaca-modify-response-invalid');
      const nextUpstream = textOf(next['client_order_id']);
      if (next['status'] === 'rejected') throw executionError('rejected', 'alpaca-replace-rejected');
      if (!nextUpstream || next['status'] === 'pending_replace') throw executionError('unknown', 'alpaca-replace-pending');
      const view = alpacaOrderViewOf(next);
      if (view.status === 'unknown' || view.filledQty < filledQty) throw executionError('unknown', 'alpaca-modify-status-unknown');
      noteAlias(account, order.clientOrderId, nextUpstream);
      return view;
    },

    readState(session): unknown {
      const items = [...aliases.values()].filter(item => item.session === session);
      return items.length === 0 ? undefined : { session, items };
    },

    restoreState(session, state): void {
      const row = asRecord(state);
      if (row?.['session'] !== session || !Array.isArray(row['items'])) throw new Error('alpaca-state-invalid');
      const items = row['items'].map((item: unknown) => {
        const alias = asRecord(item);
        const owner = textOf(alias?.['owner']);
        const local = textOf(alias?.['local']);
        const upstream = textOf(alias?.['upstream']);
        if (!owner || !local || !upstream || alias?.['session'] !== session) throw new Error('alpaca-state-invalid');
        return { session, owner, local, upstream };
      });
      for (const item of items) aliases.set(keyOf(item.owner, item.local), item);
    },

    async snapshot(account: TradingAccount): Promise<AlpacaAccountSnapshot> {
      const [accountResult, positionsResult] = await Promise.all([
        call(account, 'GET', '/v2/account'),
        call(account, 'GET', '/v2/positions'),
      ]);
      const info = asRecord(accountResult.body);
      if (info === undefined || info['currency'] !== 'USD') throw executionError('venue-error', 'alpaca-account-response-invalid');
      const cash = numberOf(info['cash']);
      const equity = numberOf(info['equity']);
      if (cash === undefined || equity === undefined) {
        throw executionError('venue-error', 'alpaca-account-balance-missing');
      }
      if (!Array.isArray(positionsResult.body)) throw executionError('venue-error', 'alpaca-positions-response-invalid');
      if (positionsResult.body.length > maxPositions) throw executionError('venue-error', 'alpaca-positions-truncated');
      const positions: HoldingView[] = [];
      let unrealizedPnl: number | undefined = 0;
      for (const item of positionsResult.body) {
        const row = asRecord(item);
        if (!row) throw executionError('venue-error', 'alpaca-position-invalid');
        const gain = numberOf(row['unrealized_pl']);
        unrealizedPnl = gain === undefined || unrealizedPnl === undefined ? undefined : unrealizedPnl + gain;
        // 账户权益含所有资产。其他资产的股数、乘数不能套用美股规则。
        if (row['asset_class'] && row['asset_class'] !== 'us_equity') continue;
        const symbol = textOf(row['symbol']);
        const rawQty = numberOf(row['qty']);
        const avgPrice = numberOf(row['avg_entry_price']);
        if (!symbol || rawQty === undefined || avgPrice === undefined || avgPrice < 0
          || (row['side'] !== 'long' && row['side'] !== 'short')) {
          throw executionError('venue-error', 'alpaca-position-invalid');
        }
        if (rawQty === 0) continue;
        const signedQty = row['side'] === 'short' ? -Math.abs(rawQty) : Math.abs(rawQty);
        const markPrice = numberOf(row['current_price']) ?? avgPrice;
        const marketValue = numberOf(row['market_value']);
        const available = signedQty > 0 ? numberOf(row['qty_available']) : undefined;
        if (available !== undefined && (available < 0 || available > signedQty)) {
          throw executionError('venue-error', 'alpaca-position-available-invalid');
        }
        positions.push({
          instrument: { venue: ALPACA_VENUE, ticker: symbol.toUpperCase(), market: ALPACA_MARKET },
          qty: signedQty,
          avgPrice,
          markPrice,
          notional: Math.abs(marketValue ?? signedQty * markPrice),
          ...(available === undefined ? {} : { sellableQty: available, frozenQty: Number((signedQty - available).toFixed(9)) }),
        });
      }
      const buyingPower = numberOf(info['effective_buying_power']) ?? numberOf(info['buying_power']);
      const margin = numberOf(info['initial_margin']);
      const maintenanceMargin = numberOf(info['maintenance_margin']);
      const lastEquity = numberOf(info['last_equity']);
      const dayPnl = lastEquity === undefined ? undefined : equity - lastEquity;
      return {
        cash,
        equity,
        ...(buyingPower === undefined ? {} : { buyingPower }),
        ...(margin === undefined ? {} : { margin }),
        ...(maintenanceMargin === undefined ? {} : { maintenanceMargin }),
        ...(unrealizedPnl === undefined ? {} : { unrealizedPnl }),
        ...(dayPnl === undefined ? {} : { dayPnl }),
        positions,
      };
    },

    async probe(account: TradingAccount): Promise<{ state: 'connected' | 'unauthorized' | 'unreachable' | 'read-only'; message?: string }> {
      try {
        const result = await call(account, 'GET', '/v2/account');
        const info = asRecord(result.body);
        if (!info || !textOf(info['status'])) return { state: 'unreachable', message: 'alpaca-account-response-invalid' };
        if (info['account_blocked'] === true || info['trading_blocked'] === true || info['trade_suspended_by_user'] === true) {
          return { state: 'read-only', message: '该 Alpaca 账户当前禁止交易' };
        }
        const status = textOf(info['status']);
        if (status !== undefined && status.toUpperCase() !== 'ACTIVE') {
          return { state: 'read-only', message: '账户未激活' };
        }
        return { state: 'connected' };
      } catch (error) {
        if (error instanceof AlpacaHttpError && (error.status === 401 || error.status === 403)) {
          return { state: 'unauthorized', message: error.message };
        }
        if (error instanceof AlpacaExecutionError && error.code === 'unauthorized') return { state: 'unauthorized' };
        return { state: 'unreachable', message: 'alpaca-account-unavailable' };
      }
    },

    async reconcile(account: TradingAccount): Promise<{ ok: boolean; message?: string }> {
      try {
        const info = asRecord((await call(account, 'GET', '/v2/account')).body);
        requireAccount(info);
        if (numberOf(info['cash']) === undefined || numberOf(info['equity']) === undefined) {
          throw executionError('venue-error', 'alpaca-account-balance-missing');
        }
        await fetchOpenOrders(account);
        return { ok: true };
      } catch (error) {
        return { ok: false, message: error instanceof AlpacaHttpError || error instanceof AlpacaExecutionError ? error.message : 'alpaca reconcile failed' };
      }
    },

    watch(account, onEvent) {
      let disposed = false;
      let socket: AlpacaSocket | undefined;
      let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
      let backoffMs = 1_000;
      let handshakeTimer: ReturnType<typeof setTimeout> | undefined;
      let subscribed = false;

      const clearHandshake = () => {
        if (handshakeTimer !== undefined) clearTimeout(handshakeTimer);
        handshakeTimer = undefined;
      };

      const scheduleReconnect = (): void => {
        if (disposed || reconnectTimer !== undefined) return;
        reconnectTimer = setTimeout(() => {
          reconnectTimer = undefined;
          void connectOnce();
        }, backoffMs);
        backoffMs = Math.min(backoffMs * 2, 30_000);
      };

      const handle = (data: unknown, ws: AlpacaSocket): void => {
        const text = typeof data === 'string'
          ? data
          : data instanceof ArrayBuffer
            ? new TextDecoder().decode(new Uint8Array(data))
            : data instanceof Uint8Array ? Buffer.from(data).toString('utf8') : undefined;
        if (text === undefined || text.trim() === '') return;
        let message: Record<string, unknown>;
        try {
          const parsed = JSON.parse(text) as unknown;
          const row = asRecord(parsed);
          if (row === undefined) return;
          message = row;
        } catch {
          return;
        }
        const stream = textOf(message['stream']);
        const payload = asRecord(message['data']);
        if (stream === 'authorization') {
          if (payload?.['status'] === 'authorized') {
            ws.send(JSON.stringify({ action: 'listen', data: { streams: ['trade_updates'] } }));
          } else {
            ws.close();
          }
          return;
        }
        if (stream === 'listening') {
          const streams = payload?.['streams'];
          if (!Array.isArray(streams) || !streams.includes('trade_updates')) {
            ws.close();
            return;
          }
          clearHandshake();
          backoffMs = 1_000;
          // 重新订阅后触发一次完整同步，覆盖断线窗口。
          if (subscribed) onEvent({ kind: 'order', at: now() });
          subscribed = true;
          return;
        }
        if (stream !== 'trade_updates' || payload === undefined) return;
        const order = asRecord(payload['order']);
        const upstream = textOf(order?.['client_order_id']);
        const clientOrderId = upstream && (localClientIdOf(account, upstream) ?? upstream);
        const at = timeOf(payload['timestamp']) ?? now();
        onEvent({
          kind: 'order',
          at,
          ...(clientOrderId === undefined ? {} : { clientOrderId }),
        });
      };

      const connectOnce = async (): Promise<void> => {
        if (disposed || options.connectOf === undefined) return;
        const url = streamUrlOf(account.mode === 'testnet' ? 'testnet' : 'live');
        if (!url) return;
        const creds = await readCredentials(account).catch(() => undefined);
        if (creds === undefined || disposed) return;
        let ws: AlpacaSocket;
        try {
          ws = await options.connectOf(url);
        } catch {
          options.warn?.('alpaca stream connect failed');
          scheduleReconnect();
          return;
        }
        if (disposed) {
          try { ws.close(); } catch { /* 已退订 */ }
          return;
        }
        socket = ws;
        const disconnected = () => {
          if (socket !== ws) return;
          socket = undefined;
          clearHandshake();
          scheduleReconnect();
        };
        const close = () => {
          disconnected();
          try { ws.close(); } catch { /* 连接已关闭 */ }
        };
        handshakeTimer = setTimeout(close, timeoutMs);
        ws.onopen = () => {
          if (disposed || socket !== ws) return;
          try { ws.send(JSON.stringify({ action: 'auth', key: creds.apiKey, secret: creds.apiSecret })); }
          catch { close(); }
        };
        ws.onmessage = (event) => {
          if (disposed || socket !== ws) return;
          try { handle(event.data, ws); } catch { close(); }
        };
        ws.onerror = close;
        ws.onclose = disconnected;
      };

      void connectOnce();
      return () => {
        disposed = true;
        clearHandshake();
        if (reconnectTimer !== undefined) {
          clearTimeout(reconnectTimer);
          reconnectTimer = undefined;
        }
        try { socket?.close(); } catch { /* 已关闭 */ }
        socket = undefined;
      };
    },
  };
}
