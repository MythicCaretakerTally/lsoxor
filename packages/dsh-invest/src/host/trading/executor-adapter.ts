import {
  createExecutorWorker,
  normalizeOrderForm,
  type ActionCall, type ActionDescriptor, type ExecutorAccount, type ExecutorAccountEvent,
  type ExecutorMode, type ExecutorReceipt, type Executor, type PendingExecutorEvent,
  type OrderForm, type OrderFormPreview, type OrderFormPreviewRequest,
  type RecoveryOrder,
} from 'dsh-invest-executor';
import type { RestoredInboxItem } from 'dsh-invest-executor';
import { ORDER_ENTRY_TYPES, TIME_IN_FORCES } from '../../shared/trading/index.ts';
import type { OrderClass, OrderInstrumentRef, OrderIntent, OrderStatusView, RestingOrder, TimeInForce, TradingAccount } from '../../shared/trading/index.ts';
import type { TradingExecutor } from './executors.ts';

/**
 * 执行器适配层：把交易执行器折成会话日志事件。
 *
 * 与交易执行器原始面的两处差别：
 *
 * - `order/submitted` 在日志目录里不存在，落到 `order/ack`（没有「已提交」这一档）。
 * - 账户与持仓快照合成一条 `book/snapshot{source:'venue'}`；里面的 positions/balances
 *   是**不透明 JSON**（投影只做转发），沿用原两张载荷的字段名，读侧不必再造一套形状。
 *
 * 执行器自己的账本仍然落 `plugin:executor-state`（`ignorable` 是 日志的信封要求）：
 * paper 的现金/持仓/资金费游标归执行器，重启恢复靠这条记录，不属于可丢的观测。
 */
export interface AdaptTradingExecutorInput {
  readonly executorId: string;
  readonly executorSessionId: string;
  readonly pluginId: string;
  readonly kind: string;
  readonly mode: ExecutorMode;
  readonly account: ExecutorAccount;
  readonly tradingAccount: TradingAccount;
  readonly trading: TradingExecutor;
  readonly append?: (event: PendingExecutorEvent) => Promise<void>;
  readonly restore?: readonly RestoredInboxItem[];
  /** 执行器的规范市场键；动作里只给裸 ticker 时用它补市场轴。 */
  readonly marketType?: string;
  readonly now?: () => number;
  readonly onClose?: () => void;
}

const SECRET = /(token|api[_-]?key|secret|password|authorization|cookie)\s*[:=]\s*\S+/gi;

/**
 * 下单参数里的结构化标的。
 *
 * `instrument` 只接受 `{ venue, ticker, market? }`：身份由调用方一路带下来，
 * 不从字符串里拆。`market` 缺省时补这个执行器自己的市场。
 */
export function orderInstrumentRefOf(value: unknown, marketType?: string): OrderInstrumentRef | undefined {
  const row = typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
  if (row === undefined) return undefined;
  const venue = typeof row['venue'] === 'string' ? row['venue'].trim().toLowerCase() : '';
  const ticker = typeof row['ticker'] === 'string' ? row['ticker'].trim() : '';
  const market = typeof row['market'] === 'string' ? row['market'].trim() : '';
  if (venue === '' || ticker === '') return undefined;
  const resolved = market !== '' ? market : (marketType?.trim() ?? '');
  return { venue, ticker, ...(resolved === '' ? {} : { market: resolved }) };
}

const CONTROL = /[\u0000-\u001f\u007f]+/g;
/** 与 session-format 的 `text` 上限一致：payload 里的短文本超过就会被 guard 拒。 */
const TEXT_MAX = 200;

