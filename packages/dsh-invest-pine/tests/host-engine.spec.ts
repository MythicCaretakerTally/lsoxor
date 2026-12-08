// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主批量引擎 —— 这里**不替身 pinets**:真引擎跑真脚本,才证明「装了本包,
 * `plot(close)` 就有一条与输入等长的线」不是靠 mock 编出来的。
 */
import { describe, expect, it } from 'vitest';
import { createHostPineEngine } from '../src/host/engine.ts';
import { runPine } from '../src/shared/run.ts';
import type { IndicatorBar } from 'dsh-invest';

const BARS: IndicatorBar[] = Array.from({ length: 10 }, (_, index) => ({
  time: 1_700_000_000_000 + index * 60_000,
  open: 100 + index,
  high: 101 + index,
  low: 99 + index,
  close: 100.5 + index,
  volume: 10 + index,
}));

const PLOT_CLOSE = '//@version=6\nindicator("t")\nplot(close)';

describe('createHostPineEngine', () => {
  it('声明 pine / host / 能力(批量执行没有增量/可视区间,支持 inputs)', () => {
    const engine = createHostPineEngine();
    expect(engine.language).toBe('pine');
    expect(engine.side).toBe('host');
    expect(engine.capabilities).toEqual({
      incremental: false,
      visibleRange: false,
      inputs: true,
    });
    // 批处理适配器不提供图表工厂。
    expect(engine.velaEngine).toBeUndefined();
  });

  it('input.int 的命名输入覆盖脚本默认值', async () => {
    const source = '//@version=6\nindicator("t")\nlen = input.int(20, "Len")\nplot(len)';
    const output = await createHostPineEngine().run(source, BARS, { inputs: { Len: 5 } });
    expect(output.plots[0]?.values.at(-1)).toBe(5);
    const defaults = await createHostPineEngine().run(source, BARS);
    expect(defaults.plots[0]?.values.at(-1)).toBe(20);
  });

  it('10 根 bar + plot(close):一条线、长度 10、最后一点等于最后一根收盘价', async () => {
    const output = await createHostPineEngine().run(PLOT_CLOSE, BARS);

    expect(output.plots).toHaveLength(1);
    const plot = output.plots[0]!;
    expect(plot.title).toBe('#0');
    expect(plot.values).toHaveLength(BARS.length);
    expect(plot.values.at(-1)).toBeCloseTo(BARS[9]!.close, 10);
    expect(output.warnings).toEqual([]);
  });

  it('策略输出带盘中路径最大回撤', async () => {
    const source = '//@version=6\nstrategy("t", initial_capital=100000)\nstrategy.entry("L", strategy.long)';
    const output = await createHostPineEngine().run(source, BARS);
    expect(output.strategy?.maxDrawdownPct).toBeTypeOf('number');
    expect(output.strategy!.maxDrawdownPct).toBeGreaterThanOrEqual(0);
  });

  it('两条 plot 保留标题与颜色(颜色是 pinets 解析后的十六进制)', async () => {
    const output = await createHostPineEngine().run(
      '//@version=6\nindicator("t")\nplot(close, "Close", color.red)\nplot(open, "Open", color.green)',
      BARS,
    );

    expect(output.plots.map((plot) => plot.title)).toEqual(['Close', 'Open']);
    for (const plot of output.plots) {
      expect(plot.color).toMatch(/^#[0-9A-F]{6}$/i);
      expect(plot.values).toHaveLength(BARS.length);
    }
  });

  it('语法错误归一化成 `line 3:` 前缀(pinets 只给 `at 3:6`)', async () => {
    await expect(createHostPineEngine().run('//@version=6\nindicator("t")\nplot(', BARS))
      .rejects.toThrow(/^line 3:/);
  });

  it('signal 已中止时拒绝,且 name 是 AbortError', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(createHostPineEngine().run(PLOT_CLOSE, BARS, { signal: controller.signal }))
      .rejects.toMatchObject({ name: 'AbortError' });
  });

  it('把 IndicatorBar 映射成 pinets 的 Kline(time → openTime,closeTime = time + 中位周期)', async () => {
    const seen: unknown[] = [];
    await runPine(
      'x',
      [
        { time: 123, open: 1, high: 2, low: 0.5, close: 1.5 },
        { time: 123 + 60_000, open: 1, high: 2, low: 0.5, close: 1.5 },
        { time: 123 + 120_000, open: 1, high: 2, low: 0.5, close: 1.5 },
      ],
      {
        createPine: (bars) => {
          seen.push(...bars);
          return { run: async () => ({ plots: {}, warnings: [] }) };
        },
      },
    );

    // 两个间隔都是 60s:每根 K 线的收盘时刻都按本序列的周期算。
    expect(seen).toEqual([
      {
        openTime: 123,
        closeTime: 123 + 60_000,
        open: 1,
        high: 2,
        low: 0.5,
        close: 1.5,
        volume: 0,
        quoteAssetVolume: 0,
        numberOfTrades: 0,
        takerBuyBaseAssetVolume: 0,
        takerBuyQuoteAssetVolume: 0,
        ignore: 0,
      },
      {
        openTime: 123 + 60_000,
        closeTime: 123 + 120_000,
        open: 1,
        high: 2,
        low: 0.5,
        close: 1.5,
        volume: 0,
        quoteAssetVolume: 0,
        numberOfTrades: 0,
        takerBuyBaseAssetVolume: 0,
        takerBuyQuoteAssetVolume: 0,
        ignore: 0,
      },
      {
        openTime: 123 + 120_000,
        closeTime: 123 + 180_000,
        open: 1,
        high: 2,
        low: 0.5,
        close: 1.5,
        volume: 0,
        quoteAssetVolume: 0,
        numberOfTrades: 0,
        takerBuyBaseAssetVolume: 0,
        takerBuyQuoteAssetVolume: 0,
        ignore: 0,
      },
    ]);
  });

  it('单根 K 线按日线给收盘时间(没有间隔可算)', async () => {
    const seen: { closeTime: number }[] = [];
    await runPine('x', [{ time: 123, open: 1, high: 2, low: 0.5, close: 1.5 }], {
      createPine: (bars) => {
        seen.push(...(bars as unknown as { closeTime: number }[]));
        return { run: async () => ({ plots: {}, warnings: [] }) };
      },
    });
    expect(seen[0]?.closeTime).toBe(123 + 86_400_000);
  });

  it('带 strategy() 的脚本:成交与逐 K 线净值都投影出来,注入的净值线不混进 plots', async () => {
    const output = await createHostPineEngine().run(
      `//@version=5
strategy("t", overlay=true, initial_capital=100000, default_qty_type=strategy.fixed, default_qty_value=1)
if bar_index == 1
    strategy.entry("L", strategy.long)
if bar_index == 3
    strategy.close("L")
plot(close, "Close")`,
      BARS,
    );

    expect(output.plots.map((plot) => plot.title)).toEqual(['Close']);
    const strategy = output.strategy;
    expect(strategy).toBeDefined();
    expect(strategy?.initialCapital).toBe(100_000);
    expect(strategy?.trades).toHaveLength(1);
    expect(strategy?.trades[0]).toMatchObject({
      entryTime: BARS[2]!.time,
      entryPrice: 102,
      exitTime: BARS[4]!.time,
      exitPrice: 104,
      size: 1,
      profit: 2,
    });
    expect(strategy?.equity).toHaveLength(BARS.length);
    expect(strategy?.equity.map((point) => point.time)).toEqual(BARS.map((bar) => bar.time));
    expect(strategy?.equity.at(-1)?.value).toBe(100_002);
  });

  it('只有指标线的脚本不带 strategy', async () => {
    const output = await createHostPineEngine().run(PLOT_CLOSE, BARS);
    expect(output.strategy).toBeUndefined();
  });

  it('策略脚本没有成交时也有净值曲线(全空仓 = 初始资金)', async () => {
    const output = await createHostPineEngine().run(
      '//@version=5\nstrategy("t", overlay=true, initial_capital=50000)',
      BARS,
    );
    expect(output.strategy?.trades).toEqual([]);
    expect(output.strategy?.equity.every((point) => point.value === 50_000)).toBe(true);
  });

  it('createPine 抛 engine-missing 时原样传播,不被归一化吞掉 code', async () => {
    const coded = Object.assign(new Error('缺少 pinets'), { code: 'engine-missing' });

    await expect(runPine('x', BARS, {
      createPine: () => { throw coded; },
    })).rejects.toBe(coded);
  });
});
