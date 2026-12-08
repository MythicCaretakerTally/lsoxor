/**
 * 用成交记录重放出一个账户的权益曲线、回撤与连亏计数。
 *
 * **为什么按「已实现盈亏 + 持仓浮盈」而不是「现金流 + 持仓市值」**
 *
 * 合约账户里开仓不是现金流出，只是把余额的一部分锁成保证金；卖出开空是背上一笔负债。用现金流记账会把这两件事都算反。
 *
 * 旧实现只认多头（`side === 'sell'` 且无持仓时只加现金、不建空仓），于是空头
 * 交易的 `pnl` 与 `consecutiveLosses` 同时错。2026-10-29 的实盘里它造成两个症状：
 *
 * 1. `dayPnl` 报 −9.17%，而账户权益实际只变了 −6.31%（高估 45%）；
 * 2. 真实连亏 2 笔被算成 3 笔，直接触发 `pauseAfterConsecutiveLosses` 把 Executor Session 锁死 ——
 *    而计数器只在**盈利平仓**时归零，被锁死后又无法开新仓去盈利，形成死锁。
 *
 * 所以这里把持仓的 `qty` 定义为**带符号**（正=多、负=空），加仓与减仓分别处理。
 *
 * @module dsh-invest/host/trading/fill-replay
 */

import { instrumentKeyOf } from '../../shared/trading/types.ts';

/** 重放需要的一条成交。 */
export interface ReplayFill {
  readonly instrument: import('../../shared/trading/types.ts').OrderInstrumentRef;
  readonly side: 'buy' | 'sell';
  readonly qty: number;
  readonly price: number;
  readonly at: number;
}

/** 重放结果。 */
export interface ReplayResult {
  /** 从峰值算起的最大回撤百分比。 */
  readonly drawdownPct: number;
  /** 连续亏损的平仓次数；任何一次盈利平仓都归零。 */
  readonly consecutiveLosses: number;
  /** 当日权益 = 初始资金 + 已实现盈亏 + 浮盈。 */
  readonly equity: number;
  readonly pnl: number;
  readonly wins: number;
  readonly losses: number;
}

/**
 * 重放成交。
 * @param fills - 按时间升序的成交。
 * @param initialCash - 账户初始资金。
 * @param since - 当日零点的毫秒时间戳；早于它的权益作为当日起点。
 * @param marks - 各标的最新价；缺省时用最后成交价。
 * @returns 回撤、连亏、权益与胜负计数。
 */
export function replayFills(
  fills: readonly ReplayFill[],
  initialCash: number,
  since: number,
  marks: ReadonlyMap<string, number>,
): ReplayResult {
  const open = new Map<string, { qty: number; avgPrice: number; instrument: import('../../shared/trading/types.ts').OrderInstrumentRef }>();
  const last = new Map<string, number>();
  let realizedTotal = 0;
  let peak = initialCash;
  let dayStartEquity = initialCash;
  let maxDrawdownPct = 0;
  let consecutiveLosses = 0;
  let wins = 0;
  let losses = 0;

  /** 全部持仓相对各自均价(或最后成交价)的浮盈。 */
  const floatingFrom = (useMarks: boolean): number => {
    let total = 0;
    for (const [instrumentId, position] of open) {
      const mark = (useMarks ? marks.get(instrumentId) : undefined) ?? last.get(instrumentId);
      if (mark === undefined) continue;
      total += position.qty * (mark - position.avgPrice);
    }
    return total;
  };

  for (const fill of fills) {
    const key = instrumentKeyOf(fill.instrument);
    const position = open.get(key);
    const held = position?.qty ?? 0;
    const signed = fill.side === 'buy' ? fill.qty : -fill.qty;
    // 同向加仓与反向减仓对均价、已实现盈亏的处理不同，不能合并。
    const sameDirection = held === 0 || Math.sign(held) === Math.sign(signed);
    if (sameDirection) {
      const qty = held + signed;
      const avgPrice = qty === 0
        ? 0
        : (held * (position?.avgPrice ?? 0) + signed * fill.price) / qty;
      open.set(key, { qty, avgPrice, instrument: fill.instrument });
    } else {
      const closeQty = Math.min(Math.abs(signed), Math.abs(held));
      // 多头以 (卖出价 − 均价) 计盈，空头以 (均价 − 买入价) 计盈：一个式子覆盖两边。
      const realized = (fill.price - (position?.avgPrice ?? 0)) * closeQty * Math.sign(held);
      realizedTotal += realized;
      if (realized !== 0) {
        /*
         * 连亏计数按**当日**归零，跟 `maxDailyLoss` 同一个口径。
         *
         * 它是一道跳闸，不是一条永久判决。旧口径（全历史累积、只在盈利平仓时归零）
         * 有个致命后果：计数是对**账户下所有 Executor Session** 的成交重放的，所以一旦触发，
         * 换 Executor Session 也解不开；而计数器又只在盈利平仓时归零，被锁住就无法开仓去盈利 ——
         * 2026-10-29 实盘就这样把账户永久锁死（真实连亏 3 笔：BNB、ETH、SPCX）。
         *
         * 当日口径下它是可逃逸的：新的一天计数器从 0 开始，最多挡住当天剩下的时间。
         */
        if (fill.at >= since) {
          consecutiveLosses = realized < 0 ? consecutiveLosses + 1 : 0;
        }
        // 胜负计数保持全历史：它是 winRate 的分母，不是跳闸。
        if (realized > 0) wins += 1;
        if (realized < 0) losses += 1;
      }
      const qty = held + signed;
      if (qty === 0) open.delete(key);
      else if (Math.sign(qty) !== Math.sign(held)) {
        // 反手：剩下的那部分是新仓，均价就是成交价。
        open.set(key, { qty, avgPrice: fill.price, instrument: fill.instrument });
      } else {
        open.set(key, { qty, avgPrice: position?.avgPrice ?? fill.price, instrument: fill.instrument });
      }
    }
    last.set(key, fill.price);
    const equity = initialCash + realizedTotal + floatingFrom(false);
    if (fill.at < since) dayStartEquity = equity;
    peak = Math.max(peak, equity);
    if (peak > 0) maxDrawdownPct = Math.max(maxDrawdownPct, ((peak - equity) / peak) * 100);
  }

  const equity = initialCash + realizedTotal + floatingFrom(true);
  peak = Math.max(peak, equity);
  if (peak > 0) maxDrawdownPct = Math.max(maxDrawdownPct, ((peak - equity) / peak) * 100);
  return { drawdownPct: maxDrawdownPct, consecutiveLosses, equity, pnl: equity - dayStartEquity, wins, losses };
}
