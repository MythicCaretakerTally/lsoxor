// free signals: https://194-242-56-10.sslip.io/m/gh
import type { ExecutorSessionHandle } from 'dsh-invest-executor-session';
import type { ComposedAccount, ExecutorEvent } from 'dsh-invest-executor-session-format';
import { projectExecutorSession } from 'dsh-invest-executor-session-projection';
import { instrumentKeyOf, type OrderInstrumentRef } from '../../shared/trading/index.ts';
import { bookSnapshotOf } from './executor-adapter.ts';
import type { PendingExecutorEvent } from 'dsh-invest-executor';
import type { OpenedExecution } from './executor-host.ts';
import type { ReconcileReport } from './executor-session-contract.ts';
import {
  DEFAULT_RECONCILE_POLICY_ID,
  reconcileDecisionOf,
  type ReconcileDecision,
  type ReconcileDriftClass,
} from './reconcile-policy.ts';

export interface ReconcileOptions {
  readonly handle: ExecutorSessionHandle;
  readonly append: (event: PendingExecutorEvent) => Promise<void>;
  readonly openTrading: (account: ComposedAccount) => Promise<OpenedExecution>;
  readonly now?: () => number;
}

/** 还算「本地有这张单」的状态；采纳过的外部单也是本地事实，不能每轮重采一次。 */
const OPEN = new Set(['intent', 'ack', 'partial', 'adopted']);

/** 一条 drift 的身份：两侧的值与标的，用来抑制重复上报。 */
function driftKeyOf(
  driftClass: string | undefined,
  local: unknown,
  venue: unknown,
  instrument: OrderInstrumentRef | undefined,
): string {
  return [driftClass ?? '', String(local ?? ''), String(venue ?? ''), instrument === undefined ? '' : instrumentKeyOf(instrument)].join('|');
}

/** 外部账本行要的单号：不是身份，只要在同一条会话里稳定且无控制字符。 */
function externalIdOf(instrument: OrderInstrumentRef): string {
  return `${instrument.venue}:${instrument.market ?? ''}:${instrument.ticker}`;
}

/** 日志里某条会话最后一次落盘的执行器账本。 */
function executorStateOf(events: readonly ExecutorEvent[], executorId: string): unknown {
  let state: unknown;
  for (const event of events) {
    if (event.type !== 'plugin:executor-state') continue;
    const data = event.data;
    if (data === null || typeof data !== 'object' || Array.isArray(data)) continue;
    const row = data as Record<string, unknown>;
    if (row['executorId'] === executorId && 'state' in row) state = row['state'];
  }
  return state;
}

function idOf(value: unknown): string | undefined {
  if (typeof value === 'string' && value !== '') return value;
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const row = value as Record<string, unknown>;
    // 交易所的挂单行两种形状：OpenOrderView 带 clientOrderId，原始 payload 带 id。
    const id = row['clientOrderId'] ?? row['id'];
    if (typeof id === 'string' && id !== '') return id;
  }
  return undefined;
}

/** header 里冻结的对账策略 id；缺省回落 record。 */
function policyOf(handle: ExecutorSessionHandle): string {
  const value = handle.header.policies['reconcile']?.value;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return DEFAULT_RECONCILE_POLICY_ID;
  const id = (value as Record<string, unknown>)['id'];
  return typeof id === 'string' && id !== '' ? id : DEFAULT_RECONCILE_POLICY_ID;
}

interface Drift {
  readonly driftClass: ReconcileDriftClass;
  readonly field: string;
  readonly local: string;
  readonly venue: string;
  /** 持仓差异的标的；挂单差异没有。 */
  readonly instrument?: OrderInstrumentRef;
  /** 持仓差异的本地/场所数量与均价；采纳时要落一条外部成交。 */
  readonly position?: {
    readonly instrument: OrderInstrumentRef;
    readonly localQty: number;
    readonly localAvg: number;
    readonly venueQty: number;
    readonly venueAvg: number;
  };
}

