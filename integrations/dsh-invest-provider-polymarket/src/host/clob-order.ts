// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 订单金额 / 请求体 / 查询与成交映射（纯函数，离线可测）。
 *
 * 金额规则照官方 `getOrderRawAmounts` 与 Place Orders 的精度表：
 * tick 决定 price/size/amount 的小数位，size **向下取整到 2 位**；BUY 的
 * makerAmount 是 USDC、takerAmount 是份额，SELL 相反；两者都以 6 位小数的
 * 整数字符串传给 CLOB。
 *
 * 证据（2026-12-22）：https://docs.polymarket.com/trading/place-orders.md
 * 以及 `Polymarket/clob-client-v2` 的 `roundingConfig.ts` / `getOrderRawAmounts.ts`。
 *
 * @module dsh-invest-provider-polymarket/host/clob-order
 */

import type { OrderFill, OrderInstrumentRef, OrderStatusView } from 'dsh-invest';
import { ZERO_BYTES32, type PolymarketOrderFields } from './clob-signing.ts';
import { executionError } from './execution-error.ts';
import { finiteNumberOf } from './parse.ts';

/** tickSize → 各字段允许的小数位（官方表）。 */
export const POLYMARKET_ROUNDING: Readonly<Record<string, { readonly price: number; readonly size: number; readonly amount: number }>> = Object.freeze({
  '0.1': { price: 1, size: 2, amount: 3 },
  '0.01': { price: 2, size: 2, amount: 4 },
  '0.005': { price: 3, size: 2, amount: 5 },
  '0.0025': { price: 4, size: 2, amount: 6 },
  '0.001': { price: 3, size: 2, amount: 5 },
  '0.0001': { price: 4, size: 2, amount: 6 },
});

/** 算法需要的 tick 配置。 */
export interface TickRule {
  readonly tickSize: string;
  readonly priceDecimals: number;
  readonly sizeDecimals: number;
  readonly amountDecimals: number;
}

const SIX = 10n ** 6n;
const SIZE_SCALE = 10n ** 2n;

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

/**
 * 归一 tick size 并取出精度表；不支持的 tick 直接拒单。
 * @param tickSize - `0.1` / `0.01` / `0.005` / `0.0025` / `0.001` / `0.0001`。
 * @returns tick 规则。
 */
export function tickRuleOf(tickSize: string | number): TickRule {
  const value = typeof tickSize === 'number' ? tickSize : Number(String(tickSize).trim());
  if (!Number.isFinite(value) || value <= 0) {
    throw executionError('rejected', 'polymarket-tick-size-invalid');
  }
  for (const [key, rule] of Object.entries(POLYMARKET_ROUNDING)) {
    if (Math.abs(Number(key) - value) <= 1e-12) {
      return {
        tickSize: key,
        priceDecimals: rule.price,
        sizeDecimals: rule.size,
        amountDecimals: rule.amount,
      };
    }
  }
  throw executionError('rejected', `polymarket-tick-size-unsupported: ${String(tickSize)}`);
}

/** 订单金额计算的输入。 */
export interface OrderAmountInput {
  readonly side: 'buy' | 'sell';
  readonly price: number;
  readonly size: number;
  readonly tickSize: string | number;
  readonly minOrderSize?: number;
}

/** 订单金额结果（6 位小数的整数字符串）。 */
export interface OrderAmounts {
  readonly makerAmount: string;
  readonly takerAmount: string;
  /** 向下取整到 size 精度后的份额。 */
  readonly size: number;
  /** 按 tick 对齐的限价。 */
  readonly price: number;
  readonly notional: number;
  readonly tick: TickRule;
}

function toFixedDecimalText(value: number): string {
  // 价格/份额来自 JS number；先固定成普通十进制（避免 1e-4 的指数写法）。
  return value.toFixed(12).replace(/0+$/, '').replace(/\.$/, '');
}

function scaledUnitsOf(value: number, decimals: number): bigint {
  const text = toFixedDecimalText(value);
  const [integer = '0', fraction = ''] = text.split('.');
  const digits = `${integer}${(fraction + '0'.repeat(decimals)).slice(0, decimals)}`;
  return BigInt(digits === '' ? '0' : digits);
}

