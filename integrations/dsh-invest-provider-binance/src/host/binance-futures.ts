/**
 * Binance USDⓈ-M 永续执行器(`fapi`)。
 *
 * 与现货执行器共用签名/凭据/过滤器(见 {@link ./binance-rest.ts}),差异是协议本身:
 *   · 端点前缀 `/fapi/v1`(`/fapi/v2/account` 读权益);
 *   · 订单响应用 `cumQuote` / `avgPrice`,不是现货的 `cummulativeQuoteQty`;
 *   · 仓位是**有符号**的(`positionAmt` 为负是空头),并且有 `reduceOnly`;
 *   · 市价单用 `MARKET_LOT_SIZE`,现货只有 `LOT_SIZE`。
 *
 * 刻意**不做**的事(核心契约今天表达不了,塞进去只会是半套):
 *   · 不做一键全平、资金费率、强平价展示;
 *   · 不猜持仓模式:账户上没写 `positionMode` 就沿用交易所现状,写了才对齐
 *     (双向下必须带 `positionSide`,而 `reduceOnly` 会被拒 —— 见 {@link place})。
 *
 * 杠杆与保证金模式按账户设定对齐,**但杠杆要收敛到标的上限**(`leverageBracket`):
 * 账户上只有一个倍数,而 BTC 能给 125、DOGE 只给 75,不收敛就必然被 `-4028` 拒。
 *
 * 凭据同样只从环境变量或账户存储读取,不进入 journal/审计/界面。
 *
 * @module dsh-invest/host/trading/binance-futures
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
import { baseQuoteOf, LINEAR_MARKET, upstreamTickerOf } from '../shared/market.ts';
import {
  createBinanceRest,
  credentialPrefixOf,
  feesFromTrades,
  formatStep,
  orderStatusOf,
  type BinanceCredentials,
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

/** 有触发条件（含追踪）。 */
const conditionalOrder = (intent: OrderIntent): boolean =>
  (Number.isFinite(intent.stopPrice) && (intent.stopPrice ?? 0) > 0) || intent.trailingStop !== undefined;

/** 人读类型；与核心的 orderEntryTypeOf 同义。 */
function entryTypeOf(intent: OrderIntent): string {
  if (intent.trailingStop !== undefined) return 'trailing-stop';
  const trigger = Number.isFinite(intent.stopPrice) && (intent.stopPrice ?? 0) > 0;
  if (intent.type === 'market') {
    if (!trigger) return 'market';
    return intent.stopKind === 'take-profit' ? 'take-profit-market' : 'stop-market';
  }
  if (!trigger) return 'limit';
  return intent.stopKind === 'take-profit' ? 'take-profit-limit' : 'stop-limit';
}

/** 构造参数。 */
export interface BinanceFuturesExecutorOptions {
  readonly env?: Record<string, string | undefined>;
  readonly fetch?: BinanceFetch;
  /** 按账户取一次出站面(代理设置随时可改)。 */
  readonly fetchOf?: (account: TradingAccount) => Promise<BinanceFetch>;
  readonly now?: () => number;
  /** 执行器自己的凭据存储；核心不读密钥，只把读写委托回来。 */
  readonly credentials?: ProviderCredentials;
  readonly liveBaseUrl?: string;
  readonly testnetBaseUrl?: string;
  /** 只读快照里最多取多少个仓位。 */
  readonly maxPositions?: number;
  /**
   * 建 WebSocket（宿主已按设置应用代理）。用户数据流用它；
   * 缺省时退到 `ws` 直连 —— 只在宿主没注入了才会走到那一步。
   */
  readonly connectOf?: (url: string) => BinanceSocket | Promise<BinanceSocket>;
}

const LIVE_BASE = 'https://fapi.binance.com';
const TESTNET_BASE = 'https://testnet.binancefuture.com';

/** 永续的出厂环境变量前缀,与现货的 `BINANCE*` 分开,免得两套 key 互相冒充。 */
export const FUTURES_PREFIXES: CredentialPrefixDefaults = {
  live: 'BINANCE_FUTURES',
  testnet: 'BINANCE_FUTURES_TESTNET',
};

/** 从账户里找凭据前缀。 */
export function binanceFuturesCredentialPrefix(account: TradingAccount): string {
  return credentialPrefixOf(account, FUTURES_PREFIXES);
}

/** 永续合约的计价资产;`BTCUSDT` → `BTC/USDT`。 */
export function binanceFuturesInstrument(symbol: string): string {
  for (const quote of ['USDT', 'USDC', 'BUSD']) {
    if (symbol.length > quote.length && symbol.endsWith(quote)) {
      // 交易面的规范形状是 `BASE/QUOTE:QUOTE`（结算币自证），与图表 ticker 去掉市场键一致。
      return `${symbol.slice(0, symbol.length - quote.length)}/${quote}:${quote}`;
    }
  }
  return symbol;
}

