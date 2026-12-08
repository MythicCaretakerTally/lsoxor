/**
 * Binance Spot 执行器。
 *
 * 现货 REST + HMAC-SHA256 签名,不引入任何第三方依赖。API Key/Secret **不进入
 * 账户文件**:账户里的 `credentialRef` 只是一个环境变量前缀,实际的值在进程环境里
 * 按 `<prefix>_API_KEY` / `<prefix>_API_SECRET` 读取。这样 journal、审计、UI 都不会
 * 持有凭据。
 *
 * live 与 testnet 使用同一个实现,只换 base URL;`testnet` 走 Binance Spot Testnet。
 *
 * 签名/凭据/过滤器这些与市场无关的部分在 {@link ./binance-rest.ts};USDⓈ-M 与
 * COIN-M 永续执行器共用同一层,所以三者的错误映射与精度处理不会各自漂移。
 *
 * @module dsh-invest/host/trading/binance
 */

import type {
  CredentialTarget,
  HoldingView,
  OrderIntent,
  OrderModification,
  OrderStatusView,
  ProviderCredentials,
  RestingOrder,
  TradingAccount,
  TradingExecutor,
} from 'dsh-invest';
import { intentTickerOf } from './intent-instrument.ts';
import { baseQuoteOf, canonicalSymbolOf, SPOT_MARKET, upstreamTickerOf } from '../shared/market.ts';
import {
  createBinanceRest,
  credentialPrefixOf,
  feesFromTrades,
  formatStep,
  orderStatusOf,
  type BinanceFetch,
  type CredentialPrefixDefaults,
  type SymbolFilters,
} from './binance-rest.ts';
import { executionError } from './execution-error.ts';
import { binanceOrderFormOf, binancePreviewOf } from './order-form.ts';
import {
  watchBinanceUserStream,
  type BinanceAccountEvent,
  type BinanceSocket,
} from './binance-user-stream.ts';

export type { BinanceSocket };

/** 订单的参考价(与核心 `shared/trading` 的同类函数同义)。 */
const orderPrice = (intent: OrderIntent): number =>
  intent.type === 'limit' ? intent.limitPrice : intent.referencePrice;

const conditionalOrder = (intent: OrderIntent): boolean =>
  Number.isFinite(intent.stopPrice) && (intent.stopPrice ?? 0) > 0;

function entryTypeOf(intent: OrderIntent): string {
  const trigger = conditionalOrder(intent);
  if (intent.type === 'market') {
    if (!trigger) return 'market';
    return intent.stopKind === 'take-profit' ? 'take-profit-market' : 'stop-market';
  }
  if (!trigger) return 'limit';
  return intent.stopKind === 'take-profit' ? 'take-profit-limit' : 'stop-limit';
}

export { type BinanceFetch, type BinanceFetchResponse } from './binance-rest.ts';

/** 构造参数。 */
export interface BinanceExecutorOptions {
  readonly env?: Record<string, string | undefined>;
  readonly fetch?: BinanceFetch;
  /** 按账户取一次出站面(代理设置随时可改)。 */
  readonly fetchOf?: (account: TradingAccount) => Promise<BinanceFetch>;
  readonly now?: () => number;
  /** 执行器自己的凭据存储；核心不读密钥，只把读写委托回来。 */
  readonly credentials?: ProviderCredentials;
  readonly liveBaseUrl?: string;
  readonly testnetBaseUrl?: string;
  /** 只读快照里最多取多少个资产的价格。 */
  readonly maxPositions?: number;
  /** 建 WebSocket（宿主已按设置应用代理）；缺省时退到 `WebSocket` 直连。 */
  readonly connectOf?: (url: string) => BinanceSocket | Promise<BinanceSocket>;
}

const LIVE_BASE = 'https://api.binance.com';
const TESTNET_BASE = 'https://testnet.binance.vision';

/** 现货用户数据流的一帧 → 需要去拉一次状态的粗粒度事件。 */
/**
 * 挂单行 → 核心可读的规整形状（保留原始字段）。
 *
 * 适配层的 `syncRows` / 改单按 `instrument`、`qty`、`filledQty` 这类字段读；
 * 币安原始行只有 `symbol` / `origQty` / `executedQty`，缺了它同步会静默跳过。
 */
