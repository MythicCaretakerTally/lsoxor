// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 归因表：一笔真实持仓按份额拆给多个策略。
 *
 * 策略切片与账户切片是**两种口径**，不是一个包含另一个：
 * - account 切片是场地说法（持仓 + 现金），策略不拥有资金；
 * - strategy 切片默认只合并自己的成交（[portfolio.ts](./portfolio.ts)），回答
 *   「这个策略自己的交易合起来是什么」。
 *
 * 当多个策略共用一个账户时，还需要回答「这个账户里每个策略各占多少」。答案是
 * 一张 **M—N 的 allocation 表**，而不是复制持仓行 —— 复制会让同一份持仓出现
 * 两个权威，且两边的数量会各自漂移。这里只给**数据模型与派生函数**：它不进
 * `portfolioViews`（组合视图仍只按 account/strategy 两种切片），由组合插件消费。
 *
 * @module dsh-invest/shared/trading/allocation
 */

import type { PortfolioPosition, PortfolioView } from './portfolio.ts';
import { valueBook, type BookPosition } from './portfolio.ts';

/** 一笔归因：`(strategy, account, instrument)` 上占 `share`。 */
export interface Allocation {
  readonly strategyId: string;
  readonly accountId: string;
  readonly instrument: import('./types.ts').OrderInstrumentRef;
  /** (0, 1]；同一 `(account, instrument)` 上所有策略的 share 之和不得超过 1。 */
  readonly share: number;
}

/** 校验用的已知 id 集合。 */
export interface AllocationCatalog {
  readonly accountIds: readonly string[];
  readonly strategyIds: readonly string[];
}

/** 一次校验的结果。 */
export type AllocationCheck =
  | { readonly ok: true; readonly allocations: readonly Allocation[] }
  | { readonly ok: false; readonly message: string };

/** 份额之和允许的浮点误差。 */
const SHARE_EPSILON = 1e-9;

/** 归因的键；用于查重与按 `(account, instrument)` 汇总。 */
export function allocationKey(allocation: Pick<Allocation, 'strategyId' | 'accountId' | 'instrument'>): string {
  return `${allocation.accountId}\u0000${allocation.instrument.venue}:${allocation.instrument.market ?? ''}:${allocation.instrument.ticker}\u0000${allocation.strategyId}`;
}

/**
 * 校验整张归因表。
 *
 * 语义约束比形状更重要：份额必须落在 (0,1]，同一账户同一标的上的份额之和不能
 * 超过 100%（否则同一份持仓被重复分配），且策略/账户必须存在。返回第一处错误，
 * 不返回 partial —— 一张表要么整体可用，要么整体拒绝。
 * @param items - 待校验的归因。
 * @param catalog - 已知账户与策略。
 * @returns 校验结果。
 */
export function checkAllocations(items: readonly Allocation[], catalog: AllocationCatalog): AllocationCheck {
  const accounts = new Set(catalog.accountIds);
  const strategies = new Set(catalog.strategyIds);
  const seen = new Set<string>();
  const used = new Map<string, number>();
  for (const item of items) {
    if (!Number.isFinite(item.share) || item.share <= 0 || item.share > 1) {
      return { ok: false, message: `allocation.share 必须在 (0, 1]，收到 ${String(item.share)}` };
    }
    if (!accounts.has(item.accountId)) return { ok: false, message: `allocation.accountId 不存在: ${item.accountId}` };
    if (!strategies.has(item.strategyId)) return { ok: false, message: `allocation.strategyId 不存在: ${item.strategyId}` };
    if (item.instrument === undefined || item.instrument.ticker.trim() === '') return { ok: false, message: 'allocation.instrument 不能为空' };
    const key = allocationKey(item);
    if (seen.has(key)) return { ok: false, message: `allocation 重复: ${key}` };
    seen.add(key);
    const bucket = `${item.accountId}\u0000${item.instrument.venue}:${item.instrument.market ?? ''}:${item.instrument.ticker}`;
    const next = (used.get(bucket) ?? 0) + item.share;
    if (next > 1 + SHARE_EPSILON) {
      return { ok: false, message: `同一 (account, instrument) 的份额之和超过 1: ${item.accountId}/${item.instrument.ticker}` };
    }
    used.set(bucket, next);
  }
  return { ok: true, allocations: items };
}