/** 挂单行 → 核心可读的规整形状（保留原始字段）；见现货同名函数的说明。 */
export function normalizeFuturesOpenOrder(row: Record<string, unknown>): Record<string, unknown> {
  const symbol = typeof row['symbol'] === 'string' ? row['symbol'] : undefined;
  const ticker = symbol === undefined ? undefined : binanceFuturesInstrument(symbol);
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
  const filledNotional = number('cumQuote');
  return {
    ...row,
    ...(ticker === undefined ? {} : { instrument: { venue: 'binance', ticker, market: LINEAR_MARKET } }),
    ...(side === undefined ? {} : { side }),
    ...(qty === undefined ? {} : { qty }),
    ...(price === undefined ? {} : { price }),
    ...(filledQty === undefined ? {} : { filledQty }),
    ...(filledNotional === undefined ? {} : { filledNotional }),
    ...(type === 'limit' || type === 'market' ? { type } : {}),
    ...(orderId === undefined ? {} : { venueOrderId: orderId }),
  };
}

/** USDⓈ-M 用户数据流的一帧 → 需要去拉一次状态的粗粒度事件。 */
export function parseFuturesUserFrame(
  frame: Record<string, unknown>,
  now: () => number,
): BinanceAccountEvent | undefined {
  const event = typeof frame['e'] === 'string' ? frame['e'] : '';
  const at = typeof frame['E'] === 'number' ? frame['E'] : now();
  if (event === 'ACCOUNT_UPDATE') return { kind: 'account', at };
  if (event === 'ORDER_TRADE_UPDATE') {
    const order = typeof frame['o'] === 'object' && frame['o'] !== null
      ? frame['o'] as Record<string, unknown>
      : {};
    const clientOrderId = typeof order['c'] === 'string' ? order['c'] : undefined;
    return { kind: 'order', at, ...(clientOrderId === undefined ? {} : { clientOrderId }) };
  }
  return undefined;
}

/**
 * 条件单（`algoStatus`）折成核心认的状态。
 *
 * `TRIGGERED` 不等于成交：触发之后真正撮合的是它派生出的那张普通单
 * （`actualOrderId`）。所以这里只把「还没触发」和「已失去」两类说清楚，
 * `TRIGGERED` 交给调用方按 `actualOrderId` 去查真实成交 —— 猜一个 `filled`
 * 会在触发但没成交时把账本提前关掉。
 */
function algoStatusOf(raw: unknown): OrderStatusView['status'] {
  switch (raw) {
    case 'NEW':
      return 'open';
    case 'CANCELED':
      return 'canceled';
    case 'EXPIRED':
      return 'expired';
    case 'REJECTED':
      return 'rejected';
    default:
      return 'unknown';
  }
}

/**
 * 把一条条件单映射成「交易所挂单行」的形状。
 *
 * 核心的 `venueOrderViewOf` 只认 `clientOrderId` / `side` / `origQty` / `price` /
 * `executedQty` / `orderId`，而条件单用的是 `clientAlgoId` / `quantity` /
 * `triggerPrice` / `algoId`。不归一化的话，**交易所侧真实存在的止损单在界面上
 * 是隐形的**，而账本会把它当成从未存在过的鬼单。
 */
function algoOrderRow(row: Record<string, unknown>): Record<string, unknown> {
  return {
    ...row,
    clientOrderId: row['clientAlgoId'],
    orderId: row['algoId'],
    status: 'NEW',
    type: row['orderType'],
    origQty: row['quantity'],
    price: row['price'],
    stopPrice: row['triggerPrice'],
    executedQty: '0',
  };
}

/**
 * 造一个 Binance 永续执行器。
 * @param options - 注入点;生产环境用默认值。
 * @returns 执行器。
 */