export function normalizeSpotOpenOrder(row: Record<string, unknown>): Record<string, unknown> {
  const symbol = typeof row['symbol'] === 'string' ? row['symbol'] : undefined;
  const ticker = symbol === undefined ? undefined : canonicalSymbolOf(SPOT_MARKET, symbol);
  const side = row['side'] === 'BUY' ? 'buy' : row['side'] === 'SELL' ? 'sell' : undefined;
  const type = typeof row['type'] === 'string' ? row['type'].toLowerCase() : undefined;
  const orderId = typeof row['orderId'] === 'number' || typeof row['orderId'] === 'string'
    ? String(row['orderId']) : undefined;
  const number = (key: string): number | undefined => {
    const value = row[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim() !== '') {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : undefined;
    }
    return undefined;
  };
  const qty = number('origQty');
  const price = number('price');
  const filledQty = number('executedQty');
  const filledNotional = number('cummulativeQuoteQty');
  return {
    ...row,
    ...(ticker === undefined ? {} : { instrument: { venue: 'binance', ticker, market: SPOT_MARKET } }),
    ...(side === undefined ? {} : { side }),
    ...(qty === undefined ? {} : { qty }),
    ...(price === undefined ? {} : { price }),
    ...(filledQty === undefined ? {} : { filledQty }),
    ...(filledNotional === undefined ? {} : { filledNotional }),
    ...(type === 'limit' || type === 'market' ? { type } : {}),
    ...(orderId === undefined ? {} : { venueOrderId: orderId }),
  };
}

export function parseSpotUserFrame(
  frame: Record<string, unknown>,
  now: () => number,
): BinanceAccountEvent | undefined {
  const event = typeof frame['e'] === 'string' ? frame['e'] : '';
  const at = typeof frame['E'] === 'number' ? frame['E'] : now();
  if (event === 'outboundAccountPosition' || event === 'balanceUpdate') return { kind: 'account', at };
  if (event === 'executionReport') {
    const clientOrderId = typeof frame['c'] === 'string' ? frame['c'] : undefined;
    return { kind: 'order', at, ...(clientOrderId === undefined ? {} : { clientOrderId }) };
  }
  return undefined;
}

/** 现货的出厂环境变量前缀。 */
export const SPOT_PREFIXES: CredentialPrefixDefaults = { live: 'BINANCE', testnet: 'BINANCE_TESTNET' };

/** 从账户里找凭据前缀。 */
export function binanceCredentialPrefix(account: TradingAccount): string {
  return credentialPrefixOf(account, SPOT_PREFIXES);
}

/**
 * 造一个 Binance Spot 执行器。
 * @param options - 注入点;生产环境用默认值。
 * @returns 执行器。
 */
