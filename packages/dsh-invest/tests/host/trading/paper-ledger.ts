// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 内置 paper 执行器：确定性、无 IO、立即成交。
 *
 * 状态按 **Executor Session** 记账，不按账户：一次 paper Executor Session 就是一次独立的模拟，账户也是
 * 创建 Executor Session 时生成的那一个。账本**不落单独的 paper.json** —— 当前现金/持仓写在 `checkpoint.json` 的 `state` 里，
 * 历史成交在 `transaction.csv`；旧 checkpoint 没有 `state` 时才由 runtime 重放
 * 成交补齐。同一个 paper 账户上的两次 Executor Session 因此互不继承现金/持仓 —— 账户只是
 * 起始资金与限额的配置，不是一本跨 Executor Session 的模拟账。
 *
 * 它只做“本地撮合”这一件事：限价单按 `limitPrice` 成交，买卖更新现金与持仓。
 * 重复的 `clientOrderId` 返回第一次的成交，不产生第二笔。
 *
 * @module tests/host/trading/paper-ledger
 */

import { instrumentKeyOf, orderPrice } from '../../../src/shared/trading/index.ts';
import type { OrderInstrumentRef, OrderIntent, TradingAccount } from '../../../src/shared/trading/index.ts';

/** 一笔成交。 */
export interface PaperFill {
  readonly clientOrderId: string;
  readonly executorSessionId: string;
  readonly accountId: string;
  readonly instrument: OrderInstrumentRef;
  readonly side: 'buy' | 'sell';
  readonly qty: number;
  readonly price: number;
  readonly notional: number;
  readonly at: number;
}

/** 持仓。 */
export interface PaperPosition {
  readonly instrument: OrderInstrumentRef;
  readonly qty: number;
  readonly avgPrice: number;
}

/**
 * 从 `transaction.csv` 重放出来的内存状态；**不落盘**。
 *
 * 只有现金与持仓：成交本身就是 journal 里的记录，执行器不再保留第二份。
 */
export interface PaperExecutorSessionState {
  readonly cash: number;
  readonly positions: readonly PaperPosition[];
}

/** 执行器。 */
export interface PaperExecutor {
  place(intent: OrderIntent, account: TradingAccount, fillPrice?: number): Promise<PaperFill>;
  cancel(clientOrderId: string): Promise<boolean>;
  positions(executorSessionId: string): readonly PaperPosition[];
  cash(executorSessionId: string, initial?: number): number;
  reset(executorSessionId: string, cash: number): void;
  forget(executorSessionId: string): void;
  /** 这条 Executor Session 是否已经有内存账本（新建但还没装载过时为 false）。 */
  has(executorSessionId: string): boolean;
  /** 装载重放结果；覆盖该 Executor Session 之前的内存状态，其它 Executor Session 不受影响。 */
  restore(executorSessionId: string, state: PaperExecutorSessionState): void;
}

/** 构造参数。 */
export interface PaperExecutorOptions {
  readonly now?: () => number;
}

interface RunState {
  cash: number;
  readonly positions: Map<string, PaperPosition>;
  readonly fills: Map<string, PaperFill>;
}

function instrumentOfRaw(value: unknown): OrderInstrumentRef | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const row = value as Record<string, unknown>;
  const venue = row['venue'];
  const ticker = row['ticker'];
  const market = row['market'];
  if (typeof venue !== 'string' || venue.trim() === '' || typeof ticker !== 'string' || ticker.trim() === '') return undefined;
  return { venue, ticker, ...(typeof market === 'string' && market !== '' ? { market } : {}) };
}

function assertState(executorSessionId: string, state: PaperExecutorSessionState): PaperExecutorSessionState {
  if (executorSessionId.trim() === '') throw new Error('paper state invalid');
  if (!Number.isFinite(state.cash)) throw new Error('paper state invalid');
  const positions: PaperPosition[] = [];
  for (const position of state.positions) {
    const instrument = instrumentOfRaw(position.instrument);
    if (instrument === undefined || !Number.isFinite(position.qty) || position.qty < 0
      || !Number.isFinite(position.avgPrice)) throw new Error('paper state invalid');
    positions.push({ instrument, qty: position.qty, avgPrice: position.avgPrice });
  }
  return { cash: state.cash, positions };
}

/**
 * 造一个 paper 执行器。
 * @param options - 时钟（测试可注入）。
 * @returns 执行器。
 */
