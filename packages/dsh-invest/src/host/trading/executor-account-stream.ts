// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 执行会话自己的账户通道：`balance` / `orders` / `positions` / `myTrades`。
 *
 * 实盘的账户事实来自交易所的用户数据流（`watchBalance` 这一族），paper 的账本在
 * 执行会话自己的日志里。两者对 agent 是同一组订阅通道，所以帧也沿用私有流的
 * 统一形状（StreamBalance / StreamOrder / StreamPosition / StreamMyTrade）：
 * 首帧给当前快照，之后只推变化的那一行。行情通道不经过这里。
 *
 * @module dsh-invest/host/trading/executor-account-stream
 */

import type { AccountView, ExecutorSessionView, ExecutorViewEvent, FillView, OrderView, PositionView } from 'dsh-invest-executor-api';
import type { StreamBalance, StreamMyTrade, StreamOrder, StreamPosition } from '../../shared/invest/stream.ts';

/** 由会话账本供给的账户通道。 */
export type AccountStreamKind = 'balance' | 'orders' | 'positions' | 'myTrades';

const ACCOUNT_KINDS: readonly AccountStreamKind[] = ['balance', 'orders', 'positions', 'myTrades'];

/**
 * 这个 kind 是不是会话账户通道。
 * @param kind - 订阅 kind。
 * @returns 是账户通道时收窄类型。
 */
export function isAccountStreamKind(kind: string): kind is AccountStreamKind {
  return (ACCOUNT_KINDS as readonly string[]).includes(kind);
}

/** 一帧的投递面；背压与投递由订阅层负责。 */
export type AccountStreamPush = (payload: unknown) => void;

/** 首帧条数上限：历史订单/成交不该在订阅打开时刷屏。 */
const PRIME_LIMIT = 50;

/** 首帧之后的变化检测器。 */
export interface AccountStreamTicker {
  /** 打开时的当前快照。 */
  prime(view: ExecutorSessionView): void;
  /** 视图前进后只推变化。 */
  update(view: ExecutorSessionView): void;
}

