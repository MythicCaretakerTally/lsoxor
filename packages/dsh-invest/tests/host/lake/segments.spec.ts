// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { clipSegments, mergeSegments, segmentsOf, subtractSegments } from '../../../src/host/lake/segments.ts';

const TF = 300_000;
const T0 = Date.UTC(2026, 9, 1);

describe('segments', () => {
  it('相邻 bar 合成一段，洞断成两段', () => {
    expect(segmentsOf([T0, T0 + TF, T0 + 2 * TF], TF)).toEqual([[T0, T0 + 2 * TF]]);
    expect(segmentsOf([T0, T0 + 2 * TF], TF)).toEqual([[T0, T0], [T0 + 2 * TF, T0 + 2 * TF]]);
  });
  it('合并重叠/相接段；恰好相邻的整数区间也算相接', () => {
    expect(mergeSegments([[T0, T0 + TF], [T0 + TF, T0 + 2 * TF]])).toEqual([[T0, T0 + 2 * TF]]);
    expect(mergeSegments([[T0, T0 + TF - 1], [T0 + TF, T0 + 2 * TF - 1]])).toEqual([[T0, T0 + 2 * TF - 1]]);
    // 不吸收 bar 间距：缺一根的两段仍分开。
    expect(mergeSegments([[T0, T0], [T0 + TF, T0 + TF]])).toEqual([[T0, T0], [T0 + TF, T0 + TF]]);
  });
  it('乱序与重复的时间戳先排序去重', () => {
    expect(segmentsOf([T0 + 2 * TF, T0, T0 + TF, T0], TF)).toEqual([[T0, T0 + 2 * TF]]);
  });
  it('减去缺口与裁剪', () => {
    // 闭整数区间的补集：切掉 [a, b] 后从 b + 1 开始，不留共享边界（否则那 1ms 永远缺）。
    expect(subtractSegments([[T0, T0 + 10 * TF]], [[T0 + 2 * TF, T0 + 3 * TF]]))
      .toEqual([[T0, T0 + 2 * TF - 1], [T0 + 3 * TF + 1, T0 + 10 * TF]]);
    expect(clipSegments([[T0, T0 + 10 * TF]], { from: T0 + TF, to: T0 + 5 * TF }))
      .toEqual([[T0 + TF, T0 + 5 * TF]]);
  });
  it('零长切口只切掉那个点，不并回', () => {
    expect(subtractSegments([[T0, T0 + 2 * TF]], [[T0, T0], [T0 + TF, T0 + TF]]))
      .toEqual([[T0 + 1, T0 + TF - 1], [T0 + TF + 1, T0 + 2 * TF]]);
  });
});