export function createPaperExecutor(options: PaperExecutorOptions = {}): PaperExecutor {
  const now = options.now ?? (() => Date.now());
  const executorSessions = new Map<string, RunState>();
  const fills = new Map<string, PaperFill>();

  const stateOf = (executorSessionId: string): RunState => {
    let state = executorSessions.get(executorSessionId);
    if (state === undefined) {
      state = { cash: 0, positions: new Map(), fills: new Map() };
      executorSessions.set(executorSessionId, state);
    }
    return state;
  };

  return {
    async place(intent, account, fillPrice) {
      // 去重按 (Executor Session, clientOrderId)：同一个 id 在两条 Executor Session 里是两笔互不相干的成交。
      const key = `${intent.executorSessionId}:${intent.clientOrderId}`;
      const existing = fills.get(key);
      if (existing !== undefined) return existing;
      const state = stateOf(intent.executorSessionId);
      // 第一笔成交前还没有现金概念：账户的起始资金就是这条 Executor Session 的本金。
      if (state.fills.size === 0 && state.positions.size === 0 && state.cash === 0) {
        state.cash = account.balance !== undefined && Number.isFinite(account.balance) && account.balance >= 0
          ? account.balance
          : 10_000;
      }
      const price = fillPrice ?? orderPrice(intent);
      const notional = intent.qty * price;
      if (intent.side === 'buy' && notional > state.cash) throw new Error('insufficient-funds');
      const bookKey = instrumentKeyOf(intent.instrument);
      const current = state.positions.get(bookKey);
      if (intent.reduceOnly === true && intent.side === 'buy') throw new Error('reduce-only-no-short');
      if (intent.side === 'sell' && (current === undefined || current.qty < intent.qty)) {
        throw new Error('insufficient-position');
      }
      const fill: PaperFill = {
        clientOrderId: intent.clientOrderId,
        executorSessionId: intent.executorSessionId,
        accountId: account.id,
        instrument: intent.instrument,
        side: intent.side,
        qty: intent.qty,
        price,
        notional,
        at: now(),
      };
      fills.set(key, fill);
      state.fills.set(intent.clientOrderId, fill);
      state.cash = intent.side === 'buy' ? state.cash - notional : state.cash + notional;
      if (intent.side === 'buy') {
        const qty = (current?.qty ?? 0) + intent.qty;
        const avgPrice = current === undefined
          ? price
          : (current.qty * current.avgPrice + notional) / qty;
        state.positions.set(bookKey, { instrument: intent.instrument, qty, avgPrice });
      } else {
        const qty = (current?.qty ?? 0) - intent.qty;
        if (qty === 0) state.positions.delete(bookKey);
        else if (current !== undefined) state.positions.set(bookKey, { ...current, qty });
      }
      return fill;
    },

    async cancel() {
      // paper 立即成交，没有挂单可撤；这里返回 false 而不是假装撤掉一笔成交。
      return false;
    },

    positions(executorSessionId) {
      return [...(executorSessions.get(executorSessionId)?.positions.values() ?? [])];
    },

    cash(executorSessionId, initial = 10_000) {
      const state = stateOf(executorSessionId);
      /*
       * 还没有任何成交的 Executor Session 第一次取现金时落初始资金，重放/首次下单前都有正确
       * 的本金。已经成交过的 Executor Session 即使现金恰好为 0 也不再重置。
       */
      if (state.fills.size === 0 && state.positions.size === 0 && state.cash === 0) state.cash = initial;
      return state.cash;
    },

    forget(executorSessionId) {
      executorSessions.delete(executorSessionId);
      for (const [id, fill] of fills) {
        if (fill.executorSessionId === executorSessionId) fills.delete(id);
      }
    },

    has(executorSessionId) {
      return executorSessions.has(executorSessionId);
    },

    restore(executorSessionId, value) {
      const next = assertState(executorSessionId, value);
      // 重放覆盖这条 Executor Session 的内存状态；它的成交去重键也一起清掉（journal 才是权威）。
      for (const [key, fill] of fills) {
        if (fill.executorSessionId === executorSessionId) fills.delete(key);
      }
      executorSessions.set(executorSessionId, {
        cash: next.cash,
        positions: new Map(next.positions.map((position) => [instrumentKeyOf(position.instrument), position])),
        fills: new Map(),
      });
    },

    reset(executorSessionId, amount) {
      const existing = executorSessions.get(executorSessionId);
      if (existing !== undefined) {
        for (const clientOrderId of existing.fills.keys()) fills.delete(`${executorSessionId}:${clientOrderId}`);
      }
      executorSessions.set(executorSessionId, { cash: amount, positions: new Map(), fills: new Map() });
    },
  };
}
