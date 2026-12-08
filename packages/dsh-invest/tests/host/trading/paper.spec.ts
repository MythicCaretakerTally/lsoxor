// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { createPaperExecutor } from './paper-ledger.ts';
import { DEFAULT_RISK_LIMITS, parseAccount, type OrderIntent, type TradingAccount } from '../../../src/shared/trading/index.ts';

function account(id = 'a1', balance: number | null = 1000): TradingAccount {
  const parsed = parseAccount({
    id, label: id, executorId: 'paper', mode: 'paper', ...(balance === null ? {} : { balance }),
    limits: { ...DEFAULT_RISK_LIMITS, symbolAllowlist: [{ venue: 'binance', ticker: 'BTC/USDT' }] },
  });
  if (!parsed.ok) throw new Error(parsed.message);
  return parsed.value;
}

function intent(overrides: Partial<Extract<OrderIntent, { type: 'limit' }>> = {}): OrderIntent {
  return {
    clientOrderId: 'c1', executorSessionId: 'r1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' },
    side: 'buy', type: 'limit', qty: 0.01, limitPrice: 60000, basis: 'sig',
    ...overrides,
  };
}

describe('paper executor', () => {
  it('fills a buy deterministically and updates cash/position', async () => {
    const paper = createPaperExecutor({ now: () => 1000 });
    const fill = await paper.place(intent(), account());
    expect(fill).toMatchObject({ clientOrderId: 'c1', executorSessionId: 'r1', qty: 0.01, price: 60000, notional: 600 });
    expect(paper.cash('r1')).toBe(400);
    expect(paper.positions('r1')).toEqual([{ instrument: { venue: 'binance', ticker: 'BTC/USDT' }, qty: 0.01, avgPrice: 60000 }]);
  });

  it('fills a market order at the reference price', async () => {
    const paper = createPaperExecutor({ now: () => 1000 });
    const market: OrderIntent = {
      clientOrderId: 'c-market', executorSessionId: 'r1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' },
      side: 'buy', type: 'market', qty: 0.01, referencePrice: 60000, basis: 'sig',
    };
    const fill = await paper.place(market, account());
    expect(fill).toMatchObject({ qty: 0.01, price: 60000, notional: 600 });
  });

  it('averages a second buy and handles unknown cash', async () => {
    const paper = createPaperExecutor();
    await paper.place(intent(), account());
    await paper.place(intent({ clientOrderId: 'c2', qty: 0.01, limitPrice: 30000 }), account());
    expect(paper.positions('r1')).toEqual([{ instrument: { venue: 'binance', ticker: 'BTC/USDT' }, qty: 0.02, avgPrice: 45000 }]);
    expect(paper.cash('missing')).toBe(10000);
  });

  it('keeps two executorSessions apart even when they share an account', async () => {
    const paper = createPaperExecutor();
    await paper.place(intent(), account());
    await paper.place(intent({ clientOrderId: 'c2', executorSessionId: 'r2' }), account());
    expect(paper.cash('r1')).toBe(400);
    expect(paper.cash('r2')).toBe(400);
    expect(paper.positions('r1')).toEqual([{ instrument: { venue: 'binance', ticker: 'BTC/USDT' }, qty: 0.01, avgPrice: 60000 }]);
    // 同一个 clientOrderId 在另一条 Executor Session 里是另一笔成交，不能被去重掉。
    await paper.place(intent({ clientOrderId: 'c1', executorSessionId: 'r3' }), account());
    expect(paper.positions('r3')).toHaveLength(1);
  });

  it('sells the whole position and removes it', async () => {
    const paper = createPaperExecutor();
    await paper.place(intent(), account());
    await paper.place(intent({ clientOrderId: 'c2', side: 'sell', qty: 0.01 }), account());
    expect(paper.positions('r1')).toEqual([]);
  });

  it('returns the first fill for a duplicate clientOrderId', async () => {
    const paper = createPaperExecutor();
    const first = await paper.place(intent(), account());
    const second = await paper.place(intent(), account());
    expect(second).toEqual(first);
    expect(paper.cash('r1')).toBe(400);
    expect(paper.positions('r1')).toHaveLength(1);
  });

  it('rejects a reduce-only buy because paper has no shorts', async () => {
    const paper = createPaperExecutor();
    await expect(paper.place(intent({ reduceOnly: true }), account())).rejects.toThrow('reduce-only-no-short');
  });

  it('rejects insufficient funds; symbol policy belongs to the risk rule', async () => {
    const paper = createPaperExecutor();
    await expect(paper.place(intent({ qty: 1 }), account('a1', 1000))).rejects.toThrow('insufficient-funds');
  });

  it('sells down a position and rejects overselling', async () => {
    const paper = createPaperExecutor();
    await paper.place(intent(), account());
    const sell = await paper.place(intent({ clientOrderId: 'c2', side: 'sell', qty: 0.004 }), account());
    expect(sell.notional).toBe(240);
    expect(paper.positions('r1')).toEqual([{ instrument: { venue: 'binance', ticker: 'BTC/USDT' }, qty: 0.006, avgPrice: 60000 }]);
    await expect(paper.place(intent({ clientOrderId: 'c3', side: 'sell', qty: 1 }), account())).rejects.toThrow('insufficient-position');
    await expect(paper.place(intent({ clientOrderId: 'c4', side: 'sell', qty: 0.01 }), account('a2', null))).rejects.toThrow('insufficient-position');
  });

  it('cancel is false for immediately filled paper orders; reset clears one executorSession', async () => {
    const paper = createPaperExecutor();
    await paper.place(intent(), account());
    await expect(paper.cancel('c1')).resolves.toBe(false);
    await expect(paper.cancel('missing')).resolves.toBe(false);
    paper.reset('r1', 2000);
    expect(paper.cash('r1')).toBe(2000);
    expect(paper.positions('r1')).toEqual([]);
  });

  it('restores one executorSession state without touching another executorSession', () => {
    const paper = createPaperExecutor({ now: () => 1 });
    expect(paper.has('r1')).toBe(false);
    paper.restore('r1', { cash: 400, positions: [{ instrument: { venue: 'binance', ticker: 'BTC/USDT' }, qty: 0.01, avgPrice: 60000 }] });
    expect(paper.has('r1')).toBe(true);
    expect(paper.cash('r1')).toBe(400);
    expect(paper.positions('r1')).toEqual([{ instrument: { venue: 'binance', ticker: 'BTC/USDT' }, qty: 0.01, avgPrice: 60000 }]);
    expect(paper.positions('r2')).toEqual([]);
  });

  it('rejects malformed states', () => {
    const paper = createPaperExecutor();
    expect(() => paper.restore(' ', { cash: 1, positions: [] })).toThrow('paper state invalid');
    expect(() => paper.restore('r1', { cash: Number.NaN, positions: [] })).toThrow('paper state invalid');
    expect(() => paper.restore('r1', { cash: 1, positions: [{ instrument: { venue: 'binance', ticker: 'X' }, qty: -1, avgPrice: 1 }] })).toThrow('paper state invalid');
    expect(() => paper.restore('r1', { cash: 1, positions: [{ instrument: { venue: 'binance', ticker: 'X' }, qty: Number.NaN, avgPrice: 1 }] })).toThrow('paper state invalid');
  });

  it('forgets a executorSession and can restore it again', () => {
    const paper = createPaperExecutor();
    void paper.place(intent(), account());
    paper.forget('r1');
    expect(paper.has('r1')).toBe(false);
    expect(paper.positions('r1')).toEqual([]);
    expect(paper.cash('r1')).toBe(10000);
    paper.restore('r2', { cash: 5, positions: [] });
    expect(paper.cash('r2')).toBe(5);
    paper.restore('r2', { cash: 7, positions: [] });
    expect(paper.cash('r2')).toBe(7);
  });
});
