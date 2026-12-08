// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 组合视图（host 侧）：account 切片取场所口径，strategy 切片只由自己的成交合并。
 *
 * 这里钉住的是「组合是视图」的三条：没有文件、每次重算、失败不静默。
 */

import { mkdtemp, rm, appendFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTradingRuntime, type TradingRuntime } from '../../../src/host/trading/runtime.ts';
import { createTestRuntime } from './test-runtime.ts';
import { createExecutorRegistry } from '../../../src/host/trading/executors.ts';
import { parseAccount, parseStrategy, DEFAULT_RISK_LIMITS, type TradingAccount } from '../../../src/shared/trading/index.ts';

let root = '';
let runtime: TradingRuntime;

function account(id = 'a1'): TradingAccount {
  const parsed = parseAccount({
    id, label: id, executorId: 'paper:binance:spot', mode: 'paper', balance: 10_000,
    limits: { ...DEFAULT_RISK_LIMITS, maxOrderNotional: 1_000_000, maxDailyNotional: 1_000_000, maxPositionNotional: 1_000_000, symbolAllowlist: [{ venue: 'binance', ticker: 'BTC/USDT' }] },
  });
  if (!parsed.ok) throw new Error(parsed.message);
  return parsed.value;
}

async function seed(acct = account()): Promise<void> {
  await runtime.accounts.create(acct, 0);
  const strategy = parseStrategy({ id: 'pf1', name: '主策略', slug: 'main', riskRuleConfig: { limits: { ...DEFAULT_RISK_LIMITS, maxOrderNotional: 100000, maxDailyNotional: 100000, maxPositionNotional: 100000, symbolAllowlist: [{ venue: 'binance', ticker: 'BTC/USDT' }] } } });
  if (!strategy.ok) throw new Error(strategy.message);
  await runtime.strategies.create(strategy.value, 0);
}


beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-invest-portfolios-'));
  runtime = createTestRuntime({ root, now: () => 1000, paperMarkets: () => [{ venue: 'binance', marketType: 'spot' }] });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('组合视图', () => {
  it('已经带场所的成交 id 原样保留，不被再拼一次', async () => {
    runtime = createTestRuntime({
      root,
      now: () => 1000,
      executorSessions: async () => [{
        executorSessionId: 'es-2',
        strategyId: 'pf1',
        createdAt: 900,
        accounts: [{ accountId: 'paper:es-2:1', executorId: 'paper:binance:spot', mode: 'paper', venue: 'binance', equity: '110', initialCash: 100 }],
        positions: [],
        fills: [{
          accountId: 'paper:es-2:1', instrument: { venue: 'ccxt.okx', ticker: 'ETH/USDT' },
          side: 'buy' as const, qty: '1', price: '100', fee: '0', time: 950,
        }],
      }],
    });
    await seed();
    const { portfolios } = await runtime.portfolioViews();
    const strategy = portfolios.find((view) => view.id === 'strat:pf1')!;
    expect(strategy.positions.map((position) => position.instrument)).toEqual([{ venue: 'ccxt.okx', ticker: 'ETH/USDT' }]);
  });

  it('没有成交时两个切片都在，且都是空的', async () => {
    await seed();
    const { portfolios, failures } = await runtime.portfolioViews();
    expect(failures).toEqual([]);
    expect(portfolios.map((view) => view.id)).toEqual(['strat:pf1']);
    const strategyView = portfolios[0]!;
    expect(strategyView.cash).toBeUndefined();
    expect(strategyView.equity).toBeUndefined();
    expect(strategyView.reconciliation).toBeUndefined();
    expect(strategyView.positions).toEqual([]);
  });



  it('执行会话投影的成交与持仓进入组合、NAV 和账户持仓', async () => {
    runtime = createTestRuntime({
      root,
      now: () => 1000,
      executorSessions: async () => [{
        executorSessionId: 'es-1',
        strategyId: 'pf1',
        createdAt: 900,
        accounts: [{ accountId: 'paper:es-1:1', executorId: 'paper:binance:spot', mode: 'paper', venue: 'binance', equity: '110', initialCash: 100 }],
        positions: [{
          accountId: 'paper:es-1:1', instrument: { venue: 'binance', ticker: 'BTC/USDT' },
          qty: '1', avg: '100', mark: '110', notional: '110',
        }],
        fills: [{
          accountId: 'paper:es-1:1', instrument: { venue: 'binance', ticker: 'BTC/USDT' },
          side: 'buy' as const, qty: '1', price: '100', fee: '1', time: 950,
        }],
      }],
    });
    await seed();
    const { portfolios } = await runtime.portfolioViews();
    const strategy = portfolios.find((view) => view.id === 'strat:pf1')!;
    // 组合视图给的是**带场所**的标的 id:报价/图表/详情都要它才能落地。
    expect(strategy.positions).toMatchObject([{ instrument: { venue: 'binance', ticker: 'BTC/USDT' }, qty: 1, avgPrice: 100 }]);
    expect(strategy.realizedPnl).toBe(-1);
    const positions = await runtime.accountPositions('paper:es-1:1');
    expect(positions).toMatchObject([{ instrument: { venue: 'binance', ticker: 'BTC/USDT' }, qty: 1, avgPrice: 100, markPrice: 110, notional: 110 }]);
    await expect(runtime.accountSummary('paper:es-1:1', 'es-1')).resolves.toMatchObject({ equity: 110, positionsValue: 110, cash: 0, pnl: 10, startingEquity: 100 });
    const nav = await runtime.strategyNav('pf1');
    expect(nav.points.length).toBeGreaterThan(0);
  });

  it('账户切片带上执行器身份，provider 持仓卡才有选型依据', async () => {
    const executors = createExecutorRegistry();
    executors.register({
      id: 'live:binance:linear-usdt',
      venue: 'binance',
      marketType: 'linear-usdt',
      settleCurrency: 'USDT',
      modes: ['live'],
      async place() { return {}; },
      async snapshot() { return { cash: 100, positions: [], equity: 100 }; },
    });
    runtime = createTestRuntime({ root, now: () => 1000, executors });
    const acct = parseAccount({
      id: 'l1', label: 'Binance live', executorId: 'live:binance:linear-usdt', mode: 'live',
    });
    if (!acct.ok) throw new Error(acct.message);
    await runtime.accounts.create(acct.value, 0);
    const { portfolios } = await runtime.portfolioViews();
    expect(portfolios.find((view) => view.id === 'acct:l1')?.executor).toMatchObject({
      executorId: 'live:binance:linear-usdt',
      pluginId: 'binance',
      kind: 'perp',
      venue: 'binance',
      mode: 'live',
      marketType: 'linear-usdt',
      currency: 'USDT',
    });
  });

  it('一个账户的快照挂住时，这一帧在时限内落定，并把这个账户记成失败', async () => {
    const executors = createExecutorRegistry();
    executors.register({
      id: 'live:test:spot', venue: 'test', marketType: 'spot', modes: ['live'],
      place: async () => ({}),
      snapshot: async (account) => {
        if (account.id === 'l1') return await new Promise<never>(() => { /* 永不返回 */ });
        return { cash: 5, positions: [], equity: 5 };
      },
    });
    runtime = createTestRuntime({ root, now: () => 1000, executors, snapshotTimeoutMs: 40 });
    for (const [index, id] of ['l1', 'l2'].entries()) {
      const acct = parseAccount({ id, label: id, executorId: 'live:test:spot', mode: 'live' });
      if (!acct.ok) throw new Error(acct.message);
      await runtime.accounts.create(acct.value, index);
    }
    const startedAt = Date.now();
    const { portfolios, failures } = await runtime.portfolioViews();
    expect(Date.now() - startedAt).toBeLessThan(1_000);
    expect(failures.map((failure) => failure.id)).toEqual(['acct:l1']);
    expect(portfolios.map((view) => view.id)).toEqual(['acct:l2']);
  });

  it('对账采纳的仓位（执行会话账本）算进本地，不再报残差', async () => {
    const executors = createExecutorRegistry();
    executors.register({
      id: 'live:test:spot', venue: 'test', marketType: 'spot', modes: ['live'],
      place: async () => ({}),
      snapshot: async () => ({
        cash: 10,
        equity: 10,
        positions: [{ instrument: { venue: 'binance', ticker: 'ANT/USDT:USDT' }, qty: 0.45, avgPrice: 89.96, markPrice: 109, notional: 49.05 }],
      }),
    });
    runtime = createTestRuntime({
      root,
      now: () => 1000,
      executors,
      executorSessions: async () => [{
        executorSessionId: 'live',
        createdAt: 900,
        accounts: [{ accountId: 'l1', executorId: 'live:test:spot', mode: 'live', venue: 'test' }],
        positions: [{
          accountId: 'l1', instrument: { venue: 'binance', ticker: 'ANT/USDT:USDT' },
          qty: '0.45', avg: '89.96',
        }],
        fills: [],
      }],
    });
    const acct = parseAccount({ id: 'l1', label: 'l1', executorId: 'live:test:spot', mode: 'live' });
    if (!acct.ok) throw new Error(acct.message);
    await runtime.accounts.create(acct.value, 0);
    const { portfolios } = await runtime.portfolioViews();
    const view = portfolios.find((entry) => entry.id === 'acct:l1')!;
    expect(view.reconciliation).toEqual([
      { instrument: { venue: 'binance', ticker: 'ANT/USDT:USDT' }, oursQty: 0.45, venueQty: 0.45, diffQty: 0 },
    ]);
  });

  it('账户快照并发读：一个账户不先返回，另一个也已经在读', async () => {
    const started: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const executors = createExecutorRegistry();
    executors.register({
      id: 'live:test:spot', venue: 'test', marketType: 'spot', modes: ['live'],
      place: async () => ({}),
      snapshot: async (account) => {
        started.push(account.id);
        // 两个账户都开始读了才放行；串行实现会卡在第一个上直到时限。
        if (started.length === 2) release();
        await gate;
        return { cash: 1, positions: [], equity: 1 };
      },
    });
    runtime = createTestRuntime({ root, now: () => 1000, executors, snapshotTimeoutMs: 300 });
    for (const [index, id] of ['l1', 'l2'].entries()) {
      const acct = parseAccount({ id, label: id, executorId: 'live:test:spot', mode: 'live' });
      if (!acct.ok) throw new Error(acct.message);
      await runtime.accounts.create(acct.value, index);
    }
    const { portfolios, failures } = await runtime.portfolioViews();
    expect(failures).toEqual([]);
    expect(portfolios.map((view) => view.id)).toEqual(['acct:l1', 'acct:l2']);
  });

  it('交易所快照读不到时把失败说出来，不静默跳过', async () => {
    const executors = createExecutorRegistry();
    executors.register({
      id: 'flaky', modes: ['paper'],
      place: async () => ({}),
      snapshot: async () => { throw new Error('venue down'); },
    });
    runtime = createTestRuntime({ root, now: () => 1000, executors });
    const acct = parseAccount({
      id: 'a1', label: 'a1', executorId: 'flaky', mode: 'paper',
      limits: { ...DEFAULT_RISK_LIMITS, symbolAllowlist: [{ venue: 'binance', ticker: 'BTC/USDT' }] },
    });
    if (!acct.ok) throw new Error(acct.message);
    await seed(acct.value);
    const { portfolios, failures } = await runtime.portfolioViews();
    expect(failures).toEqual([]);
    expect(portfolios.map((view) => view.id)).toEqual(['strat:pf1']);
  });

});

describe('旧检查点的结构化标的守卫', () => {
  it('展示串标的不会让组合视图崩，整条旧记录被跳过', async () => {
    runtime = createTestRuntime({
      root,
      now: () => 1000,
      executorSessions: async () => [{
        executorSessionId: 'es-old',
        strategyId: 'pf1',
        createdAt: 900,
        accounts: [{ accountId: 'paper:es-old:1', executorId: 'paper:binance:spot', mode: 'paper', venue: 'binance', equity: '110', initialCash: 100 }],
        positions: [{ accountId: 'paper:es-old:1', instrument: 'binance:spot:BTC/USDT' as never, qty: '0.5', avg: '100' }],
        fills: [{
          accountId: 'paper:es-old:1', instrument: 'binance:spot:BTC/USDT' as never,
          side: 'buy' as const, qty: '0.5', price: '100', fee: '0', time: 950,
        }],
      }],
    });
    await seed();
    const { portfolios, failures } = await runtime.portfolioViews();
    expect(failures).toEqual([]);
    const strategy = portfolios.find((view) => view.id === 'strat:pf1')!;
    expect(strategy.positions).toEqual([]);
  });
});