/**
 * 把一份意图的价格/份额翻成 CLOB 的 makerAmount / takerAmount。
 *
 * 价格必须落在 tick 网格上、且在 `[tick, 1-tick]`；份额向下取整到 2 位后
 * 必须满足 min_order_size。这里不做隐式取整：不在网格上的价格直接拒单。
 * @param input - 方向、价格、份额、tick 与最小下单量。
 * @returns 金额（6 位小数的整数字符串）与规整后的价格/份额。
 */
export function orderAmountsOf(input: OrderAmountInput): OrderAmounts {
  if (!Number.isFinite(input.price) || input.price <= 0 || input.price >= 1) {
    throw executionError('rejected', 'polymarket-price-out-of-range');
  }
  if (!Number.isFinite(input.size) || input.size <= 0) {
    throw executionError('rejected', 'polymarket-size-invalid');
  }
  const tick = tickRuleOf(input.tickSize);
  const priceScale = 10 ** tick.priceDecimals;
  const priceUnits = Math.round(input.price * priceScale);
  if (Math.abs(priceUnits / priceScale - input.price) > 1e-9) {
    throw executionError('rejected', `polymarket-price-not-on-tick: tick ${tick.tickSize}`);
  }
  const tickUnits = Math.round(Number(tick.tickSize) * priceScale);
  if (tickUnits <= 0) throw executionError('rejected', 'polymarket-tick-size-invalid');
  if (priceUnits % tickUnits !== 0) {
    throw executionError('rejected', `polymarket-price-not-on-tick: tick ${tick.tickSize}`);
  }
  if (priceUnits < tickUnits || priceUnits > priceScale - tickUnits) {
    throw executionError('rejected', `polymarket-price-out-of-range: tick ${tick.tickSize}`);
  }

  const sizeUnits = scaledUnitsOf(input.size, tick.sizeDecimals);
  if (sizeUnits <= 0n) throw executionError('rejected', 'polymarket-size-too-small');
  const roundedSize = Number(sizeUnits) / 100;
  if (input.minOrderSize !== undefined && Number.isFinite(input.minOrderSize) && input.minOrderSize > 0) {
    if (roundedSize + 1e-9 < input.minOrderSize) {
      throw executionError('rejected', `polymarket-order-below-min-size: ${String(input.minOrderSize)} shares`);
    }
  }

  const priceUnitsBig = BigInt(priceUnits);
  const amountScale = tick.priceDecimals + 2;
  if (tick.amountDecimals !== amountScale) {
    throw executionError('rejected', 'polymarket-tick-rounding-inconsistent');
  }
  const amountUnits = priceUnitsBig * sizeUnits;
  const six = 6 - tick.amountDecimals;
  const notional6 = amountUnits * 10n ** BigInt(six);
  const shares6 = sizeUnits * (SIX / SIZE_SCALE);
  if (notional6 <= 0n || shares6 <= 0n) throw executionError('rejected', 'polymarket-amount-zero');

  const makerAmount = input.side === 'buy' ? notional6 : shares6;
  const takerAmount = input.side === 'buy' ? shares6 : notional6;
  return {
    makerAmount: makerAmount.toString(),
    takerAmount: takerAmount.toString(),
    size: roundedSize,
    price: Number(priceUnits) / priceScale,
    notional: Number(notional6) / 1e6,
    tick,
  };
}

/** 订单类型（CLOB 的 orderType）。 */
export type ClobOrderType = 'GTC' | 'GTD' | 'FAK' | 'FOK';

/**
 * 核心 `timeInForce` → CLOB orderType。
 *
 * limit：缺省 GTC，IOC → FAK，FOK → FOK；market：缺省/ GTC / IOC → FAK，FOK → FOK。
 * CLOB 没有独立的 IOC 类型，FAK 就是它的 fill-and-kill。
 * @param input - 意图类型、生效方式与 postOnly。
 * @returns CLOB 的 orderType。
 */
