/**
 * 筹码分布（CYQ）的本地推演。
 *
 * 东财没有公开的 CYQ 接口（`cyq/get` 两家都 404），业界做法是按换手率递推：
 * 当日成交按三角分布撒进 `[low, high]`（峰在均价），旧筹码按换手率衰减。
 *
 * 两条容易错的口径：
 *  · **首日必须播种成全部流通盘**。从零起步等于假设窗口前没有持仓，两个 1% 换手的
 *    日子会被算成 50/50，而真实应接近 99/1。
 *  · 输入必须是**前复权**价（跨除权日直接比价会把成本算错）。
 *
 * 结果看形态与相对变化，不与券商软件的绝对值对齐。
 *
 * @module dsh-invest-provider-eastmoney/host/chips
 */

/** 一根用于推演的日线。`turnover` 是百分数（0.31 即 0.31%）。 */
export interface ChipBar {
  readonly date: string;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly turnover: number;
}

/** 推演结果。 */
export interface ChipDistribution {
  /** 最新收盘价。 */
  readonly price: number;
  /** 现价以下的筹码占比（0–1）。 */
  readonly profitRatio: number;
  /** 加权平均成本。 */
  readonly avgCost: number;
  /** 5% / 95% 分位价格。 */
  readonly cost90: readonly [number, number];
  /** 15% / 85% 分位价格。 */
  readonly cost70: readonly [number, number];
  /** (高-低)/(高+低)，越小越集中。 */
  readonly concentration90?: number;
  readonly concentration70?: number;
  /** 筹码最密集的价位。 */
  readonly peakPrice: number;
}

/** 网格点数；300 在 0.5 元一档的银行股上仍够细。 */
export const CHIP_GRID = 300;

/** 当日筹码在价格网格上的权重，峰在均价，面积归一。 */
function triangular(grid: Float64Array, low: number, high: number, avg: number): Float64Array {
  const weights = new Float64Array(grid.length);
  if (!Number.isFinite(low) || !Number.isFinite(high) || !Number.isFinite(avg) || high < low) return weights;
  if (high - low < 1e-9) {
    weights[nearest(grid, low)] = 1;
    return weights;
  }
  const centre = Math.min(Math.max(avg, low), high);
  for (let index = 0; index < grid.length; index += 1) {
    const price = grid[index]!;
    if (price < low || price > high) continue;
    weights[index] = price <= centre
      ? (centre - low > 1e-9 ? (price - low) / (centre - low) : 1)
      : (high - centre > 1e-9 ? (high - price) / (high - centre) : 1);
  }
  let total = 0;
  for (const weight of weights) total += weight;
  if (total > 0) {
    for (let index = 0; index < weights.length; index += 1) weights[index]! /= total;
    return weights;
  }
  // 振幅窄于网格步长时一个点都没落进去；映射到最近点，别让这一天连衰减一起丢掉。
  weights[nearest(grid, centre)] = 1;
  return weights;
}

function nearest(grid: Float64Array, price: number): number {
  let best = 0;
  let distance = Number.POSITIVE_INFINITY;
  for (let index = 0; index < grid.length; index += 1) {
    const next = Math.abs(grid[index]! - price);
    if (next < distance) {
      distance = next;
      best = index;
    }
  }
  return best;
}

/**
 * 推演筹码分布。
 * @param bars - 升序日线（前复权）。
 * @param gridSize - 价格网格点数。
 * @returns 分布指标；没有有效行时抛错。
 */
export function computeChips(bars: readonly ChipBar[], gridSize = CHIP_GRID): ChipDistribution {
  const usable = bars.filter((bar) => bar.high > 0 && bar.low > 0 && Number.isFinite(bar.turnover));
  if (usable.length === 0) throw new Error('chip distribution: 没有有效日线');
  const low = Math.min(...usable.map((bar) => bar.low));
  const high = Math.max(...usable.map((bar) => bar.high));
  const pad = (high - low) * 0.02 || Math.max(low * 0.02, 0.01);
  const grid = new Float64Array(gridSize);
  for (let index = 0; index < gridSize; index += 1) {
    grid[index] = low - pad + ((high + pad - (low - pad)) * index) / (gridSize - 1);
  }

  let chips: Float64Array | undefined;
  for (const bar of usable) {
    const rate = Math.min(1, Math.max(0, bar.turnover / 100));
    const day = triangular(grid, bar.low, bar.high, (bar.high + bar.low + bar.close) / 3);
    if (chips === undefined) {
      chips = day;
      continue;
    }
    for (let index = 0; index < chips.length; index += 1) {
      chips[index] = chips[index]! * (1 - rate) + day[index]! * rate;
    }
  }
  const final = chips!;
  let total = 0;
  for (const weight of final) total += weight;
  if (total <= 0) throw new Error('chip distribution: 筹码总量为 0');
  for (let index = 0; index < final.length; index += 1) final[index]! /= total;

  const price = usable[usable.length - 1]!.close;
  let profit = 0;
  let avg = 0;
  let peak = 0;
  let peakIndex = 0;
  for (let index = 0; index < final.length; index += 1) {
    const weight = final[index]!;
    if (grid[index]! <= price) profit += weight;
    avg += grid[index]! * weight;
    if (weight > peak) {
      peak = weight;
      peakIndex = index;
    }
  }
  const at = (quantile: number): number => {
    let running = 0;
    for (let index = 0; index < final.length; index += 1) {
      running += final[index]!;
      if (running >= quantile) return grid[index]!;
    }
    return grid[grid.length - 1]!;
  };
  const p05 = at(0.05);
  const p15 = at(0.15);
  const p85 = at(0.85);
  const p95 = at(0.95);
  return {
    price,
    profitRatio: profit,
    avgCost: avg,
    cost90: [p05, p95],
    cost70: [p15, p85],
    ...(p95 + p05 === 0 ? {} : { concentration90: (p95 - p05) / (p95 + p05) }),
    ...(p85 + p15 === 0 ? {} : { concentration70: (p85 - p15) / (p85 + p15) }),
    peakPrice: grid[peakIndex]!,
  };
}
