// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 「交易动态」的纯投影:只回答问题,不碰 DOM 与语言。
 *
 * 输入只有 `ExecutorSessionView`(+ 宿主补的账户汇总),所以同一个 view 在测试、
 * 页面轮询与只读导出里得到同一份读数。文案统一给字典 key,由组件用当前语言求值;
 * 券商/用户数据(action 名、reason、code)原样透传,绝不翻译。
 *
 * 账户筛选与核心同一条语义:**空选择 = 全部**;审批**从不**按账户过滤
 * (与 `pendingApprovalOf` 一致——筛掉的账户上的 live 审批不能静默消失)。
 * @module dsh-invest-executor-context/client/model
 */
import type { ApprovalView, ExecutorSessionView, OrderView } from 'dsh-invest-executor-api';
import type { ExecutorAccountStat } from 'dsh-invest-executor-ui';

/** 语气:只决定颜色,不决定文案。 */
export type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'muted' | 'up' | 'down';

const OPEN_ORDER_STATUSES: ReadonlySet<string> = new Set(['new', 'intent', 'submitted', 'ack', 'partial']);

/** 一个账户的可读投影。数值缺席是 `null`,不是 0。 */
export interface AccountRow {
  readonly accountId: string;
  readonly executorId: string;
  readonly label: string;
  readonly venue: string;
  readonly kind: string;
  readonly mode: string;
  readonly currency: string;
  readonly equity: number | null;
  readonly pnl: number | null;
  readonly dayPnl: number | null;
  readonly positionsValue: number | null;
  readonly exposure: number | null;
}

/** 按币种汇总的一组读数。 */
export interface CurrencyTotal {
  readonly currency: string;
  readonly equity: number | null;
  readonly pnl: number | null;
  readonly dayPnl: number | null;
  readonly positionsValue: number | null;
}

/** KPI 汇总;多币种时 `currency = null` 且三个金额不合并。 */
export interface AccountTotals {
  readonly currency: string | null;
  readonly equity: number | null;
  readonly pnl: number | null;
  readonly dayPnl: number | null;
  readonly positionsValue: number | null;
  readonly accounts: number;
  readonly openOrders: number;
  readonly pendingApprovals: number;
  readonly fills: number;
  readonly perCurrency: readonly CurrencyTotal[];
}

/** 权益构成的一段。 */
export interface CompositionSegment {
  readonly accountId: string;
  readonly label: string;
  readonly currency: string;
  readonly value: number;
  readonly share: number;
}

/** 权益构成;多币种时不合并,`segments` 为空。 */
export interface Composition {
  readonly mixed: boolean;
  readonly currency: string;
  readonly total: number;
  readonly metric: 'positionsValue' | 'equity';
  readonly segments: readonly CompositionSegment[];
}

/** 一个持仓行。 */
export interface PositionRow {
  readonly id: string;
  readonly accountId: string;
  readonly instrument: import('dsh-invest-executor-api').InstrumentRef;
  readonly side: 'long' | 'short' | null;
  readonly qty: string;
  readonly avg: string;
  readonly pnl: number | null;
  readonly value: number | null;
}

/** 待处理的审批。 */
export interface PendingApprovalRow {
  readonly actionId: string;
  readonly order: string;
  readonly reason?: string;
  readonly notional?: string;
  readonly policy?: string;
  readonly remainingMs: number;
}

/** 待处理的委托。 */
export interface PendingOrderRow {
  readonly clientOrderId: string;
  readonly accountId: string;
  readonly instrument?: string;
  readonly side?: 'buy' | 'sell';
  readonly qty: string;
  readonly price: string;
  readonly status: string;
  readonly time: number | null;
}

/** 待处理的对账残差。 */
export interface PendingReconcileRow {
  readonly id: string;
  readonly accountId: string;
  readonly status: 'drift';
  readonly fields: number;
}

/** 待处理聚合。 */
export interface Pending {
  readonly approvals: readonly PendingApprovalRow[];
  readonly orders: readonly PendingOrderRow[];
  readonly reconciles: readonly PendingReconcileRow[];
  readonly openOrders: number;
  readonly drift: number;
}

/** 页签一次渲染需要的全部数据。 */
export interface DynamicsModel {
  readonly accounts: readonly AccountRow[];
  readonly totals: AccountTotals;
  readonly composition: Composition;
  readonly positions: readonly PositionRow[];
  readonly pending: Pending;
}