/** 一个账户在某时刻的场所持仓（归因输入）。 */
export interface AllocationHolding {
  readonly accountId: string;
  readonly holding: BookPosition & { readonly markPrice: number; readonly notional: number };
}

/**
 * 把场所持仓按归因表切成策略切片。
 *
 * 只切**持仓与未实现盈亏**：现金、已实现盈亏与资金占用属于账户，归因表不复制它们
 * （`realizedPnl` 固定 0，`cash/equity` 缺席）。这是边界的表达。
 * @param input - 策略、账户持仓、归因与时刻。
 * @returns 组合视图（strategy 切片）。
 */
export function buildAllocatedPortfolio(input: {
  readonly strategyId: string;
  readonly label: string;
  readonly asOf: number;
  readonly holdings: readonly AllocationHolding[];
  readonly allocations: readonly Allocation[];
}): PortfolioView {
  const byInstrument = new Map<string, AllocationHolding>();
  for (const entry of input.holdings) byInstrument.set(`${entry.accountId}\u0000${entry.holding.instrument.venue}:${entry.holding.instrument.market ?? ''}:${entry.holding.instrument.ticker}`, entry);
  const book = new Map<string, BookPosition>();
  const marks = new Map<string, number>();
  const positions: PortfolioPosition[] = [];
  for (const allocation of input.allocations) {
    if (allocation.strategyId !== input.strategyId) continue;
    const entry = byInstrument.get(`${allocation.accountId}\u0000${allocation.instrument.venue}:${allocation.instrument.market ?? ''}:${allocation.instrument.ticker}`);
    if (entry === undefined) continue;
    const qty = entry.holding.qty * allocation.share;
    if (qty === 0) continue;
    book.set(`${allocation.instrument.venue}:${allocation.instrument.market ?? ''}:${allocation.instrument.ticker}`, { qty, avgPrice: entry.holding.avgPrice, instrument: allocation.instrument });
    marks.set(`${allocation.instrument.venue}:${allocation.instrument.market ?? ''}:${allocation.instrument.ticker}`, entry.holding.markPrice);
  }
  const valued = valueBook(book, marks);
  for (const position of valued.positions) {
    positions.push({ ...position, weight: 0 });
  }
  const gross = valued.positions.reduce((sum, position) => sum + Math.abs(position.notional), 0);
  return {
    id: `strat:${input.strategyId}`,
    scope: { kind: 'strategy', strategyId: input.strategyId },
    label: input.label,
    asOf: input.asOf,
    positions: positions.map((position) => ({ ...position, weight: gross === 0 ? 0 : position.notional / gross })),
    realizedPnl: 0,
    unrealizedPnl: valued.unrealizedPnl,
    exposure: {
      net: positions.reduce((sum, position) => sum + position.notional, 0),
      gross,
    },
  };
}

/** 一条归因的解析结果。 */
export type ParsedAllocation =
  | { readonly ok: true; readonly value: Allocation }
  | { readonly ok: false; readonly message: string };

/**
 * 规整一条归因（只做形状；份额之和等语义约束在 {@link checkAllocations}）。
 * @param raw - 待规整的值。
 * @returns 解析结果。
 */
export function parseAllocation(raw: unknown): ParsedAllocation {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, message: 'allocation must be an object' };
  }
  const value = raw as Record<string, unknown>;
  const strategyId = typeof value.strategyId === 'string' ? value.strategyId.trim() : '';
  const accountId = typeof value.accountId === 'string' ? value.accountId.trim() : '';
  const rawInstrument = typeof value.instrument === 'object' && value.instrument !== null ? value.instrument as Record<string, unknown> : undefined;
  const instrument = rawInstrument !== undefined && typeof rawInstrument.venue === 'string' && typeof rawInstrument.ticker === 'string'
    ? { venue: rawInstrument.venue, ticker: rawInstrument.ticker, ...(typeof rawInstrument.market === 'string' ? { market: rawInstrument.market } : {}) }
    : undefined;
  const share = value.share;
  if (strategyId === '') return { ok: false, message: 'allocation.strategyId is required' };
  if (accountId === '') return { ok: false, message: 'allocation.accountId is required' };
  if (instrument === undefined || instrument.ticker.trim() === '') return { ok: false, message: 'allocation.instrument is required' };
  if (typeof share !== 'number' || !Number.isFinite(share)) return { ok: false, message: 'allocation.share must be a finite number' };
  return { ok: true, value: { strategyId, accountId, instrument, share } };
}
