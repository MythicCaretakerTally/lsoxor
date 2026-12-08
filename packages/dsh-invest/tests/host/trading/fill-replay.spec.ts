// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { replayFills, type ReplayFill } from '../../../src/host/trading/fill-replay.ts';
import { instrumentKeyOf } from '../../../src/shared/trading/index.ts';

function instrumentOf(ticker: string) {
  return { venue: 'binance', ticker };
}

function marksOf(ticker: string, price: number): Map<string, number> {
  return new Map([[instrumentKeyOf(instrumentOf(ticker)), price]]);
}

/** 一条成交。 */
function fill(
  ticker: string,
  side: 'buy' | 'sell',
  qty: number,
  price: number,
  at: number,
): ReplayFill {
  return { instrument: instrumentOf(ticker), side, qty, price, at };
}

const MARKS = new Map<string, number>();

describe('成交重放', () => {
  /*
   * 合约里开仓不是现金流出, 卖出开空也不是白拿现金。旧实现只认多头, 空头的
   * pnl 与 consecutiveLosses 同时错: 2026-10-29 实盘里 dayPnl 高估 45%,
   * 真实连亏 2 笔被算成 3 笔并触发 pauseAfterConsecutiveLosses 锁死 Executor Session。
   */
  it('空头亏损按 (均价 − 买入价) 计, 不是按现金流', () => {
    const result = replayFills([
      fill('BTC/USDT', 'sell', 0.01, 60000, 1),
      fill('BTC/USDT', 'buy', 0.01, 66000, 2),
    ], 1000, 0, MARKS);
    expect(result.pnl).toBeCloseTo(-60, 6);
    expect(result.consecutiveLosses).toBe(1);
    expect(result.losses).toBe(1);
    expect(result.equity).toBeCloseTo(940, 6);
  });

  it('空头盈利按 (均价 − 买入价) 计', () => {
    const result = replayFills([
      fill('BTC/USDT', 'sell', 0.01, 60000, 1),
      fill('BTC/USDT', 'buy', 0.01, 54000, 2),
    ], 1000, 0, MARKS);
    expect(result.pnl).toBeCloseTo(60, 6);
    expect(result.wins).toBe(1);
    expect(result.consecutiveLosses).toBe(0);
  });

  it('连亏两笔不会被算成三笔', () => {
    const result = replayFills([
      fill('BTC/USDT', 'sell', 0.01, 60000, 1),
      fill('BTC/USDT', 'buy', 0.01, 66000, 2),
      fill('BTC/USDT', 'sell', 0.01, 66000, 3),
      fill('BTC/USDT', 'buy', 0.01, 72000, 4),
    ], 1000, 0, MARKS);
    expect(result.consecutiveLosses).toBe(2);
    expect(result.losses).toBe(2);
    expect(result.pnl).toBeCloseTo(-120, 6);
  });

  it('一次盈利平仓把连亏归零', () => {
    const result = replayFills([
      fill('BTC/USDT', 'sell', 0.01, 60000, 1),
      fill('BTC/USDT', 'buy', 0.01, 66000, 2),
      fill('BTC/USDT', 'sell', 0.01, 60000, 3),
      fill('BTC/USDT', 'buy', 0.01, 54000, 4),
    ], 1000, 0, MARKS);
    expect(result.consecutiveLosses).toBe(0);
    expect(result.wins).toBe(1);
    expect(result.losses).toBe(1);
  });

  it('多头平仓的盈亏与旧口径一致', () => {
    const result = replayFills([
      fill('BTC/USDT', 'buy', 0.01, 60000, 1),
      fill('BTC/USDT', 'sell', 0.01, 66000, 2),
    ], 1000, 0, MARKS);
    expect(result.pnl).toBeCloseTo(60, 6);
    expect(result.wins).toBe(1);
  });

  it('只平一部分时保留剩余仓位与均价', () => {
    const result = replayFills([
      fill('BTC/USDT', 'buy', 0.02, 60000, 1),
      fill('BTC/USDT', 'sell', 0.01, 66000, 2),
    ], 1000, 0, marksOf('BTC/USDT', 66000));
    // 平掉的一半已实现 +60; 剩下的一半仍是 60000 的成本、按 66000 计价 = 浮盈 +60。
    expect(result.equity).toBeCloseTo(1120, 6);
    expect(result.wins).toBe(1);
  });

  it('反手建仓用成交价作新均价', () => {
    const result = replayFills([
      fill('BTC/USDT', 'buy', 0.01, 60000, 1),
      fill('BTC/USDT', 'sell', 0.02, 66000, 2),
      fill('BTC/USDT', 'buy', 0.01, 60000, 3),
    ], 1000, 0, MARKS);
    // 第一笔多单平掉赚 60; 剩下 0.01 空单均价 66000, 60000 买回赚 60。合计 120。
    expect(result.pnl).toBeCloseTo(120, 6);
    expect(result.wins).toBe(2);
  });

  it('持仓浮盈按 marks 计价', () => {
    const result = replayFills(
      [fill('BTC/USDT', 'buy', 0.01, 60000, 1)],
      1000,
      0,
      marksOf('BTC/USDT', 70000),
    );
    expect(result.equity).toBeCloseTo(1100, 6);
  });

  /*
   * 连亏计数是跳闸，不是永久判决。它是账户级的（对账户下所有 Executor Session 的成交重放），
   * 若按全历史累积并且只在盈利平仓时归零，一旦触发就再也解不开：换 Executor Session 也不行，
   * 因为计数器跨 Executor Session 聚合；而被锁住又无法开仓去盈利。当日口径让它能重新开始。
   */
  it('连亏计数按日归零，昨天的亏损不算进今天', () => {
    const yesterday = 1_000;
    const today = 10_000;
    const result = replayFills([
      fill('BTC/USDT', 'sell', 0.01, 60000, yesterday),
      fill('BTC/USDT', 'buy', 0.01, 66000, yesterday + 1),
      fill('BNB/USDT', 'buy', 0.03, 760, yesterday + 2),
      fill('BNB/USDT', 'sell', 0.03, 753, yesterday + 3),
    ], 1000, today, MARKS);
    // 昨天连着亏两笔，但今天是新的一天 —— 跳闸从 0 开始。
    expect(result.consecutiveLosses).toBe(0);
    // 全历史的胜负计数不受影响。
    expect(result.losses).toBe(2);
  });

  it('当日的连续亏损照常累计并能在盈利后归零', () => {
    const today = 10_000;
    const result = replayFills([
      fill('BTC/USDT', 'sell', 0.01, 60000, today + 1),
      fill('BTC/USDT', 'buy', 0.01, 66000, today + 2),
      fill('ETH/USDT', 'sell', 1, 2000, today + 3),
      fill('ETH/USDT', 'buy', 1, 2100, today + 4),
      fill('SOL/USDT', 'buy', 1, 100, today + 5),
      fill('SOL/USDT', 'sell', 1, 90, today + 6),
    ], 1000, today, MARKS);
    // 三笔全亏: BTC 空、ETH 空、SOL 多 —— 当日累计到 3。
    expect(result.consecutiveLosses).toBe(3);
    expect(result.losses).toBe(3);

    const recovered = replayFills([
      fill('BTC/USDT', 'sell', 0.01, 60000, today + 1),
      fill('BTC/USDT', 'buy', 0.01, 66000, today + 2),
      fill('SOL/USDT', 'buy', 1, 100, today + 3),
      fill('SOL/USDT', 'sell', 1, 110, today + 4),
    ], 1000, today, MARKS);
    expect(recovered.consecutiveLosses).toBe(0);
  });

  it('没有成交时权益等于初始资金', () => {
    const result = replayFills([], 1000, 0, MARKS);
    expect(result).toMatchObject({ equity: 1000, pnl: 0, consecutiveLosses: 0, drawdownPct: 0 });
  });
});