export function createBinanceExecutor(options: BinanceExecutorOptions = {}): TradingExecutor {
  const now = options.now ?? (() => Date.now());
  const liveBase = options.liveBaseUrl ?? LIVE_BASE;
  const testnetBase = options.testnetBaseUrl ?? TESTNET_BASE;
  const maxPositions = options.maxPositions ?? 20;
  const rest = createBinanceRest({
    env: options.env,
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    ...(options.fetchOf === undefined ? {} : { fetchOf: options.fetchOf }),
    now,
    baseUrlOf: (account) => account.mode === 'testnet' ? testnetBase : liveBase,
    credentialPrefixOf: binanceCredentialPrefix,
  });

  async function tickerPrice(account: TradingAccount, asset: string): Promise<number | undefined> {
    try {
      const body = await rest.request(account, 'GET', '/api/v3/ticker/price', { symbol: `${asset}USDT` });
      const record = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {};
      return rest.numberField(record, 'price');
    } catch {
      return undefined;
    }
  }

  /** 执行器自己读凭据：核心不再把密钥传来传去。 */
  async function readCredentials(account: TradingAccount): Promise<Readonly<Record<string, string>> | undefined> {
    if (options.credentials === undefined) return undefined;
    const target: CredentialTarget = {
      id: account.id,
      mode: account.mode,
      ...(account.connectionId === undefined ? {} : { connectionId: account.connectionId }),
    };
    return await options.credentials.read(target);
  }

  return {
    id: 'binance',
    modes: ['testnet', 'live'],
    market: 'spot',
    orderTypes: ['limit', 'market'],
    orderEntryTypes: ['limit', 'market', 'stop-limit', 'stop-market', 'take-profit-limit', 'take-profit-market'],
    timeInForces: ['GTC', 'IOC', 'FOK'],
    postOnly: true,
    credentialFields: [
      { key: 'apiKey', label: 'API Key', required: true },
      { key: 'apiSecret', label: 'API Secret', secret: true, required: true },
    ],
    ...(options.credentials === undefined ? {} : { credentials: options.credentials }),

    async orderForm(input) {
      const symbol = upstreamTickerOf({ ticker: input.ticker, market: SPOT_MARKET });
      const filters: SymbolFilters = await rest.filtersFor(input.account, symbol, '/api/v3/exchangeInfo');
      return binanceOrderFormOf({
        marketType: SPOT_MARKET,
        settleCurrency: 'USDT',
        filters,
        entryTypes: ['limit', 'market', 'stop-limit', 'stop-market', 'take-profit-limit', 'take-profit-market'],
        timeInForces: ['GTC', 'IOC', 'FOK'],
        postOnly: true,
        reduceOnly: false,
      });
    },

    async previewOrder(intent: OrderIntent, account: TradingAccount) {
      const filters = await rest.filtersFor(account, upstreamTickerOf(intent.instrument), '/api/v3/exchangeInfo');
      return binancePreviewOf({ intent, filters, perp: false });
    },

    async place(intent: OrderIntent, account: TradingAccount): Promise<unknown> {
      const credentials = rest.credentialsOf(account, await readCredentials(account));
      if (credentials === undefined) throw executionError('unauthorized', 'binance-credentials-missing');
      const symbol = upstreamTickerOf(intent.instrument);
      const filters = await rest.filtersFor(account, symbol, '/api/v3/exchangeInfo');
      const quantity = formatStep(intent.qty, filters.stepSize);
      const referencePrice = orderPrice(intent);
      const price = formatStep(referencePrice, filters.tickSize);
      if (Number(quantity) <= 0) throw executionError('rejected', 'binance-order-too-small');
      if (filters.minQty !== undefined && Number(quantity) < filters.minQty) throw executionError('rejected', 'binance-order-too-small');
      if (filters.minNotional !== undefined && Number(quantity) * Number(price) < filters.minNotional) throw executionError('rejected', 'binance-order-too-small');
      if (intent.type === 'market') {
        const assets = baseQuoteOf(intentTickerOf(intent));
      const baseAsset = assets?.base ?? '';
      const quoteAsset = assets?.quote ?? '';
        if (quoteAsset === 'USDT') {
          const ticker = await tickerPrice(account, baseAsset);
        }
      }
      const conditional = conditionalOrder(intent);
      if (conditional && intent.postOnly === true) {
        throw executionError('rejected', 'binance-post-only-conditional-unsupported');
      }
      const trigger = conditional ? formatStep(intent.stopPrice!, filters.tickSize) : undefined;
      const timeInForce = intent.timeInForce ?? 'GTC';
      const orderType = conditional
        ? intent.type === 'limit'
          ? (intent.stopKind === 'take-profit' ? 'TAKE_PROFIT_LIMIT' : 'STOP_LOSS_LIMIT')
          : (intent.stopKind === 'take-profit' ? 'TAKE_PROFIT' : 'STOP_LOSS')
        : intent.type === 'market'
          ? 'MARKET'
          : intent.postOnly === true ? 'LIMIT_MAKER' : 'LIMIT';
      const body = await rest.request(account, 'POST', '/api/v3/order', {
        symbol,
        side: intent.side.toUpperCase(),
        type: orderType,
        quantity,
        ...(trigger === undefined ? {} : { stopPrice: trigger }),
        ...(intent.type === 'limit' ? { price } : {}),
        ...(intent.type === 'limit' && intent.postOnly !== true ? { timeInForce } : {}),
        newClientOrderId: intent.clientOrderId,
        newOrderRespType: 'FULL',
      }, credentials);
      const record = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {};
      const qty = rest.numberField(record, 'executedQty') ?? 0;
      const state = orderStatusOf(record['status']);
      const quote = rest.numberField(record, 'cummulativeQuoteQty') ?? qty * referencePrice;
      const assets = baseQuoteOf(intentTickerOf(intent));
      const baseAsset = assets?.base ?? '';
      const quoteAsset = assets?.quote ?? '';
      const fillPrice = qty > 0 ? quote / qty : orderPrice(intent);
      const fills = Array.isArray(record['fills']) ? record['fills'] : [];
      const feeNotional = feesFromTrades(
        fills.filter((row): row is Record<string, unknown> => typeof row === 'object' && row !== null),
        baseAsset,
        quoteAsset,
      );
      const venueOrderId = typeof record['orderId'] === 'number' ? String(record['orderId']) : undefined;
      /*
       * 限价单没成交是**正常状态**：返回挂单快照，由订单门写 order-accepted。
       * 市价单不会挂在簿子上，未成交只能报告成交不了（部分成交按已成交部分入账）。
       */
      const complete = qty > 0 && (state === 'filled' || qty >= intent.qty);
      if (!complete && (intent.type === 'limit' || conditional)) {
        return {
          resting: true,
          clientOrderId: intent.clientOrderId,
          accountId: account.id,
          instrument: intent.instrument,
          side: intent.side,
          type: intent.type,
          entryType: entryTypeOf(intent),
          qty: intent.qty,
          price: intent.type === 'limit' ? intent.limitPrice : referencePrice,
          ...(trigger === undefined ? {} : { triggerPrice: Number(trigger) }),
          ...(intent.timeInForce === undefined ? {} : { timeInForce: intent.timeInForce }),
          ...(intent.postOnly === true ? { postOnly: true } : {}),
          filledQty: qty,
          ...(qty > 0 ? { filledNotional: quote } : {}),
          ...(feeNotional === undefined ? {} : { feeNotional }),
          ...(venueOrderId === undefined ? {} : { venueOrderId }),
          createdAt: now(),
        };
      }
      if (qty <= 0) throw executionError('rejected', 'binance-order-not-filled');
      return {
        clientOrderId: intent.clientOrderId,
        accountId: account.id,
        instrument: intent.instrument,
        side: intent.side,
        qty,
        price: fillPrice,
        notional: quote,
        ...(feeNotional === undefined ? {} : { feeNotional }),
        at: now(),
        ...(venueOrderId === undefined ? {} : { venueOrderId }),
      };
    },

    async orderStatus(account: TradingAccount, order: RestingOrder): Promise<OrderStatusView> {
      const credentials = rest.credentialsOf(account, await readCredentials(account));
      if (credentials === undefined) throw executionError('unauthorized', 'binance-credentials-missing');
      if (order.instrument === undefined) throw executionError('rejected', 'instrument-identity-missing');
      const symbol = upstreamTickerOf(order.instrument);
      const body = await rest.request(account, 'GET', '/api/v3/order', {
        symbol,
        origClientOrderId: order.clientOrderId,
      }, credentials);
      const record = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {};
      const filledQty = rest.numberField(record, 'executedQty') ?? 0;
      const filledNotional = rest.numberField(record, 'cummulativeQuoteQty') ?? filledQty * order.price;
      const venueOrderId = typeof record['orderId'] === 'number' ? String(record['orderId']) : order.venueOrderId;
      if (order.instrument === undefined) throw executionError('rejected', 'instrument-identity-missing');
      const assets = baseQuoteOf(order.instrument.ticker);
          const baseAsset = assets?.base ?? '';
          const quoteAsset = assets?.quote ?? '';
      let feeNotional: number | undefined;
      if (filledQty > 0 && venueOrderId !== undefined) {
        try {
          const trades = await rest.request(account, 'GET', '/api/v3/myTrades', {
            symbol,
            orderId: venueOrderId,
          }, credentials);
          feeNotional = feesFromTrades(rest.arrayOf(trades), baseAsset, quoteAsset);
        } catch {
          // 手续费只是附加信息：读不到就留空，不影响这张单的成交与终态。
          feeNotional = undefined;
        }
      }
      return {
        status: orderStatusOf(record['status']),
        filledQty,
        filledNotional,
        ...(feeNotional === undefined ? {} : { feeNotional }),
        ...(venueOrderId === undefined ? {} : { venueOrderId }),
      };
    },

    async snapshot(account: TradingAccount): Promise<{ cash: number; positions: readonly HoldingView[] }> {
      const credentials = rest.credentialsOf(account, await readCredentials(account));
      if (credentials === undefined) throw executionError('unauthorized', 'binance-credentials-missing');
      const body = await rest.request(account, 'GET', '/api/v3/account', {}, credentials);
      const balances = rest.rowsOf(body, 'balances');
      let cash = 0;
      let availableCash = 0;
      let frozenCash = 0;
      let sawUsdt = false;
      const assets: string[] = [];
      for (const balance of balances) {
        const asset = typeof balance['asset'] === 'string' ? balance['asset'] : '';
        if (asset === '') continue;
        const free = rest.numberField(balance, 'free') ?? 0;
        const locked = rest.numberField(balance, 'locked') ?? 0;
        const total = free + locked;
        if (asset === 'USDT') {
          sawUsdt = true;
          cash += total;
          availableCash += free;
          frozenCash += locked;
        } else if (total > 0) assets.push(asset);
      }
      const positions: HoldingView[] = [];
      for (const asset of assets.slice(0, maxPositions)) {
        const markPrice = await tickerPrice(account, asset);
        if (markPrice === undefined) continue;
        const entry = balances.find((balance) => balance['asset'] === asset);
        const qty = entry === undefined ? 0 : (rest.numberField(entry, 'free') ?? 0) + (rest.numberField(entry, 'locked') ?? 0);
        positions.push({
          instrument: { venue: 'binance', ticker: `${asset}/USDT`, market: SPOT_MARKET },
          qty,
          avgPrice: markPrice,
          markPrice,
          notional: qty * markPrice,
        });
      }
      return {
        cash,
        positions,
        ...(sawUsdt ? { availableCash, frozenCash } : {}),
      };
    },

    async openOrders(account: TradingAccount): Promise<readonly unknown[]> {
      const credentials = rest.credentialsOf(account, await readCredentials(account));
      if (credentials === undefined) throw executionError('unauthorized', 'binance-credentials-missing');
      return rest.rowsOf(await rest.request(account, 'GET', '/api/v3/openOrders', {}, credentials), 'openOrders')
        .map(normalizeSpotOpenOrder);
    },

    async cancel(account: TradingAccount, clientOrderId: string): Promise<boolean> {
      const credentials = rest.credentialsOf(account, await readCredentials(account));
      if (credentials === undefined) throw executionError('unauthorized', 'binance-credentials-missing');
      const open = rest.rowsOf(await rest.request(account, 'GET', '/api/v3/openOrders', {}, credentials), 'openOrders');
      const order = open.find((row) => row['clientOrderId'] === clientOrderId);
      if (order === undefined || typeof order['symbol'] !== 'string') return false;
      await rest.request(account, 'DELETE', '/api/v3/order', {
        symbol: order['symbol'],
        origClientOrderId: clientOrderId,
      }, credentials);
      return true;
    },

    /**
     * 现货改单：`PUT /api/v3/order/amend/keepPriority` 只能**减少**挂单数量并保留
     * 撮合优先级。改价需要 cancel-replace（撤旧单、新单号），不属于原子改单，明确拒绝。
     */
    async modify(
      account: TradingAccount,
      order: RestingOrder,
      change: OrderModification,
    ): Promise<OrderStatusView> {
      if (change.postOnly === true) throw executionError('not-covered', 'binance-spot-modify-post-only-unsupported');
      if (change.timeInForce !== undefined) throw executionError('not-covered', 'binance-spot-modify-tif-unsupported');
      if (change.triggerPrice !== undefined) throw executionError('not-covered', 'binance-spot-modify-trigger-unsupported');
      if (change.price !== undefined && Math.abs(change.price - order.price) > 1e-9) {
        throw executionError('not-covered', 'binance-spot-modify-price-unsupported');
      }
      if (change.qty === undefined || change.qty >= order.qty) {
        throw executionError('not-covered', 'binance-spot-modify-increase-unsupported');
      }
      if (change.qty <= (order.filledQty ?? 0)) {
        throw executionError('rejected', 'binance-spot-modify-qty-below-filled');
      }
      const credentials = rest.credentialsOf(account, await readCredentials(account));
      if (credentials === undefined) throw executionError('unauthorized', 'binance-credentials-missing');
      if (order.instrument === undefined) throw executionError('rejected', 'instrument-identity-missing');
      const symbol = upstreamTickerOf(order.instrument);
      const filters = await rest.filtersFor(account, symbol, '/api/v3/exchangeInfo');
      const newQty = formatStep(change.qty, filters.stepSize);
      if (!(Number(newQty) > 0)) throw executionError('rejected', 'binance-spot-modify-qty-invalid');
      const body = await rest.request(account, 'PUT', '/api/v3/order/amend/keepPriority', {
        symbol,
        origClientOrderId: order.clientOrderId,
        newQty,
      }, credentials);
      const record = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {};
      const executed = rest.numberField(record, 'executedQty') ?? (order.filledQty ?? 0);
      const filledNotional = rest.numberField(record, 'cummulativeQuoteQty') ?? executed * (order.price ?? 0);
      const venueOrderId = typeof record['orderId'] === 'number' ? String(record['orderId']) : order.venueOrderId;
      return {
        status: orderStatusOf(record['status']),
        filledQty: executed,
        filledNotional,
        ...(venueOrderId === undefined ? {} : { venueOrderId }),
      };
    },

    /**
     * 现货用户数据流：`executionReport`（订单/成交）与 `outboundAccountPosition`
     * / `balanceUpdate`（余额）都只报粗粒度事件，由 runtime 去拉最新状态。
     *
     * listenKey 由 `POST /api/v3/userDataStream` 取，25 分钟 `PUT` 续期；
     * 断线按退避重连并重新取密钥。
     */
    watch(account, onEvent) {
      let stop: (() => void) | undefined;
      let cancelled = false;
      void (async () => {
        const values = await readCredentials(account);
        if (cancelled) return;
        const signed = rest.credentialsOf(account, values);
        if (signed === undefined) return;
        stop = watchBinanceUserStream({
          account,
          credentials: signed,
          request: rest.request,
          listenPath: '/api/v3/userDataStream',
          wsUrlOf: (listenKey) => account.mode === 'testnet'
            ? `wss://stream.testnet.binance.vision/ws/${encodeURIComponent(listenKey)}`
            : `wss://stream.binance.com:9443/ws/${encodeURIComponent(listenKey)}`,
          keepAliveParamsOf: (listenKey) => ({ listenKey }),
          parse: (frame) => parseSpotUserFrame(frame, now),
          onEvent,
          ...(options.connectOf === undefined ? {} : { connectOf: options.connectOf }),
        });
      })();
      return () => { cancelled = true; stop?.(); };
    },

    async reconcile(account: TradingAccount): Promise<{ ok: boolean; message?: string }> {
      const credentials = rest.credentialsOf(account, await readCredentials(account));
      if (credentials === undefined) return { ok: false, message: 'binance credentials are not configured' };
      try {
        await rest.request(account, 'GET', '/api/v3/account', {}, credentials);
        return { ok: true };
      } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : 'binance reconcile failed' };
      }
    },

    async probe(account: TradingAccount): Promise<{ state: 'connected' | 'read-only' | 'unauthorized' | 'unreachable'; message?: string }> {
      const credentials = rest.credentialsOf(account, await readCredentials(account));
      if (credentials === undefined) return { state: 'unauthorized', message: 'binance credentials are not configured' };
      try {
        const accountInfo = await rest.request(account, 'GET', '/api/v3/account', {}, credentials);
        const info = typeof accountInfo === 'object' && accountInfo !== null ? accountInfo as Record<string, unknown> : {};
        /*
         * 只看「能不能交易」。提现权限不参与判定:我们不提现,一把还能提现的 Key
         * 在交易上是完全可用的 —— 把它记成「降级」会让人以为有功能被关掉了。
         */
        if (info['canTrade'] === false) return { state: 'read-only', message: 'trading is disabled on this API key' };
        return { state: 'connected' };
      } catch (error) {
        return { state: 'unreachable', message: error instanceof Error ? error.message : 'binance probe failed' };
      }
    },
  };
}
