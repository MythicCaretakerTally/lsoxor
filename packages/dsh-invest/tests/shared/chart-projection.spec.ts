// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 引擎产出的投影(双半共享)。
 *
 * 图表页与宿主动作都调这一份实现,所以用例也放在 shared:两半的摘要形状必须一致,
 * 否则「同一个脚本在页面里和后台给出两份结果」会变成最难解释的一类 bug。
 *
 * @module tests/shared/chart-projection
 */

import { describe, expect, it } from 'vitest';
import { projectOutput } from '../../src/shared/chart-projection.ts';
import type { IndicatorBar } from '../../src/shared/indicator/engine.ts';

/** 三根 bar,时间递增。 */
const BARS: IndicatorBar[] = [
  { time: 1000, open: 1, high: 2, low: 1, close: 2, volume: 10 },
  { time: 2000, open: 2, high: 3, low: 2, close: 3, volume: 10 },
  { time: 3000, open: 3, high: 4, low: 3, close: 4, volume: 10 },
];

describe('projectOutput', () => {
  it('数值统计只算有限值:null/NaN 被跳过', () => {
    const projection = projectOutput(
      { plots: [{ title: 'p', values: [null, 2, Number.NaN, 4] }] },
      BARS,
    );
    expect(projection.series[0]).toEqual({
      title: 'p',
      last: 4,
      min: 2,
      max: 4,
      changePct: 100,
      bars: 4,
      tail: [2, Number.NaN, 4],
    });
  });

  it('全是非有限值 → 统计为 null,不产出 NaN', () => {
    const projection = projectOutput({ plots: [{ title: 'p', values: [null, Number.NaN] }] }, BARS);
    expect(projection.series[0]).toEqual({
      title: 'p',
      last: null,
      min: null,
      max: null,
      changePct: null,
      bars: 2,
      tail: [null, Number.NaN],
    });
  });

  it('首值为 0 时涨幅无定义 → null', () => {
    const projection = projectOutput({ plots: [{ title: 'p', values: [0, 5] }] }, BARS);
    expect(projection.series[0]?.changePct).toBeNull();
  });

  it('tail 上限 500', () => {
    const values = Array.from({ length: 600 }, (_unused, index) => index);
    const projection = projectOutput({ plots: [{ title: 'p', values }] }, BARS, { last: 999 });
    expect(projection.series[0]?.tail).toHaveLength(500);
    expect(projection.series[0]?.tail[0]).toBe(100);
  });

  it('last 非有限值按缺省 3 处理(NaN 不能变成 slice(0))', () => {
    const values = [1, 2, 3, 4, 5];
    for (const last of [Number.NaN, Number.POSITIVE_INFINITY]) {
      const projection = projectOutput({ plots: [{ title: 'p', values }] }, BARS, { last });
      expect(projection.series[0]?.tail).toEqual([3, 4, 5]);
    }
  });

  it('穿越:相邻两条线在符号翻转的 bar 上各报一次', () => {
    const projection = projectOutput(
      {
        plots: [
          { title: 'a', values: [1, 3, 1] },
          { title: 'b', values: [2, 2, 2] },
        ],
      },
      BARS,
    );
    expect(projection.crossings).toEqual([
      { time: 2000, kind: 'up', titles: ['a', 'b'] },
      { time: 3000, kind: 'down', titles: ['a', 'b'] },
    ]);
  });

  it('相等、非有限值与缺 bar 都不产生穿越', () => {
    const projection = projectOutput(
      {
        plots: [
          { title: 'a', values: [2, null, 3, 4] },
          { title: 'b', values: [2, 0, 3, 2] },
        ],
      },
      [BARS[0] as IndicatorBar],
    );
    // 第 0 根相等、第 1 根缺 a 的值、第 2/3 根没有对应 bar 可打时间。
    expect(projection.crossings).toEqual([]);
  });

  it('bars 比 plot 短时不打时间,方向仍然更新', () => {
    const projection = projectOutput(
      {
        plots: [
          { title: 'a', values: [1, 3] },
          { title: 'b', values: [2, 2] },
        ],
      },
      [],
    );
    expect(projection.crossings).toEqual([]);
  });

  it('warnings 原样透传(含行号)', () => {
    const warnings = [{ line: 4, message: '未来函数' }];
    const projection = projectOutput({ plots: [], warnings }, BARS);
    expect(projection.warnings).toEqual(warnings);
    expect(projection.series).toEqual([]);
    expect(projection.crossings).toEqual([]);
  });
});
