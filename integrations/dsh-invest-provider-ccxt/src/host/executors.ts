/**
 * 通用 ccxt 交易执行器：一个「交易所 × 市场类型」一个工厂。
 *
 * 只走 ccxt 的 unified 面：`createOrder` / `fetchOrder` / `fetchOpenOrders` /
 * `cancelOrder` / `fetchBalance` / `fetchPositions`。交易所的
 * 私有字段差异由 ccxt 自己吸收；ccxt 没统一的，报可读错误而不是猜。
 *
 * 执行器 id 与 M3 适配器声明的 `executorIds` 共用 {@link executorIdFor}。
 *
 * @module dsh-invest-provider-ccxt/host/executors
 */

import type {
  AccountState,
  CredentialTarget,
  EgressFetch,
  ExecutorFactory,
  ExecutorScope,
  HoldingView,
  OrderIntent,
  OrderModification,
  OrderPreview,
  OrderStatusView,
  PaperInstrument,
  RestingOrder,
  ProviderCredentials,
  TradingAccount,
  TradingExecutor,
} from 'dsh-invest';
import type { CcxtExchangeInfo } from './discovery.ts';
import { canonicalMarketKeyOf } from './discovery.ts';
import { ccxtExecutorModes, credentialFieldsOf, ccxtFetchOf, executorIdFor, credentialConfig, enableSandbox } from './exchange.ts';
import { venueIdOfExchange } from '../shared/descriptor.ts';
import { type CcxtMarket, marketTypeOf, amountStepOf, isDerivativeMarketType, loadCcxtExchange, loadCcxtProExchange, mintickOf, type CcxtExchangeLike, type CcxtLoader } from './venue.ts';
import { ccxtOrderFormOf } from './order-form.ts';
import { limitIssue, marketOf, quoteAmount } from './amount.ts';
import { executionError } from './execution-error.ts';

/** 稳定币集合：现货快照把它们当现金。 */
const STABLES = new Set(['USDT', 'USDC', 'USD', 'BUSD', 'FDUSD', 'DAI', 'TUSD']);

/** 执行器可服务的模式。一个工厂只服务其中一个。 */
export type CcxtExecutorMode = 'live' | 'testnet';

/** 执行器工厂的可注入面(测试用)。 */
export interface CcxtExecutorOptions {
  readonly info: CcxtExchangeInfo;
  /** 规范市场身份(`spot` / `linear-usdt` / `inverse-usd` …)。 */
  readonly market: string;
  readonly mode: CcxtExecutorMode;
  readonly scope: ExecutorScope;
  readonly load?: CcxtLoader;
  /** 私有推送用的 CCXT Pro 加载器（缺省真实加载；测试注入替身）。 */
  readonly loadWatch?: CcxtLoader;
  /** provider 自己的凭据读写面；没有它时只能从调用方显式传入。 */
  readonly credentials?: ProviderCredentials;
}

/** 订单的参考价(与核心 `shared/trading` 同义)。 */
function orderPrice(intent: OrderIntent): number {
  return intent.type === 'limit' ? intent.limitPrice : intent.referencePrice;
}

/** 记录形状。 */
function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};
}

/** 数值字段;非有限数返回 undefined。 */
function numberOf(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key];
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/** 必填数值字段。 */
function requiredNumber(record: Record<string, unknown>, key: string): number {
  const value = numberOf(record, key);
  if (value === undefined) throw executionError('venue-error', `ccxt: 响应缺少 ${key}`);
  return value;
}

/** 字符串字段。 */
function stringOf(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === 'string' && value !== '' ? value : typeof value === 'number' ? String(value) : undefined;
}

/** 一张单的费用(折计价币;ccxt 只给单条 fee 时用它)。 */
function feeOf(record: Record<string, unknown>, row: CcxtMarket, price: number): number | undefined {
  const fee = recordOf(record['fee']);
  const cost = numberOf(fee, 'cost');
  const currency = stringOf(fee, 'currency');
  if (cost === undefined || currency === undefined) return undefined;
  if (currency === row.quote) return cost;
  return currency === row.base && price > 0 ? cost * price : undefined;
}

/** ccxt 状态 → 核心状态。 */
function statusOf(status: unknown, filled: number, amount: number): OrderStatusView['status'] {
  if (status === 'closed' || status === 'filled') return 'filled';
  if (status === 'canceled' || status === 'cancelled') return 'canceled';
  if (status === 'expired') return 'expired';
  if (status === 'rejected') return 'rejected';
  if (status === 'open' || status === 'new') return filled > 0 || (amount > 0 && filled >= amount) ? 'partial' : 'open';
  return 'unknown';
}

/** 认证类失败。 */
function isAuthError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /api.?key|signature|unauthori[sz]ed|authentication|permission|invalid key|401|403/i.test(message);
}

const LIMIT_LIKE = new Set(['limit', 'stop-limit', 'take-profit-limit']);