export function clobOrderTypeOf(input: {
  readonly type: 'limit' | 'market';
  readonly timeInForce?: 'GTC' | 'IOC' | 'FOK';
  readonly postOnly?: boolean;
}): ClobOrderType {
  if (input.postOnly === true) {
    if (input.type !== 'limit') throw executionError('rejected', 'polymarket-post-only-requires-limit');
    if (input.timeInForce === 'IOC' || input.timeInForce === 'FOK') {
      throw executionError('rejected', 'polymarket-post-only-requires-gtc');
    }
    return 'GTC';
  }
  if (input.type === 'market') {
    return input.timeInForce === 'FOK' ? 'FOK' : 'FAK';
  }
  if (input.timeInForce === 'FOK') return 'FOK';
  if (input.timeInForce === 'IOC') return 'FAK';
  return 'GTC';
}

/** `/order` 的 wire body。 */
export interface OrderWireBody {
  readonly deferExec: boolean;
  readonly postOnly?: boolean;
  readonly owner: string;
  readonly orderType: ClobOrderType;
  readonly order: {
    readonly salt: number;
    readonly maker: string;
    readonly signer: string;
    readonly tokenId: string;
    readonly makerAmount: string;
    readonly takerAmount: string;
    readonly side: 'BUY' | 'SELL';
    readonly signatureType: number;
    readonly timestamp: string;
    readonly expiration: string;
    readonly metadata: string;
    readonly builder: string;
    readonly signature: string;
  };
}

/**
 * 拼出要 POST 给 `/order` 的 body（`expiration` 只在 wire body、不在签名结构里）。
 * @param input - 已签名订单与 orderType/owner/postOnly。
 * @returns JSON 可序列化 body。
 */
export function orderWireBodyOf(input: {
  readonly order: PolymarketOrderFields;
  readonly signature: string;
  readonly owner: string;
  readonly orderType: ClobOrderType;
  readonly expiration?: string | number;
  readonly postOnly?: boolean;
}): OrderWireBody {
  const salt = Number(input.order.salt);
  if (!Number.isSafeInteger(salt) || salt < 0) {
    throw executionError('rejected', 'polymarket-order-salt-unsafe');
  }
  const expiration = input.expiration === undefined ? '0' : String(input.expiration);
  if (input.orderType === 'GTD' && expiration === '0') {
    throw executionError('rejected', 'polymarket-gtd-needs-expiration');
  }
  if (input.orderType !== 'GTD' && expiration !== '0') {
    throw executionError('rejected', 'polymarket-expiration-only-for-gtd');
  }
  if (input.postOnly === true && (input.orderType === 'FAK' || input.orderType === 'FOK')) {
    throw executionError('rejected', 'polymarket-post-only-unsupported-for-immediate-order');
  }
  return {
    deferExec: false,
    ...(input.postOnly === true ? { postOnly: true } : {}),
    owner: input.owner,
    orderType: input.orderType,
    order: {
      salt,
      maker: input.order.maker,
      signer: input.order.signer,
      tokenId: input.order.tokenId,
      makerAmount: input.order.makerAmount,
      takerAmount: input.order.takerAmount,
      side: input.order.side === 'buy' ? 'BUY' : 'SELL',
      signatureType: input.order.signatureType,
      timestamp: input.order.timestamp,
      expiration,
      metadata: input.order.metadata ?? ZERO_BYTES32,
      builder: input.order.builder ?? ZERO_BYTES32,
      signature: input.signature,
    },
  };
}

/**
 * CLOB 状态（大写）→ 核心状态。`LIVE` 的 partial 由调用方结合 size_matched 再分。
 * @param raw - 上游 status。
 * @returns 核心状态。
 */
export function clobStatusOf(raw: unknown): OrderStatusView['status'] {
  const status = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  switch (status) {
    case 'LIVE':
    case 'DELAYED':
      return 'open';
    case 'MATCHED':
      return 'filled';
    case 'CANCELED':
    case 'CANCELLED':
    case 'CANCELED_MARKET_RESOLVED':
      return 'canceled';
    case 'EXPIRED':
      return 'expired';
    case 'INVALID':
    case 'REJECTED':
      return 'rejected';
    default:
      return 'unknown';
  }
}

function isTerminal(status: OrderStatusView['status']): boolean {
  return status === 'filled' || status === 'canceled' || status === 'expired' || status === 'rejected';
}

/**
 * 把一条 CLOB 订单响应折成 `OrderStatusView`（累计成交）。
 *
 * `MATCHED` 在 CLOB v2 是「入场时成交，剩余已取消」；所以未全成时标 partial
 * （GTC/GTD 的剩余可能还在簿上）或 canceled（FAK/FOK 的剩余已被取消）。
 * @param raw - `/data/order` 或 `/data/orders` 的一行。
 * @returns 状态视图；形状坏了返回 undefined。
 */
