// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 回测引擎契约(双半共享)。
 *
 * 引擎是插件按**数据源**注册的能力,不是脚本语言:一个永续数据源可以注册一个
 * 懂 funding / margin / 盘口深度的引擎,而现货数据源可以注册更简单的引擎。
 * 核心只负责保存注册表和问「谁覆盖这组数据源」,不 import 任何实现。
 *
 * @module dsh-invest/shared/backtest/engines
 */

/** 引擎声明的资产类别。 */
export type BacktestAssetClass = 'spot' | 'perp' | 'equity' | 'future';

/** 引擎能算出的成本项。 */
export interface BacktestCapabilities {
  readonly fees: boolean;
  readonly slippage: boolean;
  readonly funding: boolean;
}

/** 可序列化的引擎描述。 */
export interface BacktestEngineInfo {
  readonly id: string;
  readonly label: string;
  /** 可处理的数据源 id,例如 `BINANCE` / `HYPERLIQUID`。 */
  readonly sources: readonly string[];
  readonly assetClasses: readonly BacktestAssetClass[];
  readonly capabilities: BacktestCapabilities;
}

/** 成本估算输入。 */
export interface BacktestCostInput {
  readonly sources: readonly string[];
  readonly assetClasses?: readonly BacktestAssetClass[];
}

/** 引擎从本地数据算出的成本。 */
export interface BacktestCostEstimate {
  readonly feeBps: number;
  readonly slippageBps: number;
  readonly fundingBps: number;
  readonly asOf: number;
}

/** 一根参与回测的 K 线(epoch 毫秒)。 */
export interface BacktestBar {
  readonly time: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume?: number;
}

/** 一次回测请求。 */
export interface BacktestExecutorSessionInput extends BacktestCostInput {
  readonly bars: readonly BacktestBar[];
  readonly initialCash: number;
}

/** 一笔回测成交。 */
export interface BacktestTrade {
  readonly side: 'buy' | 'sell';
  readonly time: number;
  readonly price: number;
  readonly qty: number;
  readonly fee: number;
}

/** 可序列化的回测结果。 */
export interface BacktestExecutorSessionResult {
  readonly engineId: string;
  readonly initialCash: number;
  readonly finalEquity: number;
  readonly pnl: number;
  readonly pnlPct: number;
  readonly maxDrawdownPct: number;
  readonly trades: readonly BacktestTrade[];
  readonly cost: BacktestCostEstimate;
}

/** 一个回测引擎。 */
export interface BacktestEngine {
  readonly info: BacktestEngineInfo;
  /** 读取本地数据估算成本;无法估时抛错而不是返回 0。 */
  estimate(input: BacktestCostInput): Promise<BacktestCostEstimate>;
  /** 用调用方提供的 K 线跑一次回测;不自行联网。 */
  run(input: BacktestExecutorSessionInput): Promise<BacktestExecutorSessionResult>;
}

/** 覆盖一组数据源的引擎。 */
export function engineCovers(engine: BacktestEngineInfo, sources: readonly string[]): boolean {
  return sources.length > 0 && sources.every((source) => engine.sources.includes(source));
}
