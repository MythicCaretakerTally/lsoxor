// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { CHIP_GRID, computeChips, type ChipBar } from '../src/host/chips.ts';

/** 造一根平价日线。 */
function bar(date: string, close: number, turnover: number, spread = 0.02): ChipBar {
  return { date, high: close * (1 + spread), low: close * (1 - spread), close, turnover };
}

describe('筹码分布推演', () => {
  it('硬约束：获利比例在 0–1、均价在区间内、cost90 包含 cost70', () => {
    const bars = Array.from({ length: 60 }, (_, index) => bar(`2026-01-${String(index + 1).padStart(2, '0')}`, 10 + index * 0.1, 1));
    const chips = computeChips(bars);
    expect(chips.profitRatio).toBeGreaterThanOrEqual(0);
    expect(chips.profitRatio).toBeLessThanOrEqual(1);
    expect(chips.avgCost).toBeGreaterThan(bars[0]!.low);
    expect(chips.avgCost).toBeLessThan(bars[bars.length - 1]!.high);
    expect(chips.cost90[0]).toBeLessThanOrEqual(chips.cost70[0]);
    expect(chips.cost90[1]).toBeGreaterThanOrEqual(chips.cost70[1]);
    expect(chips.concentration90!).toBeGreaterThanOrEqual(chips.concentration70!);
  });

  it('首日播种成全部流通盘：两个 1% 换手日不会变成 50/50', () => {
    const bars = [bar('2026-01-05', 10, 1), bar('2026-01-06', 100, 1)];
    const chips = computeChips(bars, CHIP_GRID);
    // 价格在 10 附近的筹码仍占九成以上。
    expect(chips.profitRatio).toBeGreaterThan(0.9);
  });

  it('换手率高时新价位的权重明显变大', () => {
    const low = computeChips([bar('2026-01-05', 10, 1), bar('2026-01-06', 100, 1)]);
    const high = computeChips([bar('2026-01-05', 10, 1), bar('2026-01-06', 100, 100)]);
    expect(low.avgCost).toBeLessThan(high.avgCost);
  });

  it('没有有效行时抛错', () => {
    expect(() => computeChips([])).toThrow(/没有有效日线/);
    expect(() => computeChips([{ date: '2026-01-05', high: 0, low: 0, close: 0, turnover: 1 }]))
      .toThrow(/没有有效日线/);
  });
});