export function orderStatusViewOf(raw: unknown): OrderStatusView | undefined {
  const row = recordOf(raw);
  if (row === undefined) return undefined;
  const filledQty = finiteNumberOf(row['size_matched']) ?? finiteNumberOf(row['filled_qty']) ?? 0;
  const originalSize = finiteNumberOf(row['original_size']);
  const price = finiteNumberOf(row['price']) ?? 0;
  const orderType = (textOf(row['order_type']) ?? textOf(row['orderType']) ?? '').toUpperCase();
  let status = clobStatusOf(row['status']);
  if (status === 'open' && filledQty > 0) status = 'partial';
  if (status === 'filled' && originalSize !== undefined && filledQty + 1e-9 < originalSize) {
    status = orderType === 'GTC' || orderType === 'GTD' ? 'partial' : 'canceled';
  }
  const venueOrderId = textOf(row['id']) ?? textOf(row['orderID']) ?? textOf(row['orderId']);
  return {
    status,
    filledQty,
    filledNotional: filledQty * price,
    ...(venueOrderId === undefined ? {} : { venueOrderId }),
  };
}

/**
 * 映射后的挂单行（`OpenOrderView` 没有从 `dsh-invest` 根导出，这里按契约结构重述；
 * `id` 是给核心 `idOf` 的兼容别名）。
 */
export interface PolymarketOpenOrder {
  readonly clientOrderId: string;
  readonly instrument?: OrderInstrumentRef;
  readonly side?: 'buy' | 'sell';
  readonly qty?: number;
  readonly price?: number;
  readonly filledQty: number;
  readonly status: OrderStatusView['status'];
  readonly venueOrderId?: string;
  readonly type?: 'limit' | 'market';
  readonly triggerPrice?: number;
  readonly stale?: boolean;
  readonly id?: string;
}

/**
 * `/data/orders` 行 → 核心的挂单表行。
 *
 * 已经终结（filled/canceled/expired/rejected）的行返回 undefined —— 它们不是
 * 挂单。`clientOrderId` 应尽量传本进程/local 映射里的 id；没有时退回 venue id。
 * @param raw - 一行。
 * @param options - 已知的本地 id 与标的。
 * @returns 挂单行或 undefined。
 */
export function openOrderOf(
  raw: unknown,
  options: {
    readonly clientOrderId?: string;
    readonly instrument?: OrderInstrumentRef;
  } = {},
): PolymarketOpenOrder | undefined {
  const row = recordOf(raw);
  if (row === undefined) return undefined;
  const id = textOf(row['id']);
  if (id === undefined) return undefined;
  const status = orderStatusViewOf(row)?.status ?? 'unknown';
  if (isTerminal(status)) return undefined;
  const sideRaw = (textOf(row['side']) ?? '').toLowerCase();
  const side = sideRaw === 'buy' || sideRaw === 'sell' ? sideRaw : undefined;
  const originalSize = finiteNumberOf(row['original_size']);
  const price = finiteNumberOf(row['price']);
  const filledQty = finiteNumberOf(row['size_matched']) ?? 0;
  const orderType = (textOf(row['order_type']) ?? '').toUpperCase();
  return {
    clientOrderId: options.clientOrderId ?? id,
    ...(options.instrument === undefined ? {} : { instrument: options.instrument }),
    ...(side === undefined ? {} : { side }),
    ...(originalSize === undefined ? {} : { qty: originalSize }),
    ...(price === undefined ? {} : { price }),
    filledQty,
    status,
    venueOrderId: id,
    id,
    ...(orderType === '' ? {} : { type: orderType === 'GTC' || orderType === 'GTD' ? 'limit' : 'market' }),
  };
}

/** 一条成交行拆出的「我方」腿。 */
export interface PolymarketTradeLeg {
  readonly tradeId: string;
  readonly venueOrderId?: string;
  readonly conditionId?: string;
  readonly assetId?: string;
  readonly outcome?: string;
  readonly side: 'buy' | 'sell';
  readonly qty: number;
  readonly price: number;
  readonly at: number;
  readonly status?: string;
  readonly transactionHash?: string;
}

