/**
 * 把持仓标的的实时报价并进执行会话视图。
 * 持仓数量/均价来自会话；标记价、未实现盈亏与权益随报价更新。
 * 名义价值按标记价比例缩放，反向合约的 notional 不等于 qty×mark。
 * @module dsh-invest-asset/client/components/session-trading-marks
 */
import type { ExecutorSessionView, PositionView, PortfolioSlice } from 'dsh-invest-executor-api';
import { instrumentRefKey } from 'dsh-invest/identity';
import type { WatchlistQuote } from 'dsh-invest/client/service';
import { isInverseInstrument, positionUnrealizedOf, positionValuationOf } from 'dsh-invest/client';

function amountOf(raw: string | null | undefined): number | undefined {
  if (raw === undefined || raw === null || raw.trim() === '') return undefined;
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

export function positionPnlAt(position: PositionView, price: number): number | undefined {
  const qty = amountOf(position.qty);
  const avg = amountOf(position.avg);
  if (qty === undefined || avg === undefined || qty === 0 || avg <= 0 || !Number.isFinite(price) || price <= 0) {
    return undefined;
  }
  const notional = amountOf(position.notional);
  return positionUnrealizedOf({
    instrument: position.instrument,
    qty,
    avg,
    mark: price,
    ...(notional === undefined ? {} : { notional }),
  });
}

function quotePriceOf(quote: WatchlistQuote | undefined): number | undefined {
  const price = quote?.price;
  return price !== undefined && Number.isFinite(price) && price > 0 ? price : undefined;
}

/** 一条持仓按实时报价重估标记价、未实现盈亏与名义价值。 */
export function markedPositionOf(position: PositionView, quote: WatchlistQuote | undefined): PositionView {
  const markPrice = quotePriceOf(quote);
  const mark = amountOf(position.mark);
  if (markPrice === undefined || mark === undefined || mark <= 0 || markPrice === mark) return position;
  const pnl = positionPnlAt(position, markPrice);
  if (pnl === undefined) return position;
  const notional = amountOf(position.notional);
  const nextNotional = notional === undefined || isInverseInstrument(position.instrument)
    ? notional
    : notional * (markPrice / mark);
  const valuation = positionValuationOf({
    instrument: position.instrument,
    qty: amountOf(position.qty) ?? 0,
    avg: amountOf(position.avg) ?? 0,
    mark: markPrice,
    ...(nextNotional === undefined ? {} : { notional: nextNotional }),
    ...(position.leverage === undefined ? {} : { leverage: position.leverage }),
    ...(amountOf(position.margin) === undefined ? {} : { margin: amountOf(position.margin)! }),
  });
  return {
    ...position,
    mark: String(markPrice),
    unrealizedPnl: String(pnl),
    ...(nextNotional === undefined ? {} : { notional: String(nextNotional) }),
    ...(valuation.margin === undefined ? {} : { margin: String(valuation.margin) }),
    ...(valuation.marginReturn === undefined ? {} : { marginReturn: String(valuation.marginReturn) }),
  };
}

/** 按实时报价重估持仓、账户与组合；没有命中任何报价时返回原视图。 */
export function markedSessionViewOf(
  view: ExecutorSessionView,
  quotesByKey: ReadonlyMap<string, WatchlistQuote>,
): ExecutorSessionView {
  if (quotesByKey.size === 0 || view.positions.length === 0) return view;
  let changed = false;
  const positions = view.positions.map((position) => {
    const marked = markedPositionOf(position, quotesByKey.get(instrumentRefKey(position.instrument)));
    if (marked !== position) changed = true;
    return marked;
  });
  if (!changed) return view;
  let delta = 0;
  let known = true;
  const byAccount = new Map<string, { delta: number; known: boolean }>();
  for (let index = 0; index < view.positions.length; index += 1) {
    const previous = view.positions[index]!;
    const next = positions[index]!;
    const before = amountOf(previous.unrealizedPnl);
    const after = amountOf(next.unrealizedPnl);
    const account = byAccount.get(previous.accountId) ?? { delta: 0, known: true };
    if (before === undefined || after === undefined) {
      known = false;
      account.known = false;
      byAccount.set(previous.accountId, account);
      continue;
    }
    delta += after - before;
    account.delta += after - before;
    byAccount.set(previous.accountId, account);
  }
  const shifted = (value: string | null, change: number, canUse: boolean): string | null => {
    if (value === null || value === '' || !canUse) return value;
    const parsed = amountOf(value);
    return parsed === undefined ? value : String(parsed + change);
  };
  const portfolio = view.portfolio;
  const slices: PortfolioSlice[] = portfolio.byAccount.map((slice) => {
    const account = byAccount.get(slice.accountId);
    if (account === undefined) return slice;
    const unrealizedPnl = shifted(slice.unrealizedPnl, account.delta, account.known) ?? slice.unrealizedPnl;
    const equity = shifted(slice.equity, account.delta, account.known);
    return unrealizedPnl === slice.unrealizedPnl && equity === slice.equity
      ? slice
      : { ...slice, unrealizedPnl, equity };
  });
  const accounts = view.accounts.map((account) => {
    const changedBy = byAccount.get(account.accountId);
    if (changedBy === undefined) return account;
    const equity = shifted(account.equity, changedBy.delta, changedBy.known);
    return equity === account.equity ? account : { ...account, equity };
  });
  return {
    ...view,
    accounts,
    positions,
    portfolio: {
      ...portfolio,
      equity: shifted(portfolio.equity, delta, known) ?? portfolio.equity,
      unrealizedPnl: shifted(portfolio.unrealizedPnl, delta, known) ?? portfolio.unrealizedPnl,
      byAccount: slices,
    },
  };
}
