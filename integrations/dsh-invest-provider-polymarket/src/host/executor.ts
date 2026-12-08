// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * Polymarket 的原生 CLOB 执行器（`live:polymarket:prediction`）。
 *
 * 一条下单路径只有这些步骤：Gamma 解析 outcome → CLOB `/book` 取 tick/min/域 →
 * 金额按官方精度表编码 → EIP-712 签 Order → L2 HMAC 整包 POST `/order`。
 * 全部 HTTP 走宿主 `ExecutorScope.egress`，凭据只从 `ProviderCredentials` 读，
 * 不进 manifest、日志或错误消息。
 *
 * 真相（2026-12-22）：
 *  · 订单可交易标识是 CTF `clobTokenIds[i]` 或 Protocol V2 `positionIds[i]`；
 *  · 订单签名域版本 2（CTF）或 3（Protocol V2 / ExchangeV3）；
 *  · 市价单在 CLOB 上仍是带价格上限的订单，核心的 market 意图由盘口推出价格后
 *    以 FAK/FOK 提交；
 *  · 取消用 `DELETE /order` + `{"orderID":...}`，不是 `/order/{id}`。
 *
 * @module dsh-invest-provider-polymarket/host/executor
 */

import { randomBytes } from 'node:crypto';
import type {
  CredentialTarget,
  HoldingView,
  OrderFill,
  OrderForm,
  OrderInstrumentRef,
  OrderIntent,
  OrderStatusView,
  ProviderCredentials,
  RestingOrder,
  TradingAccount,
  TradingExecutor,
} from 'dsh-invest';
import {
  POLYMARKET_CREDENTIAL_FIELDS,
} from '../shared/credentials.ts';
import {
  CLOB_BASE,
  CLOB_USER_WS,
  DATA_API_BASE,
  GAMMA_BASE,
  MARKET_KEY,
  VENUE_ID,
} from '../shared/descriptor.ts';
import {
  l2CredentialsOf,
  parsePolymarketIdentity,
  resolveClobAuth,
  type ClobApiCredentials,
  type PolymarketCredentialValues,
  type PolymarketIdentity,
  type ResolvedClobAuth,
} from './clob-auth.ts';
import {
  CLOB_PATHS,
  clobErrorMessage,
  clobReadError,
  clobRequest,
  type ClobFetch,
  type ClobHttpResult,
  type ClobRequestInput,
} from './clob-http.ts';
import {
  balanceAllowanceOf,
  clobOrderTypeOf,
  fillOfTradeLeg,
  openOrderOf,
  orderAmountsOf,
  orderStatusViewOf,
  orderWireBodyOf,
  positionRowOf,
  tickRuleOf,
  tradeLegsOf,
  type PolymarketBalanceAllowance,
  type PolymarketTradeLeg,
} from './clob-order.ts';
import {
  marketForCondition,
  marketablePriceOf,
  outcomeAssetOf,
  outcomeIndexOfAsset,
  parseBook,
  parseGammaMarketInfo,
  type PolymarketBook,
  type PolymarketMarketInfo,
} from './clob-market.ts';
import { signOrder, exchangeDomainOf, ZERO_BYTES32, type PolymarketOrderFields } from './clob-signing.ts';
import { executionError } from './execution-error.ts';
import { parseTicker, tickerOf } from './symbol.ts';
import { keccak256Hex } from './crypto/keccak.ts';

/** 最小用户 WebSocket 面。 */
export interface PolymarketSocket {
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: unknown) => void) | null;
  send(data: string): void;
  close(): void;
}

/** 构造参数。 */
export interface PolymarketLiveExecutorOptions {
  readonly id?: string;
  /** 执行器自己的凭据存储；核心不读密钥，只把读写委托回来。 */
  readonly credentials?: ProviderCredentials;
  /** 固定出站面（测试）。 */
  readonly fetch?: ClobFetch;
  /** 按账户取一次出站面（代理设置随时可改）。 */
  readonly fetchOf?: (account: TradingAccount) => Promise<ClobFetch>;
  readonly now?: () => number;
  readonly clobBase?: string;
  readonly gammaBase?: string;
  readonly dataApiBase?: string;
  readonly wsUrl?: string;
  /** 宿主按代理设置包装过的 WebSocket 工厂（`ExecutorScope.connect`）。 */
  readonly connectOf?: (url: string) => PolymarketSocket | Promise<PolymarketSocket>;
  readonly warn?: (message: string) => void;
  /** 可注入的 salt 生成器（测试用）。 */
  readonly salt?: () => string;
  readonly maxOpenOrderPages?: number;
  readonly maxTradePages?: number;
  readonly maxPositionPages?: number;
}

/** 账户快照（核心 `snapshot` 的形状）。 */
export interface PolymarketLiveSnapshot {
  readonly cash: number;
  readonly positions: readonly HoldingView[];
  readonly equity: number;
}

/** 一条成交（核心 OrderFill + CLOB 的原始状态/交易哈希）。 */
export interface PolymarketFill extends OrderFill {
  readonly status?: string;
  readonly transactionHash?: string;
  readonly tradeId: string;
}

/** 下单预览（`OrderPreview` 的本地形状；根导出没有该类型）。 */
export interface PolymarketOrderPreview {
  readonly qty: number;
  readonly price: number;
  readonly notional: number;
  readonly fee?: number;
  readonly minNotional?: number;
  readonly minQty?: number;
  readonly stepSize?: number;
  readonly issues?: readonly string[];
}