/** 本地账本里某个账户的持仓（最后一条 `book/snapshot`）。 */
function localPositionsOf(
  book: { readonly positions?: unknown } | undefined,
): Map<string, { readonly qty: number; readonly avg: number; readonly instrument: OrderInstrumentRef }> {
  const positions = new Map<string, { readonly qty: number; readonly avg: number; readonly instrument: OrderInstrumentRef }>();
  if (book === undefined || !Array.isArray(book.positions)) return positions;
  for (const row of book.positions) {
    if (row === null || typeof row !== 'object') continue;
    const record = row as Record<string, unknown>;
    const raw = typeof record['instrument'] === 'object' && record['instrument'] !== null
      ? record['instrument'] as Record<string, unknown>
      : undefined;
    const qty = record['qty'];
    const avg = record['avg'];
    if (raw === undefined || typeof raw['venue'] !== 'string' || typeof raw['ticker'] !== 'string') continue;
    if (typeof qty !== 'number' || !Number.isFinite(qty)) continue;
    const instrument = { venue: raw['venue'], ticker: raw['ticker'], ...(typeof raw['market'] === 'string' ? { market: raw['market'] } : {}) };
    positions.set(instrumentKeyOf(instrument), { qty, avg: typeof avg === 'number' && Number.isFinite(avg) ? avg : 0, instrument });
  }
  return positions;
}

/**
 * 差量按什么价成交：已知两端均价时反推这笔外部成交的隐含价格，
 * 纯外部仓位（本地为 0）直接用场所均价。
 */
function impliedPrice(position: NonNullable<Drift['position']>): number | undefined {
  const delta = position.venueQty - position.localQty;
  if (delta === 0) return undefined;
  if (position.localQty === 0) return position.venueAvg > 0 ? position.venueAvg : undefined;
  const price = (position.venueAvg * position.venueQty - position.localAvg * position.localQty) / delta;
  if (Number.isFinite(price) && price > 0) return price;
  return position.venueAvg > 0 ? position.venueAvg : undefined;
}

/**
 * 账户侧对账：拉交易所快照 → 找差异 → 按 policy 给每条差异一个 decision 并 resolved。
 *
 * 没有 assigned/disposition：差异只写进日志，订阅者自己读。`halt` 先拉总闸再收口，
 * 不在这里改账本；`adopt` 补一条 order/adopted 让账本能被后续 fill 收口。
 */
