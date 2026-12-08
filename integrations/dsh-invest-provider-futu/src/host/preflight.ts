/** OpenD 股票委托的只读校验。使用现金与现有持仓上限，不用融资融券额度。 */
import type { ExecutionMode, OrderIntent } from 'dsh-invest';
import { CMD_GET_MAX_TRD_QTYS, CMD_GET_SECURITY_SNAPSHOT } from '../shared/descriptor.ts';
import type { FutuClient } from './client.ts';
import { bytesField, doubleField, fieldsOf, numberField, textOf, Writer, type Field } from './proto.ts';
import { futuSymbolOf } from './symbol.ts';

export class InvalidTrade extends Error {}

/** 使用十进制毫单位，过滤浮点表示造成的末位噪音，不向任一方向修价。 */
function scaled(value: number, scale = 1000): number | undefined {
  const n = value * scale;
  const integer = Math.round(n);
  return Number.isSafeInteger(integer) && integer > 0 && Math.abs(n - integer) < 1e-7 ? integer : undefined;
}

export function stockPreview(intent: OrderIntent, mode: ExecutionMode) {
  const issues: string[] = [];
  const symbol = futuSymbolOf(intent.instrument.ticker);
  const china = symbol?.market === 'SH' || symbol?.market === 'SZ';
  const price = intent.type === 'limit' ? intent.limitPrice : intent.referencePrice;
  const amount = scaled(price);
  if (!symbol) issues.push('futu-invalid-symbol');
  if (intent.side !== 'buy' && intent.side !== 'sell') issues.push('futu-invalid-side');
  if (!Number.isSafeInteger(intent.qty) || intent.qty <= 0) issues.push('futu-invalid-share-quantity');
  if (amount === undefined || !Number.isSafeInteger(amount * intent.qty)) issues.push('futu-invalid-stock-price');
  if (('orderClass' in intent && intent.orderClass !== undefined) || ('takeProfit' in intent && intent.takeProfit !== undefined)
    || ('stopLoss' in intent && intent.stopLoss !== undefined)) issues.push('futu-unsupported-order-group');
  if (intent.reduceOnly) issues.push('futu-unsupported-reduce-only');
  if (intent.postOnly) issues.push('futu-unsupported-post-only');
  if (intent.notional !== undefined || (intent.leverage !== undefined && intent.leverage !== 1)) issues.push('futu-cash-shares-only');
  if (intent.timeInForce !== undefined && (mode !== 'live' || china || intent.type !== 'limit' || intent.timeInForce !== 'GTC')) {
    issues.push('futu-unsupported-tif-' + intent.timeInForce);
  }
  if (intent.session !== undefined && (mode !== 'live' || symbol?.market !== 'US' || intent.type !== 'limit'
    || intent.stopPrice !== undefined || (intent.session !== 'RTH' && intent.session !== 'ETH'))) issues.push('futu-unsupported-session');
  if (mode === 'live' && china && intent.type !== 'limit') issues.push('futu-hkcc-limit-only');
  if (intent.stopPrice !== undefined || intent.stopKind !== undefined || intent.trailingStop !== undefined) {
    if (mode !== 'live' || china) issues.push('futu-unsupported-conditional');
    const trail = intent.trailingStop;
    if (trail !== undefined) {
      if (intent.stopPrice !== undefined || intent.stopKind !== undefined || intent.type !== 'market'
        || trail.activationPrice !== undefined || scaled(trail.percent, 100) === undefined || trail.percent >= 100) {
        issues.push('futu-unsupported-trailing-stop');
      }
    } else if (intent.stopPrice === undefined || scaled(intent.stopPrice) === undefined) issues.push('futu-invalid-trigger-price');
  }
  return {
    qty: intent.qty,
    price: amount === undefined ? 0 : amount / 1000,
    notional: amount !== undefined && Number.isSafeInteger(amount * intent.qty) ? amount * intent.qty / 1000 : 0,
    ...(issues.length ? { issues } : {}),
  };
}

function nested(fields: readonly Field[], key: number): Field[] {
  const bytes = bytesField(fields, key);
  if (!bytes) throw new Error('Incomplete OpenD response');
  return fieldsOf(bytes);
}

export interface TradeCheck {
  readonly header: Uint8Array;
  readonly code: string;
  readonly quoteMarket: number;
  readonly secMarket: number;
  readonly orderType: number;
  readonly side: 'buy' | 'sell';
  readonly qty: number;
  readonly price: number;
  readonly trigger?: number;
  readonly session?: number;
  readonly orderId?: bigint;
  readonly marketOrder: boolean;
}

export async function checkTrade(client: FutuClient, order: TradeCheck, now: () => number): Promise<void> {
  const security = new Writer().int(1, order.quoteMarket).string(2, order.code).finish();
  const response = await client.request(CMD_GET_SECURITY_SNAPSHOT, new Writer().bytes(1, security).finish());
  const basic = nested(nested(nested(response, 4), 1), 1);
  const instrument = nested(basic, 1);
  if (numberField(instrument, 1) !== order.quoteMarket || textOf(bytesField(instrument, 2)) !== order.code
    || numberField(basic, 2) !== 3) throw new InvalidTrade('futu-stock-unavailable');
  if (numberField(basic, 3) !== 0 || (numberField(basic, 39) ?? 1) !== 1) throw new InvalidTrade('futu-stock-suspended');
  const lot = numberField(basic, 5);
  if (!lot || lot <= 0 || !Number.isSafeInteger(order.qty) || order.qty <= 0 || order.qty % lot !== 0) {
    throw new InvalidTrade('futu-invalid-lot');
  }
  const tick = scaled(doubleField(basic, 6) ?? 0);
  const price = scaled(order.price);
  const trigger = order.trigger === undefined ? 0 : scaled(order.trigger);
  if (price === undefined || !Number.isSafeInteger(price * order.qty) || !tick
    || (!order.marketOrder && price % tick !== 0)
    || trigger === undefined || trigger % tick !== 0) throw new InvalidTrade('futu-invalid-tick');
  if (order.marketOrder) {
    const age = now() - (doubleField(basic, 17) ?? 0) * 1000;
    const last = doubleField(basic, 12);
    if (!Number.isFinite(age) || age < -5000 || age > 60_000 || last === undefined || scaled(last) !== price) {
      throw new InvalidTrade('futu-market-reference-changed');
    }
  }

  const request = new Writer().bytes(1, order.header).int(2, order.orderType).string(3, order.code)
    .double(4, price / 1000).int(6, 0).int(8, order.secMarket);
  if (order.orderId !== undefined) request.int(5, order.orderId);
  if (order.session !== undefined) request.int(10, order.session);
  const capacity = nested(nested(await client.request(CMD_GET_MAX_TRD_QTYS, request.finish()), 4), 2);
  const limit = doubleField(capacity, order.side === 'buy' ? 1 : 3);
  if (limit === undefined || !Number.isFinite(limit)) throw new Error('Missing OpenD buying or selling capacity');
  if (order.qty > limit) throw new InvalidTrade(order.side === 'buy' ? 'futu-insufficient-cash' : 'futu-insufficient-sellable');
}