/** 带实盘扩展方法的执行器。 */
export interface PolymarketLiveExecutor extends TradingExecutor {
  balanceAllowance(
    account: TradingAccount,
    options?: { readonly assetType?: 'COLLATERAL' | 'CONDITIONAL'; readonly tokenId?: string },
  ): Promise<PolymarketBalanceAllowance>;
  listFills(
    account: TradingAccount,
    options?: {
      readonly conditionId?: string;
      readonly assetId?: string;
      readonly after?: number;
      readonly before?: number;
      readonly maxPages?: number;
    },
  ): Promise<readonly PolymarketFill[]>;
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function textOf(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text === '' ? undefined : text;
}

function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/** 6 位小数金额文本 → 数值；带小数点的写法也容忍。 */
function amountOf(value: unknown): number | undefined {
  const text = textOf(value);
  if (text === undefined) return undefined;
  if (/^\d+$/.test(text)) return Number(text) / 1e6;
  return numberOf(text);
}

function timeOf(value: unknown): number | undefined {
  const numeric = numberOf(value);
  if (numeric !== undefined) return numeric < 1e12 ? numeric * 1000 : numeric;
  if (typeof value !== 'string') return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function fingerprintOf(identity: PolymarketIdentity): string {
  return [
    identity.signerAddress,
    identity.funderAddress,
    String(identity.signatureType),
    identity.privateKey === undefined ? '' : keccak256Hex(identity.privateKey),
    identity.apiKey === undefined ? '' : keccak256Hex(identity.apiKey),
    identity.apiSecret === undefined ? '' : keccak256Hex(identity.apiSecret),
    identity.passphrase === undefined ? '' : keccak256Hex(identity.passphrase),
  ].join('|');
}

function generatedSalt(): string {
  const bytes = randomBytes(6);
  let value = 0n;
  for (const byte of bytes) value = (value << 8n) | BigInt(byte);
  // 48 bit：落在 Number.MAX_SAFE_INTEGER 内，POST body 才敢序列化成 number。
  return value.toString();
}

function venueOrderIdOf(clientOrderId: string): string | undefined {
  const text = clientOrderId.trim();
  return /^0x[0-9a-fA-F]{64}$/.test(text) ? text.toLowerCase() : undefined;
}

/**
 * 造一个 Polymarket 原生 CLOB 执行器。
 *
 * 构造本身无副作用（不发请求、不读盘）；GC 是核心的职责。
 * @param options - 凭据、出站面、时钟与端点。
 * @returns 执行器。
 */
export function createPolymarketLiveExecutor(
  options: PolymarketLiveExecutorOptions = {},
): PolymarketLiveExecutor {
  const now = options.now ?? (() => Date.now());
  const clobBase = options.clobBase ?? CLOB_BASE;
  const gammaBase = options.gammaBase ?? GAMMA_BASE;
  const dataApiBase = options.dataApiBase ?? DATA_API_BASE;
  const maxOpenOrderPages = options.maxOpenOrderPages ?? 20;
  const maxTradePages = options.maxTradePages ?? 20;
  const maxPositionPages = options.maxPositionPages ?? 20;
  const saltOf = options.salt ?? generatedSalt;

  function key(account: TradingAccount, id: string): string {
    if (account.mode !== 'live') throw executionError('not-covered', 'polymarket-live-account-required');
    return JSON.stringify([account.connectionId, account.id, id]);
  }

  // 发送后即使丢失响应也不能重签同一意图，否则随机 salt 会变成另一张单。
  const sent = new Set<string>();
  const localToVenue = new Map<string, string>();
  const venueToLocal = new Map<string, string>();
  const instrumentByVenueOrder = new Map<string, OrderInstrumentRef>();
  const authCache = new Map<string, { readonly fingerprint: string; readonly promise: Promise<ResolvedClobAuth> }>();
  const gammaMarketCache = new Map<string, { readonly at: number; readonly info: PolymarketMarketInfo }>();
  const conditionMarketCache = new Map<string, { readonly at: number; readonly info: PolymarketMarketInfo | null }>();
  const CACHE_TTL_MS = 60_000;

  async function fetchFor(account: TradingAccount): Promise<ClobFetch> {
    if (account.mode !== 'live') throw executionError('not-covered', 'polymarket-live-account-required');
    if (options.fetchOf !== undefined) return await options.fetchOf(account);
    if (options.fetch !== undefined) return options.fetch;
    throw executionError('venue-error', 'polymarket-fetch-missing: executor has no egress');
  }

  async function readCredentialValues(account: TradingAccount): Promise<PolymarketCredentialValues | undefined> {
    if (account.mode !== 'live') throw executionError('not-covered', 'polymarket-live-account-required');
    if (options.credentials === undefined) return undefined;
    const target: CredentialTarget = {
      id: account.id,
      mode: account.mode,
      ...(account.connectionId === undefined ? {} : { connectionId: account.connectionId }),
    };
    try {
      const values = await options.credentials.read(target);
      return values as PolymarketCredentialValues | undefined;
    } catch {
      throw executionError('unauthorized', 'polymarket-credentials-read-failed');
    }
  }

  async function identityOf(account: TradingAccount): Promise<PolymarketIdentity> {
    const parsed = parsePolymarketIdentity(await readCredentialValues(account));
    if (!parsed.ok) throw executionError('unauthorized', `polymarket-credentials-invalid: ${parsed.message}`);
    return parsed.identity;
  }

  async function clientFor(account: TradingAccount): Promise<{
    readonly identity: PolymarketIdentity;
    readonly auth: ResolvedClobAuth;
    readonly fetchImpl: ClobFetch;
  }> {
    const identity = await identityOf(account);
    const fetchImpl = await fetchFor(account);
    const fingerprint = fingerprintOf(identity);
    const cacheKey = key(account, 'auth');
    const cached = authCache.get(cacheKey);
    if (cached !== undefined && cached.fingerprint === fingerprint) {
      return { identity, auth: await cached.promise, fetchImpl };
    }
    const promise = resolveClobAuth(identity, {
      fetch: fetchImpl,
      baseUrl: clobBase,
      now,
    });
    authCache.set(cacheKey, { fingerprint, promise });
    try {
      const auth = await promise;
      return { identity, auth, fetchImpl };
    } catch (error) {
      if (authCache.get(cacheKey)?.promise === promise) authCache.delete(cacheKey);
      throw error;
    }
  }

  async function authedRequest(account: TradingAccount, spec: Omit<ClobRequestInput, 'l2' | 'now'>): Promise<ClobHttpResult> {
    const client = await clientFor(account);
    return await clobRequest(client.fetchImpl, clobBase, {
      ...spec,
      l2: l2CredentialsOf(client.identity, client.auth),
      now,
    });
  }

  async function publicGammaRequest(account: TradingAccount, path: string, query?: ClobRequestInput['query']): Promise<ClobHttpResult> {
    const fetchImpl = await fetchFor(account);
    return await clobRequest(fetchImpl, gammaBase, { method: 'GET', path, ...(query === undefined ? {} : { query }), now });
  }

  function gammaError(result: ClobHttpResult, what: string): never {
    const message = clobErrorMessage(result.body, result.text, result.status);
    if (result.status === 404) throw executionError('not-covered', `${what}: ${message}`);
    throw executionError('venue-error', `${what}: HTTP ${String(result.status)} ${message}`);
  }

  async function marketInfoOf(account: TradingAccount, marketId: string): Promise<PolymarketMarketInfo> {
    const cached = gammaMarketCache.get(marketId);
    if (cached !== undefined && now() - cached.at < CACHE_TTL_MS) return cached.info;
    const result = await publicGammaRequest(account, `/markets/${encodeURIComponent(marketId)}`);
    if (result.status !== 200) gammaError(result, `polymarket-gamma-market-${marketId}`);
    const info = parseGammaMarketInfo(result.body, marketId);
    if (info === undefined) throw executionError('venue-error', `polymarket-market-invalid: ${marketId}`);
    gammaMarketCache.set(marketId, { at: now(), info });
    return info;
  }

  async function conditionMarketOf(account: TradingAccount, conditionId: string): Promise<PolymarketMarketInfo | undefined> {
    const key = conditionId.toLowerCase();
    const cached = conditionMarketCache.get(key);
    if (cached !== undefined && now() - cached.at < CACHE_TTL_MS) return cached.info ?? undefined;
    const result = await clobRequest(await fetchFor(account), gammaBase, {
      method: 'GET',
      path: '/markets',
      query: { condition_ids: conditionId, closed: 'any', limit: 10 },
      now,
    });
    if (result.status !== 200) gammaError(result, 'polymarket-gamma-condition');
    const info = marketForCondition(result.body, conditionId);
    conditionMarketCache.set(key, { at: now(), info: info ?? null });
    return info;
  }

  interface ResolvedOutcome {
    readonly marketId: string;
    readonly outcomeIndex: number;
    readonly ticker: string;
    readonly assetId: string;
    readonly outcome: string;
    readonly market: PolymarketMarketInfo;
  }

  async function resolveOutcome(account: TradingAccount, ticker: string): Promise<ResolvedOutcome> {
    const parsed = parseTicker(ticker);
    if (parsed === undefined) throw executionError('not-covered', `polymarket-ticker-invalid: ${ticker}`);
    const market = await marketInfoOf(account, parsed.marketId);
    if (market.closed || market.acceptingOrders === false) {
      throw executionError('not-covered', `polymarket-market-not-accepting-orders: ${parsed.marketId}`);
    }
    const outcome = outcomeAssetOf(market, parsed.outcomeIndex);
    if (outcome === undefined) {
      throw executionError('not-covered', `polymarket-outcome-missing: ${ticker}`);
    }
    return {
      marketId: parsed.marketId,
      outcomeIndex: parsed.outcomeIndex,
      ticker,
      assetId: outcome.assetId,
      outcome: outcome.outcome,
      market,
    };
  }

  async function readBook(account: TradingAccount, assetId: string): Promise<PolymarketBook> {
    const result = await clobRequest(await fetchFor(account), clobBase, {
      method: 'GET',
      path: CLOB_PATHS.book,
      query: { token_id: assetId },
      now,
    });
    if (result.status !== 200) gammaError(result, 'polymarket-clob-book');
    const book = parseBook(result.body);
    if (book === undefined) throw executionError('venue-error', 'polymarket-book-invalid');
    if (book.assetId !== undefined && book.assetId !== assetId) {
      throw executionError('venue-error', 'polymarket-book-asset-mismatch');
    }
    return book;
  }

  interface OrderConstraints {
    readonly book: PolymarketBook;
    readonly tickSize: string;
    readonly minOrderSize?: number;
  }

  function constraintsOf(book: PolymarketBook, market: PolymarketMarketInfo): OrderConstraints {
    const tickSize = book.tickSize ?? (market.tickSize === undefined ? undefined : String(market.tickSize));
    if (tickSize === undefined) throw executionError('rejected', 'polymarket-tick-size-missing');
    tickRuleOf(tickSize);
    const minRaw = book.minOrderSize ?? (market.minOrderSize === undefined ? undefined : String(market.minOrderSize));
    const minOrderSize = minRaw === undefined ? undefined : numberOf(minRaw);
    return { book, tickSize, ...(minOrderSize === undefined ? {} : { minOrderSize }) };
  }

  function instrumentOfTicker(ticker: string): OrderInstrumentRef {
    return { venue: VENUE_ID, ticker, market: MARKET_KEY };
  }

  async function instrumentForConditionAsset(
    account: TradingAccount,
    conditionId: string | undefined,
    assetId: string | undefined,
    outcome?: string,
  ): Promise<OrderInstrumentRef | undefined> {
    if (conditionId === undefined) return undefined;
    const market = await conditionMarketOf(account, conditionId);
    if (market === undefined) return undefined;
    const index = assetId === undefined
      ? (outcome === undefined ? undefined : market.outcomes.indexOf(outcome))
      : outcomeIndexOfAsset(market, assetId, outcome);
    if (index === undefined || index < 0) return undefined;
    return instrumentOfTicker(tickerOf(market.marketId, index));
  }

  function rememberOrder(
    account: TradingAccount,
    venueOrderId: string | undefined,
    clientOrderId: string,
    instrument: OrderInstrumentRef,
  ): void {
    if (venueOrderId === undefined || venueOrderId === '') return;
    localToVenue.set(key(account, clientOrderId), venueOrderId);
    venueToLocal.set(key(account, venueOrderId), clientOrderId);
    instrumentByVenueOrder.set(key(account, venueOrderId), instrument);
  }

  function localIdForVenue(account: TradingAccount, venueOrderId: string): string {
    return venueToLocal.get(key(account, venueOrderId)) ?? venueOrderId;
  }

  async function fetchAssetIdForOrder(account: TradingAccount, intent: OrderIntent): Promise<ResolvedOutcome> {
    if (intent.instrument.venue !== VENUE_ID) {
      throw executionError('not-covered', `polymarket-instrument-venue-invalid: ${intent.instrument.venue}`);
    }
    if (intent.instrument.market !== undefined && intent.instrument.market !== MARKET_KEY) {
      throw executionError('not-covered', `polymarket-instrument-market-invalid: ${intent.instrument.market}`);
    }
    return await resolveOutcome(account, intent.instrument.ticker);
  }

  function throwPlaceFailure(result: ClobHttpResult): never {
    const message = clobErrorMessage(result.body, result.text, result.status);
    if (result.status === 401 || result.status === 403) {
      throw executionError('unauthorized', `polymarket-order: HTTP ${String(result.status)} ${message}`);
    }
    if (result.status === 400 || result.status === 422) {
      throw executionError('rejected', `polymarket-order: HTTP ${String(result.status)} ${message}`);
    }
    if (result.status === 404) {
      throw executionError('not-covered', `polymarket-order: HTTP 404 ${message}`);
    }
    throw executionError('venue-error', `polymarket-order: HTTP ${String(result.status)} ${message}`);
  }

  function orderResponseAmounts(
    body: Record<string, unknown>,
    side: 'buy' | 'sell',
  ): { readonly qty: number; readonly notional: number } | undefined {
    const making = amountOf(body['makingAmount']);
    const taking = amountOf(body['takingAmount']);
    if (making === undefined || taking === undefined) return undefined;
    if (side === 'buy') return { qty: taking, notional: making };
    return { qty: making, notional: taking };
  }

  const executor: PolymarketLiveExecutor = {
    id: options.id ?? 'polymarket',
    modes: ['live'],
    mode: 'live',
    venue: VENUE_ID,
    marketType: MARKET_KEY,
    market: 'spot',
    settleCurrency: 'USD',
    accountKind: 'cash',
    supportsLeverage: false,
    supportsShort: false,
    fees: { makerBps: 0, takerBps: 0 },
    settlementDays: 0,
    orderTypes: ['limit', 'market'],
    orderEntryTypes: ['limit', 'market'],
    timeInForces: ['GTC', 'IOC', 'FOK'],
    postOnly: true,
    credentialFields: POLYMARKET_CREDENTIAL_FIELDS,
    ...(options.credentials === undefined ? {} : { credentials: options.credentials }),
    description: {
      zh: 'Polymarket 原生 CLOB（live）：USD/份额 0–1 价格，需钱包签名与 CLOB API 凭据',
      en: 'Polymarket native CLOB (live): USD-per-share 0–1 prices, wallet signature and CLOB API credentials',
    },

    async orderForm(input): Promise<OrderForm> {
      const ticker = input.ticker.trim();
      if (ticker === '') throw executionError('not-covered', 'polymarket-ticker-missing');
      if (parseTicker(ticker) === undefined) {
        throw executionError('not-covered', `polymarket-ticker-invalid: ${ticker}`);
      }
      const outcome = await resolveOutcome(input.account, ticker);
      let tick: number | undefined;
      let minQty = 0;
      try {
        const book = await readBook(input.account, outcome.assetId);
        const constraints = constraintsOf(book, outcome.market);
        tick = Number(constraints.tickSize);
        if (constraints.minOrderSize !== undefined) minQty = constraints.minOrderSize;
      } catch {
        // 表单在盘口暂时读不到时仍应能画出来；未知的约束不填假数（0 = 未知）。
      }
      return {
        currency: 'USD',
        entries: [
          { type: 'limit', fields: ['price', 'timeInForce', 'postOnly'], timeInForces: ['GTC', 'IOC', 'FOK'] },
          // 与核心的 order.place 门一致：非 limit 不接收 timeInForce（市价固定按 FAK 提交）。
          { type: 'market', reference: 'last', fields: [] },
        ],
        quantity: { unit: 'share', minQty, step: 0.01, precision: 2 },
        price: tick === undefined ? {} : { tick },
        settlement: { days: 0 },
        feeds: ['book', 'ticker'],
        hints: [
          {
            zh: '价格是 outcome 份额的美元价（0–1）。市价单按盘口可成交价以 FAK 提交。',
            en: 'Prices are USD per outcome share (0–1). Market orders submit as FAK at book-derived marketable prices.',
          },
          {
            zh: '余额/抵押品是 pUSD（6 位小数，1 pUSD = 1 USD）；下单前钱包需完成交易所 allowance。',
            en: 'Collateral is pUSD (6 decimals, 1 pUSD = 1 USD); the wallet needs exchange allowances before trading.',
          },
        ],
      };
    },

    async previewOrder(intent, account): Promise<PolymarketOrderPreview | undefined> {
      const wantPrice = intent.type === 'limit' ? intent.limitPrice : intent.referencePrice;
      const base = {
        qty: intent.qty,
        price: Number.isFinite(wantPrice) ? wantPrice : 0,
        notional: Number.isFinite(wantPrice) ? intent.qty * wantPrice : 0,
      };
      const issues: string[] = [];
      if (!Number.isFinite(intent.qty) || intent.qty <= 0) issues.push('qty must be positive');
      if (!Number.isFinite(wantPrice) || wantPrice <= 0 || wantPrice >= 1) issues.push('price must be in (0, 1)');
      if (intent.reduceOnly === true) issues.push('reduce-only is not supported by Polymarket CLOB');
      if (intent.stopPrice !== undefined || intent.trailingStop !== undefined) {
        issues.push('conditional orders are not supported by this executor');
      }
      if (intent.postOnly === true && intent.type !== 'limit') issues.push('post-only requires a limit order');
      if (issues.length > 0) return { ...base, issues };

      try {
        const outcome = await fetchAssetIdForOrder(account, intent);
        const book = await readBook(account, outcome.assetId);
        const constraints = constraintsOf(book, outcome.market);
        const price = intent.type === 'limit'
          ? intent.limitPrice
          : (marketablePriceOf(book, intent.side, intent.qty) ?? Number.NaN);
        const amounts = orderAmountsOf({
          side: intent.side,
          price,
          size: intent.qty,
          tickSize: constraints.tickSize,
          ...(constraints.minOrderSize === undefined ? {} : { minOrderSize: constraints.minOrderSize }),
        });
        return {
          qty: amounts.size,
          price: amounts.price,
          notional: amounts.notional,
          ...(constraints.minOrderSize === undefined ? {} : { minQty: constraints.minOrderSize }),
          stepSize: 0.01,
        };
      } catch (error) {
        return {
          ...base,
          issues: [error instanceof Error ? error.message : String(error)],
        };
      }
    },

    async place(intent, account): Promise<unknown> {
      const localKey = key(account, intent.clientOrderId);
      if (intent.accountId !== account.id) throw executionError('rejected', 'polymarket-account-mismatch');
      if (intent.notional !== undefined || intent.orderClass !== undefined) throw executionError('not-covered', 'polymarket-order-type');
      if (sent.has(localKey)) throw executionError('unknown', 'polymarket-already-submitted');
      if (intent.reduceOnly === true) {
        throw executionError('not-covered', 'polymarket-reduce-only-unsupported');
      }
      if (intent.stopPrice !== undefined || intent.trailingStop !== undefined) {
        throw executionError('not-covered', 'polymarket-conditional-orders-unsupported');
      }
      if (intent.postOnly === true && intent.type !== 'limit') {
        throw executionError('rejected', 'polymarket-post-only-requires-limit');
      }
      if (!Number.isFinite(intent.qty) || intent.qty <= 0) {
        throw executionError('rejected', 'polymarket-size-invalid');
      }
      const outcome = await fetchAssetIdForOrder(account, intent);
      const book = await readBook(account, outcome.assetId);
      const constraints = constraintsOf(book, outcome.market);
      const orderType = clobOrderTypeOf({
        type: intent.type,
        ...(intent.timeInForce === undefined ? {} : { timeInForce: intent.timeInForce }),
        ...(intent.postOnly === true ? { postOnly: true } : {}),
      });
      const price = intent.type === 'limit'
        ? intent.limitPrice
        : (marketablePriceOf(book, intent.side, intent.qty) ?? Number.NaN);
      if (!Number.isFinite(price) || price <= 0 || price >= 1) {
        throw executionError('rejected', 'polymarket-price-required');
      }
      const amounts = orderAmountsOf({
        side: intent.side,
        price,
        size: intent.qty,
        tickSize: constraints.tickSize,
        ...(constraints.minOrderSize === undefined ? {} : { minOrderSize: constraints.minOrderSize }),
      });

      const client = await clientFor(account);
      if (!client.identity.canSign || client.identity.privateKey === undefined) {
        throw executionError('unauthorized', 'polymarket-private-key-missing: cannot sign orders');
      }
      const signatureType = client.identity.signatureType;
      const maker = client.identity.funderAddress;
      const signer = signatureType === 3 ? client.identity.funderAddress : client.identity.signerAddress;
      const orderFields: PolymarketOrderFields = {
        salt: saltOf(),
        maker,
        signer,
        tokenId: outcome.assetId,
        makerAmount: amounts.makerAmount,
        takerAmount: amounts.takerAmount,
        side: intent.side,
        signatureType,
        timestamp: String(Math.trunc(now())),
        metadata: ZERO_BYTES32,
        builder: ZERO_BYTES32,
      };
      const exchange = exchangeDomainOf({
        ...(book.version === undefined ? {} : { bookVersion: book.version }),
        negRisk: book.negRisk,
      });
      const geo = await clobRequest(client.fetchImpl, 'https://polymarket.com', {
        method: 'GET', path: '/api/geoblock', now,
      });
      if (geo.status !== 200 || recordOf(geo.body)?.['blocked'] !== false) {
        throw executionError('rejected', 'polymarket-location-unavailable');
      }
      // 只读授权。复用本次下单的身份，避免检查期间切换密钥后向另一个钱包发单。
      const funding = await clobRequest(client.fetchImpl, clobBase, {
        method: 'GET', path: CLOB_PATHS.balanceAllowance, now,
        l2: l2CredentialsOf(client.identity, client.auth),
        query: { signature_type: signatureType, ...(intent.side === 'buy'
          ? { asset_type: 'COLLATERAL' } : { asset_type: 'CONDITIONAL', token_id: outcome.assetId }) },
      });
      if (funding.status !== 200) clobReadError(funding, 'polymarket-preflight');
      const funds = balanceAllowanceOf(funding.body);
      const allowance = funds?.allowances[exchange.verifyingContract.toLowerCase()];
      const required = BigInt(amounts.makerAmount);
      if (!funds || BigInt(funds.balanceRaw) < required || !allowance || !/^\d+$/.test(allowance)
        || BigInt(allowance) < required) throw executionError('rejected', 'not enough balance / allowance');
      if (sent.has(localKey)) throw executionError('unknown', 'polymarket-already-submitted');
      const signature = signOrder(orderFields, exchange, client.identity.privateKey);
      const body = orderWireBodyOf({
        order: orderFields,
        signature,
        owner: client.auth.apiKey,
        orderType,
        ...(intent.postOnly === true ? { postOnly: true } : {}),
      });
      sent.add(localKey);
      const result = await clobRequest(client.fetchImpl, clobBase, {
        method: 'POST',
        path: CLOB_PATHS.order,
        body,
        l2: l2CredentialsOf(client.identity, client.auth),
        now,
      });
      if (result.status !== 200) throwPlaceFailure(result);
      const response = recordOf(result.body);
      if (response === undefined) throw executionError('unknown', 'polymarket-order-response-invalid');
      if (typeof response['success'] !== 'boolean') throw executionError('unknown', 'polymarket-order-unconfirmed');
      if (response['success'] !== true) {
        const message = clobErrorMessage(response, '', 200);
        throw executionError('rejected', `polymarket-order-rejected: ${message}`);
      }
      const venueOrderId = textOf(response['orderID']) ?? textOf(response['orderId']) ?? textOf(response['order_id']);
      if (venueOrderId === undefined) throw executionError('unknown', 'polymarket-order-id-missing');
      rememberOrder(account, venueOrderId, intent.clientOrderId, intent.instrument);
      const statusRaw = (textOf(response['status']) ?? '').toLowerCase();
      const tradeIds = Array.isArray(response['tradeIDs']) ? response['tradeIDs'] : [];
      const fillId = textOf(tradeIds[0]);
      const filled = orderResponseAmounts(response, intent.side);
      const filledQty = filled?.qty ?? 0;
      const filledNotional = filled?.notional ?? 0;

      if (statusRaw === 'live' || statusRaw === 'delayed') {
        const resting: RestingOrder = {
          resting: true,
          clientOrderId: intent.clientOrderId,
          accountId: account.id,
          instrument: intent.instrument,
          side: intent.side,
          type: intent.type,
          entryType: intent.type,
          qty: amounts.size,
          price: amounts.price,
          ...(intent.timeInForce === undefined ? {} : { timeInForce: intent.timeInForce }),
          ...(intent.postOnly === true ? { postOnly: true } : {}),
          filledQty,
          ...(filledQty > 0 && filledNotional > 0 ? { filledNotional, filledPrice: filledNotional / filledQty } : {}),
          venueOrderId,
          createdAt: now(),
        };
        return resting;
      }

      if (statusRaw === 'matched') {
        if (filledQty <= 0) return undefined;
        const isRestingRemainder = orderType === 'GTC' || orderType === 'GTD';
        if (filledQty + 1e-9 < amounts.size && isRestingRemainder) {
          const resting: RestingOrder = {
            resting: true,
            clientOrderId: intent.clientOrderId,
            accountId: account.id,
            instrument: intent.instrument,
            side: intent.side,
            type: intent.type,
            entryType: intent.type,
            qty: amounts.size,
            price: amounts.price,
            ...(intent.timeInForce === undefined ? {} : { timeInForce: intent.timeInForce }),
            ...(intent.postOnly === true ? { postOnly: true } : {}),
            filledQty,
            filledNotional,
            filledPrice: filledQty > 0 ? filledNotional / filledQty : amounts.price,
            venueOrderId,
            createdAt: now(),
          };
          return resting;
        }
        const fill: OrderFill = {
          clientOrderId: intent.clientOrderId,
          ...(fillId === undefined ? {} : { fillId }),
          venueOrderId,
          accountId: account.id,
          instrument: intent.instrument,
          side: intent.side,
          qty: Math.min(filledQty, amounts.size),
          price: filledQty > 0 ? filledNotional / filledQty : amounts.price,
          notional: filledNotional,
          at: now(),
        };
        return fill;
      }

      if (statusRaw === 'canceled' || statusRaw === 'expired') {
        if (filledQty <= 0) throw executionError('rejected', `polymarket-order-${statusRaw}`);
        return {
          clientOrderId: intent.clientOrderId,
          ...(fillId === undefined ? {} : { fillId }),
          venueOrderId,
          accountId: account.id,
          instrument: intent.instrument,
          side: intent.side,
          qty: filledQty,
          price: filledQty > 0 ? filledNotional / filledQty : amounts.price,
          notional: filledNotional,
          at: now(),
        } satisfies OrderFill;
      }

      if (statusRaw === 'rejected' || statusRaw === 'invalid') {
        throw executionError('rejected', `polymarket-order-${statusRaw}`);
      }
      return undefined;
    },

    async orderStatus(account, order): Promise<OrderStatusView> {
      const venueOrderId = order.venueOrderId
        ?? localToVenue.get(key(account, order.clientOrderId))
        ?? venueOrderIdOf(order.clientOrderId);
      if (venueOrderId === undefined) {
        return { status: 'unknown', filledQty: 0, filledNotional: 0 };
      }
      const result = await authedRequest(account, {
        method: 'GET',
        path: `${CLOB_PATHS.dataOrder}/${encodeURIComponent(venueOrderId)}`,
      });
      if (result.status === 404) return { status: 'unknown', filledQty: 0, filledNotional: 0 };
      if (result.status !== 200) {
        if (result.status === 401 || result.status === 403) clobReadError(result, 'polymarket-order-status');
        throw executionError(
          'venue-error',
          `polymarket-order-status: HTTP ${String(result.status)} ${clobErrorMessage(result.body, result.text, result.status)}`,
        );
      }
      const view = orderStatusViewOf(result.body);
      if (view === undefined) throw executionError('venue-error', 'polymarket-order-status-invalid');
      instrumentByVenueOrder.set(key(account, venueOrderId), order.instrument);
      if (view.venueOrderId !== undefined) rememberOrder(account, view.venueOrderId, order.clientOrderId, order.instrument);
      return view;
    },

    async openOrders(account): Promise<readonly unknown[]> {
      const rows: Record<string, unknown>[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < maxOpenOrderPages; page += 1) {
        const result = await authedRequest(account, {
          method: 'GET',
          path: CLOB_PATHS.dataOrders,
          ...(cursor === undefined ? {} : { query: { next_cursor: cursor } }),
        });
        if (result.status !== 200) clobReadError(result, 'polymarket-open-orders');
        const body = recordOf(result.body);
        const data = body?.['data'];
        if (!Array.isArray(data)) throw executionError('venue-error', 'polymarket-open-orders-invalid');
        for (const item of data) {
          const row = recordOf(item);
          if (row === undefined || !textOf(row['id'])) throw executionError('venue-error', 'polymarket-open-order-invalid');
          rows.push(row);
        }
        const next = textOf(body?.['next_cursor']);
        if (next === undefined || next === 'LTE=') break;
        if (next === cursor || page + 1 >= maxOpenOrderPages) throw executionError('venue-error', 'polymarket-open-orders-incomplete');
        cursor = next;
      }

      const mapped: unknown[] = [];
      for (const row of rows) {
        const id = textOf(row['id']);
        if (id === undefined) continue;
        let instrument = instrumentByVenueOrder.get(key(account, id));
        if (instrument === undefined) {
          const conditionId = textOf(row['market']);
          const assetId = textOf(row['asset_id']);
          const outcome = textOf(row['outcome']);
          try {
            instrument = await instrumentForConditionAsset(account, conditionId, assetId, outcome);
          } catch {
            instrument = undefined;
          }
          if (instrument !== undefined) instrumentByVenueOrder.set(key(account, id), instrument);
        }
        const mappedRow = openOrderOf(row, {
          clientOrderId: localIdForVenue(account, id),
          ...(instrument === undefined ? {} : { instrument }),
        });
        if (mappedRow !== undefined) mapped.push(mappedRow);
      }
      return mapped;
    },

    async cancel(account, clientOrderId, restoredId): Promise<boolean> {
      const alias = localToVenue.get(key(account, clientOrderId));
      if (restoredId !== undefined && alias !== undefined && alias !== restoredId) return false;
      const venueOrderId = alias ?? (restoredId === undefined ? undefined : venueOrderIdOf(restoredId))
        ?? venueOrderIdOf(clientOrderId);
      if (venueOrderId === undefined) return false;
      const result = await authedRequest(account, {
        method: 'DELETE',
        path: CLOB_PATHS.order,
        body: { orderID: venueOrderId },
      });
      if (result.status === 404 || result.status === 400) return false;
      if (result.status !== 200) {
        if (result.status === 401 || result.status === 403) clobReadError(result, 'polymarket-cancel');
        throw executionError(
          'venue-error',
          `polymarket-cancel: HTTP ${String(result.status)} ${clobErrorMessage(result.body, result.text, result.status)}`,
        );
      }
      const body = recordOf(result.body);
      const canceled = Array.isArray(body?.['canceled']) ? body['canceled'] : [];
      const notCanceled = recordOf(body?.['not_canceled']);
      if (notCanceled !== undefined && Object.hasOwn(notCanceled, venueOrderId)) return false;
      if (!canceled.includes(venueOrderId)) throw executionError('unknown', 'polymarket-cancel-unconfirmed');
      localToVenue.delete(key(account, clientOrderId));
      venueToLocal.delete(key(account, venueOrderId));
      return true;
    },

    async balanceAllowance(account, optionsArg = {}): Promise<PolymarketBalanceAllowance> {
      const assetType = optionsArg.assetType ?? 'COLLATERAL';
      const identity = await identityOf(account);
      const result = await authedRequest(account, {
        method: 'GET',
        path: CLOB_PATHS.balanceAllowance,
        query: {
          asset_type: assetType,
          ...(optionsArg.tokenId === undefined ? {} : { token_id: optionsArg.tokenId }),
          signature_type: identity.signatureType,
        },
      });
      if (result.status !== 200) clobReadError(result, 'polymarket-balance-allowance');
      const parsed = balanceAllowanceOf(result.body);
      if (parsed === undefined) throw executionError('venue-error', 'polymarket-balance-allowance-invalid');
      return parsed;
    },

    async snapshot(account): Promise<PolymarketLiveSnapshot> {
      const identity = await identityOf(account);
      const balance = await executor.balanceAllowance(account);
      const positions: HoldingView[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < maxPositionPages; page += 1) {
        const result = await clobRequest(await fetchFor(account), dataApiBase, {
          method: 'GET',
          path: '/v2/positions',
          query: {
            user: identity.funderAddress,
            status: 'OPEN',
            limit: 500,
            ...(cursor === undefined ? {} : { cursor }),
          },
          now,
        });
        if (result.status !== 200) {
          throw executionError(
            'venue-error',
            `polymarket-positions: HTTP ${String(result.status)} ${clobErrorMessage(result.body, result.text, result.status)}`,
          );
        }
        const body = recordOf(result.body);
        const data = body?.['data'];
        if (!Array.isArray(data)) throw executionError('venue-error', 'polymarket-positions-invalid');
        for (const item of data) {
          const row = positionRowOf(item);
          if (row === undefined) {
            if (numberOf(recordOf(item)?.['current_size']) === 0) continue;
            throw executionError('venue-error', 'polymarket-position-invalid');
          }
          const instrument = await instrumentForConditionAsset(account, row.conditionId, row.assetId, row.outcome)
            ?? (row.conditionId === undefined
              ? undefined
              : await (async (): Promise<OrderInstrumentRef | undefined> => {
                const market = await conditionMarketOf(account, row.conditionId!);
                if (market === undefined) return undefined;
                const index = row.outcomeIndex !== undefined
                  && outcomeAssetOf(market, row.outcomeIndex)?.assetId === row.assetId
                  ? row.outcomeIndex
                  : outcomeIndexOfAsset(market, row.assetId, row.outcome);
                if (index === undefined) return undefined;
                return instrumentOfTicker(tickerOf(market.marketId, index));
              })());
          if (instrument === undefined) {
            throw executionError('venue-error', `polymarket-position-unmapped: ${row.assetId}`);
          }
          positions.push({
            instrument,
            qty: row.qty,
            avgPrice: row.avgPrice,
            markPrice: row.markPrice,
            notional: row.notional,
          });
        }
        const pagination = recordOf(body?.['pagination']);
        const hasMore = pagination?.['has_more'] === true;
        const next = textOf(pagination?.['next_cursor']);
        if (!hasMore && pagination?.['has_more'] === false) break;
        if (!hasMore || !next || next === cursor || page + 1 >= maxPositionPages) {
          throw executionError('venue-error', 'polymarket-positions-incomplete');
        }
        cursor = next;
      }
      const positionsValue = positions.reduce((sum, position) => sum + position.notional, 0);
      return { cash: balance.balance, positions, equity: balance.balance + positionsValue };
    },

    async probe(account) {
      let identity: PolymarketIdentity;
      try {
        identity = await identityOf(account);
      } catch (error) {
        return { state: 'unauthorized', message: error instanceof Error ? error.message : 'credentials missing' };
      }
      try {
        const fetchImpl = await fetchFor(account);
        let auth: ClobApiCredentials | undefined;
        if (identity.apiKey !== undefined && identity.apiSecret !== undefined && identity.passphrase !== undefined) {
          auth = { apiKey: identity.apiKey, apiSecret: identity.apiSecret, passphrase: identity.passphrase };
        } else if (identity.canSign) {
          auth = await resolveClobAuth(identity, { fetch: fetchImpl, baseUrl: clobBase, now });
        }
        if (auth === undefined) {
          return { state: 'unauthorized', message: 'polymarket-api-credentials-missing' };
        }
        const result = await clobRequest(fetchImpl, clobBase, {
          method: 'GET',
          path: CLOB_PATHS.balanceAllowance,
          query: { asset_type: 'COLLATERAL', signature_type: identity.signatureType },
          l2: l2CredentialsOf(identity, auth),
          now,
        });
        if (result.status === 401 || result.status === 403) {
          return { state: 'unauthorized', message: `HTTP ${String(result.status)}` };
        }
        if (result.status !== 200) {
          return { state: 'unreachable', message: `HTTP ${String(result.status)}` };
        }
        return { state: identity.canSign ? 'connected' : 'read-only' };
      } catch (error) {
        return { state: 'unreachable', message: error instanceof Error ? error.message.slice(0, 200) : 'probe failed' };
      }
    },

    async reconcile(account) {
      const probed = await executor.probe!(account);
      if (probed.state === 'connected' || probed.state === 'read-only') return { ok: true };
      return { ok: false, ...(probed.message === undefined ? {} : { message: probed.message }) };
    },

    watch(account, onEvent) {
      const connect = async (url: string): Promise<PolymarketSocket> => {
        if (options.connectOf !== undefined) return await options.connectOf(url);
        const ctor = (globalThis as { WebSocket?: new (target: string) => PolymarketSocket }).WebSocket;
        if (ctor === undefined) throw new Error('polymarket-watch-no-websocket');
        return new ctor(url);
      };
      let disposed = false;
      let socket: PolymarketSocket | undefined;
      let heartbeat: ReturnType<typeof setInterval> | undefined;
      let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
      let backoffMs = 1_000;
      let opened = false;
      const clearHeartbeat = (): void => {
        if (heartbeat !== undefined) clearInterval(heartbeat);
        heartbeat = undefined;
      };
      const scheduleReconnect = (): void => {
        if (disposed || reconnectTimer !== undefined) return;
        reconnectTimer = setTimeout(() => {
          reconnectTimer = undefined;
          void connectOnce();
        }, backoffMs);
        backoffMs = Math.min(backoffMs * 2, 30_000);
      };
      const handleMessage = (data: unknown): void => {
        let text: string | undefined;
        if (typeof data === 'string') text = data;
        else if (data instanceof Uint8Array) text = new TextDecoder().decode(data);
        else if (data instanceof ArrayBuffer) text = new TextDecoder().decode(new Uint8Array(data));
        if (text === undefined) return;
        const trimmed = text.trim();
        if (trimmed === '' || trimmed === 'PONG' || trimmed === 'PING') return;
        let parsed: unknown;
        try {
          parsed = JSON.parse(trimmed) as unknown;
        } catch {
          return;
        }
        const items = Array.isArray(parsed) ? parsed : [parsed];
        for (const item of items) {
          const row = recordOf(item);
          if (row === undefined) continue;
          const eventType = (textOf(row['event_type']) ?? textOf(row['type']) ?? '').toLowerCase();
          if (eventType === 'order' || (eventType === '' && row['original_size'] !== undefined)) {
            const venueOrderId = textOf(row['id']);
            const local = venueOrderId === undefined ? undefined : venueToLocal.get(key(account, venueOrderId));
            const at = timeOf(row['timestamp'] ?? row['created_at'] ?? row['updated_at']) ?? now();
            onEvent({
              kind: 'order',
              at,
              ...(local === undefined ? {} : { clientOrderId: local }),
            });
          } else if (eventType === 'trade') {
            const at = timeOf(row['timestamp'] ?? row['match_time'] ?? row['matched_at']) ?? now();
            onEvent({ kind: 'account', at });
          }
        }
      };

      const connectOnce = async (): Promise<void> => {
        if (disposed) return;
        let client: Awaited<ReturnType<typeof clientFor>>;
        try {
          client = await clientFor(account);
        } catch (error) {
          const code = typeof error === 'object' && error !== null && 'code' in error
            ? (error as { code?: unknown }).code
            : undefined;
          if (code === 'unauthorized') {
            options.warn?.('polymarket watch: credentials unavailable');
            return;
          }
          options.warn?.('polymarket watch: auth failed');
          scheduleReconnect();
          return;
        }
        if (disposed) return;
        let ws: PolymarketSocket;
        try {
          ws = await connect(options.wsUrl ?? CLOB_USER_WS);
        } catch {
          options.warn?.('polymarket watch connect failed');
          scheduleReconnect();
          return;
        }
        if (disposed) {
          try { ws.close(); } catch { /* 已退订 */ }
          return;
        }
        socket = ws;
        let lastSeen = now();
        ws.onopen = () => {
          if (disposed || socket !== ws) return;
          ws.send(JSON.stringify({
            auth: {
              apiKey: client.auth.apiKey,
              secret: client.auth.apiSecret,
              passphrase: client.auth.passphrase,
            },
            type: 'user',
          }));
          if (opened) onEvent({ kind: 'account', at: now() });
          opened = true;
          clearHeartbeat();
          heartbeat = setInterval(() => {
            if (now() - lastSeen > 30_000) { ws.close(); return; }
            try { ws.send('PING'); } catch { ws.close(); }
          }, 10_000);
        };
        ws.onmessage = (event) => {
          if (disposed || socket !== ws) return;
          backoffMs = 1_000;
          lastSeen = now();
          handleMessage(event.data);
        };
        ws.onerror = () => {
          try { ws.close(); } catch { /* 已关闭 */ }
        };
        ws.onclose = () => {
          if (socket !== ws) return;
          socket = undefined;
          clearHeartbeat();
          if (!disposed) scheduleReconnect();
        };
      };

      void connectOnce();
      return () => {
        disposed = true;
        if (reconnectTimer !== undefined) clearTimeout(reconnectTimer);
        reconnectTimer = undefined;
        clearHeartbeat();
        const current = socket;
        socket = undefined;
        if (current !== undefined) {
          try { current.close(); } catch { /* 已关闭 */ }
        }
      };
    },

    async listFills(account, optionsArg = {}): Promise<readonly PolymarketFill[]> {
      const client = await clientFor(account);
      const identity = client.identity;
      const fetchImpl = client.fetchImpl;
      const l2 = l2CredentialsOf(identity, client.auth);
      const maxPages = optionsArg.maxPages ?? maxTradePages;
      const fills: PolymarketFill[] = [];
      const seen = new Set<string>();
      let cursor: string | undefined;
      for (let page = 0; page < maxPages; page += 1) {
        const result = await clobRequest(fetchImpl, clobBase, {
          method: 'GET',
          path: CLOB_PATHS.dataTrades,
          query: {
            maker_address: identity.funderAddress,
            ...(optionsArg.conditionId === undefined ? {} : { market: optionsArg.conditionId }),
            ...(optionsArg.assetId === undefined ? {} : { asset_id: optionsArg.assetId }),
            ...(optionsArg.after === undefined ? {} : { after: optionsArg.after }),
            ...(optionsArg.before === undefined ? {} : { before: optionsArg.before }),
            ...(cursor === undefined ? {} : { next_cursor: cursor }),
          },
          l2,
          now,
        });
        if (result.status !== 200) clobReadError(result, 'polymarket-trades');
        const body = recordOf(result.body);
        const data = body?.['data'];
        if (!Array.isArray(data)) throw executionError('venue-error', 'polymarket-trades-invalid');
        for (const item of data) {
          const legs: PolymarketTradeLeg[] = tradeLegsOf(item, identity.funderAddress);
          for (const leg of legs) {
            const dedupe = `${leg.tradeId}|${leg.venueOrderId ?? ''}|${leg.side}|${String(leg.qty)}`;
            if (seen.has(dedupe)) continue;
            seen.add(dedupe);
            let instrument = leg.venueOrderId === undefined ? undefined : instrumentByVenueOrder.get(key(account, leg.venueOrderId));
            if (instrument === undefined) {
              instrument = await instrumentForConditionAsset(account, leg.conditionId, leg.assetId, leg.outcome);
            }
            if (instrument === undefined) {
              throw executionError('venue-error', `polymarket-fill-instrument-unmapped: ${leg.tradeId}`);
            }
            const clientOrderId = leg.venueOrderId === undefined ? leg.tradeId : localIdForVenue(account, leg.venueOrderId);
            fills.push(fillOfTradeLeg(leg, {
              clientOrderId,
              accountId: account.id,
              instrument,
            }));
            if (leg.venueOrderId !== undefined) instrumentByVenueOrder.set(key(account, leg.venueOrderId), instrument);
          }
        }
        const next = textOf(body?.['next_cursor']);
        if (next === undefined || next === 'LTE=') break;
        if (next === cursor || page + 1 >= maxPages) throw executionError('venue-error', 'polymarket-trades-incomplete');
        cursor = next;
      }
      return fills;
    },
  };

  return executor;
}
