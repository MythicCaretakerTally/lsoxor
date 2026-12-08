// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 测试用的 paper 执行器接线。
 *
 * 生产环境中核心**不注册任何兜底执行器**：paper 由 provider 的执行器工厂提供。
 * 旧核心测试仍以 `paperMarkets` 描述「假想的纸面市场」，所以这里在测试侧把核心
 * 的内存纸面账包成一个 `TradingExecutor` 显式注册 —— 不改变生产路径。
 * @module tests/host/trading/test-runtime
 */

import { createTradingRuntime as createRealTradingRuntime, type TradingRuntime, type TradingRuntimeOptions } from '../../../src/host/trading/runtime.ts';
import { createExecutorRegistry, type ExecutorRegistry, type TradingExecutor } from '../../../src/host/trading/executors.ts';
import { createPaperExecutor } from './paper-ledger.ts';
import { orderPrice, type OrderInstrumentRef, type OrderIntent, type TradingAccount } from '../../../src/shared/trading/index.ts';

interface PaperMarketLike {
  readonly venue: string;
  readonly marketType: string;
  readonly implementation?: string;
  readonly market?: 'spot' | 'perp';
}

interface PaperHistoryBarLike {
  readonly at: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
}

/** 测试运行时选项：比生产多出「描述纸面市场」与「撮合 bar」两项。 */
type TestRuntimeOptions = TradingRuntimeOptions & {
  readonly paperMarkets?: () => readonly PaperMarketLike[];
  readonly paperBar?: (venue: string, marketType: string, ticker: string) => Promise<PaperHistoryBarLike | undefined>;
};

function paperIdOf(market: PaperMarketLike): string {
  return market.implementation === undefined
    ? `paper:${market.venue}:${market.marketType}`
    : `paper:${market.implementation}:${market.venue}:${market.marketType}`;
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

/**
 * 把核心的内存纸面账包成执行器；只给测试用。
 * @param market - 市场描述。
 * @param options - 时钟与 bar 来源（与 runtime 的 `paperBar` 同形）。
 * @returns 执行器。
 */
function testPaperExecutor(
  market: PaperMarketLike,
  options: { now: () => number; paperBar?: TestRuntimeOptions['paperBar']; id?: string },
): TradingExecutor {
  const book = createPaperExecutor({ now: options.now });
  const startingCash = (account: TradingAccount): number => (
    account.balance !== undefined && Number.isFinite(account.balance) && account.balance >= 0 ? account.balance : 10_000
  );
  const stateOf = (executorSessionId: string, initial = 0) => {
    const cash = book.cash(executorSessionId, initial);
    const positions = book.positions(executorSessionId).map((position) => ({
      instrument: position.instrument,
      qty: position.qty,
      avgPrice: position.avgPrice,
      markPrice: position.avgPrice,
      notional: position.qty * position.avgPrice,
    }));
    const positionsValue = positions.reduce((sum, position) => sum + position.notional, 0);
    return { cash, positions, positionsValue, equity: cash + positionsValue };
  };
  return {
    id: options.id ?? paperIdOf(market),
    venue: market.venue,
    market: 'spot',
    mode: 'paper',
    modes: ['paper'],
    orderTypes: ['limit', 'market'],
    probe: async () => ({ state: 'connected' }),
    reconcile: async () => ({ ok: true }),
    async place(intent) {
      const bar = options.paperBar === undefined
        ? undefined
        : await options.paperBar(market.venue, market.marketType, intent.instrument.ticker);
      if (options.paperBar !== undefined && bar === undefined) throw new Error('history-not-installed');
      let price: number;
      if (bar === undefined) {
        price = orderPrice(intent);
      } else if (intent.type === 'market') {
        price = bar.close;
      } else {
        const crossed = intent.side === 'buy' ? bar.low <= intent.limitPrice : bar.high >= intent.limitPrice;
        if (!crossed) throw new Error('paper-limit-not-crossed');
        price = intent.limitPrice;
      }
      return await book.place(intent, {} as TradingAccount, price);
    },
    async snapshot(account) {
      const cash = startingCash(account);
      return { cash, positions: [], equity: cash };
    },
    async snapshotExecutorSession(account, executorSessionId) {
      return stateOf(executorSessionId, startingCash(account));
    },
    readState(executorSessionId) {
      if (!book.has(executorSessionId)) return undefined;
      return { ...stateOf(executorSessionId, 0), kind: 'spot', fees: 0 };
    },
    restoreState(executorSessionId, state) {
      const value = state as { cash?: unknown; positions?: unknown };
      if (typeof value.cash !== 'number' || !Number.isFinite(value.cash)) throw new Error('paper state invalid');
      const positions = Array.isArray(value.positions)
        ? value.positions.flatMap((position) => {
          if (typeof position !== 'object' || position === null) throw new Error('paper state invalid');
          const row = position as Record<string, unknown>;
          const instrument = instrumentOfRaw(row['instrument']);
          if (instrument === undefined || typeof row['qty'] !== 'number'
            || !Number.isFinite(row['qty']) || typeof row['avgPrice'] !== 'number') {
            throw new Error('paper state invalid');
          }
          return [{ instrument, qty: row['qty'], avgPrice: row['avgPrice'] }];
        })
        : [];
      book.restore(executorSessionId, { cash: value.cash, positions });
    },
  };
}

/**
 * 造一个测试运行时：保留 `paperMarkets` 描述，但执行器由测试侧显式注册。
 * @param options - 与生产运行时相同，外加旧的 `paperMarkets` 描述。
 * @returns 运行时。
 */
export function createTestRuntime(options: TestRuntimeOptions): TradingRuntime {
  const { paperMarkets, paperBar, ...rest } = options;
  const registry: ExecutorRegistry = options.executors ?? createExecutorRegistry();
  for (const market of paperMarkets?.() ?? []) {
    // 测试侧也只兜底现货：显式 perp 必须由真实 provider 执行器提供。
    if (market.market === 'perp') continue;
    const id = paperIdOf(market);
    if (registry.get(id) !== undefined) continue;
    registry.register(testPaperExecutor(market, { now: options.now ?? (() => Date.now()), ...(paperBar === undefined ? {} : { paperBar }) }));
  }
  return createRealTradingRuntime({ ...rest, executors: registry });
}