/** 按步长向下取整（15 位有效数字消掉二进制浮点噪声）。 */
function roundDownStep(value: number, step: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(step) || step <= 0) return value;
  const steps = Math.floor(Number((value / step).toPrecision(15)));
  return Number((steps * step).toPrecision(15));
}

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

/**
 * 造一个执行器。
 * @param options - 能力、市场、作用域与加载器。
 * @returns `TradingExecutor`。
 */
export function createCcxtExecutor(options: CcxtExecutorOptions): TradingExecutor {
  const { info, market, mode, scope } = options;
  const derivative = isDerivativeMarketType(market);
  const load = options.load ?? loadCcxtExchange;
  const now = scope.now;
  /** 每个账户一个客户端，换连接或轮换任一凭据都重建:markets 与 ccxt 限速器复用才有意义。 */
  const clients = new Map<string, {
    connectionId?: string;
    credentials: Record<string, string>;
    pending: Promise<CcxtExchangeLike>;
  }>();

  /** 执行器自己读凭据：核心不再把密钥传来传去。 */
  async function credentialsChecked(account: TradingAccount): Promise<Record<string, string>> {
    if (account.mode !== mode || !ccxtExecutorModes(info).includes(mode)
      || (account.executorId !== undefined && account.executorId !== executorIdFor(info.id, market, mode))) {
      throw executionError('unauthorized', 'ccxt-account-mismatch');
    }
    const target: CredentialTarget = {
      id: account.id,
      mode,
      ...(account.connectionId === undefined ? {} : { connectionId: account.connectionId }),
    };
    if (!info.requiredCredentials.length) throw executionError('unauthorized', 'ccxt-credentials-missing');
    const credentials = credentialConfig(info, await options.credentials?.read(target).catch(() => undefined) ?? {});
    for (const key of info.requiredCredentials) {
      if ((credentials[key] ?? '') === '') throw executionError('unauthorized', 'ccxt-credentials-missing');
    }
    return credentials;
  }

  function exchangeOf(account: TradingAccount, credentials: Record<string, string>): Promise<CcxtExchangeLike> {
    const cached = clients.get(account.id);
    if (cached !== undefined && cached.connectionId === account.connectionId
      && info.requiredCredentials.every((key) => cached.credentials[key] === credentials[key])) {
      return cached.pending;
    }
    const pending = (async () => {
      /*
       * 晚绑定:客户端按账户复用,出站面**每次请求现解析**。
       *
       * `scope.egress` 每次都按当前设置(含代理)造一个新的出站面 —— 把某一次的
       * 结果钉进长命客户端,等于让旧代理一直生效;账户 id 跨工作区重名时还会把
       * A 工作区的出口带给 B。
       */
      const lateEgress: EgressFetch = async (url, init) =>
        (await scope.egress(account.connectionId))(url, init);
      const exchange = await load(info.id, ccxtFetchOf(lateEgress), {
        ...credentials,
        ...(mode === 'testnet' ? { sandbox: true } : {}),
      });
      if (mode === 'testnet') await enableSandbox(exchange);
      return exchange;
    })().catch(() => {
      if (clients.get(account.id)?.pending === pending) clients.delete(account.id);
      throw executionError('venue-error', mode === 'testnet' ? 'ccxt-sandbox-unavailable' : 'ccxt-load-failed');
    });
    clients.set(account.id, { connectionId: account.connectionId, credentials, pending });
    return pending;
  }

  const settleCurrency = derivative ? market.split('-')[1]?.toUpperCase() : undefined;
  const entryTypes = [
    'limit', 'market',
    ...(info.has.createStopLimitOrder ? ['stop-limit'] as const : []),
    ...(info.has.createStopMarketOrder ? ['stop-market'] as const : []),
    ...(info.has.createTakeProfitOrder ? ['take-profit-limit', 'take-profit-market'] as const : []),
    ...(info.has.createTrailingPercentOrder ? ['trailing-stop'] as const : []),
  ] as const;

  async function marketSpecOf(account: TradingAccount, symbol: string) {
    const exchange = await exchangeOf(account, await credentialsChecked(account));
    const row = await marketOf(exchange, market, symbol);
    const instrument: PaperInstrument = {
      tickSize: mintickOf(row, exchange.precisionMode),
      stepSize: amountStepOf(row, exchange.precisionMode),
      minQty: row.limits?.amount?.min ?? undefined,
      minNotional: row.limits?.cost?.min ?? undefined,
      contractSize: row.contractSize,
    };
    return { instrument, quote: row.quote?.toUpperCase(), row };
  }

  function checkOrder(exchange: CcxtExchangeLike, row: CcxtMarket, qty: number, price: number, limit: boolean) {
    const cost = quoteAmount(market, row.contractSize, qty, price);
    const issue = limitIssue(row, qty, price, cost);
    if (issue) throw executionError('rejected', issue);
    const step = amountStepOf(row, exchange.precisionMode);
    const tick = mintickOf(row, exchange.precisionMode);
    if ((step && roundDownStep(qty, step) !== qty)
      || (limit && tick && roundDownStep(price, tick) !== price)
      || (exchange.amountToPrecision && Number(exchange.amountToPrecision(row.symbol, qty)) !== qty)
      || (limit && exchange.priceToPrecision && Number(exchange.priceToPrecision(row.symbol, price)) !== price)) {
      throw executionError('rejected', 'ccxt-precision-invalid');
    }
  }

  function fillCost(row: CcxtMarket, order: Record<string, unknown>, filled: number, average: number) {
    if (!derivative && numberOf(order, 'cost') !== undefined) return requiredNumber(order, 'cost');
    return quoteAmount(market, row.contractSize, filled, average);
  }

  const executor: TradingExecutor = {
    ...(options.credentials === undefined ? {} : { credentials: options.credentials }),
    id: executorIdFor(info.id, market, mode),
    // 行情身份与工厂同一个 venue：执行会话的账户/票据/盘口都按它找数据源。
    venue: venueIdOfExchange(info.id),
    // 一个工厂只服务一个 mode：live 与 testnet 是两个注册项，不是同一个执行器的两种用法。
    mode,
    modes: [mode],
    // 核心的 `market` 只有 spot/perp 两档；真实身份是自带的市场键。
    market: derivative ? 'perp' : 'spot',
    marketType: market,
    accountKind: derivative ? 'derivative' : 'cash',
    supportsLeverage: derivative,
    supportsShort: derivative,
    ...(settleCurrency === undefined ? {} : { settleCurrency }),
    settlementDays: 0,
    description: {
      zh: `${info.id} ${derivative ? '永续' : '现货'}（${mode === 'testnet' ? '沙箱' : '实盘'}）`,
      en: `${info.id} ${derivative ? 'perpetual' : 'spot'} (${mode === 'testnet' ? 'sandbox' : 'live'})`,
    },
    orderTypes: ['limit', 'market'],
    orderEntryTypes: entryTypes,
    timeInForces: ['GTC', 'IOC', 'FOK'],
    postOnly: info.has.createPostOnlyOrder,
    credentialFields: credentialFieldsOf(info, mode),

    async riskNotional(ticker, _side, qty, price, account) {
      const { row } = await marketSpecOf(account, ticker);
      return quoteAmount(market, row.contractSize, qty, price);
    },

    async orderForm(input) {
      const symbol = input.ticker.trim();
      if (symbol === '') throw executionError('not-covered', 'ccxt-symbol-invalid');
      const spec = await marketSpecOf(input.account, symbol);
      const currency = spec.quote ?? settleCurrency ?? symbol.split('/')[1]?.split(':')[0]?.toUpperCase() ?? 'USD';
      return ccxtOrderFormOf({
        marketType: market,
        currency,
        entryTypes,
        timeInForces: ['GTC', 'IOC', 'FOK'],
        postOnly: info.has.createPostOnlyOrder,
        reduceOnly: derivative,
        derivative,
        ...(spec.instrument === undefined ? {} : { instrument: spec.instrument }),
      });
    },

    /**
     * 只算不下：用与 `place` 一致的步长/最小规则算出规整后的量价与名义。
     * 交易所的规则来自 `marketSpecOf`（ccxt 市场的 precision / limits）。
     */
    async previewOrder(intent: OrderIntent, account: TradingAccount): Promise<OrderPreview> {
      const issues: string[] = [];
      const entryType = entryTypeOf(intent);
      if (!(entryTypes as readonly string[]).includes(entryType)) {
        issues.push(`ccxt: ${info.id} 不支持 ${entryType}`);
      }
      if (intent.postOnly === true && !info.has.createPostOnlyOrder) issues.push('post-only is not supported');
      if (intent.reduceOnly === true && !derivative) issues.push('reduce-only is not supported on spot');
      const price = orderPrice(intent);
      if (!Number.isFinite(intent.qty) || intent.qty <= 0) issues.push('qty-invalid');
      if (!Number.isFinite(price) || price <= 0) issues.push('price-invalid');
      const spec = await marketSpecOf(account, intent.instrument.ticker);
      const step = spec.instrument?.stepSize;
      const tick = spec.instrument?.tickSize;
      const qty = step !== undefined ? roundDownStep(intent.qty, step) : intent.qty;
      const roundedPrice = tick !== undefined ? roundDownStep(price, tick) : price;
      if (!(qty > 0)) issues.push('order-too-small');
      if (spec.instrument?.minQty !== undefined && qty < spec.instrument.minQty) issues.push('order-too-small');
      const notional = qty > 0 && roundedPrice > 0
        ? quoteAmount(market, spec.row.contractSize, qty, roundedPrice) : 0;
      const issue = limitIssue(spec.row, qty, roundedPrice, notional);
      if (issue && !issues.includes(issue)) issues.push(issue);
      return {
        qty,
        price: roundedPrice,
        notional,
        ...(spec.instrument?.minNotional === undefined ? {} : { minNotional: spec.instrument.minNotional }),
        ...(spec.instrument?.minQty === undefined ? {} : { minQty: spec.instrument.minQty }),
        ...(step === undefined ? {} : { stepSize: step }),
        ...(issues.length === 0 ? {} : { issues }),
      };
    },

    async place(intent: OrderIntent, account: TradingAccount): Promise<unknown> {
      const credentials = await credentialsChecked(account);
      const exchange = await exchangeOf(account, credentials);
      if (typeof exchange.createOrder !== 'function' || !info.has.createOrder) throw executionError('not-covered', `ccxt: ${info.id} 不支持 createOrder`);
      const entryType = entryTypeOf(intent);
      const supported = (this as unknown as { orderEntryTypes?: readonly string[] }).orderEntryTypes ?? ['limit', 'market'];
      if (!supported.includes(entryType)) throw executionError('not-covered', `ccxt: ${info.id} 不支持 ${entryType}`);
      if (intent.postOnly === true && !info.has.createPostOnlyOrder) throw executionError('not-covered', `ccxt: ${info.id} 不支持 post-only`);
      const symbol = intent.instrument.ticker;
      if (intent.accountId !== account.id || (intent.instrument.market && intent.instrument.market !== market)) {
        throw executionError('unauthorized', 'ccxt-account-mismatch');
      }
      if ((!derivative && intent.reduceOnly) || intent.notional !== undefined || intent.orderClass
        || intent.takeProfit || intent.stopLoss) throw executionError('not-covered', 'ccxt-unsupported-order');
      if (intent.stopPrice !== undefined && !(intent.stopPrice > 0 && Number.isFinite(intent.stopPrice))) {
        throw executionError('rejected', 'ccxt-invalid-trigger');
      }
      const row = await marketOf(exchange, market, symbol);
      const amount = intent.qty;
      const price = intent.type === 'limit' ? intent.limitPrice : undefined;
      checkOrder(exchange, row, amount, orderPrice(intent), price !== undefined);
      if (derivative && intent.leverage !== undefined) {
        if (!info.has.setLeverage || !exchange.setLeverage) throw executionError('not-covered', 'ccxt-leverage-unavailable');
        if (!(intent.leverage > 0 && Number.isFinite(intent.leverage))) throw executionError('rejected', 'ccxt-leverage-invalid');
        await exchange.setLeverage(intent.leverage, symbol).catch(() => { throw executionError('venue-error', 'ccxt-leverage-failed'); });
      }
      const params: Record<string, unknown> = { clientOrderId: intent.clientOrderId };
      if (intent.stopPrice !== undefined && intent.stopPrice > 0) {
        params[intent.stopKind === 'take-profit' ? 'takeProfitPrice' : 'stopLossPrice'] = intent.stopPrice;
      }
      if (intent.trailingStop !== undefined) {
        params['trailingPercent'] = intent.trailingStop.percent;
        if (intent.trailingStop.activationPrice !== undefined) params['trailingTriggerPrice'] = intent.trailingStop.activationPrice;
      }
      if (intent.timeInForce !== undefined) params['timeInForce'] = intent.timeInForce;
      if (intent.postOnly === true) params['postOnly'] = true;
      if (intent.reduceOnly === true) params['reduceOnly'] = true;

      const raw = await exchange.createOrder(symbol, LIMIT_LIKE.has(entryType) ? 'limit' : 'market', intent.side, amount, price, params)
        .catch(() => { throw executionError('unknown', 'ccxt-order-outcome-unknown'); });
      const order = recordOf(raw);
      const filled = numberOf(order, 'filled') ?? 0;
      const total = numberOf(order, 'amount') ?? amount;
      const average = numberOf(order, 'average') ?? numberOf(order, 'price') ?? orderPrice(intent);
      const cost = fillCost(row, order, filled, average);
      const feeNotional = feeOf(order, row, average);
      const venueOrderId = stringOf(order, 'id');
      const status = statusOf(order['status'], filled, total);
      if (status === 'unknown' || (status === 'filled' && filled <= 0)
        || (derivative && filled > 0 && numberOf(order, 'average') === undefined)) {
        throw executionError('unknown', 'ccxt-order-outcome-unknown');
      }
      const common = {
        clientOrderId: intent.clientOrderId,
        accountId: account.id,
        instrument: intent.instrument,
        side: intent.side,
      } as const;

      if ((LIMIT_LIKE.has(entryType) || entryType === 'trailing-stop' || entryType === 'stop-market' || entryType === 'take-profit-market')
        && filled < total && (status === 'open' || status === 'partial')) {
        const resting: RestingOrder = {
          resting: true,
          ...common,
          type: LIMIT_LIKE.has(entryType) ? 'limit' : 'market',
          entryType: entryType as RestingOrder['entryType'],
          qty: intent.qty,
          price: intent.type === 'limit' ? intent.limitPrice : (intent.stopPrice ?? intent.trailingStop?.activationPrice ?? intent.referencePrice),
          ...(intent.stopPrice === undefined ? {} : { triggerPrice: intent.stopPrice }),
          ...(intent.timeInForce === undefined ? {} : { timeInForce: intent.timeInForce }),
          ...(intent.postOnly === true ? { postOnly: true } : {}),
          ...(intent.trailingStop === undefined ? {} : { trailingStop: intent.trailingStop }),
          filledQty: filled,
          ...(filled > 0 ? { filledNotional: cost } : {}),
          ...(feeNotional === undefined ? {} : { feeNotional }),
          ...(venueOrderId === undefined ? {} : { venueOrderId }),
          createdAt: now(),
        };
        return resting;
      }

      if (filled <= 0) throw executionError('rejected', 'ccxt-order-not-filled');
      return {
        ...common,
        qty: filled,
        price: derivative ? average : cost / filled,
        notional: cost,
        ...(feeNotional === undefined ? {} : { feeNotional }),
        at: now(),
        ...(venueOrderId === undefined ? {} : { venueOrderId }),
      };
    },

    async orderStatus(account: TradingAccount, order: RestingOrder): Promise<OrderStatusView> {
      const credentials = await credentialsChecked(account);
      const exchange = await exchangeOf(account, credentials);
      if (typeof exchange.fetchOrder !== 'function') throw executionError('not-covered', `ccxt: ${info.id} 不支持 fetchOrder`);
      if (order.instrument === undefined) throw executionError('rejected', 'instrument-identity-missing');
      const symbol = order.instrument.ticker;
      if (order.accountId !== account.id) throw executionError('unauthorized', 'ccxt-account-mismatch');
      const row = await marketOf(exchange, market, symbol);
      const id = order.venueOrderId ?? order.clientOrderId;
      const raw = await exchange.fetchOrder(id, symbol, { clientOrderId: order.clientOrderId })
        .catch(() => { throw executionError('unknown', 'ccxt-order-query-failed'); });
      const record = recordOf(raw);
      const filled = numberOf(record, 'filled');
      if (filled === undefined || filled < (order.filledQty ?? 0)) throw executionError('unknown', 'ccxt-fill-unconfirmed');
      const average = numberOf(record, 'average') ?? numberOf(record, 'price') ?? order.price;
      const cost = fillCost(row, record, filled, average);
      const feeNotional = feeOf(record, row, average);
      const venueOrderId = stringOf(record, 'id');
      return {
        status: statusOf(record['status'], filled, order.qty),
        filledQty: filled,
        filledNotional: cost,
        ...(feeNotional === undefined ? {} : { feeNotional }),
        ...(venueOrderId === undefined ? {} : { venueOrderId }),
      };
    },

    async openOrders(account: TradingAccount): Promise<readonly unknown[]> {
      const credentials = await credentialsChecked(account);
      const exchange = await exchangeOf(account, credentials);
      if (typeof exchange.fetchOpenOrders !== 'function') throw executionError('not-covered', 'ccxt-open-orders-unsupported');
      const rows = await exchange.fetchOpenOrders();
      if (!Array.isArray(rows)) throw executionError('venue-error', 'ccxt-open-orders-invalid');
      return rows.filter((row) => {
        const symbol = stringOf(recordOf(row), 'symbol');
        const spec = symbol && exchange.markets?.[symbol];
        if (!spec) throw executionError('venue-error', 'ccxt-order-symbol-unavailable');
        return marketTypeOf(spec) === market;
      }).map((row) => {
        const order = recordOf(row);
        const id = stringOf(order, 'id');
        const symbol = stringOf(order, 'symbol');
        const type = stringOf(order, 'type');
        return {
          ...(id === undefined ? {} : { id, orderId: id, venueOrderId: id }),
          clientOrderId: stringOf(order, 'clientOrderId') ?? id ?? '',
          ...(symbol === undefined ? {} : {
            instrument: { venue: venueIdOfExchange(info.id), ticker: symbol, market },
          }),
          ...(type === 'limit' || type === 'market' ? { type } : {}),
          ...(stringOf(order, 'side') === undefined ? {} : { side: stringOf(order, 'side') }),
          ...(numberOf(order, 'amount') === undefined ? {} : { qty: numberOf(order, 'amount') }),
          ...(numberOf(order, 'price') === undefined ? {} : { price: numberOf(order, 'price') }),
          filledQty: numberOf(order, 'filled') ?? 0,
          ...(stringOf(order, 'status') === undefined ? {} : { status: stringOf(order, 'status') }),
        };
      });
    },

    async cancel(account: TradingAccount, clientOrderId: string): Promise<boolean> {
      const credentials = await credentialsChecked(account);
      const exchange = await exchangeOf(account, credentials);
      if (typeof exchange.fetchOpenOrders !== 'function' || typeof exchange.cancelOrder !== 'function') return false;
      const rows = await exchange.fetchOpenOrders();
      const open = rows.map(recordOf);
      const matches = open.filter((row) =>
        (stringOf(row, 'clientOrderId') ?? stringOf(row, 'id')) === clientOrderId);
      if (matches.length !== 1) return false;
      const target = matches[0];
      if (target === undefined) return false;
      const id = stringOf(target, 'id') ?? clientOrderId;
      const symbol = stringOf(target, 'symbol');
      if (!symbol) return false;
      await marketOf(exchange, market, symbol);
      const answer = recordOf(await exchange.cancelOrder(id, symbol));
      const status = answer['status'];
      if (status === 'canceled' || status === 'cancelled') return true;
      if (!exchange.fetchOrder) return false;
      const confirmed = recordOf(await exchange.fetchOrder(id, symbol));
      return confirmed['status'] === 'canceled' || confirmed['status'] === 'cancelled';
    },

    /**
     * 原生改单：CCXT 的 unified `editOrder`。
     *
     * 各交易所对改单的支持不同（`has.editOrder` / 有没有该方法）；没有就 not-covered。
     * `qty` 是改单后的总数量；postOnly 与触发价不在 editOrder 的统一面里，明确拒绝。
     */
    async modify(
      account: TradingAccount,
      order: RestingOrder,
      change: OrderModification,
    ): Promise<OrderStatusView> {
      if (change.postOnly === true) throw executionError('not-covered', 'ccxt-modify-post-only-unsupported');
      if (change.triggerPrice !== undefined) throw executionError('not-covered', 'ccxt-modify-trigger-unsupported');
      const credentials = await credentialsChecked(account);
      const exchange = await exchangeOf(account, credentials);
      if (typeof exchange.editOrder !== 'function') {
        throw executionError('not-covered', `ccxt: ${info.id} 不支持 editOrder`);
      }
      if (exchange.has !== undefined && exchange.has['editOrder'] === false) {
        throw executionError('not-covered', `ccxt: ${info.id} 不支持 editOrder`);
      }
      if (order.instrument === undefined) throw executionError('rejected', 'instrument-identity-missing');
      const symbol = order.instrument.ticker;
      let venueOrderId = order.venueOrderId;
      if (venueOrderId === undefined) {
        if (typeof exchange.fetchOpenOrders !== 'function') {
          throw executionError('rejected', 'ccxt-modify-order-not-found');
        }
        const rows = (await exchange.fetchOpenOrders(symbol)).map(recordOf);
        const target = rows.find((row) =>
          stringOf(row, 'symbol') === symbol && stringOf(row, 'clientOrderId') === order.clientOrderId);
        venueOrderId = target === undefined ? undefined : stringOf(target, 'id');
      }
      if (venueOrderId === undefined) throw executionError('rejected', 'ccxt-modify-order-not-found');
      const amount = change.qty ?? order.qty;
      const price = change.price ?? order.price;
      if (!(amount > 0)) throw executionError('rejected', 'ccxt-modify-qty-invalid');
      if (!(price > 0)) throw executionError('rejected', 'ccxt-modify-price-invalid');
      if (amount + 1e-9 < (order.filledQty ?? 0)) {
        throw executionError('rejected', 'ccxt-modify-qty-below-filled');
      }
      if (order.accountId !== account.id) throw executionError('unauthorized', 'ccxt-account-mismatch');
      const row = await marketOf(exchange, market, symbol);
      const type = order.type === 'market' ? 'market' : 'limit';
      checkOrder(exchange, row, amount, price, type === 'limit');
      const params: Record<string, unknown> = {};
      if (change.timeInForce !== undefined) params['timeInForce'] = change.timeInForce;
      const raw = await exchange.editOrder(
        venueOrderId, symbol, type, order.side, amount,
        type === 'market' ? undefined : price,
        Object.keys(params).length === 0 ? undefined : params,
      ).catch(() => { throw executionError('unknown', 'ccxt-edit-outcome-unknown'); });
      const record = recordOf(raw);
      const filled = numberOf(record, 'filled') ?? order.filledQty ?? 0;
      const average = numberOf(record, 'average') ?? numberOf(record, 'price') ?? price;
      const cost = fillCost(row, record, filled, average);
      const feeNotional = feeOf(record, row, average);
      const newId = stringOf(record, 'id') ?? venueOrderId;
      return {
        status: statusOf(record['status'], filled, amount),
        filledQty: filled,
        filledNotional: cost,
        ...(feeNotional === undefined ? {} : { feeNotional }),
        venueOrderId: newId,
      };
    },

    /**
     * 私有账户推送：CCXT Pro 的 `watchOrders` / `watchBalance`。
     *
     * 推送只用来触发一次拉取（`kind` 为主）；断线后按指数退避重连。交易客户端是
     * REST 的 `load`，推送另起一个 Pro 客户端，两者不共享连接。
     */
    watch(account, onEvent) {
      let stopped = false;
      let client: CcxtExchangeLike | undefined;
      const sleep = (ms: number): Promise<void> => new Promise((resolve) => {
        const timer = setTimeout(resolve, ms);
        (timer as { unref?: () => void }).unref?.();
      });
      void (async () => {
        try {
          const credentials = await credentialsChecked(account);
          if (stopped) return;
          const lateEgress: EgressFetch = async (url, init) =>
            (await scope.egress(account.connectionId))(url, init);
          const loadWatch = options.loadWatch ?? loadCcxtProExchange;
          const loaded = await loadWatch(info.id, ccxtFetchOf(lateEgress), {
            ...credentials,
            ...(mode === 'testnet' ? { sandbox: true } : {}),
          });
          if (mode === 'testnet') await enableSandbox(loaded);
          if (stopped) { await loaded.close?.(); return; }
          client = loaded;
          const pump = async (watch: () => Promise<unknown>, kind: 'order' | 'account'): Promise<void> => {
            let backoffMs = 1_000;
            while (!stopped) {
              try {
                await watch();
                backoffMs = 1_000;
                if (stopped) break;
                onEvent({ kind, at: now() });
              } catch {
                if (stopped) break;
                await sleep(backoffMs);
                backoffMs = Math.min(backoffMs * 2, 30_000);
              }
            }
          };
          const loops: Promise<void>[] = [];
          if (loaded.has?.['watchOrders'] !== false && typeof loaded.watchOrders === 'function') {
            loops.push(pump(() => loaded.watchOrders!(), 'order'));
          }
          if (loaded.has?.['watchBalance'] !== false && typeof loaded.watchBalance === 'function') {
            loops.push(pump(() => loaded.watchBalance!(), 'account'));
          }
          await Promise.all(loops);
        } catch {
          // 没有 Pro 实现或凭据不可用时不阻断其它能力；下一次 attach 再试。
        }
      })();
      return () => {
        stopped = true;
        const done = client?.close?.();
        if (done instanceof Promise) void done.catch(() => undefined);
        client = undefined;
      };
    },

    async snapshot(account: TradingAccount): Promise<{
      readonly cash: number;
      readonly positions: readonly HoldingView[];
      readonly equity?: number;
    }> {
      const credentials = await credentialsChecked(account);
      const exchange = await exchangeOf(account, credentials);
      if (typeof exchange.fetchBalance !== 'function') throw executionError('not-covered', `ccxt: ${info.id} 不支持 fetchBalance`);
      const balance = recordOf(await exchange.fetchBalance({ type: derivative ? 'swap' : 'spot' })
        .catch(() => { throw executionError('venue-error', 'ccxt-balance-unavailable'); }));
      const total = recordOf(balance['total']);
      const free = recordOf(balance['free']);
      const used = recordOf(balance['used']);
      const currency = settleCurrency ?? [...STABLES].find((asset) => numberOf(total, asset) !== undefined);
      if (!currency) throw executionError('venue-error', 'ccxt-cash-currency-unavailable');
      const cash = requiredNumber(total, currency);
      const availableCash = numberOf(free, currency);
      const frozenCash = numberOf(used, currency);
      const cashSplit = {
        ...(availableCash === undefined ? {} : { availableCash }),
        ...(frozenCash === undefined ? {} : { frozenCash }),
      };

      if (derivative) {
        const positions: HoldingView[] = [];
        if (!exchange.fetchPositions) throw executionError('not-covered', 'ccxt-positions-unavailable');
        const rows = await exchange.fetchPositions().catch(() => { throw executionError('venue-error', 'ccxt-positions-unavailable'); });
        for (const row of rows) {
          const position = recordOf(row);
          const contracts = requiredNumber(position, 'contracts');
          if (contracts === 0) continue;
          const symbol = stringOf(position, 'symbol') ?? '';
          const spec = exchange.markets?.[symbol];
          if (!spec) throw executionError('venue-error', 'ccxt-position-market-unavailable');
          if (marketTypeOf(spec) !== market) continue;
          const markPrice = requiredNumber(position, 'markPrice');
          const side = stringOf(position, 'side');
          if (markPrice <= 0 || (side !== 'long' && side !== 'short')) throw executionError('venue-error', 'ccxt-position-invalid');
          const qty = Math.abs(contracts) * (side === 'short' ? -1 : 1);
          const notional = quoteAmount(market, numberOf(position, 'contractSize') ?? spec.contractSize, Math.abs(qty), markPrice);
          positions.push({
            instrument: { venue: venueIdOfExchange(info.id), ticker: symbol, market },
            qty,
            avgPrice: requiredNumber(position, 'entryPrice'),
            markPrice,
            notional,
            ...(numberOf(position, 'liquidationPrice') === undefined
              ? {}
              : { liquidationPrice: numberOf(position, 'liquidationPrice') }),
            ...(numberOf(position, 'leverage') === undefined
              ? {}
              : { leverage: numberOf(position, 'leverage') }),
            ...(stringOf(position, 'marginMode') === 'cross' || stringOf(position, 'marginMode') === 'isolated'
              ? { marginMode: stringOf(position, 'marginMode') as 'cross' | 'isolated' }
              : {}),
          });
        }
        return { cash, positions, ...cashSplit };
      }

      const positions: HoldingView[] = [];
      for (const asset of Object.keys(total)) {
        if (asset === currency) continue;
        const qty = requiredNumber(total, asset);
        if (qty === 0) continue;
        const symbol = `${asset}/${currency}`;
        const ticker = recordOf(await exchange.fetchTicker?.(symbol));
        const markPrice = numberOf(ticker, 'last') ?? numberOf(ticker, 'close');
        if (!markPrice || markPrice <= 0) throw executionError('venue-error', 'ccxt-conversion-unavailable');
        positions.push({
          instrument: { venue: venueIdOfExchange(info.id), ticker: symbol, market: 'spot' },
          ...(numberOf(free, asset) === undefined ? {} : { sellableQty: numberOf(free, asset) }),
          ...(numberOf(used, asset) === undefined ? {} : { frozenQty: numberOf(used, asset) }),
          qty,
          avgPrice: markPrice,
          markPrice,
          notional: qty * markPrice,
        });
      }
      return { cash, positions, ...cashSplit };
    },

    async reconcile(account: TradingAccount): Promise<{ ok: boolean; message?: string }> {
      try {
        const credentials = await credentialsChecked(account);
        const exchange = await exchangeOf(account, credentials);
        if (typeof exchange.fetchBalance !== 'function') return { ok: false, message: 'ccxt 不支持 fetchBalance' };
        await exchange.fetchBalance();
        if (typeof exchange.fetchOpenOrders === 'function') await exchange.fetchOpenOrders();
        return { ok: true };
      } catch (error) {
        return { ok: false, message: isAuthError(error) ? 'ccxt-unauthorized' : 'ccxt-unreachable' };
      }
    },

    async probe(account: TradingAccount): Promise<{ state: AccountState; message?: string }> {
      try {
        const credentials = await credentialsChecked(account);
        const exchange = await exchangeOf(account, credentials);
        if (typeof exchange.fetchBalance !== 'function') {
          return { state: 'unauthorized', message: 'ccxt 不支持 fetchBalance' };
        }
        await exchange.fetchBalance();
        return { state: 'connected' };
      } catch (error) {
        return {
          state: isAuthError(error) ? 'unauthorized' : 'unreachable',
          message: isAuthError(error) ? 'ccxt-unauthorized' : 'ccxt-unreachable',
        };
      }
    },
  };

  return executor;
}

