// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 场景打分的纯函数：窗口、Beta 先验、预算归一的速度、stale 惩罚与归一化权重。
 *
 * 这些用例刻意只喂样本与时钟，不碰注册表/数据库 —— 打分一旦需要 IO，就无法在
 * 测试里精确回答“为什么这次选它”。
 *
 * @module tests/host/scenes/score
 */

import { describe, expect, it } from 'vitest';
import { scoreOf, weightsOf, type SceneSample } from '../../../src/host/invest/scenes/score.ts';

const DAY = 24 * 60 * 60 * 1_000;

/** 一条样本；缺省是成功、100ms。 */
function sample(
  at: number,
  outcome: SceneSample['outcome'] = 'ok',
  ms = 100,
  stale = false,
): SceneSample {
  return { at, ms, outcome, ...(stale ? { stale: true as const } : {}) };
}

describe('scoreOf', () => {
  it('没有样本时用 Beta(2,1) 先验与中性速度', () => {
    const score = scoreOf([], 1_000, 2_000);
    expect(score.n).toBe(0);
    expect(score.ok).toBe(0);
    expect(score.reliability).toBeCloseTo(2 / 3, 12);
    expect(score.p50).toBeNull();
    expect(score.speed).toBe(0.5);
    expect(score.freshness).toBe(1);
    expect(score.utility).toBeCloseTo(1 / 3, 12);
  });

  it('可靠度用 Beta(2,1) 平滑失败样本', () => {
    const score = scoreOf(
      [sample(1_000), sample(2_000), sample(3_000, 'error')],
      3_000,
      2_000,
    );
    expect(score.n).toBe(3);
    expect(score.ok).toBe(2);
    expect(score.reliability).toBeCloseTo(4 / 6, 12);
  });

  it('只看最近 N 条，窗口外的失败不拖累当下', () => {
    const samples: SceneSample[] = [];
    for (let i = 1; i <= 45; i += 1) {
      // 最老的 5 条失败；窗口 40 条应当把它们全部挤出去。
      samples.push(sample(i * 1_000, i <= 5 ? 'error' : 'ok'));
    }
    const score = scoreOf(samples, 45_000, 2_000, 40);
    expect(score.n).toBe(40);
    expect(score.ok).toBe(40);
    expect(score.reliability).toBeCloseTo(42 / 43, 12);
  });

  it('not-covered / unavailable 只算尝试，不进窗口', () => {
    const score = scoreOf([
      sample(1_000),
      { at: 2_000, ms: 5_000, outcome: 'error', code: 'not-covered' },
      { at: 3_000, ms: 5_000, outcome: 'error', code: 'unavailable' },
    ], 3_000, 2_000);
    expect(score.n).toBe(1);
    expect(score.ok).toBe(1);
    expect(score.reliability).toBeCloseTo(3 / 4, 12);
    expect(score.p50).toBe(100);
  });

  it('超过 14 天的样本不参与打分', () => {
    const now = 30 * DAY;
    const samples = [sample(now - 15 * DAY), sample(now - DAY), sample(now - 1_000)];
    const score = scoreOf(samples, now, 2_000);
    expect(score.n).toBe(2);
    expect(score.ok).toBe(2);
  });

  it('p50 只取成功样本的中位数，速度按预算归一', () => {
    const samples = [
      sample(1_000, 'ok', 100),
      sample(2_000, 'ok', 300),
      sample(3_000, 'error', 60_000),
    ];
    const score = scoreOf(samples, 3_000, 2_000);
    expect(score.p50).toBe(200);
    expect(score.speed).toBeCloseTo(2_000 / 2_200, 12);
  });

  it('没有成功样本时速度取中性 0.5', () => {
    const score = scoreOf([sample(1_000, 'error', 10)], 1_000, 2_000);
    expect(score.p50).toBeNull();
    expect(score.speed).toBe(0.5);
  });

  it('最近一次尝试返回 stale 时新鲜度腰斩', () => {
    const freshThenStale = [
      sample(1_000, 'ok', 100),
      sample(2_000, 'error', 100, true),
    ];
    expect(scoreOf(freshThenStale, 2_000, 2_000).freshness).toBe(0.5);

    const staleThenFresh = [
      sample(1_000, 'error', 100, true),
      sample(2_000, 'ok', 100),
    ];
    expect(scoreOf(staleThenFresh, 2_000, 2_000).freshness).toBe(1);
  });
});

describe('weightsOf', () => {
  it('把 utility 归一成展示份额', () => {
    const weights = weightsOf([0.8, 0.2]);
    expect(weights[0]).toBeCloseTo(0.8, 12);
    expect(weights[1]).toBeCloseTo(0.2, 12);
  });

  it('总和为 0 时返回全 0，不制造 NaN', () => {
    expect(weightsOf([0, 0])).toEqual([0, 0]);
    expect(weightsOf([])).toEqual([]);
  });
});
