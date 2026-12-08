// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 执行事件提示：把会话日志里的 order/fill 事件折成 agent 的最小型唤醒载荷。
 *
 * 这里只做选择、归因与合并；投递面在 `executor-datasets.ts`，写侧通知在
 * `executor-session-service.ts`。
 */

import { z } from 'zod';
import type { ExecutorEvent } from 'dsh-invest-executor-session-format';
import {
  SESSION_EXECUTION_EVENT_TYPES,
  type SessionExecutionEventHint,
} from '../../shared/invest/execution-events.ts';

const SELECTED: ReadonlySet<string> = new Set(SESSION_EXECUTION_EVENT_TYPES);

/** v1：字段稳定；type/status 用字符串，新增取值不改形状。 */
export const SESSION_EXECUTION_EVENT_SCHEMA = z.object({
  seq: z.number().int().nonnegative(),
  eventType: z.string().min(1),
  side: z.enum(['buy', 'sell']).optional(),
  qty: z.number().nonnegative().optional(),
  price: z.number().nonnegative().optional(),
  notional: z.number().nonnegative().optional(),
  fee: z.number().optional(),
  filledQty: z.number().nonnegative().optional(),
  orderType: z.string().min(1).optional(),
  reduceOnly: z.boolean().optional(),
  at: z.number().int().nonnegative(),
  executorId: z.string().min(1).optional(),
  accountId: z.string().min(1).optional(),
  instrument: z.object({ venue: z.string().min(1), market: z.string().min(1).optional(), ticker: z.string().min(1) }).strict().optional(),
  clientOrderId: z.string().min(1).optional(),
  orderId: z.string().min(1).optional(),
  fillId: z.string().min(1).optional(),
  status: z.string().min(1).optional(),
  source: z.string().min(1).optional(),
}).strict();

export interface SessionExecutionEventParams {
  readonly sessionId: string;
  readonly accountId?: string;
}

const PARAM_KEYS: ReadonlySet<string> = new Set(['sessionId', 'accountId']);

function badArgs(message: string): never {
  throw Object.assign(new Error(message), { code: 'bad-args' });
}

/** 校验并归一订阅参数；未知键拒绝，避免同一语义出现多个 dataset 身份。 */
export function sessionExecutionParams(raw: Readonly<Record<string, unknown>>): SessionExecutionEventParams {
  for (const key of Object.keys(raw)) {
    if (!PARAM_KEYS.has(key)) badArgs(`未知参数 ${key}`);
  }
  const sessionId = text(raw['sessionId']);
  if (sessionId === undefined) badArgs('sessionId 必须是非空字符串');
  const accountId = raw['accountId'] === undefined ? undefined : text(raw['accountId']);
  if (raw['accountId'] !== undefined && accountId === undefined) badArgs('accountId 必须是非空字符串');
  return { sessionId, ...(accountId === undefined ? {} : { accountId }) };
}