/**
 * 一个交易所在执行器注册表里真正该出现的市场身份。
 *
 * 只读发现阶段得到的 {@link CcxtExchangeInfo.marketTypes}，再按
 * `canonicalMarketKeyOf` 折成规范键：settle 未知、future / option 都不产出身份
 * （它们的 expiry / strike 或结算币不在静态元数据里，见 `shared/manifest` 的模块
 * 注释）。`/executors` 是「可交易」的承诺，不应该列出用户选完才在下单时失败的市场。
 *
 * @param info - 发现阶段读到的静态能力。
 * @returns 需要注册执行器工厂的市场身份（可能为空）。
 */
export function ccxtExecutorMarkets(info: CcxtExchangeInfo): readonly string[] {
  return info.marketTypes.flatMap((marketType) => canonicalMarketKeyOf(marketType) ?? []);
}

/**
 * 造一个「交易所 × 市场身份 × 模式」的执行器工厂。
 *
 * 工厂本身不判断市场/模式是否受支持：注册方必须先按
 * {@link ccxtExecutorMarkets} 与 {@link ccxtExecutorModes} 过滤，否则会造出一条
 * 永远下不了单、或者宣称支持 testnet 却没有沙箱的 id。
 *
 * @param info - 交易所能力。
 * @param market - 规范市场身份（`spot` / `linear-usdt` …）。
 * @param mode - live 或 testnet；一个工厂只服务其中一个。
 * @param options - 加载器（测试注入）。
 * @returns `ExecutorFactory`。
 */
export function createCcxtExecutorFactory(
  info: CcxtExchangeInfo,
  market: string,
  mode: CcxtExecutorMode,
  options: { readonly load?: CcxtLoader; readonly loadWatch?: CcxtLoader; readonly credentials?: ProviderCredentials } = {},
): ExecutorFactory {
  return {
    // 执行器身份与行情身份是同一个 venue id(ccxt 命名空间),否则账户卡与图表对不上。
    id: executorIdFor(info.id, market, mode),
    venue: venueIdOfExchange(info.id),
    create(scope: ExecutorScope): TradingExecutor {
      return createCcxtExecutor({
        info,
        market,
        mode,
        scope,
        ...(options.load === undefined ? {} : { load: options.load }),
        ...(options.loadWatch === undefined ? {} : { loadWatch: options.loadWatch }),
        ...(options.credentials === undefined ? {} : { credentials: options.credentials }),
      });
    },
  };
}