function numberValue(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function visibleRows<T extends { readonly accountId: string }>(rows: readonly T[], accountId: string | undefined): readonly T[] {
  return accountId === undefined ? rows : rows.filter((row) => row.accountId === accountId);
}

/**
 * 会话余额按币种汇总。
 *
 * 私有流的 balance 是一张「币种 → 金额」的表，没有账户维度；会话里有多个账户时
 * 按币种相加。要看单个账户就用 `{accountId}` 过滤订阅，或读 `executor.snapshot`。
 */
function balanceOf(accounts: readonly AccountView[], now: () => number): StreamBalance | undefined {
  const total: Record<string, number> = {};
  const free: Record<string, number> = {};
  const used: Record<string, number> = {};
  let seen = false;
  for (const account of accounts) {
    const currency = account.currency;
    if (typeof currency !== 'string' || currency === '') continue;
    const equity = numberValue(account.equity);
    if (equity === undefined) continue;
    seen = true;
    total[currency] = (total[currency] ?? 0) + equity;
    const available = numberValue(account.availableCash ?? account.cash);
    if (available !== undefined) free[currency] = (free[currency] ?? 0) + available;
  }
  if (!seen) return undefined;
  for (const currency of Object.keys(total)) used[currency] = Math.max(0, (total[currency] ?? 0) - (free[currency] ?? 0));
  return { total, free, used, timestamp: now() };
}

function orderFrameOf(order: OrderView): StreamOrder | undefined {
  const symbol = order.instrument?.ticker;
  if (symbol === undefined || symbol === '') return undefined;
  const amount = numberValue(order.qty);
  const filled = numberValue(order.filledQty);
  const price = numberValue(order.price);
  return {
    id: order.clientOrderId,
    clientOrderId: order.clientOrderId,
    executorId: order.executorId,
    accountId: order.accountId,
    symbol,
    ...(order.orderType === undefined ? {} : { type: order.orderType }),
    ...(order.side === 'buy' || order.side === 'sell' ? { side: order.side } : {}),
    ...(price === undefined ? {} : { price }),
    ...(amount === undefined ? {} : { amount }),
    ...(filled === undefined ? {} : { filled }),
    ...(amount === undefined || filled === undefined ? {} : { remaining: Math.max(0, amount - filled) }),
    status: order.status,
    ...(Number.isFinite(order.time) ? { timestamp: order.time } : {}),
  };
}

function positionFrameOf(position: PositionView, now: () => number): StreamPosition | undefined {
  const symbol = position.instrument?.ticker;
  if (symbol === undefined || symbol === '') return undefined;
  const qty = numberValue(position.qty);
  const entryPrice = numberValue(position.avg);
  const markPrice = numberValue(position.mark);
  const liquidationPrice = numberValue(position.liquidationPrice);
  const unrealizedPnl = numberValue(position.unrealizedPnl);
  return {
    symbol,
    executorId: position.executorId,
    accountId: position.accountId,
    ...(qty === undefined || qty === 0 ? {} : { side: qty > 0 ? 'long' as const : 'short' as const }),
    ...(qty === undefined ? {} : { contracts: Math.abs(qty) }),
    ...(entryPrice === undefined ? {} : { entryPrice }),
    ...(markPrice === undefined ? {} : { markPrice }),
    ...(liquidationPrice === undefined ? {} : { liquidationPrice }),
    ...(unrealizedPnl === undefined ? {} : { unrealizedPnl }),
    ...(position.leverage === undefined ? {} : { leverage: position.leverage }),
    timestamp: now(),
  };
}

function tradeFrameOf(fill: FillView): StreamMyTrade | undefined {
  const symbol = fill.instrument?.ticker;
  if (symbol === undefined || symbol === '') return undefined;
  const price = numberValue(fill.price);
  const amount = numberValue(fill.qty);
  if (price === undefined || amount === undefined) return undefined;
  const fee = numberValue(fill.fee);
  return {
    id: fill.fillId,
    orderId: fill.orderId,
    executorId: fill.executorId,
    accountId: fill.accountId,
    symbol,
    ...(fill.side === 'buy' || fill.side === 'sell' ? { side: fill.side } : {}),
    price,
    amount,
    ...(fee === undefined ? {} : { fee }),
    ...(Number.isFinite(fill.time) ? { timestamp: fill.time } : {}),
  };
}

/** 一行在视图里的业务主键；用于把「同一条事实的变化」认出来。 */
function rowKeyOf(kind: AccountStreamKind, row: unknown): string {
  const record = row as Record<string, unknown>;
  if (kind === 'orders') return String(record['clientOrderId'] ?? '');
  if (kind === 'myTrades') return String(record['fillId'] ?? '');
  const instrument = record['instrument'] as Record<string, unknown> | undefined;
  return [record['executorId'], record['accountId'], instrument?.['venue'], instrument?.['market'], instrument?.['ticker']].join('\u0000');
}

/**
 * 造一个按 kind 推送会话账户帧的 ticker。
 * @param kind - 账户通道。
 * @param push - 帧投递。
 * @param accountId - 只看一个账户；省略 = 会话全部账户。
 * @param now - 时间源（余额/持仓帧的 timestamp）。
 * @returns 首帧与增量两个入口。
 */
export function createAccountStreamTicker(
  kind: AccountStreamKind,
  push: AccountStreamPush,
  accountId?: string,
  now: () => number = Date.now,
): AccountStreamTicker {
  /** 已经推过的帧指纹；按行主键存，余额另存一份整体指纹。 */
  const seen = new Map<string, string>();
  let balanceSignature: string | undefined;

  const frameOf = (row: unknown): unknown => {
    if (kind === 'orders') return orderFrameOf(row as OrderView);
    if (kind === 'positions') return positionFrameOf(row as PositionView, now);
    if (kind === 'myTrades') return tradeFrameOf(row as FillView);
    return undefined;
  };

  const emit = (row: unknown): void => {
    const frame = frameOf(row);
    if (frame === undefined) return;
    // 持仓的 timestamp 是读取时刻，不参与变化判定，否则每次 update 都会重推。
    const { timestamp: _ignored, ...stable } = frame as Record<string, unknown>;
    const signature = JSON.stringify(stable);
    const key = rowKeyOf(kind, row);
    if (seen.get(key) === signature) return;
    seen.set(key, signature);
    push(frame);
  };

  const recent = (rows: readonly unknown[]): readonly unknown[] => {
    if (kind === 'orders' || kind === 'myTrades') {
      return [...rows]
        .sort((left, right) => Number((right as { time?: unknown }).time ?? 0) - Number((left as { time?: unknown }).time ?? 0))
        .slice(0, PRIME_LIMIT);
    }
    return rows;
  };

  return {
    prime(view) {
      if (kind === 'balance') {
        const frame = balanceOf(visibleRows(view.accounts, accountId), now);
        if (frame === undefined) return;
        balanceSignature = JSON.stringify({ total: frame.total, free: frame.free, used: frame.used });
        push(frame);
        return;
      }
      const rows = kind === 'orders'
        ? visibleRows(view.orders, accountId)
        : kind === 'positions'
          ? visibleRows(view.positions, accountId)
          : visibleRows(view.fills, accountId);
      for (const row of recent(rows)) emit(row);
    },
    update(view) {
      if (kind === 'balance') {
        const frame = balanceOf(visibleRows(view.accounts, accountId), now);
        if (frame === undefined) return;
        const signature = JSON.stringify({ total: frame.total, free: frame.free, used: frame.used });
        if (signature === balanceSignature) return;
        balanceSignature = signature;
        push(frame);
        return;
      }
      const rows = kind === 'orders'
        ? visibleRows(view.orders, accountId)
        : kind === 'positions'
          ? visibleRows(view.positions, accountId)
          : visibleRows(view.fills, accountId);
      for (const row of rows) emit(row);
    },
  };
}

/** 一条账户订阅的源；`start` 同步返回停止函数。 */
export interface AccountStreamSource {
  start(push: AccountStreamPush, signal: AbortSignal): () => void;
}

/**
 * 把一条执行会话视图流折成账户帧。
 *
 * 首帧是 `view/replace`（订阅层保证），之后是 patch；补丁按顶层键合并，
 * 与页面的视图流同一套语义。
 * @param options - kind、账户过滤与上游视图流。
 * @returns 可启动的订阅源。
 */
export function createAccountStreamSource(options: {
  readonly kind: AccountStreamKind;
  readonly accountId?: string;
  readonly open: () => AsyncIterable<ExecutorViewEvent>;
}): AccountStreamSource {
  return {
    start(push, signal) {
      let stopped = false;
      let iterator: AsyncIterator<ExecutorViewEvent> | undefined;
      let view: ExecutorSessionView | undefined;
      const ticker = createAccountStreamTicker(options.kind, push, options.accountId);
      const halt = (): void => {
        stopped = true;
        void iterator?.return?.();
      };
      signal.addEventListener('abort', halt, { once: true });
      void (async () => {
        try {
          iterator = options.open()[Symbol.asyncIterator]();
          if (stopped) {
            void iterator.return?.();
            return;
          }
          for (;;) {
            const next = await iterator.next();
            if (stopped || next.done === true) break;
            if (next.value.type === 'view/replace') {
              if (view === undefined) ticker.prime(next.value.view);
              else ticker.update(next.value.view);
              view = next.value.view;
              continue;
            }
            view = { ...(view as ExecutorSessionView), ...next.value.patch };
            ticker.update(view);
          }
        } catch {
          // 会话读失败：这一条订阅不再有帧，停止由订阅层收口。
        }
      })();
      return () => {
        signal.removeEventListener('abort', halt);
        halt();
      };
    },
  };
}