function timeMillisOf(value: unknown): number {
  const numeric = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN;
  if (Number.isFinite(numeric)) return numeric < 1e12 ? numeric * 1000 : numeric;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function sideOf(value: unknown): 'buy' | 'sell' | undefined {
  const text = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return text === 'buy' || text === 'sell' ? text : undefined;
}

/**
 * 一条 `/data/trades` 行里属于 `makerAddress` 的成交腿。
 *
 * `trader_side: TAKER` 时整行属于我方；`MAKER` 时在 `maker_orders` 里按
 * `maker_address` 找出我方的几条。缺 `maker_orders` 的旧响应只在行本身
 * `maker_address` 匹配时退回整行。
 * @param raw - 一条 trade。
 * @param makerAddress - 我方持有地址。
 * @returns 我方的成交腿。
 */
export function tradeLegsOf(raw: unknown, makerAddress: string): PolymarketTradeLeg[] {
  const row = recordOf(raw);
  if (row === undefined) return [];
  const tradeId = textOf(row['id']);
  if (tradeId === undefined) return [];
  const conditionId = textOf(row['market']) ?? textOf(row['condition_id']);
  const at = timeMillisOf(row['match_time'] ?? row['matched_at'] ?? row['timestamp']);
  const status = textOf(row['status']);
  if (status?.toUpperCase() === 'FAILED') return [];
  const transactionHash = textOf(row['transaction_hash']);
  const outcome = textOf(row['outcome']);
  const assetId = textOf(row['asset_id']);
  const traderSide = (textOf(row['trader_side']) ?? '').toUpperCase();
  const ours = makerAddress.trim().toLowerCase();
  const tags = {
    ...(conditionId === undefined ? {} : { conditionId }),
    ...(outcome === undefined ? {} : { outcome }),
    ...(status === undefined ? {} : { status }),
    ...(transactionHash === undefined ? {} : { transactionHash }),
    at,
  };

  if (traderSide === 'MAKER') {
    const makerOrders = Array.isArray(row['maker_orders']) ? row['maker_orders'] : [];
    const legs: PolymarketTradeLeg[] = [];
    for (const item of makerOrders) {
      const order = recordOf(item);
      if (order === undefined) continue;
      const maker = (textOf(order['maker_address']) ?? '').toLowerCase();
      if (maker !== ours) continue;
      const side = sideOf(order['side']);
      const qty = finiteNumberOf(order['matched_amount']);
      const price = finiteNumberOf(order['price']);
      if (side === undefined || qty === undefined || price === undefined || qty <= 0) continue;
      const venueOrderId = textOf(order['order_id']);
      const orderAsset = textOf(order['asset_id']) ?? assetId;
      const orderOutcome = textOf(order['outcome']) ?? outcome;
      legs.push({
        tradeId,
        ...(venueOrderId === undefined ? {} : { venueOrderId }),
        ...(orderAsset === undefined ? {} : { assetId: orderAsset }),
        ...(orderOutcome === undefined ? {} : { outcome: orderOutcome }),
        side,
        qty,
        price,
        ...tags,
      });
    }
    if (makerOrders.length > 0) return legs;
    // 旧响应/无 maker_orders：只有行本身属于我方时才退回整行。
    if ((textOf(row['maker_address']) ?? '').toLowerCase() !== ours) return [];
  } else if (traderSide !== 'TAKER' && (textOf(row['maker_address']) ?? '').toLowerCase() !== ours) {
    return [];
  }

  const side = sideOf(row['side']);
  const qty = finiteNumberOf(row['size']);
  const price = finiteNumberOf(row['price']);
  if (side === undefined || qty === undefined || price === undefined || qty <= 0) return [];
  const venueOrderId = textOf(row['taker_order_id']) ?? textOf(row['order_id']);
  return [{
    tradeId,
    ...(venueOrderId === undefined ? {} : { venueOrderId }),
    ...(assetId === undefined ? {} : { assetId }),
    ...tags,
    side,
    qty,
    price,
  }];
}

/** Data API `/v2/positions` 的一条 → 核心需要的中间值。 */
export interface PolymarketPositionRow {
  readonly conditionId?: string;
  readonly outcomeIndex?: number;
  readonly assetId: string;
  readonly outcome?: string;
  readonly qty: number;
  readonly avgPrice: number;
  readonly markPrice: number;
  readonly notional: number;
}

/**
 * 解析一条 Data API v2 持仓行；空仓/坏行返回 undefined。
 * @param raw - 一行 JSON。
 * @returns 中间值。
 */
export function positionRowOf(raw: unknown): PolymarketPositionRow | undefined {
  const row = recordOf(raw);
  if (row === undefined) return undefined;
  const assetId = textOf(row['token_id']) ?? textOf(row['asset_id']);
  if (assetId === undefined) return undefined;
  const qty = finiteNumberOf(row['current_size']) ?? finiteNumberOf(row['size']);
  if (qty === undefined || qty <= 0) return undefined;
  const avgPrice = finiteNumberOf(row['avg_price']);
  const markPrice = finiteNumberOf(row['current_price']);
  if (avgPrice === undefined || markPrice === undefined || avgPrice < 0 || markPrice < 0) return undefined;
  const notional = finiteNumberOf(row['current_value']) ?? qty * markPrice;
  const conditionId = textOf(row['condition_id']) ?? textOf(row['conditionId']);
  const rawIndex = finiteNumberOf(row['outcome_index']);
  const outcomeIndex = rawIndex !== undefined && Number.isInteger(rawIndex) && rawIndex >= 0 && rawIndex !== 999
    ? rawIndex
    : undefined;
  const outcome = textOf(row['outcome']);
  return {
    ...(conditionId === undefined ? {} : { conditionId }),
    ...(outcomeIndex === undefined ? {} : { outcomeIndex }),
    assetId,
    ...(outcome === undefined ? {} : { outcome }),
    qty,
    avgPrice,
    markPrice,
    notional,
  };
}

/** `GET /balance-allowance` 的解析结果。 */
export interface PolymarketBalanceAllowance {
  readonly balanceRaw: string;
  /** 抵押品（pUSD，1:1 美元）余额。 */
  readonly balance: number;
  readonly allowances: Readonly<Record<string, string>>;
}

/**
 * 解析 `GET /balance-allowance`。
 * @param body - JSON。
 * @returns 余额（6 位小数）、allowances 原样；形状不对时 undefined。
 */
export function balanceAllowanceOf(body: unknown): PolymarketBalanceAllowance | undefined {
  const row = recordOf(body);
  if (row === undefined) return undefined;
  const balanceText = textOf(row['balance']);
  if (balanceText === undefined || !/^\d+$/.test(balanceText)) return undefined;
  const balanceRaw = balanceText.replace(/^0+(?=\d)/, '');
  const balance = Number(balanceRaw) / 1e6;
  if (!Number.isFinite(balance)) return undefined;
  const allowancesSource = recordOf(row['allowances']);
  const allowances: Record<string, string> = {};
  if (allowancesSource !== undefined) {
    for (const [key, value] of Object.entries(allowancesSource)) {
      const text = textOf(value);
      if (text !== undefined) allowances[key.toLowerCase()] = text;
    }
  }
  return { balanceRaw, balance, allowances };
}

/**
 * 把一条成交腿映射成核心 `OrderFill`（调用方负责补 instrument / account / client id）。
 * @param leg - 成交腿。
 * @param base - 其余字段。
 * @returns OrderFill（附带原始 trade id / 状态 / 交易哈希）。
 */
export function fillOfTradeLeg(
  leg: PolymarketTradeLeg,
  base: {
    readonly clientOrderId: string;
    readonly accountId: string;
    readonly instrument: OrderFill['instrument'];
  },
): OrderFill & { readonly status?: string; readonly transactionHash?: string; readonly tradeId: string } {
  return {
    clientOrderId: base.clientOrderId,
    ...(leg.venueOrderId === undefined ? {} : { venueOrderId: leg.venueOrderId }),
    fillId: leg.tradeId,
    accountId: base.accountId,
    instrument: base.instrument,
    side: leg.side,
    qty: leg.qty,
    price: leg.price,
    notional: leg.qty * leg.price,
    at: leg.at,
    tradeId: leg.tradeId,
    ...(leg.status === undefined ? {} : { status: leg.status }),
    ...(leg.transactionHash === undefined ? {} : { transactionHash: leg.transactionHash }),
  };
}