export function redactMessage(message: string): string {
  return message.replace(SECRET, '$1=[redacted]');
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function positive(value: unknown): number | undefined {
  if (typeof value === 'string' && !/^\d+(\.\d+)?$/.test(value)) return undefined;
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function nonNegative(value: unknown): number | undefined {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

function textField(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** book 载荷是 lossless JSON：NaN/Infinity 会让整条 append 被 guard 拒，先折掉。 */
function finiteOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * payload 里的短文本必须无控制字符、非空、≤200。订单号/标的是外部输入，先折叠再截断，
 * 否则一条带着换行的单号会让整条 append 被 guard 拒 —— 那时订单可能已经发到交易所了。
 */
/** 与 adapter 共用的 book 归一；reconcile 也用它，避免两个位置各写一套形状。 */
export function bookSnapshotOf(
  snapshot: {
    readonly cash: number;
    readonly positions: readonly {
      readonly instrument?: OrderInstrumentRef;
      readonly qty?: unknown;
      readonly avgPrice?: unknown;
      readonly markPrice?: unknown;
      readonly notional?: unknown;
      readonly liquidationPrice?: unknown;
      readonly leverage?: unknown;
      readonly marginMode?: unknown;
      readonly sellableQty?: unknown;
      readonly todayQty?: unknown;
      readonly frozenQty?: unknown;
    }[];
    readonly equity?: number;
    readonly availableCash?: number;
    readonly buyingPower?: number;
    readonly frozenCash?: number;
    readonly margin?: number;
    readonly maintenanceMargin?: number;
    readonly unrealizedPnl?: number;
    readonly realizedPnl?: number;
    readonly dayPnl?: number;
    readonly riskRatio?: number;
  },
  settleCurrency?: string,
): {
  readonly positions: ReadonlyArray<{
    instrument: OrderInstrumentRef;
    qty: number;
    avg: number;
    mark?: number;
    notional?: number;
    liquidationPrice?: number;
    leverage?: number;
    marginMode?: 'cross' | 'isolated';
  }>;
  readonly balances: {
    currency?: string;
    cash?: number;
    equity?: number;
    availableCash?: number;
    buyingPower?: number;
    frozenCash?: number;
    margin?: number;
    maintenanceMargin?: number;
    unrealizedPnl?: number;
    realizedPnl?: number;
    dayPnl?: number;
    riskRatio?: number;
    };
} {
  const positions: Array<{
    instrument: OrderInstrumentRef;
    qty: number;
    avg: number;
    mark?: number;
    notional?: number;
    liquidationPrice?: number;
    leverage?: number;
    marginMode?: 'cross' | 'isolated';
  }> = [];
  for (const position of Array.isArray(snapshot.positions) ? snapshot.positions : []) {
    const instrument = position.instrument;
    const qty = finiteOf(position.qty);
    const avg = finiteOf(position.avgPrice);
    if (instrument === undefined || qty === undefined || avg === undefined) continue;
    /*
     * 平仓前的「敞口/浮盈」只能从这一帧算。丢掉 mark 就等于把账户行的
     * Exposure/Unrealized PnL 永久留成空字符串。
     */
    const mark = finiteOf(position.markPrice);
    const notional = finiteOf(position.notional) ?? (mark === undefined || instrument.market?.startsWith('inverse-') ? undefined : qty * mark);
    const liquidationPrice = finiteOf(position.liquidationPrice);
    const leverage = finiteOf(position.leverage);
    const sellable = finiteOf(position.sellableQty);
    const today = finiteOf(position.todayQty);
    const frozen = finiteOf(position.frozenQty);
    const marginMode = position.marginMode === 'isolated'
      ? 'isolated' as const
      : position.marginMode === 'cross' ? 'cross' as const : undefined;
    positions.push({
      instrument, qty, avg,
      ...(mark === undefined ? {} : { mark }),
      ...(notional === undefined ? {} : { notional }),
      // 交易所已经给出了这三项，投影层是不透明 JSON；这里丢掉就等于永远补不回来。
      ...(liquidationPrice === undefined || liquidationPrice <= 0 ? {} : { liquidationPrice }),
      ...(leverage === undefined || leverage <= 0 ? {} : { leverage }),
      ...(marginMode === undefined ? {} : { marginMode }),
      ...(sellable === undefined ? {} : { sellable: Math.max(0, sellable) }),
      ...(today === undefined ? {} : { today: Math.max(0, today) }),
      ...(frozen === undefined ? {} : { frozen: Math.max(0, frozen) }),
    });
  }
  const cash = finiteOf(snapshot.cash);
  const equity = finiteOf(snapshot.equity) ?? cash;
  const availableCash = finiteOf(snapshot.availableCash);
  const buyingPower = finiteOf(snapshot.buyingPower);
  const frozenCash = finiteOf(snapshot.frozenCash);
  const margin = finiteOf(snapshot.margin);
  const maintenanceMargin = finiteOf(snapshot.maintenanceMargin);
  const unrealizedPnl = finiteOf(snapshot.unrealizedPnl);
  const realizedPnl = finiteOf(snapshot.realizedPnl);
  const dayPnl = finiteOf(snapshot.dayPnl);
  const riskRatio = finiteOf(snapshot.riskRatio);
  return {
    positions,
    balances: {
      ...(settleCurrency === undefined ? {} : { currency: settleCurrency }),
      ...(cash === undefined ? {} : { cash }),
      ...(equity === undefined ? {} : { equity }),
      ...(availableCash === undefined ? {} : { availableCash }),
      ...(buyingPower === undefined ? {} : { buyingPower }),
      ...(frozenCash === undefined ? {} : { frozenCash }),
      ...(margin === undefined ? {} : { margin }),
      ...(maintenanceMargin === undefined ? {} : { maintenanceMargin }),
      ...(unrealizedPnl === undefined ? {} : { unrealizedPnl }),
      ...(realizedPnl === undefined ? {} : { realizedPnl }),
      ...(dayPnl === undefined ? {} : { dayPnl }),
      ...(riskRatio === undefined ? {} : { riskRatio }),
    },
  };
}

/** 事件里的结构化身份。 */
function refOf(value: unknown): OrderInstrumentRef | undefined {
  const row = typeof value === 'object' && value !== null ? value as Record<string, unknown> : undefined;
  const ticker = row === undefined ? undefined : payloadText(row['ticker']);
  if (row === undefined || ticker === undefined) return undefined;
  const venue = payloadText(row['venue']) ?? '';
  const market = payloadText(row['market']);
  return { venue, ticker, ...(market === undefined ? {} : { market }) };
}

function payloadText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim();
  if (text === '') return undefined;
  return text.length <= TEXT_MAX ? text : text.slice(0, TEXT_MAX).trimEnd();
}

function badArgs(message: string, actionId: string): ExecutorReceipt {
  return { requestId: actionId, status: 'rejected', data: { code: 'bad-args', message } };
}

/**
 * 交易所执行器的原始返回形状（paper/live 共用）：
 * - 成交：`{clientOrderId, qty, price, at, venueOrderId?, feeNotional?}`
 * - 挂单：`{resting:true, qty, price, filledQty?, filledNotional?, venueOrderId?}`
 * 这里只做形状探测，不解释业务；探测失败就退回 intent 的 qty/price。
 */
function fillOf(result: unknown): { qty: number; price: number; fee?: number; orderId?: string; fillId?: string } | undefined {
  const row = record(result);
  if (row === undefined) return undefined;
  const nested = record(row['fill']) ?? row;
  const qty = positive(nested['qty']) ?? positive(row['filledQty']);
  const notional = positive(nested['notional']) ?? positive(row['filledNotional']);
  const price = positive(nested['price']) ?? (qty === undefined || notional === undefined ? undefined : notional / qty);
  if (qty === undefined || price === undefined) return undefined;
  const fee = nonNegative(nested['feeNotional']) ?? nonNegative(nested['fee']);
  const orderId = textField(nested['venueOrderId']) ?? textField(row['venueOrderId']);
  const fillId = textField(nested['fillId']) ?? textField(row['fillId']);
  return {
    qty,
    price,
    ...(fee === undefined ? {} : { fee }),
    ...(orderId === undefined ? {} : { orderId }),
    ...(fillId === undefined ? {} : { fillId }),
  };
}

type OrderStatus = 'intent' | 'ack' | 'partial' | 'filled' | 'canceled' | 'rejected' | 'unknown';

export function adaptTradingExecutor(input: AdaptTradingExecutorInput): Executor {
  if (input.mode !== 'paper' && input.mode !== 'live' && input.mode !== 'testnet') throw new Error('unsupported-mode');
  const now = input.now ?? (() => Date.now());
  const mode = input.account.mode;
  if (mode !== input.tradingAccount.mode || input.account.accountId !== input.tradingAccount.id
    || (mode !== 'paper' && (input.mode !== mode || !input.trading.modes.includes(mode)
      || input.tradingAccount.executorId !== input.executorId || input.trading.id !== input.executorId))) {
    throw new Error('executor-account-mismatch');
  }
  /* 账户级设置改完后，下一笔单/快照必须看到新事实；这里持一份可更新的账户，不原地改存储。 */
  let tradingAccount: TradingAccount = input.tradingAccount;
  // 股票与 ETF 的 qty 是股数，lotSize 只约束最小申报量，不改变下单单位。
  const shares = input.trading.marketType === 'stock' || input.trading.marketType === 'etf';
  const capabilities = {
    ...(input.trading.orderTypes === undefined ? {} : { orderTypes: input.trading.orderTypes }),
    ...(input.trading.settleCurrency === undefined ? {} : { priceUnit: input.trading.settleCurrency }),
    ...(input.trading.lotSize === undefined
      ? {}
      : { quantityUnit: (!shares && input.trading.lotSize > 1 ? 'lot' : 'share') as 'lot' | 'share' }),
    ...(input.trading.supportsTpSl === undefined ? {} : { supportsTpSl: input.trading.supportsTpSl }),
  };
  const actions: readonly ActionDescriptor[] = Object.freeze([
    {
      name: 'order.place', owner: 'executor', riskClass: 'write', capabilities,
      inputSchema: {
        type: 'object',
        required: ['instrument', 'side', 'type'],
        properties: {
          instrument: {
            type: 'object',
            description: '结构化标的；`market` 缺省时按这个执行器的市场补。',
            required: ['venue', 'ticker'],
            properties: {
              venue: { type: 'string', description: '行情 venue id，例如 `binance`。' },
              ticker: { type: 'string', description: '交易面 ticker，例如 `NVDAUSDT`。' },
              market: { type: 'string', description: '规范市场键，例如 `linear-usdt`。' },
            },
          },
          side: { type: 'string', enum: ['buy', 'sell'] },
          type: {
            type: 'string',
            enum: ['limit', 'market', 'stop-limit', 'stop-market', 'take-profit-limit', 'take-profit-market', 'trailing-stop', 'notional', 'bracket', 'oco', 'oto'],
          },
          qty: { type: ['string', 'number'] },
          notional: { type: ['string', 'number'], description: '以计价币金额下单（支持 notional 的执行器）；与 qty 二选一。' },
          takeProfitPrice: { type: ['string', 'number'], description: '止盈限价（bracket / oto / oco）。' },
          stopLossPrice: { type: ['string', 'number'], description: '止损触发价（bracket / oto / oco）；oco 时价格即止盈限价。' },
          stopLossLimitPrice: { type: ['string', 'number'], description: '止损限价（可选；缺省为止损市价）。' },
          price: { type: ['string', 'number'], description: '限价；条件单的触发价另用 stopPrice。' },
          referencePrice: { type: ['string', 'number'], description: '市价单的参考价。' },
          stopPrice: { type: ['string', 'number'] },
          reduceOnly: { type: 'boolean' },
          timeInForce: { type: 'string', enum: ['GTC', 'IOC', 'FOK'] },
          postOnly: { type: 'boolean' },
          session: { type: 'string', description: '交易时段；取值由 OrderForm 的 session 字段声明。' },
          leverage: { type: 'number' },
          clientOrderId: { type: 'string' },
          basis: { type: 'string' },
        },
      },
      examples: [{
        instrument: { venue: 'binance', ticker: 'NVDAUSDT', market: 'linear-usdt' },
        side: 'buy',
        type: 'limit',
        qty: '0.5',
        price: '130',
      }, {
        instrument: { venue: 'binance', ticker: 'NVDAUSDT', market: 'linear-usdt' },
        side: 'sell',
        type: 'stop-market',
        qty: '0.5',
        stopPrice: '133.9',
        referencePrice: '137.3',
        reduceOnly: true,
      }, {
        instrument: { venue: 'alpaca', ticker: 'AAPL', market: 'stock' },
        side: 'buy',
        type: 'notional',
        notional: '500.75',
        referencePrice: '189',
      }],
      returns: {
        type: 'object',
        description: '受理回执；成交与否由 order.sync / snapshot 收敛',
        properties: {
          clientOrderId: { type: 'string' },
          status: { type: 'string', enum: ['accepted', 'rejected'] },
          data: { type: 'object' },
        },
      },
      errors: [
        'bad-args', 'rejected', 'authorize-denied', 'symbol-not-allowed',
        'max-order-notional', 'max-position-notional', 'max-daily-notional',
        'max-daily-orders', 'order-too-small', 'instrument-identity-missing',
      ],
    },
    ...(typeof input.trading.cancel === 'function'
      ? [{
        name: 'order.cancel', owner: 'executor' as const, riskClass: 'write' as const,
        inputSchema: {
          type: 'object',
          required: ['clientOrderId'],
          properties: {
            clientOrderId: { type: 'string', description: '下单回执里的 clientOrderId。' },
          },
        },
        examples: [{ clientOrderId: 'es_xxx-<下单时的 actionId>' }],
        returns: { type: 'object', properties: { cancelled: { type: 'boolean' } } },
        errors: ['bad-args', 'unknown-order'],
      }]
      : []),
    ...(typeof input.trading.openOrders === 'function' && typeof input.trading.orderStatus === 'function'
      ? [{
        name: 'order.sync', owner: 'executor' as const, riskClass: 'write' as const,
        inputSchema: { type: 'object', properties: {} },
        examples: [{}],
        returns: { type: 'object', description: '把已成交/已撤的单收口；没有新填充也返回成功' },
        errors: ['bad-args'],
      }]
      : []),
    ...(typeof input.trading.modify === 'function' && typeof input.trading.openOrders === 'function'
      ? [{
        name: 'order.modify', owner: 'executor' as const, riskClass: 'write' as const,
        inputSchema: {
          type: 'object',
          required: ['clientOrderId'],
          properties: {
            clientOrderId: { type: 'string', description: '要改的挂单的 clientOrderId。' },
            qty: { type: ['string', 'number'], description: '改单后的总数量（含已成交）。' },
            price: { type: ['string', 'number'], description: '改单后的限价。' },
            stopPrice: { type: ['string', 'number'], description: '改单后的条件触发价。' },
            timeInForce: { type: 'string', enum: ['GTC', 'IOC', 'FOK'] },
            postOnly: { type: 'boolean' },
          },
        },
        examples: [{ clientOrderId: 'es_xxx-<下单时的 actionId>', qty: '2', price: '100.5' }],
        returns: { type: 'object', description: '交易所对改后订单的最新状态（累计口径）' },
        errors: ['bad-args', 'unknown-order', 'rejected', 'not-covered'],
      }]
      : []),
    ...(typeof input.trading.configureAccount === 'function'
      ? [
        { name: 'account.setMarginMode', owner: 'executor' as const, inputSchema: {}, riskClass: 'write' as const },
        { name: 'account.setPositionMode', owner: 'executor' as const, inputSchema: {}, riskClass: 'write' as const },
      ]
      : []),
  ]);
  const fillCounts = new Map<string, number>();
  /** 本进程已经写进 journal 的 effect；重启后由宿主的 knownOrderIds 补上。 */
  const writtenEffectIds = new Set<string>();
  /**
   * 每张单最近一次写进 journal 的形状（instrument/side/qty/price…）。
   * 撤单受理后要回查 `orderStatus`，它要的 RestingOrder 只能从这里拼；
   * 重启后的第一轮由 recover 的 writeOrder 重新填上。
   */
  const orderShapes = new Map<string, {
    instrument?: OrderInstrumentRef;
    side?: 'buy' | 'sell';
    qty?: number;
    price?: number;
    filledQty?: number;
    filledNotional?: number;
    feeNotional?: number;
    venueOrderId?: string;
    orderType?: string;
  }>();

  const owned = new Set<string>();

  function write(event: PendingExecutorEvent): Promise<void> | undefined {
    return input.append?.(event);
  }

  function orderBase(clientOrderId: string): Record<string, unknown> {
    return { executorId: input.executorId, accountId: input.account.accountId, mode, clientOrderId };
  }

  function writeOrder(
    clientOrderId: string,
    status: OrderStatus,
    extra: {
      orderId?: string; venueOrderId?: string; qty?: number; price?: number; instrument?: OrderInstrumentRef;
      side?: 'buy' | 'sell'; orderType?: string; reduceOnly?: boolean;
      leverage?: number; filledQty?: number;
      source?: 'session' | 'external' | 'reconciled';
      kind?: 'liquidation' | 'protective';
      previousQty?: number; previousPrice?: number;
    } = {},
  ): Promise<void> | undefined {
    const shape = orderShapes.get(clientOrderId) ?? {};
    const next = { ...shape };
    if (extra.instrument !== undefined) next.instrument = extra.instrument;
    if (extra.side !== undefined) next.side = extra.side;
    if (extra.qty !== undefined) next.qty = extra.qty;
    if (extra.price !== undefined) next.price = extra.price;
    if (extra.filledQty !== undefined) next.filledQty = extra.filledQty;
    if (extra.venueOrderId !== undefined) next.venueOrderId = extra.venueOrderId;
    if (extra.orderType !== undefined) next.orderType = extra.orderType;
    orderShapes.set(clientOrderId, next);
    return write({
      v: 2,
      type: `order/${status}`,
      data: {
        ...orderBase(clientOrderId),
        status,
        source: extra.source ?? 'session',
        ...(extra.kind === undefined ? {} : { kind: extra.kind }),
        ...(extra.orderId === undefined ? {} : { orderId: extra.orderId }),
        ...(extra.venueOrderId === undefined ? {} : { venueOrderId: extra.venueOrderId }),
        ...(extra.qty === undefined ? {} : { qty: extra.qty }),
        ...(extra.price === undefined ? {} : { price: extra.price }),
        ...(extra.instrument === undefined ? {} : { instrument: extra.instrument }),
        ...(extra.side === undefined ? {} : { side: extra.side }),
        ...(extra.orderType === undefined ? {} : { orderType: extra.orderType }),
        ...(extra.reduceOnly === undefined ? {} : { reduceOnly: extra.reduceOnly }),
        ...(extra.leverage === undefined ? {} : { leverage: extra.leverage }),
        ...(extra.filledQty === undefined ? {} : { filledQty: extra.filledQty }),
        ...(extra.previousQty === undefined ? {} : { previousQty: extra.previousQty }),
        ...(extra.previousPrice === undefined ? {} : { previousPrice: extra.previousPrice }),
      },
    });
  }

  /** 错误事件写到 `error/raised`；文本先脱敏再折叠，别让凭据进日志。 */
  function writeError(code: string, retryable: boolean, message: string): Promise<void> | undefined {
    return write({
      v: 2,
      type: 'error/raised',
      data: {
        code: payloadText(code) ?? 'executor-error',
        scope: 'executor',
        retryable,
        message: payloadText(redactMessage(message)) ?? 'executor-error',
      },
    });
  }

  /** 执行器自己持有的账本（paper/live）落一条可恢复的 plugin 记录。 */
  async function writeState(): Promise<void> {
    if (typeof input.trading.readState !== 'function') return;
    const state = input.trading.readState(input.executorSessionId);
    if (state === undefined) return;
    await write({
      v: 2,
      type: 'plugin:executor-state',
      ignorable: true,
      data: { executorId: input.executorId, state },
    });
  }

  /**
   * 一条 `book/snapshot` 承载账户与持仓快照（不再是分开的两类事件）。
   * 不写 `at`：它是**交易所**的快照时刻，而我们只有本地时钟；信封的 `at` 已经记了写入时间，
   * 拿本地时间冒充 venue 时间是伪造事实。
   */
  async function writeSnapshot(): Promise<void> {
    /*
     * paper 的账本按 Executor Session 存：`snapshot(account)` 只答账户级状态
     * （现货实现里是起始现金 + 空持仓），把它写进会话的 book/snapshot 会让 UI
     * 在成交后仍显示「没有持仓」。只要执行器给了会话级快照，这里就必须优先。
     */
    const read = typeof input.trading.snapshotExecutorSession === 'function'
      ? () => input.trading.snapshotExecutorSession!(tradingAccount, input.executorSessionId)
      : typeof input.trading.snapshot === 'function'
        ? () => input.trading.snapshot!(tradingAccount)
        : undefined;
    if (read === undefined) return;
    let snapshot;
    try { snapshot = await read(); } catch { return; }
    if (snapshot === undefined) return;
    const book = bookSnapshotOf(snapshot, payloadText((input.trading as { readonly settleCurrency?: string }).settleCurrency));
    await write({
      v: 2,
      type: 'book/snapshot',
      data: {
        executorId: input.executorId,
        accountId: input.account.accountId,
        source: 'venue',
        positions: book.positions,
        balances: book.balances,
      },
    });
    await writeState();
  }

  function writeFill(clientOrderId: string, fill: {
    qty: number; price: number; /** 上游没报费用时不写 fee，别拿 0 冒充。 */ fee?: number;
    side?: 'buy' | 'sell';
    orderId?: string; fillId?: string; instrument?: OrderInstrumentRef;
    source?: 'session' | 'external' | 'reconciled';
  }): Promise<void> | undefined {
    const next = (fillCounts.get(clientOrderId) ?? 0) + 1;
    fillCounts.set(clientOrderId, next);
    return write({
      v: 2,
      type: 'fill/fill',
      data: {
        fillId: payloadText(fill.fillId) ?? payloadText(`${clientOrderId}:${String(now())}:${String(next)}`) ?? 'fill',
        orderId: payloadText(fill.orderId) ?? clientOrderId,
        clientOrderId,
        ...(fill.instrument === undefined ? {} : { instrument: fill.instrument }),
        executorId: input.executorId,
        accountId: input.account.accountId,
        mode,
        ...(fill.side === undefined ? {} : { side: fill.side }),
        qty: fill.qty,
        price: fill.price,
        ...(fill.fee === undefined ? {} : { fee: fill.fee }),
        source: fill.source ?? 'session',
      },
    });
  }

  /**
   * 挂单同步：只把**差额**写成 fill，绝不重发订单。
   *
   * paper 的 bar 推进/撤单释放都在执行器内部；核心看不到。这里按交易所当前的
   * 累计成交与本地看到的累计成交做差，写 `fill/fill` 与终态，让投影跟上。
   */
  async function syncRows(rows: readonly unknown[]) {
    let synced = 0;
    let filled = 0;
    for (const raw of rows) {
      const row = record(raw);
      if (row === undefined) continue;
      const clientOrderId = payloadText(row['clientOrderId']) ?? payloadText(row['id']);
      if (clientOrderId === undefined) continue;
      const side = row['side'] === 'sell' ? 'sell' as const : 'buy' as const;
      const qty = positive(row['qty']) ?? positive(row['origQty']) ?? 0;
      const price = positive(row['price']) ?? 0;
      const baseline = nonNegative(row['filledQty']) ?? nonNegative(row['executedQty']) ?? 0;
      const instrumentRef = refOf(row['instrument']);
      if (instrumentRef === undefined) continue;
      const status = await input.trading.orderStatus!(tradingAccount, {
        resting: true,
        clientOrderId,
        accountId: input.account.accountId,
        instrument: instrumentRef,
        side,
        type: 'limit',
        qty,
        price,
        filledQty: baseline,
        createdAt: 0,
      });
      synced += 1;
      const delta = status.filledQty - baseline;
      if (delta > 0 && status.filledNotional > 0) {
        const previousNotional = nonNegative(row['filledNotional']) ?? baseline * price;
        const deltaNotional = status.filledNotional - previousNotional;
        const feeDelta = status.feeNotional === undefined
          ? undefined
          : Math.max(0, status.feeNotional - (nonNegative(row['feeNotional']) ?? 0));
        await writeFill(clientOrderId, {
          qty: delta,
          price: positive(status.incrementalPrice) ?? (deltaNotional > 0 ? deltaNotional / delta : status.filledNotional / status.filledQty),
          ...(feeDelta === undefined ? {} : { fee: feeDelta }),
          side,
          ...(status.venueOrderId === undefined ? {} : { orderId: status.venueOrderId }),
          ...(instrumentRef === undefined ? {} : { instrument: instrumentRef }),
        });
        filled += 1;
      }
      const terminal = status.status === 'filled' || status.status === 'canceled'
        || status.status === 'expired' || status.status === 'rejected';
      if (terminal || delta > 0) {
        await writeOrder(clientOrderId, !terminal ? 'partial'
          : status.status === 'canceled' || status.status === 'expired' ? 'canceled'
          : status.status === 'rejected' ? 'rejected' : 'filled', {
          ...(status.venueOrderId === undefined ? {} : { venueOrderId: status.venueOrderId }),
          ...(qty > 0 ? { qty } : {}),
          ...(price > 0 ? { price } : {}),
          instrument: instrumentRef,
          ...(status.filledQty > 0 ? { filledQty: status.filledQty } : {}),
        });
      }
    }
    return { synced, filled };
  }

  async function sync(call: ActionCall): Promise<ExecutorReceipt> {
    try {
      const rows = await input.trading.openOrders!(tradingAccount);
      const { synced, filled } = await syncRows(rows);
      await writeSnapshot();
      return { requestId: call.actionId, status: 'accepted', data: { synced, filled } };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await writeError('venue-error', false, message);
      return {
        requestId: call.actionId,
        status: 'unknown',
        data: { code: 'venue-error', message: redactMessage(message) },
      };
    }
  }

  /**
   * 原生条件单组的附属腿单是独立订单（各有 clientOrderId）；给它们各写一条 ack，
   * 后续 orderStatus 同步才能收敛它们的成交/撤销。
   */
  async function writeLegOrders(legs: unknown, intent: OrderIntent): Promise<void> {
    if (!Array.isArray(legs)) return;
    for (const raw of legs) {
      const leg = record(raw);
      if (leg === undefined || leg['resting'] !== true) continue;
      const legId = payloadText(leg['clientOrderId']);
      if (legId === undefined) continue;
      const legQty = positive(leg['qty']) ?? intent.qty;
      const legPrice = positive(leg['price']) ?? 0;
      const legSide = leg['side'] === 'sell' ? 'sell' as const : 'buy' as const;
      const legInstrument = refOf(leg['instrument']) ?? intent.instrument;
      const legVenueOrderId = payloadText(leg['venueOrderId']);
      const legEntryType = typeof leg['entryType'] === 'string' ? leg['entryType'] : undefined;
      const filledQty = positive(leg['filledQty']) ?? 0;
      owned.add(legId);
      orderShapes.set(legId, {
        instrument: legInstrument, side: legSide, qty: legQty, price: legPrice,
        ...(legVenueOrderId === undefined ? {} : { venueOrderId: legVenueOrderId }),
      });
      await writeOrder(legId, 'ack', {
        qty: legQty,
        ...(legPrice > 0 ? { price: legPrice } : {}),
        instrument: legInstrument,
        side: legSide,
        ...(legVenueOrderId === undefined ? {} : { venueOrderId: legVenueOrderId }),
        ...(legEntryType === undefined ? {} : { orderType: legEntryType }),
        filledQty,
        kind: 'protective',
      });
    }
  }

  async function place(call: ActionCall): Promise<ExecutorReceipt> {
    const args = record(call.args);
    if (args === undefined) return badArgs('args must be an object', call.actionId);
    const instrument = orderInstrumentRefOf(args['instrument'], input.marketType);
    const side = args['side'];
    const type = typeof args['type'] === 'string' && (ORDER_ENTRY_TYPES as readonly string[]).includes(args['type'])
      ? args['type'] as (typeof ORDER_ENTRY_TYPES)[number]
      : undefined;
    const qtyArg = positive(args['qty']);
    const notional = args['notional'] === undefined ? undefined : positive(args['notional']);
    if (instrument === undefined) return badArgs('instrument must be { venue, ticker, market? }', call.actionId);
    if (side !== 'buy' && side !== 'sell') return badArgs('side must be buy or sell', call.actionId);
    if (type === undefined) return badArgs('type must be a supported order type', call.actionId);
    if (args['notional'] !== undefined && notional === undefined) {
      return badArgs('notional must be a positive decimal', call.actionId);
    }
    if (qtyArg !== undefined && notional !== undefined) {
      return badArgs('qty and notional are mutually exclusive', call.actionId);
    }
    if (type === 'notional' && notional === undefined) {
      return badArgs('notional is required for notional orders', call.actionId);
    }
    if (qtyArg === undefined && notional === undefined) {
      return badArgs('qty must be a positive decimal', call.actionId);
    }
    if (notional !== undefined && !(input.trading.orderEntryTypes ?? []).includes('notional')) {
      return badArgs('executor does not advertise notional orders', call.actionId);
    }
    const price = positive(args['price']);
    const groupClass: OrderClass | undefined = type === 'bracket' || type === 'oco' || type === 'oto' ? type : undefined;
    const takeProfitPrice = args['takeProfitPrice'] === undefined ? undefined : positive(args['takeProfitPrice']);
    if (args['takeProfitPrice'] !== undefined && takeProfitPrice === undefined) {
      return badArgs('takeProfitPrice must be positive', call.actionId);
    }
    const stopLossPrice = args['stopLossPrice'] === undefined ? undefined : positive(args['stopLossPrice']);
    if (args['stopLossPrice'] !== undefined && stopLossPrice === undefined) {
      return badArgs('stopLossPrice must be positive', call.actionId);
    }
    const stopLossLimitPrice = args['stopLossLimitPrice'] === undefined ? undefined : positive(args['stopLossLimitPrice']);
    if (args['stopLossLimitPrice'] !== undefined && stopLossLimitPrice === undefined) {
      return badArgs('stopLossLimitPrice must be positive', call.actionId);
    }
    const limitLike = type === 'limit' || type === 'stop-limit' || type === 'take-profit-limit' || type === 'oco'
      || ((type === 'bracket' || type === 'oto') && price !== undefined);
    const marketLike = type === 'market' || type === 'stop-market' || type === 'take-profit-market'
      || type === 'trailing-stop' || type === 'notional'
      || ((type === 'bracket' || type === 'oto') && price === undefined);
    if (limitLike && price === undefined) return badArgs('limit price must be positive', call.actionId);
    if (marketLike && positive(args['referencePrice']) === undefined && price === undefined) {
      return badArgs('referencePrice must be positive', call.actionId);
    }
    if (groupClass === undefined && (takeProfitPrice !== undefined || stopLossPrice !== undefined || stopLossLimitPrice !== undefined)) {
      return badArgs('takeProfitPrice / stopLossPrice require a bracket, oco or oto order type', call.actionId);
    }
    if (groupClass !== undefined) {
      if (!(input.trading.orderEntryTypes ?? []).includes(groupClass)) {
        return badArgs(`executor does not advertise ${groupClass} orders`, call.actionId);
      }
      if (args['stopPrice'] !== undefined || args['trailingStop'] !== undefined) {
        return badArgs('order-class orders use stopLoss instead of stopPrice or trailingStop', call.actionId);
      }
      if (groupClass === 'bracket' && (takeProfitPrice === undefined || stopLossPrice === undefined)) {
        return badArgs('bracket requires takeProfitPrice and stopLossPrice', call.actionId);
      }
      if (groupClass === 'oco' && stopLossPrice === undefined) {
        return badArgs('oco requires stopLossPrice', call.actionId);
      }
      if (groupClass === 'oto' && Number(takeProfitPrice !== undefined) + Number(stopLossPrice !== undefined) !== 1) {
        return badArgs('oto requires exactly one of takeProfitPrice or stopLossPrice', call.actionId);
      }
      if (groupClass === 'oco' && takeProfitPrice !== undefined && Math.abs(takeProfitPrice - price!) > 1e-9) {
        return badArgs('oco takeProfitPrice must equal price', call.actionId);
      }
      if (stopLossLimitPrice !== undefined && stopLossPrice === undefined) {
        return badArgs('stopLossLimitPrice requires stopLossPrice', call.actionId);
      }
    }
    const stopPrice = args['stopPrice'] === undefined ? undefined : positive(args['stopPrice']);
    if (args['stopPrice'] !== undefined && stopPrice === undefined) return badArgs('stopPrice must be positive', call.actionId);
    if ((type === 'stop-limit' || type === 'stop-market' || type === 'take-profit-limit' || type === 'take-profit-market') && stopPrice === undefined) {
      return badArgs('stopPrice is required for conditional orders', call.actionId);
    }
    const timeInForce = args['timeInForce'] === undefined
      ? undefined
      : typeof args['timeInForce'] === 'string' && (TIME_IN_FORCES as readonly string[]).includes(args['timeInForce'])
        ? args['timeInForce'] as (typeof TIME_IN_FORCES)[number]
        : null;
    if (timeInForce === null) return badArgs('timeInForce is invalid', call.actionId);
    if (timeInForce !== undefined && !limitLike) return badArgs('timeInForce is only valid on limit orders', call.actionId);
    if (args['postOnly'] !== undefined && typeof args['postOnly'] !== 'boolean') return badArgs('postOnly must be boolean', call.actionId);
    if (args['postOnly'] === true && !limitLike) return badArgs('postOnly is only valid on limit orders', call.actionId);
    if (args['session'] !== undefined && (typeof args['session'] !== 'string' || args['session'] === '')) {
      return badArgs('session must be a non-empty string', call.actionId);
    }
    const trailingRaw = args['trailingStop'];
    const trailing = typeof trailingRaw === 'object' && trailingRaw !== null ? trailingRaw as Record<string, unknown> : undefined;
    const trailingPercent = trailing === undefined ? undefined : positive(trailing['percent']);
    if (type === 'trailing-stop' && (trailingPercent === undefined || trailingPercent > 20)) {
      return badArgs('trailingStop.percent must be between 0 and 20', call.actionId);
    }
    if (type !== 'trailing-stop' && trailing !== undefined) return badArgs('trailingStop is only valid for trailing-stop', call.actionId);
    const leverage = args['leverage'] === undefined ? undefined : positive(args['leverage']);
    if (args['leverage'] !== undefined && leverage === undefined) return badArgs('leverage must be positive', call.actionId);
    if (args['reduceOnly'] !== undefined && typeof args['reduceOnly'] !== 'boolean') return badArgs('reduceOnly must be boolean', call.actionId);
    if (args['clientOrderId'] !== undefined && typeof args['clientOrderId'] !== 'string') return badArgs('clientOrderId must be a string', call.actionId);

    // 空/带控制字符的单号在 日志的 text 校验里活不下来；退回到合成 id，别让一条坏单号毁掉整条 append。
    const clientOrderId = payloadText(args['clientOrderId'])
      ?? payloadText(`${input.executorSessionId}-${call.actionId}`)
      ?? call.actionId;
    const stopKind = type === 'take-profit-limit' || type === 'take-profit-market' ? 'take-profit' as const : 'stop' as const;
    const instrumentRef = instrument;
    const estimatePrice = limitLike ? price : (positive(args['referencePrice']) ?? price);
    const qty = qtyArg ?? (notional !== undefined && estimatePrice !== undefined && estimatePrice > 0
      ? Math.floor((notional / estimatePrice) * 1e9) / 1e9
      : undefined);
    if (qty === undefined || qty <= 0) {
      return badArgs(notional === undefined ? 'qty must be a positive decimal' : 'notional is too small to estimate a quantity', call.actionId);
    }
    const base = {
      clientOrderId,
      executorSessionId: input.executorSessionId,
      accountId: tradingAccount.id,
      instrument: instrumentRef,
      side: side as 'buy' | 'sell',
      qty,
      ...(notional === undefined ? {} : { notional }),
      ...(groupClass === undefined
        ? {}
        : {
          orderClass: groupClass,
          ...(takeProfitPrice === undefined && groupClass !== 'oco'
            ? {}
            : { takeProfit: { limitPrice: takeProfitPrice ?? price! } }),
          ...(stopLossPrice === undefined
            ? {}
            : { stopLoss: { stopPrice: stopLossPrice, ...(stopLossLimitPrice === undefined ? {} : { limitPrice: stopLossLimitPrice }) } }),
        }),
      basis: typeof args['basis'] === 'string' ? args['basis'] : (call.rationale ?? 'executor session action'),
      ...(args['reduceOnly'] === true ? { reduceOnly: true } : {}),
      ...(leverage === undefined ? {} : { leverage }),
      ...(stopPrice === undefined ? {} : { stopPrice }),
      ...(type === 'stop-limit' || type === 'stop-market' || type === 'take-profit-limit' || type === 'take-profit-market' ? { stopKind } : {}),
      ...(timeInForce === undefined ? {} : { timeInForce }),
      ...(args['postOnly'] === true ? { postOnly: true } : {}),
      ...(typeof args['session'] === 'string' && args['session'] !== '' ? { session: args['session'] } : {}),
      ...(type === 'trailing-stop' ? { trailingStop: { percent: trailingPercent as number, ...(positive(trailing?.['activationPrice']) === undefined ? {} : { activationPrice: positive(trailing?.['activationPrice']) as number }) } } : {}),
    };
    const intent: OrderIntent = limitLike
      ? { ...base, type: 'limit', limitPrice: price! }
      : { ...base, type: 'market', referencePrice: positive(args['referencePrice']) ?? price ?? 0 };
    const orderPrice = price ?? (type === 'market' || type === 'notional' || groupClass !== undefined
      ? positive(args['referencePrice']) ?? positive(args['price']) : undefined);
    const orderMeta = {
      ...(instrumentRef === undefined ? {} : { instrument: instrumentRef }),
      side: side as 'buy' | 'sell',
      orderType: type,
      ...(args['reduceOnly'] === true ? { reduceOnly: true } : {}),
      ...(leverage === undefined ? {} : { leverage }),
    };
    /*
     * 只算不下：预演走执行器自己的规整规则（步长/最小名义/取整），
     * 不写日志、不占日额度、不碰交易所。
     */
    if (args['dryRun'] === true) {
      const preview = await input.trading.previewOrder?.(intent, tradingAccount);
      return {
        requestId: call.actionId,
        status: 'accepted',
        data: {
          dryRun: true,
          instrument: instrumentRef,
          qty,
          ...(preview === undefined
            ? { notional: qty * (price ?? positive(args['referencePrice']) ?? 0) }
            : preview),
        },
      };
    }
    // 同一会话的未知委托只能查证，不能换一份请求体重发。
    if (mode !== 'paper' && orderShapes.has(clientOrderId)) return badArgs('duplicate clientOrderId', call.actionId);
    owned.add(clientOrderId);
    await writeOrder(clientOrderId, 'intent', { qty, ...(orderPrice === undefined ? {} : { price: orderPrice }), ...orderMeta });
    await writeOrder(clientOrderId, 'ack', { qty, ...(orderPrice === undefined ? {} : { price: orderPrice }), ...orderMeta });
    try {
      const result = await input.trading.place(intent, tradingAccount);
      if (result === null || result === undefined) {
        await writeOrder(clientOrderId, 'unknown', orderMeta);
        return { requestId: call.actionId, status: 'unknown' };
      }
      const row = record(result);
      const venueOrderId = payloadText(row?.['venueOrderId']);
      const orderId = venueOrderId ?? payloadText(row?.['orderId']);
      if (row?.['resting'] === true) {
        const restingQty = positive(row['qty']) ?? qty;
        const restingPrice = positive(row['price']) ?? price;
        await writeOrder(clientOrderId, 'ack', {
          ...(orderId === undefined ? {} : { orderId }),
          ...(venueOrderId === undefined ? {} : { venueOrderId }),
          qty: restingQty,
          ...(restingPrice === undefined ? {} : { price: restingPrice }),
          ...orderMeta,
          filledQty: positive(row['filledQty']) ?? 0,
        });
        await writeState();
        // 冻结的现金/持仓要立刻进会话快照：否则挂单受理后「可用」仍显示全额。
        await writeSnapshot();
        const filledQty = positive(row['filledQty']);
        const filledNotional = positive(row['filledNotional']);
        if (filledQty !== undefined && filledNotional !== undefined) {
          await writeOrder(clientOrderId, 'partial', {
            ...(orderId === undefined ? {} : { orderId }),
            ...(venueOrderId === undefined ? {} : { venueOrderId }),
            qty: restingQty,
            ...(restingPrice === undefined ? {} : { price: restingPrice }),
            ...orderMeta,
            filledQty,
          });
          const fee = nonNegative(row['feeNotional']);
          orderShapes.set(clientOrderId, { ...orderShapes.get(clientOrderId), filledNotional,
            ...(fee === undefined ? {} : { feeNotional: fee }) });
          await writeFill(clientOrderId, {
            qty: filledQty, price: positive(row['filledPrice']) ?? filledNotional / filledQty,
            ...(fee === undefined ? {} : { fee }), side,
            ...(instrumentRef === undefined ? {} : { instrument: instrumentRef }),
            ...(orderId === undefined ? {} : { orderId }),
          });
          await writeSnapshot();
        }
        await writeLegOrders(row?.['legs'], intent);
        return { requestId: call.actionId, status: 'accepted' };
      }
      const fill = fillOf(result)
        ?? (mode !== 'paper' || orderPrice === undefined
          ? undefined
          : { qty, price: orderPrice, ...(orderId === undefined ? {} : { orderId }) });
      if (mode !== 'paper' && fill === undefined) {
        await writeOrder(clientOrderId, 'unknown', { ...orderMeta, ...(venueOrderId ? { venueOrderId } : {}) });
        return { requestId: call.actionId, status: 'unknown' };
      }
      await writeOrder(clientOrderId, 'filled', {
        ...(orderId === undefined && fill?.orderId === undefined ? {} : { orderId: orderId ?? fill!.orderId! }),
        ...(venueOrderId === undefined ? {} : { venueOrderId }),
        qty: fill?.qty ?? qty,
        ...(fill?.price === undefined ? (orderPrice === undefined ? {} : { price: orderPrice }) : { price: fill.price }),
        ...orderMeta,
        filledQty: fill?.qty ?? qty,
      });
      if (fill !== undefined) {
        await writeFill(clientOrderId, { ...fill, side, ...(instrumentRef === undefined ? {} : { instrument: instrumentRef }) });
        await writeSnapshot();
      }
      await writeLegOrders(row?.['legs'], intent);
      return { requestId: call.actionId, status: 'filled' };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const row = record(error);
      /*
       * 只有明确「拒单」才写 rejected；其余抛错状态未知，交给对账。
       * `not-covered` 是发单前的覆盖检查（这只票/这个周期执行器不下），订单从未
       * 发出，写成 unknown 会让 UI 永远挂着一张「状态未知」的委托。
       */
      const rejected = row?.['status'] === 'rejected' || row?.['code'] === 'rejected'
        || row?.['code'] === 'not-covered';
      await writeOrder(clientOrderId, rejected ? 'rejected' : 'unknown', orderMeta);
      await writeError(rejected ? 'venue-rejected' : 'venue-error', false, message);
      return {
        requestId: call.actionId,
        status: rejected ? 'rejected' : 'unknown',
        data: { code: rejected ? 'venue-rejected' : 'venue-error', message: redactMessage(message) },
      };
    }
  }

  /** 回查失败保留原单，等下一轮同步。撤单请求受理不代表已经撤成。 */
  async function confirmCancellation(clientOrderId: string): Promise<void> {
    const shape = orderShapes.get(clientOrderId);
    if (!input.trading.orderStatus || !shape) return;
    const { instrument, side, qty } = shape;
    if (instrument === undefined || side === undefined || qty === undefined) return;
    const resting: RestingOrder = {
      resting: true,
      clientOrderId,
      accountId: tradingAccount.id,
      instrument,
      side,
      type: (shape.orderType ?? 'limit') as RestingOrder['type'],
      qty,
      price: shape.price ?? 0,
      filledQty: shape.filledQty ?? 0,
      ...(shape.venueOrderId === undefined ? {} : { venueOrderId: shape.venueOrderId }),
      createdAt: 0,
    };
    let view: OrderStatusView | undefined;
    try {
      view = await input.trading.orderStatus(tradingAccount, resting);
    } catch {
      view = undefined;
    }
    if (view === undefined || view.status === 'unknown') return;
    const already = shape.filledQty ?? 0;
    const deltaQty = view.filledQty - already;
    if (deltaQty < 0) return;
    if (deltaQty > 0) {
      const prior = shape.filledNotional ?? (already === 0 ? 0 : undefined);
      const price = positive(view.incrementalPrice)
        ?? (prior === undefined ? undefined : positive((view.filledNotional - prior) / deltaQty));
      if (price === undefined) return;
      const fee = view.feeNotional === undefined || (already > 0 && shape.feeNotional === undefined)
        ? undefined : Math.max(0, view.feeNotional - (shape.feeNotional ?? 0));
      await writeFill(clientOrderId, {
        qty: deltaQty, price, side, instrument,
        ...(fee === undefined ? {} : { fee }),
        ...(view.venueOrderId === undefined ? {} : { orderId: view.venueOrderId }),
      });
    }
    rememberTotals(clientOrderId, view);
    const extra = {
      instrument,
      side,
      qty,
      ...(shape.price === undefined ? {} : { price: shape.price }),
      ...(view.filledQty > 0 ? { filledQty: view.filledQty } : {}),
      ...(view.venueOrderId === undefined ? {} : { venueOrderId: view.venueOrderId }),
    };
    if (view.status === 'filled') await writeOrder(clientOrderId, 'filled', extra);
    else if (view.status === 'canceled' || view.status === 'expired') await writeOrder(clientOrderId, 'canceled', extra);
    else if (view.status === 'rejected') await writeOrder(clientOrderId, 'rejected', extra);
    else if (view.status === 'partial') await writeOrder(clientOrderId, 'partial', extra);
    // open：撤单还没生效，不在这里写终态，等同步（watch/对账）收口。
  }

  function rememberTotals(id: string, view: OrderStatusView): void {
    orderShapes.set(id, { ...orderShapes.get(id), filledQty: view.filledQty, filledNotional: view.filledNotional,
      ...(view.feeNotional === undefined ? {} : { feeNotional: view.feeNotional }) });
  }

  /** 撤单会推进该标的整条队列。留住调用前的累计值，按增量补记同队列各单。 */
  async function cancelAndRecord(clientOrderId: string) {
    const rows = mode === 'paper' && input.trading.orderStatus && input.trading.openOrders
      ? (await input.trading.openOrders(tradingAccount).catch(() => [])).map(record).filter((row) => row?.['queued'] === true)
      : [];
    const target = rows.find((row) => row?.['clientOrderId'] === clientOrderId);
    const instrument = refOf(target?.['instrument']);
    const venueId = orderShapes.get(clientOrderId)?.venueOrderId;
    const cancelled = await input.trading.cancel!(tradingAccount, clientOrderId, venueId);
    if (instrument) {
      await syncRows(rows.filter((row) => {
        const other = refOf(row?.['instrument']);
        return other?.venue === instrument.venue && other.market === instrument.market && other.ticker === instrument.ticker;
      }));
      await writeState();
      await writeSnapshot();
    } else if (cancelled) {
      if (mode === 'paper') await writeOrder(clientOrderId, 'canceled');
      else await confirmCancellation(clientOrderId);
    }
    return { cancelled, queued: !!instrument };
  }

  async function cancel(call: ActionCall): Promise<ExecutorReceipt> {
    const args = record(call.args);
    const requested = args?.['clientOrderId'];
    const clientOrderId = payloadText(requested);
    if (typeof requested !== 'string' || requested === '' || clientOrderId === undefined) {
      return badArgs('clientOrderId is required', call.actionId);
    }
    try {
      const { cancelled, queued } = await cancelAndRecord(clientOrderId);
      if (cancelled && !queued) {
        await writeState();
        await writeSnapshot();
      }
      return cancelled
        ? { requestId: call.actionId, status: 'accepted', data: { cancelled: true } }
        : { requestId: call.actionId, status: 'rejected', data: { cancelled: false } };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await writeError('venue-error', false, message);
      return {
        requestId: call.actionId,
        status: 'unknown',
        data: { code: 'venue-error', message: redactMessage(message) },
      };
    }
  }

  /**
   * 原生改单。
   *
   * 目标订单从交易所当前的挂单表读取（`openOrders`），这样动作调用方只需要
   * `clientOrderId` 与要改的字段，不需要把整张单的其余字段再传一遍。
   * 改单成功后把交易所返回的最新累计状态写回日志；改单不会重发一张新单。
   */
  async function modify(call: ActionCall): Promise<ExecutorReceipt> {
    const args = record(call.args);
    if (args === undefined) return badArgs('args must be an object', call.actionId);
    const clientOrderId = payloadText(args['clientOrderId']);
    if (clientOrderId === undefined) return badArgs('clientOrderId is required', call.actionId);
    const qty = args['qty'] === undefined ? undefined : positive(args['qty']);
    if (args['qty'] !== undefined && qty === undefined) return badArgs('qty must be a positive decimal', call.actionId);
    const price = args['price'] === undefined ? undefined : positive(args['price']);
    if (args['price'] !== undefined && price === undefined) return badArgs('price must be a positive decimal', call.actionId);
    const stopPrice = args['stopPrice'] === undefined ? undefined : positive(args['stopPrice']);
    if (args['stopPrice'] !== undefined && stopPrice === undefined) return badArgs('stopPrice must be a positive decimal', call.actionId);
    const timeInForceRaw = args['timeInForce'];
    const timeInForce = timeInForceRaw === undefined
      ? undefined
      : typeof timeInForceRaw === 'string' && (TIME_IN_FORCES as readonly string[]).includes(timeInForceRaw)
        ? timeInForceRaw as TimeInForce
        : null;
    if (timeInForce === null) return badArgs('timeInForce is invalid', call.actionId);
    if (args['postOnly'] !== undefined && typeof args['postOnly'] !== 'boolean') {
      return badArgs('postOnly must be boolean', call.actionId);
    }
    const postOnly = args['postOnly'] === true;
    if (qty === undefined && price === undefined && stopPrice === undefined
      && timeInForce === undefined && args['postOnly'] !== true) {
      return badArgs('nothing to modify', call.actionId);
    }
    const trading = input.trading;
    if (typeof trading.modify !== 'function' || typeof trading.openOrders !== 'function') {
      return badArgs('order.modify is not available for this executor', call.actionId);
    }
    let rows: readonly unknown[];
    try {
      rows = await trading.openOrders(tradingAccount);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await writeError('venue-error', false, message);
      return { requestId: call.actionId, status: 'unknown', data: { code: 'venue-error', message: redactMessage(message) } };
    }
    const row = rows.map(record).find((entry) => entry?.['clientOrderId'] === clientOrderId);
    if (row === undefined) {
      return { requestId: call.actionId, status: 'rejected', data: { code: 'unknown-order', message: '没有找到这张挂单' } };
    }
    const instrument = refOf(row['instrument']);
    if (instrument === undefined) return badArgs('order has no instrument identity', call.actionId);
    const side = row['side'] === 'sell' ? 'sell' as const : row['side'] === 'buy' ? 'buy' as const : undefined;
    if (typeof args['side'] === 'string' && side !== undefined && args['side'] !== side) {
      return badArgs('order side cannot be changed by modify', call.actionId);
    }
    const rowQty = positive(row['qty']) ?? 0;
    const rowPrice = positive(row['price']) ?? 0;
    const filledQty = nonNegative(row['filledQty']) ?? 0;
    const venueOrderId = payloadText(row['venueOrderId']);
    const rowType = row['type'] === 'limit' ? 'limit' as const : row['type'] === 'market' ? 'market' as const : undefined;
    if (rowType === 'market' && price !== undefined) {
      return badArgs('price cannot be changed on a market order', call.actionId);
    }
    const resting: RestingOrder = {
      resting: true,
      clientOrderId,
      accountId: input.account.accountId,
      instrument,
      side: side ?? 'buy',
      type: rowType ?? 'limit',
      qty: rowQty,
      price: rowPrice,
      filledQty,
      ...(venueOrderId === undefined ? {} : { venueOrderId }),
      createdAt: 0,
    };
    try {
      const view = await trading.modify(tradingAccount, resting, {
        ...(qty === undefined ? {} : { qty }),
        ...(price === undefined ? {} : { price }),
        ...(stopPrice === undefined ? {} : { triggerPrice: stopPrice }),
        ...(timeInForce === undefined ? {} : { timeInForce }),
        ...(postOnly ? { postOnly: true } : {}),
      });
      if (view === undefined || view.status === 'unknown') {
        await writeError('venue-error', false, 'order modify returned an unknown status');
        return { requestId: call.actionId, status: 'unknown', data: { code: 'venue-error' } };
      }
      const deltaQty = view.filledQty - filledQty;
      if (deltaQty > 0 && view.filledNotional > 0) {
        const deltaNotional = view.filledQty > 0 ? view.filledNotional * deltaQty / view.filledQty : view.filledNotional;
        await writeFill(clientOrderId, {
          qty: deltaQty,
          price: deltaNotional / deltaQty,
          ...(side === undefined ? {} : { side }),
          instrument,
          ...(view.venueOrderId === undefined ? {} : { orderId: view.venueOrderId }),
        });
      }
      const status: OrderStatus = view.status === 'filled' ? 'filled'
        : view.status === 'partial' ? 'partial'
          : view.status === 'canceled' || view.status === 'expired' ? 'canceled'
            : view.status === 'rejected' ? 'rejected'
              : 'ack';
      await writeOrder(clientOrderId, status, {
        instrument,
        ...(side === undefined ? {} : { side }),
        qty: qty ?? rowQty,
        price: price ?? rowPrice,
        ...(view.filledQty > 0 ? { filledQty: view.filledQty } : {}),
        ...(view.venueOrderId === undefined ? {} : { venueOrderId: view.venueOrderId }),
        /* 改单前的基线：成功后才写，界面据此显示「改单 / 原价 → 新价」。 */
        ...(rowQty > 0 ? { previousQty: rowQty } : {}),
        ...(rowPrice > 0 ? { previousPrice: rowPrice } : {}),
      });
      await writeState();
      await writeSnapshot();
      return {
        requestId: call.actionId,
        status: 'accepted',
        data: {
          clientOrderId,
          status: view.status,
          qty: qty ?? rowQty,
          price: price ?? rowPrice,
          ...(view.venueOrderId === undefined ? {} : { venueOrderId: view.venueOrderId }),
        },
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const rowError = record(error);
      const rejected = rowError?.['code'] === 'rejected' || rowError?.['code'] === 'not-covered';
      await writeError(rejected ? 'venue-rejected' : 'venue-error', false, message);
      return {
        requestId: call.actionId,
        status: rejected ? 'rejected' : 'unknown',
        data: { code: rejected ? 'venue-rejected' : 'venue-error', message: redactMessage(message) },
      };
    }
  }

  /**
   * 恢复：按 clientOrderId 回查交易所，只补状态，绝不重发。没有 orderStatus 时退回
   * openOrders 的成员判断；两者都不可用就写 unknown，交给对账关闭。
   */
  async function recover(recovery: { readonly orders: readonly RecoveryOrder[] }): Promise<void> {
    const memo = new Map<string, readonly unknown[] | undefined>();
    for (const order of recovery.orders) {
      const id = order.clientOrderId;
      owned.add(id);
      orderShapes.set(id, { ...order });
      let view: OrderStatusView | undefined;
      if (order.instrument === undefined) continue;
      if (typeof input.trading.orderStatus === 'function') {
        try {
          const resting: RestingOrder = {
            resting: true,
            clientOrderId: id,
            accountId: tradingAccount.id,
            instrument: order.instrument,
            side: order.side ?? 'buy',
            type: 'limit',
            qty: order.qty ?? 0,
            price: order.price ?? 0,
            filledQty: order.filledQty ?? 0,
            ...(order.venueOrderId === undefined ? {} : { venueOrderId: order.venueOrderId }),
            createdAt: 0,
          };
          view = await input.trading.orderStatus(tradingAccount, resting);
        } catch {
          view = undefined;
        }
      }
      if (view === undefined) {
        let open: readonly unknown[] | undefined;
        if (typeof input.trading.openOrders === 'function') {
          if (!memo.has('open')) {
            try { memo.set('open', await input.trading.openOrders(tradingAccount)); } catch { memo.set('open', undefined); }
          }
          open = memo.get('open');
        }
        if (open !== undefined) {
          const openIds = new Set(open.map((row) => record(row)?.['clientOrderId']).filter((value): value is string => typeof value === 'string'));
          await writeOrder(id, openIds.has(id) ? 'ack' : 'unknown', {
            ...(order.qty === undefined ? {} : { qty: order.qty }),
            ...(order.price === undefined ? {} : { price: order.price }),
            ...(order.instrument === undefined ? {} : { instrument: order.instrument }),
            ...(order.side === undefined ? {} : { side: order.side }),
          });
          continue;
        }
        await writeOrder(id, 'unknown');
        continue;
      }
      const filledQty = view.filledQty;
      if (filledQty < (order.filledQty ?? 0)) continue;
      const fee = view.feeNotional;
      const localNotional = order.filledNotional ?? (order.price === undefined ? 0 : order.price * (order.filledQty ?? 0));
      const deltaNotional = view.filledNotional - localNotional;
      const price = filledQty > (order.filledQty ?? 0)
        ? positive(view.incrementalPrice) ?? (deltaNotional > 0 ? deltaNotional / (filledQty - (order.filledQty ?? 0)) : undefined)
        : order.price;
      const extra = {
        ...(view.venueOrderId === undefined ? {} : { venueOrderId: view.venueOrderId }),
        ...(order.qty === undefined ? {} : { qty: order.qty }),
        ...(price === undefined ? {} : { price }),
        ...(order.instrument === undefined ? {} : { instrument: order.instrument }),
        ...(order.side === undefined ? {} : { side: order.side }),
        ...(filledQty > 0 ? { filledQty } : {}),
      };
      const already = order.filledQty ?? 0;
      if (filledQty > already && price !== undefined) {
        const feeDelta = fee === undefined ? undefined : Math.max(0, fee - (order.feeNotional ?? 0));
        await writeFill(id, {
          qty: filledQty - already, price, ...(feeDelta === undefined ? {} : { fee: feeDelta }),
          ...(order.side === undefined ? {} : { side: order.side }),
          ...(order.instrument === undefined ? {} : { instrument: order.instrument }),
          ...(view.venueOrderId === undefined ? {} : { orderId: view.venueOrderId }),
        });
      }
      if (filledQty > already && price === undefined) continue;
      rememberTotals(id, view);
      if (view.status === 'open') await writeOrder(id, 'ack', extra);
      else if (view.status === 'partial') await writeOrder(id, 'partial', extra);
      else if (view.status === 'filled') await writeOrder(id, 'filled', extra);
      else if (view.status === 'canceled') await writeOrder(id, 'canceled', extra);
      else if (view.status === 'expired') await writeOrder(id, 'canceled', extra);
      else if (view.status === 'rejected') await writeOrder(id, 'rejected', extra);
      else await writeOrder(id, 'unknown');
      /* 成交/终态之后必须落一次执行器账本：少了它，重启恢复的是成交前的仓位与挂单。 */
      if (view.status !== 'open') await writeState();
    }
  }

  /**
   * 周期性同步：只写**增量**成交与终态。
   *
   * 与 `recover` 的差别是不能把「查不到」写成 `unknown` —— 每一轮都查一次时，
   * 一张正常挂着的单不该因此变成待人工确认。已成交/已撤/被拒才收口。
   */
  async function syncOrders(sync: {
    readonly orders: readonly RecoveryOrder[];
    readonly knownOrderIds?: readonly string[];
  }): Promise<void> {
    /* 没有 orderStatus 的执行器仍然可以 advance；挂单循环直接跳过。 */
    const orderStatus = input.trading.orderStatus;
    for (const order of sync.orders) {
      if (orderStatus === undefined) break;
      const id = order.clientOrderId;
      if (order.instrument === undefined) continue;
      let view: OrderStatusView | undefined;
      try {
        const resting: RestingOrder = {
          resting: true,
          clientOrderId: id,
          accountId: tradingAccount.id,
          instrument: order.instrument,
          side: order.side ?? 'buy',
          type: 'limit',
          qty: order.qty ?? 0,
          price: order.price ?? 0,
          filledQty: order.filledQty ?? 0,
          ...(order.venueOrderId === undefined ? {} : { venueOrderId: order.venueOrderId }),
          createdAt: 0,
        };
        view = await orderStatus(tradingAccount, resting);
      } catch {
        continue;
      }
      if (view === undefined || view.status === 'unknown') continue;
      const recent = orderShapes.get(id);
      const prior = recent && (recent.filledQty ?? 0) > (order.filledQty ?? 0) ? recent : order;
      const already = prior.filledQty ?? 0;
      const deltaQty = view.filledQty - already;
      if (deltaQty < 0) continue;
      const localNotional = prior.filledNotional ?? (order.price === undefined ? 0 : order.price * already);
      const deltaNotional = view.filledNotional - localNotional;
      const price = positive(view.incrementalPrice) ?? (deltaQty > 0 && deltaNotional > 0 ? deltaNotional / deltaQty : undefined);
      const feeDelta = view.feeNotional === undefined
        ? undefined
        : Math.max(0, view.feeNotional - (prior.feeNotional ?? 0));
      if (deltaQty > 0 && price !== undefined) {
        await writeFill(id, {
          qty: deltaQty,
          price,
          ...(feeDelta === undefined ? {} : { fee: feeDelta }),
          ...(order.side === undefined ? {} : { side: order.side }),
          ...(order.instrument === undefined ? {} : { instrument: order.instrument }),
          ...(view.venueOrderId === undefined ? {} : { orderId: view.venueOrderId }),
        });
      }
      const extra = {
        ...(order.qty === undefined ? {} : { qty: order.qty }),
        ...(order.price === undefined ? {} : { price: order.price }),
        ...(order.instrument === undefined ? {} : { instrument: order.instrument }),
        ...(order.side === undefined ? {} : { side: order.side }),
        ...(view.venueOrderId === undefined ? {} : { venueOrderId: view.venueOrderId }),
        ...(view.filledQty > 0 ? { filledQty: view.filledQty } : {}),
      };
      if (deltaQty > 0 && price === undefined) continue;
      rememberTotals(id, view);
      if (view.status === 'filled') {
        await writeOrder(id, 'filled', extra);
        await writeState();
        if (deltaQty > 0) await writeSnapshot();
      } else if (view.status === 'canceled' || view.status === 'expired') {
        await writeOrder(id, 'canceled', extra);
        await writeState();
        if (deltaQty > 0) await writeSnapshot();
      } else if (view.status === 'rejected') {
        await writeOrder(id, 'rejected', extra);
        await writeState();
        if (deltaQty > 0) await writeSnapshot();
      } else if (deltaQty > 0) {
        await writeOrder(id, 'partial', extra);
        await writeSnapshot();
      }
    }

    if (typeof input.trading.advance !== 'function') return;
    const journaled = new Set(sync.knownOrderIds ?? []);
    const acknowledged = [...new Set([...writtenEffectIds, ...journaled])];
    let effects;
    try {
      effects = await input.trading.advance(tradingAccount, input.executorSessionId, { acknowledged });
    } catch (error) {
      await writeError('paper-advance-failed', true, error instanceof Error ? error.message : String(error));
      return;
    }
    for (const effect of effects) {
      if (!journaled.has(effect.effectId)) {
        const common = {
          orderId: effect.effectId,
          qty: effect.qty,
          price: effect.price,
          instrument: effect.instrument,
          side: effect.side,
          filledQty: effect.qty,
        };
        await writeOrder(effect.effectId, 'filled', {
          ...common,
          orderType: 'market',
          reduceOnly: true,
          source: 'external',
          kind: 'liquidation',
        });
        await writeFill(effect.effectId, {
          qty: effect.qty,
          price: effect.price,
          ...(effect.feeNotional === undefined ? {} : { fee: effect.feeNotional }),
          side: effect.side,
          fillId: `${effect.effectId}:fill`,
          orderId: effect.effectId,
          instrument: effect.instrument,
          source: 'external',
        });
        await write({
          v: 2,
          type: 'risk/liquidation',
          data: {
            executorId: input.executorId,
            accountId: input.account.accountId,
            instrument: effect.instrument,
            currency: effect.currency,
            side: effect.side,
            qty: effect.qty,
            price: effect.price,
            reason: effect.reason,
            clientOrderId: effect.effectId,
            ...(effect.feeNotional === undefined ? {} : { fee: effect.feeNotional }),
            markPrice: effect.detail.markPrice,
            equity: effect.detail.equity,
            maintenanceMargin: effect.detail.maintenanceMargin,
            ...(effect.detail.liquidationPrice === undefined ? {} : { liquidationPrice: effect.detail.liquidationPrice }),
            ...(effect.detail.badDebt === undefined ? {} : { badDebt: effect.detail.badDebt }),
            at: effect.at,
          },
        });
        for (const clientOrderId of effect.canceledOrderIds ?? []) {
          await writeOrder(clientOrderId, 'canceled');
        }
      }
      // 即使去重命中也要写快照/状态：崩在 fill 与 state 之间时靠这里收敛。
      await writeSnapshot();
      writtenEffectIds.add(effect.effectId);
    }
  }

  /**
   * stop 收口：撤掉交易所侧仍 open 的单。没有 openOrders / cancel 的执行器什么都不做；
   * 单条失败写 error/raised 后继续，不能因为一张单撤不掉就把其余单留在市场上。
   */
  async function drain(): Promise<void> {
    const openOrders = input.trading.openOrders;
    if (typeof openOrders !== 'function' || typeof input.trading.cancel !== 'function') return;
    let rows: readonly unknown[];
    try {
      rows = await openOrders(tradingAccount);
    } catch {
      return;
    }
    for (const row of rows) {
      const clientOrderId = record(row)?.['clientOrderId'];
      if (typeof clientOrderId !== 'string' || clientOrderId === '') continue;
      if (mode !== 'paper' && !owned.has(clientOrderId)) continue;
      try {
        await cancelAndRecord(clientOrderId);
      } catch (error) {
        await writeError(
          'cancel-failed', true,
          error instanceof Error ? error.message : String(error),
        );
      }
    }
  }

  async function configureAccount(call: ActionCall, field: 'marginMode' | 'positionMode'): Promise<ExecutorReceipt> {
    const configure = input.trading.configureAccount;
    if (typeof configure !== 'function') return badArgs(`${call.name} is not supported`, call.actionId);
    const args = record(call.args);
    if (args === undefined) return badArgs('args must be an object', call.actionId);
    const instrument = typeof args['instrument'] === 'string' && args['instrument'] !== '' ? args['instrument'] : undefined;
    if (field === 'marginMode') {
      const marginMode = args['marginMode'];
      if (marginMode !== 'cross' && marginMode !== 'isolated') return badArgs('marginMode must be cross or isolated', call.actionId);
      try {
        await configure(tradingAccount, { ...(instrument === undefined ? {} : { instrument }), marginMode });
      } catch (error) {
        await writeError('account-configure-failed', true, error instanceof Error ? error.message : String(error));
        return { requestId: call.actionId, status: 'rejected', data: { code: 'account-configure-failed' } };
      }
      tradingAccount = { ...tradingAccount, marginMode };
      await write({ v: 2, type: 'account/config', data: { executorId: input.executorId, accountId: tradingAccount.id, marginMode } });
      return { requestId: call.actionId, status: 'accepted', data: { marginMode } };
    }
    const positionMode = args['positionMode'];
    if (positionMode !== 'one-way' && positionMode !== 'hedge') return badArgs('positionMode must be one-way or hedge', call.actionId);
    try {
      await configure(tradingAccount, { ...(instrument === undefined ? {} : { instrument }), positionMode });
    } catch (error) {
      await writeError('account-configure-failed', true, error instanceof Error ? error.message : String(error));
      return { requestId: call.actionId, status: 'rejected', data: { code: 'account-configure-failed' } };
    }
    tradingAccount = { ...tradingAccount, positionMode };
    await write({ v: 2, type: 'account/config', data: { executorId: input.executorId, accountId: tradingAccount.id, positionMode } });
    return { requestId: call.actionId, status: 'accepted', data: { positionMode } };
  }

  async function orderFormOf(request: { readonly ticker: string }): Promise<OrderForm | null> {
    const build = input.trading.orderForm;
    if (build === undefined) return null;
    const form = await build.call(input.trading, { account: tradingAccount, ticker: request.ticker });
    if (form === undefined) return null;
    const normalized = normalizeOrderForm(form);
    if (normalized === undefined) throw new Error('order-form-invalid');
    return normalized;
  }

  function amountOf(value: string | undefined): number | undefined {
    if (value === undefined || value === '') return undefined;
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
  }

  async function previewOrderOf(request: OrderFormPreviewRequest): Promise<OrderFormPreview | null> {
    const preview = input.trading.previewOrder;
    if (preview === undefined) return null;
    const notional = typeof request.notional === 'number' && Number.isFinite(request.notional) && request.notional > 0
      ? request.notional
      : undefined;
    if (request.notional !== undefined && notional === undefined) return { ok: false, issues: ['bad-notional'] };
    const qtyArg = amountOf(request.qty);
    if (qtyArg === undefined && notional === undefined) return { ok: false, issues: ['bad-qty'] };
    const price = amountOf(request.price);
    const groupClass: OrderClass | undefined = request.type === 'bracket' || request.type === 'oco' || request.type === 'oto' ? request.type : undefined;
    const limitLike = request.type === 'limit' || request.type === 'stop-limit' || request.type === 'take-profit-limit'
      || request.type === 'oco' || ((request.type === 'bracket' || request.type === 'oto') && price !== undefined);
    const marketLike = request.type === 'market' || request.type === 'stop-market'
      || request.type === 'take-profit-market' || request.type === 'trailing-stop' || request.type === 'notional'
      || ((request.type === 'bracket' || request.type === 'oto') && price === undefined);
    if (!limitLike && !marketLike) return { ok: false, issues: ['unsupported-order-type'] };
    if (notional !== undefined && !(input.trading.orderEntryTypes ?? []).includes('notional')) {
      return { ok: false, issues: ['unsupported-order-type'] };
    }
    if (groupClass !== undefined && !(input.trading.orderEntryTypes ?? []).includes(groupClass)) {
      return { ok: false, issues: ['unsupported-order-type'] };
    }
    const referencePrice = amountOf(request.referencePrice) ?? price;
    if (limitLike && price === undefined) return { ok: false, issues: ['bad-price'] };
    if (marketLike && referencePrice === undefined) return { ok: false, issues: ['bad-price'] };
    const takeProfitPrice = amountOf(request.takeProfitPrice);
    if (request.takeProfitPrice !== undefined && takeProfitPrice === undefined) return { ok: false, issues: ['bad-take-profit'] };
    const stopLossPrice = amountOf(request.stopLossPrice);
    if (request.stopLossPrice !== undefined && stopLossPrice === undefined) return { ok: false, issues: ['bad-stop-loss'] };
    const stopLossLimitPrice = amountOf(request.stopLossLimitPrice);
    if (request.stopLossLimitPrice !== undefined && stopLossLimitPrice === undefined) return { ok: false, issues: ['bad-stop-loss'] };
    if (groupClass === undefined && (takeProfitPrice !== undefined || stopLossPrice !== undefined || stopLossLimitPrice !== undefined)) {
      return { ok: false, issues: ['unsupported-order-type'] };
    }
    if (groupClass === 'bracket' && (takeProfitPrice === undefined || stopLossPrice === undefined)) {
      return { ok: false, issues: ['bracket requires takeProfitPrice and stopLossPrice'] };
    }
    if (groupClass === 'oco' && stopLossPrice === undefined) return { ok: false, issues: ['oco requires stopLossPrice'] };
    if (groupClass === 'oto' && Number(takeProfitPrice !== undefined) + Number(stopLossPrice !== undefined) !== 1) {
      return { ok: false, issues: ['oto requires exactly one of takeProfitPrice or stopLossPrice'] };
    }
    const instrument = orderInstrumentRefOf({
      venue: input.trading.venue ?? input.account.venue,
      ticker: request.ticker,
      ...((input.marketType ?? input.trading.marketType) === undefined ? {} : { market: input.marketType ?? input.trading.marketType }),
    }, input.marketType ?? input.trading.marketType);
    if (instrument === undefined) return { ok: false, issues: ['instrument-identity-missing'] };
    const qty = qtyArg ?? (notional !== undefined && referencePrice !== undefined && referencePrice > 0
      ? Math.floor((notional / referencePrice) * 1e9) / 1e9
      : undefined);
    if (qty === undefined || qty <= 0) return { ok: false, issues: ['bad-qty'] };
    const base = {
      clientOrderId: `preview:${request.accountId}:${request.ticker}`,
      executorSessionId: input.executorSessionId,
      accountId: tradingAccount.id,
      instrument,
      side: request.side,
      qty,
      ...(notional === undefined ? {} : { notional }),
      ...(groupClass === undefined
        ? {}
        : {
          orderClass: groupClass,
          ...(takeProfitPrice === undefined && groupClass !== 'oco'
            ? {}
            : { takeProfit: { limitPrice: takeProfitPrice ?? price! } }),
          ...(stopLossPrice === undefined
            ? {}
            : { stopLoss: { stopPrice: stopLossPrice, ...(stopLossLimitPrice === undefined ? {} : { limitPrice: stopLossLimitPrice }) } }),
        }),
      basis: 'order-preview',
      ...(request.leverage === undefined ? {} : { leverage: request.leverage }),
      ...(request.reduceOnly === true ? { reduceOnly: true } : {}),
      ...(request.session === undefined ? {} : { session: request.session }),
      ...(request.type === 'take-profit-limit' || request.type === 'take-profit-market' ? { stopKind: 'take-profit' as const } : {}),
    };
    const intent: OrderIntent = limitLike
      ? { ...base, type: 'limit', limitPrice: price! }
      : { ...base, type: 'market', referencePrice: referencePrice! };
    const result = await preview.call(input.trading, intent, tradingAccount);
    if (result === undefined) return null;
    const issues = result.issues === undefined ? [] : [...new Set(result.issues)];
    return {
      ok: issues.length === 0,
      qty: result.qty,
      price: result.price,
      notional: result.notional,
      ...(result.fee === undefined ? {} : { fee: result.fee }),
      ...(issues.length === 0 ? {} : { issues }),
    };
  }

  const worker = createExecutorWorker({
    executorId: input.executorId,
    pluginId: input.pluginId,
    kind: input.kind,
    account: input.account,
    actions: () => actions,
    restore: input.restore,
    now,
    drain,
    recover,
    syncOrders,
    ...(input.append === undefined ? {} : { append: input.append }),
    execute: (call) => call.name === 'order.cancel' ? cancel(call)
      : call.name === 'order.sync' ? sync(call)
        : call.name === 'order.modify' ? modify(call)
          : call.name === 'account.setMarginMode' ? configureAccount(call, 'marginMode')
            : call.name === 'account.setPositionMode' ? configureAccount(call, 'positionMode')
              : place(call),
  });
  let closePromise: Promise<void> | undefined;
  return {
    executorId: worker.executorId,
    pluginId: worker.pluginId,
    kind: worker.kind,
    account: worker.account,
    actions: () => actions,
    inbox: () => worker.inbox(),
    claim: (admission) => worker.claim(admission),
    submit: (call) => worker.submit(call),
    pumpOne: (authorize) => worker.pumpOne(authorize),
    // 接入即公布一次账户事实：账本在执行器手里时，不报就没有持仓/余额可读。
    prime: () => writeSnapshot(),
    orderForm: orderFormOf,
    previewOrder: previewOrderOf,
    drain: () => worker.drain?.() ?? Promise.resolve(),
    recover: (input) => worker.recover?.(input) ?? Promise.resolve(),
    syncOrders: (input) => worker.syncOrders?.(input) ?? Promise.resolve(),
    ...(input.trading.watch === undefined ? {} : {
      watch: (onEvent: (event: ExecutorAccountEvent) => void) => input.trading.watch!(tradingAccount, onEvent),
    }),
    close: () => {
      if (closePromise === undefined) {
        closePromise = (async () => { await worker.close(); input.onClose?.(); })();
      }
      return closePromise;
    },
  };
}