export async function reconcileSession(options: ReconcileOptions): Promise<ReconcileReport> {
  const events: ExecutorEvent[] = [];
  for await (const event of options.handle.events()) events.push(event);
  const snapshot = projectExecutorSession(events);
  const now = options.now ?? Date.now;
  const policyId = policyOf(options.handle);
  let checked = 0;
  let drift = 0;
  let resolved = 0;
  let failed = 0;

  for (const account of options.handle.header.accounts) {
    let opened: OpenedExecution;
    try {
      opened = await options.openTrading(account);
    } catch {
      failed += 1;
      await options.append({
        v: 2,
        type: 'reconcile/failed',
        data: {
          reason: 'open-failed', retryable: true,
          executorId: account.executorId, accountId: account.accountId,
        },
      });
      continue;
    }
    if (typeof opened.trading.reconcile !== 'function'
      && typeof opened.trading.openOrders !== 'function'
      && typeof opened.trading.snapshot !== 'function'
      && typeof opened.trading.snapshotExecutorSession !== 'function') continue;
    checked += 1;
    /*
     * 先把这条会话的账本交回执行器：`openOrders`/`snapshot` 读的是执行器内存里的
     * 那本账，进程重启后没有这一步就会拿一本空账去比，本地每张挂单都成了
     * 「venue 侧缺失」。
     */
    const restored = executorStateOf(events, account.executorId);
    if (restored !== undefined) opened.trading.restoreState?.(options.handle.id, restored);
    const reconcileId = `rec_${String(now())}_${account.executorId}`;
    await options.append({
      v: 2,
      type: 'reconcile/started',
      data: {
        reconcileId, round: 1, cause: 'periodic', scope: 'account',
        executorId: account.executorId, accountId: account.accountId,
      },
    });

    const diffs: Drift[] = [];
    let externalOrders: ReadonlyArray<unknown> = [];
    let venueBook: ReturnType<typeof bookSnapshotOf> | undefined;
    /*
     * 与适配层写 book/snapshot 时同一条口径：paper 的账本按 Executor Session 存，
     * `snapshot(account)` 只答账户级状态（现金账户里是「起始现金 + 空持仓」）。
     * 用它做对账会把本地每一笔 paper 持仓都判成外部仓位，再按 adopt 写一条反向
     * 外部成交把仓位抹平 —— 每拍对账都会「吃掉」刚买的持仓。
     */
    try {
      const read = typeof opened.trading.snapshotExecutorSession === 'function'
        ? () => opened.trading.snapshotExecutorSession!(opened.tradingAccount, options.handle.id)
        : typeof opened.trading.snapshot === 'function'
          ? () => opened.trading.snapshot!(opened.tradingAccount)
          : undefined;
      const snapshot = read === undefined ? undefined : await read();
      if (snapshot !== undefined) {
        venueBook = bookSnapshotOf(snapshot, (opened.trading as { readonly settleCurrency?: string }).settleCurrency);
      }
    } catch {
      venueBook = undefined;
    }
    try {
      if (typeof opened.trading.reconcile === 'function') {
        const result = await opened.trading.reconcile(opened.tradingAccount);
        if (!result.ok) {
          diffs.push({
            driftClass: 'venue-mismatch',
            field: 'venue', local: 'ok', venue: result.message ?? 'mismatch',
          });
        }
      }
      if (typeof opened.trading.openOrders === 'function') {
        externalOrders = await opened.trading.openOrders(opened.tradingAccount);
        const externalIds = new Set(externalOrders.map(idOf).filter((id): id is string => id !== undefined));
        const local = Object.values(snapshot.orders).filter((order) =>
          order.executorId === account.executorId
          && order.accountId === account.accountId
          && OPEN.has(order.status));
        await options.append({
          v: 2,
          type: 'reconcile/snapshot',
          data: {
            executorId: account.executorId,
            accountId: account.accountId,
            source: 'venue',
            orders: externalOrders,
            ...(venueBook === undefined ? {} : {
              positions: venueBook.positions,
              balances: venueBook.balances,
            }),
          },
        });
        for (const order of local) {
          if (!externalIds.has(order.clientOrderId) && (order.venueOrderId === undefined || !externalIds.has(order.venueOrderId))) {
            diffs.push({
              driftClass: 'missing-order',
              field: 'open-order', local: order.clientOrderId, venue: 'missing',
            });
          }
        }
        for (const id of externalIds) {
          if (!local.some((order) => order.clientOrderId === id || order.venueOrderId === id)) {
            diffs.push({ driftClass: 'external-order', field: 'external-order', local: 'missing', venue: id });
          }
        }
      }
    } catch {
      failed += 1;
      await options.append({
        v: 2,
        type: 'reconcile/failed',
        data: {
          reason: 'venue-error', retryable: true,
          executorId: account.executorId, accountId: account.accountId,
        },
      });
      await options.append({ v: 2, type: 'reconcile/finished', data: { driftCount: 0, unresolvedCount: 0 } });
      continue;
    }

    /*
     * 持仓差异：外部成交留下的仓位，本地账本（最后一条 book/snapshot）里没有。
     * 不认它，资产页的对账会把整仓报成残差，而且永远清不掉。
     */
    if (venueBook !== undefined) {
      const local = localPositionsOf(snapshot.books?.[account.accountId]);
      const venue = new Map(venueBook.positions.map((position) => [instrumentKeyOf(position.instrument), position]));
      for (const key of [...new Set([...local.keys(), ...venue.keys()])].sort()) {
        const localRow = local.get(key);
        const venueRow = venue.get(key);
        const instrument = venueRow?.instrument ?? localRow?.instrument;
        if (instrument === undefined) continue;
        const localQty = localRow?.qty ?? 0;
        const localAvg = localRow?.avg ?? 0;
        const venueQty = venueRow?.qty ?? 0;
        const venueAvg = venueRow?.avg ?? 0;
        if (Math.abs(venueQty - localQty) <= 1e-9) continue;
        diffs.push({
          driftClass: 'external-position',
          field: 'position',
          local: String(localQty),
          venue: String(venueQty),
          instrument,
          position: { instrument, localQty, localAvg, venueQty, venueAvg },
        });
      }
    }

    let unresolved = 0;
    let bookWritten = false;
    /* 同一（类 + 两侧值 + 标的）在未解决期间只报一次；重复上报只会把 attention 刷满。 */
    const reported = new Set((snapshot.reconcile ?? [])
      .filter((row) => row.status !== 'resolved' && row.outstanding !== false)
      .map((row) => driftKeyOf(row.class, row.local, row.venue, row.instrument)));
    for (const diff of diffs) {
      if (reported.has(driftKeyOf(diff.driftClass, diff.local, diff.venue, diff.instrument))) {
        unresolved += 1;
        continue;
      }
      drift += 1;
      const driftId = `drift_${String(now())}_${diff.field}_${String(drift)}`;
      const decision: ReconcileDecision = reconcileDecisionOf(policyId, diff.driftClass);
      await options.append({
        v: 2,
        type: 'reconcile/drift',
        data: {
          driftId,
          class: diff.driftClass,
          policyId,
          decision,
          field: diff.field,
          local: diff.local,
          venue: diff.venue,
          ...(diff.instrument === undefined ? {} : { instrument: diff.instrument }),
          severity: decision === 'halt' || decision === 'escalate' ? 'warn' : 'info',
          executorId: account.executorId,
          accountId: account.accountId,
        },
      });
      // halt 也要先让账本等于交易所（spec R3：先 adopt，再拉闸）。
      if (decision === 'adopt'
        || (decision === 'halt' && (diff.driftClass === 'external-order' || diff.driftClass === 'external-position'))) {
        if (diff.driftClass === 'external-order') {
          await options.append({
            v: 2,
            type: 'order/adopted',
            data: {
              clientOrderId: diff.venue,
              status: 'adopted',
              source: 'external',
              executorId: account.executorId,
              accountId: account.accountId,
            },
          });
        }
        /*
         * 外部仓位要落一条外部成交：账本（成交重放）才有成本基础，之后平仓算
         * 已实现盈亏才不会把这笔盈利算成 0 或整笔成交价。
         */
        if (diff.driftClass === 'external-position' && diff.position !== undefined) {
          const delta = diff.position.venueQty - diff.position.localQty;
          const price = impliedPrice(diff.position);
          if (price !== undefined && Math.abs(delta) > 1e-9) {
            await options.append({
              v: 2,
              type: 'fill/fill',
              data: {
                fillId: `ext_${driftId}`,
                orderId: `ext_${externalIdOf(diff.position.instrument)}`,
                clientOrderId: `ext_${externalIdOf(diff.position.instrument)}`,
                instrument: diff.position.instrument,
                side: delta > 0 ? 'buy' : 'sell',
                executorId: account.executorId,
                accountId: account.accountId,
                mode: account.mode,
                qty: Math.abs(delta),
                price,
                fee: 0,
                source: 'external',
              },
            });
          }
        }
        if (venueBook !== undefined && !bookWritten) {
          bookWritten = true;
          await options.append({
            v: 2,
            type: 'book/snapshot',
            data: {
              executorId: account.executorId,
              accountId: account.accountId,
              source: 'venue',
              positions: venueBook.positions,
              balances: venueBook.balances,
            },
          });
        }
      }
      if (decision === 'halt') {
        // 先拉闸再收口：resolved 的 decision 记 halt，总闸由人恢复（spec R3）。
        await options.append({
          v: 2,
          type: 'risk/kill-switch',
          data: { latched: true, reason: `reconcile-halt:${driftId}` },
        });
      }
      const outstanding = decision === 'escalate';
      await options.append({
        v: 2,
        type: 'reconcile/resolved',
        data: {
          driftId,
          decision,
          policyId,
          by: 'policy',
          resultingSeqs: [],
          ...(outstanding ? { outstanding: true } : {}),
        },
      });
      resolved += 1;
      if (outstanding) unresolved += 1;
    }
    /*
     * 每轮对账都把 venue 账本写回 `book/snapshot`：视图里的账户/持仓只认 book，
     * 不在这一步回写，实盘账户的权益与持仓就只在出现漂移时更新（现货账户甚至
     * 永远没有 book），交易详情页会一直显示「尚未读到」。漂移循环里已经写过就
     * 不再重复。
     */
    if (venueBook !== undefined && !bookWritten) {
      await options.append({
        v: 2,
        type: 'book/snapshot',
        data: {
          executorId: account.executorId,
          accountId: account.accountId,
          source: 'venue',
          positions: venueBook.positions,
          balances: venueBook.balances,
        },
      });
    }
    await options.append({
      v: 2,
      type: 'reconcile/finished',
      data: {
        driftCount: diffs.length, unresolvedCount: unresolved,
        executorId: account.executorId, accountId: account.accountId,
      },
    });
  }
  return { checked, drift, resolved, failed };
}