function numberOf(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function keepAccount(selected: readonly string[], accountId: string | undefined): boolean {
  if (selected.length === 0) return true;
  if (accountId === undefined || accountId === '') return true;
  return selected.includes(accountId);
}

function sumOf(rows: readonly AccountRow[], pick: (row: AccountRow) => number | null): number | null {
  let sum = 0;
  let seen = false;
  for (const row of rows) {
    const value = pick(row);
    if (value === null) continue;
    sum += value;
    seen = true;
  }
  return seen ? sum : null;
}

/**
 * 账户投影:stats(宿主汇总)优先,其次 portfolio.byAccount,最后 account.equity。
 * @param view - 会话视图。
 * @param selected - 选中的账户;空数组表示全部。
 * @param stats - 宿主读到的账户汇总。
 * @returns 可见账户行。
 */
export function accountRows(
  view: ExecutorSessionView,
  selected: readonly string[],
  stats?: Readonly<Record<string, ExecutorAccountStat>>,
): readonly AccountRow[] {
  return view.accounts
    .filter((account) => keepAccount(selected, account.accountId))
    .map((account) => {
      const stat = stats?.[account.accountId];
      const slice = view.portfolio.byAccount.find((entry) => entry.accountId === account.accountId);
      const executor = view.executors.find((entry) => entry.executorId === account.executorId);
      return {
        accountId: account.accountId,
        executorId: account.executorId,
        label: account.label,
        venue: account.venue,
        kind: executor?.kind ?? '',
        mode: account.mode,
        currency: account.currency ?? '',
        equity: stat?.equity ?? numberOf(slice?.equity) ?? numberOf(account.equity),
        pnl: stat?.pnl ?? numberOf(slice?.unrealizedPnl),
        dayPnl: stat?.dayPnl ?? null,
        positionsValue: stat?.positionsValue ?? null,
        exposure: numberOf(slice?.exposure),
      };
    });
}

/**
 * 账户行 → KPI 汇总。
 * @param view - 会话视图(订单/成交/审批计数)。
 * @param rows - 可见账户行。
 * @param selected - 选中的账户;空数组表示全部。
 * @returns 汇总。
 */
export function accountTotals(
  view: ExecutorSessionView,
  rows: readonly AccountRow[],
  selected: readonly string[],
): AccountTotals {
  const currencies = [...new Set(rows.map((row) => row.currency))];
  const mixed = currencies.length > 1;
  const perCurrency = currencies.map((currency) => {
    const scoped = rows.filter((row) => row.currency === currency);
    return {
      currency,
      equity: sumOf(scoped, (row) => row.equity),
      pnl: sumOf(scoped, (row) => row.pnl),
      dayPnl: sumOf(scoped, (row) => row.dayPnl),
      positionsValue: sumOf(scoped, (row) => row.positionsValue),
    };
  });
  const only = mixed ? undefined : perCurrency[0];
  const orders = view.orders.filter((order) => keepAccount(selected, order.accountId));
  const fills = view.fills.filter((fill) => keepAccount(selected, fill.accountId));
  return {
    currency: mixed ? null : (only?.currency ?? ''),
    equity: only?.equity ?? null,
    pnl: only?.pnl ?? null,
    dayPnl: only?.dayPnl ?? null,
    positionsValue: only?.positionsValue ?? null,
    accounts: rows.length,
    openOrders: orders.filter((order) => OPEN_ORDER_STATUSES.has(order.status)).length,
    // 审批从不按账户过滤。
    pendingApprovals: view.approvals.filter((approval) => approval.outcome === undefined).length,
    fills: fills.length,
    perCurrency,
  };
}

/**
 * 权益构成:单币种才画堆叠条;优先用持仓市值,没有时退回权益。
 * @param rows - 可见账户行。
 * @param totals - 汇总(判多币种)。
 * @returns 构成。
 */
export function compositionOf(rows: readonly AccountRow[], totals: AccountTotals): Composition {
  const metric = rows.some((row) => row.positionsValue !== null) ? 'positionsValue' : 'equity';
  if (totals.currency === null) {
    return { mixed: true, currency: '', total: 0, metric, segments: [] };
  }
  const valued = rows
    .map((row) => ({
      accountId: row.accountId,
      label: row.label,
      currency: row.currency,
      value: metric === 'positionsValue' ? row.positionsValue : row.equity,
    }))
    .filter((row): row is { accountId: string; label: string; currency: string; value: number } => row.value !== null && row.value > 0)
    .sort((one, other) => other.value - one.value);
  const total = valued.reduce((sum, row) => sum + row.value, 0);
  return {
    mixed: false,
    currency: totals.currency,
    total,
    metric,
    segments: valued.map((row) => ({ ...row, share: total > 0 ? row.value / total : 0 })),
  };
}

/**
 * 持仓行:按账户筛选,按市值(或数量×均价)从大到小。
 * @param view - 会话视图。
 * @param selected - 选中的账户。
 * @returns 持仓行。
 */
export function positionRows(view: ExecutorSessionView, selected: readonly string[]): readonly PositionRow[] {
  return view.positions
    .filter((position) => keepAccount(selected, position.accountId))
    .map((position) => {
      const qty = numberOf(position.qty);
      const side: PositionRow['side'] = qty === null || qty === 0 ? null : qty > 0 ? 'long' : 'short';
      const value = numberOf(position.notional)
        ?? (qty !== null && numberOf(position.mark) !== null ? Math.abs(qty * (numberOf(position.mark) as number)) : null)
        ?? (qty !== null && numberOf(position.avg) !== null ? Math.abs(qty * (numberOf(position.avg) as number)) : null);
      return {
        id: `${position.accountId}:${position.instrument.venue}:${position.instrument.market ?? ''}:${position.instrument.ticker}`,
        accountId: position.accountId,
        instrument: position.instrument,
        side,
        qty: position.qty,
        avg: position.avg,
        pnl: numberOf(position.unrealizedPnl),
        value,
      };
    })
    .sort((one, other) => (other.value ?? 0) - (one.value ?? 0) || one.instrument.ticker.localeCompare(other.instrument.ticker));
}

function approvalRow(approval: ApprovalView): PendingApprovalRow {
  return {
    actionId: approval.actionId,
    order: approval.order ?? '',
    ...(approval.reason === undefined ? {} : { reason: approval.reason }),
    ...(approval.notional === undefined ? {} : { notional: approval.notional }),
    ...(approval.policy === undefined ? {} : { policy: approval.policy }),
    remainingMs: Math.max(0, approval.remainingMs),
  };
}

function pendingOrderRow(order: OrderView): PendingOrderRow {
  return {
    clientOrderId: order.clientOrderId,
    accountId: order.accountId,
    ...(order.instrument === undefined ? {} : { instrument: order.instrument.ticker }),
    ...(order.side === undefined ? {} : { side: order.side }),
    qty: order.qty,
    price: order.price,
    status: order.status,
    time: order.time ?? null,
  };
}

/**
 * 待处理:审批(不过滤账户)+ 挂单 + 对账残差。
 * @param view - 会话视图。
 * @param selected - 选中的账户。
 * @returns 待处理聚合。
 */
export function pendingOf(view: ExecutorSessionView, selected: readonly string[]): Pending {
  const approvals = view.approvals.filter((approval) => approval.outcome === undefined).map(approvalRow);
  const orders = view.orders
    .filter((order) => keepAccount(selected, order.accountId) && OPEN_ORDER_STATUSES.has(order.status))
    .sort((one, other) => (other.time ?? 0) - (one.time ?? 0))
    .map(pendingOrderRow);
  const reconciles = view.reconcile
    .filter((row) => row.status === 'drift' && row.accountId !== undefined && keepAccount(selected, row.accountId))
    .map((row) => ({
      id: `${row.accountId!}:${row.executorId ?? ''}:drift:${row.seq}`,
      accountId: row.accountId!,
      status: 'drift' as const,
      fields: row.diff.length,
    }));
  return {
    approvals,
    orders,
    reconciles,
    openOrders: orders.length,
    drift: reconciles.length,
  };
}

/**
 * 一次算完页签要的全部投影。
 * @param view - 会话视图。
 * @param selected - 选中的账户;空数组表示全部。
 * @param stats - 宿主读到的账户汇总。
 * @returns 模型。
 */
export function buildDynamics(
  view: ExecutorSessionView,
  selected: readonly string[],
  stats?: Readonly<Record<string, ExecutorAccountStat>>,
): DynamicsModel {
  const positions = positionRows(view, selected);
  const valued = new Map<string, number>();
  for (const position of positions) {
    if (position.value === null) continue;
    valued.set(position.accountId, (valued.get(position.accountId) ?? 0) + Math.abs(position.value));
  }
  const accounts = accountRows(view, selected, stats).map((row) =>
    row.positionsValue !== null || !valued.has(row.accountId)
      ? row
      : { ...row, positionsValue: valued.get(row.accountId) as number });
  const totals = accountTotals(view, accounts, selected);
  return {
    accounts,
    totals,
    composition: compositionOf(accounts, totals),
    positions,
    pending: pendingOf(view, selected),
  };
}
