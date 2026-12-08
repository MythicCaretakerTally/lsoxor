// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `ctx.investBacktestEngines` 的注册表。
 *
 * 与 `investIndicatorEngines` 的纪律相同:同 id 注册抛错、disposer 身份检查、订阅者隔离。
 * 额外提供 `find(sources)`:UI 和宿主都需要同一个「哪个引擎覆盖这组数据源」答案。
 *
 * @module dsh-invest/host/backtest/engines
 */

import { engineCovers, type BacktestBar, type BacktestCostInput, type BacktestEngine, type BacktestEngineInfo, type BacktestExecutorSessionInput, type BacktestExecutorSessionResult } from '../../shared/backtest/engines.ts';
import { createRegistry, type Registry } from '../../shared/registry.ts';

/** 回测引擎注册表。 */
export interface BacktestEngineRegistry {
  register(engine: BacktestEngine): () => void;
  get(id: string): BacktestEngine | undefined;
  list(): readonly BacktestEngineInfo[];
  find(sources: readonly string[]): BacktestEngine | undefined;
  subscribe(listener: () => void): () => void;
}

/** 造注册表。 */
export function createBacktestEngineRegistry(warn: (message: string) => void = () => {}): BacktestEngineRegistry {
  const registry: Registry<{ id: string; engine: BacktestEngine }> = createRegistry('回测引擎', warn);
  return {
    register(engine) {
      return registry.register({ id: engine.info.id, engine });
    },
    get(id) {
      return registry.get(id)?.engine;
    },
    list() {
      return registry.list().map(({ engine }) => engine.info);
    },
    find(sources) {
      return registry.list().map(({ engine }) => engine).find((engine) => engineCovers(engine.info, sources));
    },
    subscribe: registry.subscribe,
  };
}

/** 内置引擎的装配参数。 */
export interface BuiltinBacktestEngineOptions {
  /**
   * 当前已注册 venue 的 id 提供者。
   *
   * 必须是**函数**而不是快照：provider 在 `apply` 之后才注册，快照一份会让
   * 后装的源永远回测不了。id 统一成大写，与策略里存的 `BINANCE` / `TENCENT`
   * 以及 `LIST` 面的匹配口径一致。
   *
   * 缺省 = 空表：内置引擎不覆盖任何源。没有任何写死的交易所，装配处给什么
   * 就是什么（见 `src/index.ts`）。
   */
  readonly sources?: () => readonly string[];
}

/**
 * 内置的最简现货引擎:只声明它真正会算的两项成本。
 *
 * `info.sources` 是 getter，每次读都问一遍 {@link BuiltinBacktestEngineOptions.sources}：
 * 注册表 `find()`、`/trading/backtest-engines` 与动作面因此看到同一份**当下**的
 * 覆盖表，而不是引擎装配那一刻的快照。
 *
 * @param options - 见 {@link BuiltinBacktestEngineOptions}。
 * @returns 一个不联网、只用调用方提供的 K 线做买卖的引擎。
 */
export function createBuiltinBacktestEngine(options: BuiltinBacktestEngineOptions = {}): BacktestEngine {
  /** 当前覆盖的源；空表 = 一个都不覆盖（`engineCovers` 对非空请求返回 false）。 */
  const declaredSources = (): readonly string[] => {
    const sources = options.sources?.() ?? [];
    const seen = new Set<string>();
    for (const source of sources) {
      const id = source.trim().toUpperCase();
      if (id !== '') seen.add(id);
    }
    return [...seen];
  };
  return {
    info: {
      id: 'builtin:simple',
      label: 'Built-in spot',
      get sources() { return declaredSources(); },
      assetClasses: ['spot'],
      capabilities: { fees: true, slippage: true, funding: false },
    },
    async estimate(input: BacktestCostInput) {
      if (!engineCovers(this.info, input.sources)) throw new Error('builtin:simple does not cover these sources');
      return { feeBps: 10, slippageBps: 5, fundingBps: 0, asOf: Date.now() };
    },
    async run(input: BacktestExecutorSessionInput): Promise<BacktestExecutorSessionResult> {
      const info = this.info;
      if (!engineCovers(info, input.sources)) throw new Error('builtin:simple does not cover these sources');
      if (!Number.isFinite(input.initialCash) || input.initialCash <= 0) throw new Error('initialCash must be positive');
      const bars = input.bars.filter(validBar);
      if (bars.length < 2) throw new Error('at least two bars are required');
      const cost = await this.estimate(input);
      const feeRate = cost.feeBps / 10_000;
      const slip = cost.slippageBps / 10_000;
      const first = bars[0] as BacktestBar;
      const last = bars.at(-1) as BacktestBar;
      const buyPrice = first.open * (1 + slip);
      const qty = input.initialCash / (buyPrice * (1 + feeRate));
      const buyFee = qty * buyPrice * feeRate;
      const sellPrice = last.close * (1 - slip);
      const sellFee = qty * sellPrice * feeRate;
      const finalEquity = qty * sellPrice - sellFee;
      const pnl = finalEquity - input.initialCash;
      let peak = input.initialCash;
      let maxDrawdownPct = 0;
      for (const bar of bars) {
        const equity = qty * bar.close;
        peak = Math.max(peak, equity);
        maxDrawdownPct = Math.max(maxDrawdownPct, peak <= 0 ? 0 : (peak - equity) / peak * 100);
      }
      return {
        engineId: info.id,
        initialCash: input.initialCash,
        finalEquity,
        pnl,
        pnlPct: pnl / input.initialCash * 100,
        maxDrawdownPct,
        trades: [
          { side: 'buy', time: first.time, price: buyPrice, qty, fee: buyFee },
          { side: 'sell', time: last.time, price: sellPrice, qty, fee: sellFee },
        ],
        cost,
      };
    },
  };
}

function validBar(bar: BacktestBar): boolean {
  return Number.isFinite(bar.time) && Number.isFinite(bar.open) && Number.isFinite(bar.high)
    && Number.isFinite(bar.low) && Number.isFinite(bar.close) && bar.open > 0 && bar.close > 0;
}