function instrumentRefOf(value: unknown): { venue: string; market?: string; ticker: string } | undefined {
  const row = plain(value);
  if (row === undefined) return undefined;
  const venue = text(row['venue']);
  const ticker = text(row['ticker']);
  if (venue === undefined || ticker === undefined) return undefined;
  const market = text(row['market']);
  return { venue, ticker, ...(market === undefined ? {} : { market }) };
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * 方向与量价费：执行器写进日志就带上（order/* 与 fill/* 是执行器自有字段，
 * 现货与合约的字面量不同，这里只取这一层认得的名字）。
 */
function sizeOf(data: Record<string, unknown>): Partial<SessionExecutionEventHint> {
  const side = data['side'] === 'buy' || data['side'] === 'sell' ? data['side'] : undefined;
  const qty = num(data['qty']);
  const price = num(data['price']);
  const fee = num(data['fee']) ?? num(data['feeNotional']);
  const filledQty = num(data['filledQty']);
  const orderType = text(data['orderType']);
  return {
    ...(side === undefined ? {} : { side }),
    ...(qty === undefined ? {} : { qty }),
    ...(price === undefined ? {} : { price }),
    ...(qty === undefined || price === undefined ? {} : { notional: qty * price }),
    ...(fee === undefined ? {} : { fee }),
    ...(filledQty === undefined ? {} : { filledQty }),
    ...(orderType === undefined ? {} : { orderType }),
    ...(data['reduceOnly'] === true ? { reduceOnly: true } : {}),
  };
}

function plain(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/**
 * 一条日志事件 → 提示；不产生提示时返回 undefined。
 * @param event - 已盖 seq/at 的日志事件。
 * @param accountId - 订阅收窄的账户；缺省表示整个会话。
 */
export function hintOf(event: ExecutorEvent, accountId?: string): SessionExecutionEventHint | undefined {
  if (!SELECTED.has(event.type)) return undefined;
  const data = plain(event.data);
  if (data === undefined) return undefined;
  const eventAccount = text(data['accountId']);
  // 没有归属的事件只进会话级订阅；账户收窄的订阅不猜归属。
  if (accountId !== undefined && eventAccount !== accountId) return undefined;

  const base = {
    seq: event.seq,
    eventType: event.type,
    at: event.at,
    ...(text(data['executorId']) === undefined ? {} : { executorId: text(data['executorId'])! }),
    ...(eventAccount === undefined ? {} : { accountId: eventAccount }),
    ...(instrumentRefOf(data['instrument']) === undefined ? {} : { instrument: instrumentRefOf(data['instrument'])! }),
    ...(text(data['source']) === undefined ? {} : { source: text(data['source'])! }),
  };

  if (event.type === 'risk/liquidation') {
    const clientOrderId = text(data['clientOrderId']);
    if (clientOrderId === undefined) return undefined;
    return {
      ...base,
      ...sizeOf(data),
      clientOrderId,
      status: 'liquidated',
      eventType: 'risk/liquidation',
    };
  }

  if (event.type === 'fill/fill') {
    const fillId = text(data['fillId']);
    const orderId = text(data['orderId']);
    if (fillId === undefined || orderId === undefined) return undefined;
    return {
      ...base,
      ...sizeOf(data),
      fillId,
      orderId,
      ...(text(data['clientOrderId']) === undefined ? {} : { clientOrderId: text(data['clientOrderId'])! }),
      eventType: 'fill/fill',
    };
  }

  const clientOrderId = text(data['clientOrderId']);
  if (clientOrderId === undefined) return undefined;
  return {
    ...base,
    ...sizeOf(data),
    clientOrderId,
    status: event.type.slice('order/'.length),
    ...(text(data['orderId']) === undefined ? {} : { orderId: text(data['orderId'])! }),
    eventType: event.type as SessionExecutionEventHint['eventType'],
  };
}

function rank(eventType: string): number {
  if (eventType === 'risk/liquidation') return 4;
  if (eventType === 'fill/fill') return 3;
  if (eventType === 'order/partial') return 1;
  return 2;
}

/** 同一张单的两条提示合并：强平 > fill > partial，同优先级取后到；seq 取最大。 */
export function mergeHints(
  previous: SessionExecutionEventHint,
  next: SessionExecutionEventHint,
): SessionExecutionEventHint {
  const representative = rank(next.eventType) >= rank(previous.eventType) ? next : previous;
  return { ...representative, seq: Math.max(previous.seq, next.seq) };
}

export interface HintTimers {
  setTimer(run: () => void, delayMs: number): unknown;
  clearTimer(handle: unknown): void;
}

const defaultTimers: HintTimers = {
  setTimer: (run, delay) => {
    const handle = setTimeout(run, delay);
    (handle as { unref?: () => void }).unref?.();
    return handle;
  },
  clearTimer: (handle) => { clearTimeout(handle as ReturnType<typeof setTimeout>); },
};

/**
 * 100ms 合并窗口：按 `clientOrderId`（缺失时 orderId）分组，窗口到了发一条。
 * 窗口从该组第一条事件开始，不因后续事件重置。
 */
export class ExecutionEventCoalescer {
  private readonly pending = new Map<string, { hint: SessionExecutionEventHint; timer: unknown }>();

  constructor(
    private readonly windowMs: number,
    private readonly emit: (hint: SessionExecutionEventHint) => void,
    private readonly timers: HintTimers = defaultTimers,
  ) {}

  get size(): number {
    return this.pending.size;
  }

  push(hint: SessionExecutionEventHint): void {
    const key = hint.clientOrderId ?? hint.orderId ?? `seq:${String(hint.seq)}`;
    const existing = this.pending.get(key);
    if (existing !== undefined) {
      existing.hint = mergeHints(existing.hint, hint);
      return;
    }
    const timer = this.timers.setTimer(() => {
      const entry = this.pending.get(key);
      if (entry === undefined) return;
      this.pending.delete(key);
      this.emit(entry.hint);
    }, this.windowMs);
    this.pending.set(key, { hint, timer });
  }

  /** 停止：丢弃未发出的提示，不补发。 */
  stop(): void {
    for (const entry of this.pending.values()) this.timers.clearTimer(entry.timer);
    this.pending.clear();
  }
}