export function createBinanceFuturesExecutor(options: BinanceFuturesExecutorOptions = {}): TradingExecutor {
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
    credentialPrefixOf: binanceFuturesCredentialPrefix,
  });

  /*
   * 杠杆/保证金/持仓模式只需在**变化时**对齐一次：每单都发三条 POST 会把延迟翻倍，
   * 而交易所对「已经是这个设置」的请求会回 -4046 / -4059，那不是错误。
   */
  const applied = new Map<string, string>();
  /*
   * 每个标的允许的最高杠杆。账户上只存一个数，而交易所是按标的给档位的：
   * BTC 能给 125、DOGE 只给 75。不收敛的话，设成 125 的账户在 DOGE 上每单都会被
   * `-4028` 拒 —— 那看起来像「杠杆不支持」，其实是「这个标的上限更低」。
   */
  const leverageCaps = new Map<string, number | undefined>();

  async function leverageCapOf(
    account: TradingAccount,
    credentials: { readonly key: string; readonly secret: string },
    symbol: string,
  ): Promise<number | undefined> {
    const key = `${account.id}:${symbol}`;
    if (leverageCaps.has(key)) return leverageCaps.get(key);
    let cap: number | undefined;
    try {
      const body = await rest.request(account, 'GET', '/fapi/v1/leverageBracket', { symbol }, credentials);
      const rows = Array.isArray(body) ? body : [];
      const row = rows.find((item): item is Record<string, unknown> => typeof item === 'object' && item !== null
        && String(item['symbol'] ?? '').toUpperCase() === symbol);
      const brackets = Array.isArray(row?.['brackets']) ? row['brackets'] as unknown[] : [];
      const first = brackets.find((item): item is Record<string, unknown> => typeof item === 'object' && item !== null);
      cap = first === undefined ? undefined : rest.numberField(first, 'initialLeverage');
    } catch {
      // 读不到档位就按账户设定发，让交易所自己判 —— 不能因此阻断下单。
      cap = undefined;
    }
    leverageCaps.set(key, cap);
    return cap;
  }

  async function alignAccount(
    account: TradingAccount,
    credentials: { readonly key: string; readonly secret: string },
    symbol: string,
    requestedLeverage?: number,
    overrides?: { readonly marginMode?: 'cross' | 'isolated'; readonly positionMode?: 'one-way' | 'hedge' },
  ): Promise<void> {
    const marginMode = overrides?.marginMode ?? account.marginMode;
    const positionMode = overrides?.positionMode ?? account.positionMode;
    if (requestedLeverage === undefined && marginMode === undefined && positionMode === undefined) return;
    const requested = requestedLeverage;
    const cap = requested === undefined ? undefined : await leverageCapOf(account, credentials, symbol);
    const leverage = requested === undefined ? undefined : Math.min(requested, cap ?? requested);
    const signature = `${leverage ?? ''}:${marginMode ?? ''}:${positionMode ?? ''}`;
    const key = `${account.id}:${symbol}`;
    if (applied.get(key) === signature) return;
    /*
     * 持仓模式先对齐：它要求「没有持仓也没有挂单」，而切保证金模式/杠杆的失败原因
     * 与它重叠，先做约束最强的那一步，报错才指向实际的问题。
     */
    if (positionMode !== undefined) {
      try {
        await rest.request(account, 'POST', '/fapi/v1/positionSide/dual', {
          dualSidePosition: positionMode === 'hedge' ? 'true' : 'false',
        }, credentials);
      } catch (error) {
        // -4059 = No need to change position side；-4046 = 已对齐同类设置。
        const message = error instanceof Error ? error.message : '';
        if (!message.includes('binance-error--4059') && !message.includes('binance-error--4046')) throw error;
      }
    }
    if (marginMode !== undefined) {
      try {
        await rest.request(account, 'POST', '/fapi/v1/marginType', {
          symbol,
          marginType: marginMode === 'isolated' ? 'ISOLATED' : 'CROSSED',
        }, credentials);
      } catch (error) {
        // -4046 = No need to change margin type；其余错误必须让下单失败，不能假装对齐了。
        const message = error instanceof Error ? error.message : '';
        if (!message.includes('binance-error--4046')) throw error;
      }
    }
    if (leverage !== undefined) {
      await rest.request(account, 'POST', '/fapi/v1/leverage', {
        symbol,
        leverage: String(leverage),
      }, credentials);
    }
    applied.set(key, signature);
  }

  async function tickerPrice(account: TradingAccount, symbol: string): Promise<number | undefined> {
    try {
      const body = await rest.request(account, 'GET', '/fapi/v1/ticker/price', { symbol });
      const record = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {};
      return rest.numberField(record, 'price');
    } catch {
      return undefined;
    }
  }

  /**
   * 按 `clientAlgoId` 查一条条件单。
   *
   * `-2013`（Order does not exist）等价于「这条不在条件单账上」，折成 undefined，
   * 让调用方决定是回落还是继续抛错；其余错误照原样抛出 —— 把网络故障也当成
   * 「不存在」会让账本把真实挂单判死。
   */
  const algoOrderOf = async (
    account: TradingAccount,
    clientAlgoId: string,
    credentials: BinanceCredentials,
  ): Promise<Record<string, unknown> | undefined> => {
    try {
      const body = await rest.request(account, 'GET', '/fapi/v1/algoOrder', { clientAlgoId }, credentials);
      return typeof body === 'object' && body !== null ? body as Record<string, unknown> : undefined;
    } catch (error) {
      const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
      if (code === -2013 || String(error).includes('-2013')) return undefined;
      throw error;
    }
  };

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
    // 行情身份已合并成 `binance`；注册表里的执行器 id 由 manifest 的
    // `executorId(mode, market)` 给（`<mode>:binance:linear-usdt`）。
    id: 'binance',
    modes: ['testnet', 'live'],
    market: 'perp',
    orderTypes: ['limit', 'market'],
    orderEntryTypes: ['limit', 'market', 'stop-limit', 'stop-market', 'take-profit-limit', 'take-profit-market', 'trailing-stop'],
    timeInForces: ['GTC', 'IOC', 'FOK'],
    postOnly: true,
    credentialFields: [
      { key: 'apiKey', label: 'API Key', required: true },
      { key: 'apiSecret', label: 'API Secret', secret: true, required: true },
    ],
    ...(options.credentials === undefined ? {} : { credentials: options.credentials }),

    async configureAccount(account: TradingAccount, settings: {
      readonly instrument?: string;
      readonly marginMode?: 'cross' | 'isolated';
      readonly positionMode?: 'one-way' | 'hedge';
    }): Promise<void> {
      const credentials = rest.credentialsOf(account, await readCredentials(account));
      if (credentials === undefined) throw executionError('unauthorized', 'binance-credentials-missing');
      const symbol = upstreamTickerOf({ ticker: settings.instrument ?? 'BTCUSDT', market: 'linear-usdt' });
      await alignAccount(account, credentials, symbol, account.leverage, {
        ...(settings.marginMode === undefined ? {} : { marginMode: settings.marginMode }),
        ...(settings.positionMode === undefined ? {} : { positionMode: settings.positionMode }),
      });
    },

    async orderForm(input) {
      const symbol = upstreamTickerOf({ ticker: input.ticker, market: LINEAR_MARKET });
      const filters: SymbolFilters = await rest.filtersFor(input.account, symbol, '/fapi/v1/exchangeInfo');
      let leverageMax = 125;
      try {
        const credentials = rest.credentialsOf(input.account, await readCredentials(input.account));
        if (credentials !== undefined) {
          const cap = await leverageCapOf(input.account, credentials, symbol);
          if (cap !== undefined && cap > 0) leverageMax = cap;
        }
      } catch {
        // 档位读不到时用执行器的上限，具体由下单时的交易所校验兜底。
      }
      return binanceOrderFormOf({
        marketType: LINEAR_MARKET,
        settleCurrency: 'USDT',
        filters,
        entryTypes: ['limit', 'market', 'stop-limit', 'stop-market', 'take-profit-limit', 'take-profit-market', 'trailing-stop'],
        timeInForces: ['GTC', 'IOC', 'FOK'],
        postOnly: true,
        reduceOnly: true,
        leverageMax,
      });
    },

    async previewOrder(intent: OrderIntent, account: TradingAccount) {
      const filters = await rest.filtersFor(account, upstreamTickerOf(intent.instrument), '/fapi/v1/exchangeInfo');
      return binancePreviewOf({ intent, filters, perp: true });
    },

    async place(intent: OrderIntent, account: TradingAccount): Promise<unknown> {
      const credentials = rest.credentialsOf(account, await readCredentials(account));
      if (credentials === undefined) throw executionError('unauthorized', 'binance-credentials-missing');
      const symbol = upstreamTickerOf(intent.instrument);
      const filters = await rest.filtersFor(account, symbol, '/fapi/v1/exchangeInfo');
      const stepSize = intent.type === 'market' ? filters.marketStepSize ?? filters.stepSize : filters.stepSize;
      const minQty = intent.type === 'market' ? filters.marketMinQty ?? filters.minQty : filters.minQty;
      const quantity = formatStep(intent.qty, stepSize);
      const referencePrice = orderPrice(intent);
      const price = formatStep(referencePrice, filters.tickSize);
      if (Number(quantity) <= 0) throw executionError('rejected', 'binance-order-too-small');
      if (minQty !== undefined && Number(quantity) < minQty) throw executionError('rejected', 'binance-order-too-small');
      if (filters.minNotional !== undefined && Number(quantity) * Number(price) < filters.minNotional) throw executionError('rejected', 'binance-order-too-small');
      // 杠杆：这张单自己带的（策略逐标的设置）优先，账户上的是建议值。
      await alignAccount(account, credentials, symbol, intent.leverage ?? account.leverage);
      if (intent.type === 'market') {
        const quoteAsset = baseQuoteOf(intentTickerOf(intent))?.quote ?? '';
        if (quoteAsset === 'USDT') {
          const ticker = await tickerPrice(account, symbol);
        }
      }
      /*
       * 双向持仓下每张单必须说明它属于哪条腿。平仓不是靠 `reduceOnly` 表达的
       * （双向模式里交易所会直接拒掉这个参数），而是「反方向 + 原本那条腿的
       * positionSide」：卖 LONG 就是平多，买 SHORT 就是平空。
       */
      const positionSide = account.positionMode === 'hedge'
        ? (intent.reduceOnly === true
          ? (intent.side === 'sell' ? 'LONG' : 'SHORT')
          : (intent.side === 'buy' ? 'LONG' : 'SHORT'))
        : undefined;
      const common = {
        symbol,
        side: intent.side.toUpperCase(),
        quantity,
        newClientOrderId: intent.clientOrderId,
        // 永续只有 RESULT/ACK;ACK 不带成交价与成交额,核心认不出「成交」。
        newOrderRespType: 'RESULT',
        ...(positionSide === undefined ? {} : { positionSide }),
        ...(intent.reduceOnly === true && positionSide === undefined ? { reduceOnly: 'true' } : {}),
      };
      /*
       * 带 `stopPrice` 的限价单发成**交易所侧条件单**：价格穿过 triggerPrice 之后，
       * 这张限价单才进撮合。**它仍然是限价单**，所以 D-25（live 禁市价）依然成立 ——
       * 区别只在「谁来盯着触发价」：宿主侧保护单需要 agent 的进程与网络都活着，
       * 交易所侧条件单托管在币安，与 agent 无关。
       *
       * 2026-11-01 的 `-4120`（Order type not supported for this endpoint）说明
       * `/fapi/v1/order` 已经不再接受 `type: STOP`。条件单只能走 `/fapi/v1/algoOrder`
       * （`algoType=CONDITIONAL`），参数名也从 `stopPrice` 换成 `triggerPrice`、
       * `newClientOrderId` 换成 `clientAlgoId` —— 但两边串的是**同一个 id**，
       * 所以账本那头仍然按 `clientOrderId` 对得上。
       */
      const conditional = conditionalOrder(intent);
      const triggerPrice = Number.isFinite(intent.stopPrice) && (intent.stopPrice ?? 0) > 0
        ? formatStep(intent.stopPrice!, filters.tickSize)
        : undefined;
      const algoType = intent.trailingStop !== undefined
        ? 'TRAILING_STOP_MARKET'
        : intent.type === 'limit'
          ? (intent.stopKind === 'take-profit' ? 'TAKE_PROFIT' : 'STOP')
          : (intent.stopKind === 'take-profit' ? 'TAKE_PROFIT_MARKET' : 'STOP_MARKET');
      if (conditional) {
        if (intent.trailingStop === undefined && triggerPrice === undefined) {
          throw executionError('rejected', 'binance-trigger-price-required');
        }
        if (intent.trailingStop !== undefined && (intent.trailingStop.percent <= 0 || intent.trailingStop.percent > 20)) {
          throw executionError('rejected', 'binance-trailing-percent-invalid');
        }
        const timeInForce = intent.postOnly === true ? 'GTX' : (intent.timeInForce ?? 'GTC');
        const accepted = await rest.request(account, 'POST', '/fapi/v1/algoOrder', {
          algoType: 'CONDITIONAL',
          symbol,
          side: intent.side.toUpperCase(),
          type: algoType,
          quantity,
          ...(intent.trailingStop === undefined ? {} : {
            callbackRate: String(intent.trailingStop.percent),
            ...(intent.trailingStop.activationPrice === undefined
              ? {}
              : { activatePrice: formatStep(intent.trailingStop.activationPrice, filters.tickSize) }),
          }),
          ...(intent.type === 'limit'
            ? { timeInForce, price }
            : { priceProtect: 'TRUE' }),
          ...(triggerPrice === undefined ? {} : { triggerPrice }),
          workingType: 'MARK_PRICE',
          clientAlgoId: intent.clientOrderId,
          newOrderRespType: 'ACK',
          ...(positionSide === undefined ? {} : { positionSide }),
          ...(intent.reduceOnly === true && positionSide === undefined ? { reduceOnly: 'true' } : {}),
        }, credentials);
        const algo = typeof accepted === 'object' && accepted !== null ? accepted as Record<string, unknown> : {};
        const algoId = typeof algo['algoId'] === 'number' ? String(algo['algoId']) : undefined;
        return {
          resting: true,
          clientOrderId: intent.clientOrderId,
          accountId: account.id,
          instrument: intent.instrument,
          side: intent.side,
          type: intent.type,
          entryType: entryTypeOf(intent),
          qty: intent.qty,
          price: intent.type === 'limit' ? referencePrice : (triggerPrice === undefined ? referencePrice : Number(triggerPrice)),
          ...(triggerPrice === undefined ? {} : { triggerPrice: Number(triggerPrice) }),
          ...(intent.timeInForce === undefined ? {} : { timeInForce: intent.timeInForce }),
          ...(intent.postOnly === true ? { postOnly: true } : {}),
          ...(intent.trailingStop === undefined ? {} : { trailingStop: intent.trailingStop }),
          filledQty: 0,
          ...(algoId === undefined ? {} : { venueOrderId: algoId }),
          createdAt: now(),
        };
      }
      const timeInForce = intent.postOnly === true ? 'GTX' : (intent.timeInForce ?? 'GTC');
      const body = await rest.request(account, 'POST', '/fapi/v1/order', intent.type === 'market'
        ? { ...common, type: 'MARKET' }
        : { ...common, type: 'LIMIT', timeInForce, price },
        credentials);
      const record = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {};
      const qty = rest.numberField(record, 'executedQty') ?? 0;
      const averagePrice = rest.numberField(record, 'avgPrice');
      const quote = rest.numberField(record, 'cumQuote')
        ?? rest.numberField(record, 'cummulativeQuoteQty')
        ?? (averagePrice === undefined ? undefined : averagePrice * qty)
        ?? qty * orderPrice(intent);
      const fillPrice = qty > 0 ? quote / qty : orderPrice(intent);
      const assets = baseQuoteOf(intentTickerOf(intent));
      const baseAsset = assets?.base ?? '';
      const quoteAsset = assets?.quote ?? '';
      const fills = Array.isArray(record['fills']) ? record['fills'] : [];
      const feeNotional = feesFromTrades(
        fills.filter((row): row is Record<string, unknown> => typeof row === 'object' && row !== null),
        baseAsset,
        quoteAsset,
      );
      const venueOrderId = typeof record['orderId'] === 'number' ? String(record['orderId']) : undefined;
      const complete = qty > 0 && (orderStatusOf(record['status']) === 'filled' || qty >= intent.qty);
      if (!complete && intent.type === 'limit') {
        return {
          resting: true,
          clientOrderId: intent.clientOrderId,
          accountId: account.id,
          instrument: intent.instrument,
          side: intent.side,
          type: 'limit',
          qty: intent.qty,
          price: intent.limitPrice,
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
      let record: Record<string, unknown>;
      try {
        const body = await rest.request(account, 'GET', '/fapi/v1/order', {
          symbol,
          origClientOrderId: order.clientOrderId,
        }, credentials);
        record = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {};
      } catch (error) {
        /*
         * 条件单不在普通订单账上，`/fapi/v1/order` 会答「不存在」。这时必须去
         * 条件单账上找 —— 否则 `trade.sync` 会把一张**真实存在**的交易所止损单
         * 报成失败（`-4120` 那次留下的 `coid_543f5c4a34e5` 就是这么一直脏着的）。
         */
        const algo = await algoOrderOf(account, order.clientOrderId, credentials).catch(() => undefined);
        if (algo === undefined) throw error;
        /*
         * `TRIGGERED` 只说明触发价到过，真正成交的是它派生出的那张普通单。
         * 必须拿 `actualOrderId` 回头查一次才能报出真实成交量；查不到就如实
         * 报 open —— 猜 `filled` 会让账本在还没成交时就把这条腿关掉。
         */
        if (algo['algoStatus'] !== 'TRIGGERED') {
          return { status: algoStatusOf(algo['algoStatus']), filledQty: 0, filledNotional: 0 };
        }
        const actualOrderId = typeof algo['actualOrderId'] === 'string' ? algo['actualOrderId'] : '';
        if (actualOrderId === '') return { status: 'open', filledQty: 0, filledNotional: 0 };
        const actual = await rest.request(account, 'GET', '/fapi/v1/order', { symbol, orderId: actualOrderId }, credentials);
        record = typeof actual === 'object' && actual !== null ? actual as Record<string, unknown> : {};
      }
      const filledQty = rest.numberField(record, 'executedQty') ?? 0;
      const averagePrice = rest.numberField(record, 'avgPrice');
      const filledNotional = rest.numberField(record, 'cumQuote')
        ?? (averagePrice === undefined ? filledQty * order.price : averagePrice * filledQty);
      const venueOrderId = typeof record['orderId'] === 'number' ? String(record['orderId']) : order.venueOrderId;
      let feeNotional: number | undefined;
      if (filledQty > 0 && venueOrderId !== undefined) {
        try {
          const trades = await rest.request(account, 'GET', '/fapi/v1/userTrades', { symbol, orderId: venueOrderId }, credentials);
          if (order.instrument === undefined) throw executionError('rejected', 'instrument-identity-missing');
          const assets = baseQuoteOf(order.instrument.ticker);
          const baseAsset = assets?.base ?? '';
          const quoteAsset = assets?.quote ?? '';
          feeNotional = feesFromTrades(rest.arrayOf(trades), baseAsset, quoteAsset);
        } catch {
          // 手续费只是附加信息：读不到就留空，不影响成交与终态。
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


    async snapshot(account: TradingAccount): Promise<{ cash: number; positions: readonly HoldingView[]; equity: number }> {
      const credentials = rest.credentialsOf(account, await readCredentials(account));
      if (credentials === undefined) throw executionError('unauthorized', 'binance-credentials-missing');
      const body = await rest.request(account, 'GET', '/fapi/v2/account', {}, credentials);
      const record = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {};
      /*
       * 现金取**钱包余额**(保证金余额里不含未实现盈亏);权益单独给出,因为
       * `cash + Σ|qty|×mark` 对衍生品是错的口径 —— 仓位是敞口,不是买下的资产。
       */
      const cash = rest.numberField(record, 'totalWalletBalance') ?? 0;
      const equity = rest.numberField(record, 'totalMarginBalance')
        ?? cash + (rest.numberField(record, 'totalUnrealizedProfit') ?? 0);
      const rows = Array.isArray(record['positions']) ? record['positions'] : [];
      const positions: HoldingView[] = [];
      for (const row of rows) {
        if (positions.length >= maxPositions) break;
        if (typeof row !== 'object' || row === null) continue;
        const position = row as Record<string, unknown>;
        const symbol = typeof position['symbol'] === 'string' ? position['symbol'] : '';
        const qty = rest.numberField(position, 'positionAmt') ?? 0;
        // 空仓的 positionAmt 是 0;它们不是「持仓」,画出来只会是噪声。
        if (symbol === '' || qty === 0) continue;
        const avgPrice = rest.numberField(position, 'entryPrice') ?? 0;
        /*
         * `/fapi/v2/account` 的 position 行不带 `markPrice`：只读它会让现价永远等于
         * 开仓价、未实现盈亏恒为 0。这一行同时给了 `notional`（= 标记价 × 数量）
         * 与 `unrealizedProfit`，从任一个都能还原出当下的标记价。
         */
        const notional = rest.numberField(position, 'notional');
        const unrealized = rest.numberField(position, 'unrealizedProfit');
        const markPrice = rest.numberField(position, 'markPrice')
          ?? (notional !== undefined && qty !== 0 ? Math.abs(notional / qty) : undefined)
          ?? (unrealized !== undefined && qty !== 0 ? avgPrice + unrealized / qty : undefined)
          ?? avgPrice;
        const liquidationPrice = rest.numberField(position, 'liquidationPrice');
        const leverage = rest.numberField(position, 'leverage');
        const marginType = position['marginType'];
        positions.push({
          instrument: {
            venue: 'binance',
            ticker: binanceFuturesInstrument(symbol),
            market: LINEAR_MARKET,
          },
          qty,
          avgPrice,
          markPrice,
          // 空头 qty 为负,但敞口是正的:notional 不跟着符号走。
          notional: notional ?? Math.abs(qty) * markPrice,
          // 强平价 0 表示这个仓位没有强平风险,不画成 "0.00"。
          ...(liquidationPrice === undefined || liquidationPrice <= 0 ? {} : { liquidationPrice }),
          ...(leverage === undefined ? {} : { leverage }),
          ...(marginType === 'isolated' ? { marginMode: 'isolated' as const }
            : marginType === 'cross' ? { marginMode: 'cross' as const } : {}),
        });
      }
      const available = rest.numberField(record, 'availableBalance');
      const unrealized = rest.numberField(record, 'totalUnrealizedProfit');
      const initialMargin = rest.numberField(record, 'totalInitialMargin');
      const maintenanceMargin = rest.numberField(record, 'totalMaintMargin');
      return {
        cash,
        equity,
        ...(available === undefined ? {} : { availableCash: available }),
        ...(unrealized === undefined ? {} : { unrealizedPnl: unrealized }),
        ...(initialMargin === undefined ? {} : { margin: initialMargin }),
        ...(maintenanceMargin === undefined ? {} : { maintenanceMargin }),
        positions,
      };
    },

    async openOrders(account: TradingAccount): Promise<readonly unknown[]> {
      const credentials = rest.credentialsOf(account, await readCredentials(account));
      if (credentials === undefined) throw executionError('unauthorized', 'binance-credentials-missing');
      // 永续的 openOrders 是裸数组,不是现货/测试替身那种 `{ openOrders: [] }`。
      const plain = rest.arrayOf(await rest.request(account, 'GET', '/fapi/v1/openOrders', {}, credentials));
      /*
       * 条件单（止损/止盈）不在 `/fapi/v1/openOrders` 里 —— 它们在另一本账上。
       * 不合并的话，交易所侧正挂着的止损单在界面与账本里都「不存在」，而这正是
       * 「以为有保护、其实没有」的来路。
       */
      let algo: Record<string, unknown>[] = [];
      try {
        algo = rest.arrayOf(await rest.request(account, 'GET', '/fapi/v1/openAlgoOrders', { algoType: 'CONDITIONAL' }, credentials));
      } catch {
        // 读不到条件单不该让普通挂单也一起消失。
        algo = [];
      }
      return [...plain.map(normalizeFuturesOpenOrder), ...algo.map(algoOrderRow).map(normalizeFuturesOpenOrder)];
    },

    async cancel(account: TradingAccount, clientOrderId: string): Promise<boolean> {
      const credentials = rest.credentialsOf(account, await readCredentials(account));
      if (credentials === undefined) throw executionError('unauthorized', 'binance-credentials-missing');
      const open = rest.arrayOf(await rest.request(account, 'GET', '/fapi/v1/openOrders', {}, credentials));
      const order = open.find((row) => row['clientOrderId'] === clientOrderId);
      if (order !== undefined && typeof order['symbol'] === 'string') {
        await rest.request(account, 'DELETE', '/fapi/v1/order', {
          symbol: order['symbol'],
          origClientOrderId: clientOrderId,
        }, credentials);
        return true;
      }
      /*
       * 条件单要按 `clientAlgoId` 撤：它在 `/fapi/v1/order` 那边根本查不到，
       * 少这一步的话撤单会永远返回 false，而单子其实还挂在交易所上。
       */
      let algo: Record<string, unknown>[] = [];
      try {
        algo = rest.arrayOf(await rest.request(account, 'GET', '/fapi/v1/openAlgoOrders', { algoType: 'CONDITIONAL' }, credentials));
      } catch {
        return false;
      }
      if (!algo.some((row) => row['clientAlgoId'] === clientOrderId)) return false;
      await rest.request(account, 'DELETE', '/fapi/v1/algoOrder', { clientAlgoId: clientOrderId }, credentials);
      return true;
    },

    /**
     * 原生改单：`PUT /fapi/v1/order`。只支持 LIMIT 挂单，价格与数量必须一起给
     * （缺省的一项沿用原单，提交时两项都会带上）；改后会在撮合队列里重新排队。
     */
    async modify(
      account: TradingAccount,
      order: RestingOrder,
      change: OrderModification,
    ): Promise<OrderStatusView> {
      if (change.postOnly === true) throw executionError('not-covered', 'binance-futures-modify-post-only-unsupported');
      if (change.timeInForce !== undefined) throw executionError('not-covered', 'binance-futures-modify-tif-unsupported');
      if (change.triggerPrice !== undefined) throw executionError('not-covered', 'binance-futures-modify-trigger-unsupported');
      const credentials = rest.credentialsOf(account, await readCredentials(account));
      if (credentials === undefined) throw executionError('unauthorized', 'binance-credentials-missing');
      if (order.instrument === undefined) throw executionError('rejected', 'instrument-identity-missing');
      if (order.type === 'market') throw executionError('not-covered', 'binance-futures-modify-market-unsupported');
      if (change.qty !== undefined && change.qty < (order.filledQty ?? 0)) {
        throw executionError('rejected', 'binance-futures-modify-qty-below-filled');
      }
      const symbol = upstreamTickerOf(order.instrument);
      const filters = await rest.filtersFor(account, symbol, '/fapi/v1/exchangeInfo');
      const quantity = formatStep(change.qty ?? order.qty, filters.stepSize);
      const price = formatStep(change.price ?? order.price, filters.tickSize);
      if (!(Number(quantity) > 0)) throw executionError('rejected', 'binance-futures-modify-qty-invalid');
      if (!(Number(price) > 0)) throw executionError('rejected', 'binance-futures-modify-price-invalid');
      const body = await rest.request(account, 'PUT', '/fapi/v1/order', {
        symbol,
        side: order.side === 'sell' ? 'SELL' : 'BUY',
        quantity,
        price,
        origClientOrderId: order.clientOrderId,
      }, credentials);
      const record = typeof body === 'object' && body !== null ? body as Record<string, unknown> : {};
      const executed = rest.numberField(record, 'executedQty') ?? (order.filledQty ?? 0);
      const average = rest.numberField(record, 'avgPrice');
      const filledNotional = rest.numberField(record, 'cumQuote')
        ?? (average === undefined ? executed * Number(price) : average * executed);
      const venueOrderId = typeof record['orderId'] === 'number' ? String(record['orderId']) : order.venueOrderId;
      return {
        status: orderStatusOf(record['status']),
        filledQty: executed,
        filledNotional,
        ...(venueOrderId === undefined ? {} : { venueOrderId }),
      };
    },

    async reconcile(account: TradingAccount): Promise<{ ok: boolean; message?: string }> {
      const credentials = rest.credentialsOf(account, await readCredentials(account));
      if (credentials === undefined) return { ok: false, message: 'binance futures credentials are not configured' };
      try {
        await rest.request(account, 'GET', '/fapi/v2/account', {}, credentials);
        return { ok: true };
      } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : 'binance futures reconcile failed' };
      }
    },

    async probe(account: TradingAccount): Promise<{ state: 'connected' | 'read-only' | 'unauthorized' | 'unreachable'; message?: string }> {
      const credentials = rest.credentialsOf(account, await readCredentials(account));
      if (credentials === undefined) return { state: 'unauthorized', message: 'binance futures credentials are not configured' };
      try {
        const accountInfo = await rest.request(account, 'GET', '/fapi/v2/account', {}, credentials);
        const info = typeof accountInfo === 'object' && accountInfo !== null ? accountInfo as Record<string, unknown> : {};
        // 与现货同一口径:只看能不能交易,提现权限不参与判定。
        if (info['canTrade'] === false) return { state: 'read-only', message: 'trading is disabled on this API key' };
        return { state: 'connected' };
      } catch (error) {
        return { state: 'unreachable', message: error instanceof Error ? error.message : 'binance futures probe failed' };
      }
    },

    /**
     * 用户数据流：**别人在远程下的单，这里也能立刻知道。**
     *
     * 前面所有能力（`snapshot` / `openOrders` / `orderStatus`）都是拉取 —— 只能
     * 定期发现变化。真正让「远程操作 → 本地台账」连起来的是这条私有推送：
     * `ACCOUNT_UPDATE`（余额/仓位变了）与 `ORDER_TRADE_UPDATE`（订单/成交变了）。
     *
     * 流程按币安永续的约定：
     *   1. `POST /fapi/v1/listenKey` 取密钥
     *   2. `wss://fstream.binance.com/private/ws/<listenKey>` 连上去（USDⓈ-M 已按
     *      Public / Market / Private 分流；旧的根 `/ws` 已下线）
     *   3. 每 25 分钟 `PUT /fapi/v1/listenKey` 续期（币安 60 分钟不用会失效）
     *   4. 断线按退避重连，重连时重新取密钥
     *
     * testnet 仍是 `wss://stream.binancefuture.com/ws/<listenKey>`。
     *
     * 只把事件**粗粒度**地报给 runtime（见 `ExecutorAccountEvent`）：它收到后自己去
     * 拉最新状态、写 `position.csv`。**不在推送里解析成交明细** —— 那会造出第二份
     * 订单账本，而 `transaction.csv` 已经是唯一权威。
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
          listenPath: '/fapi/v1/listenKey',
          wsUrlOf: (listenKey) => account.mode === 'testnet'
            ? `wss://stream.binancefuture.com/ws/${encodeURIComponent(listenKey)}`
            : `wss://fstream.binance.com/private/ws/${encodeURIComponent(listenKey)}`,
          parse: (frame) => parseFuturesUserFrame(frame, now),
          onEvent,
          ...(options.connectOf === undefined ? {} : { connectOf: options.connectOf }),
        });
      })();
      return () => { cancelled = true; stop?.(); };
    },
  };
}
