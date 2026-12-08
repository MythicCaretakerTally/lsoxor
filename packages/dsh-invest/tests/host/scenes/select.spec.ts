/**
 * 场景选择器：冷启动配额、再探测、熔断/软降级、粘滞与同分顺序。
 *
 * 选择器不碰时钟与 IO —— 所有输入（样本、now、incumbent）都由调用方给，所以每条
 * 用例都能精确回答“为什么这次是它”。
 *
 * @module tests/host/scenes/select
 */

import { describe, expect, it } from 'vitest';
import { scoreOf, type SceneSample } from '../../../src/host/invest/scenes/score.ts';
import { select, type CandidateInput } from '../../../src/host/invest/scenes/select.ts';

const SECOND = 1_000;
const MINUTE = 60 * SECOND;

/** 一条成功样本。 */
function ok(at: number, ms = 100): SceneSample {
  return { at, ms, outcome: 'ok' };
}

/** 一条失败样本。 */
function bad(at: number, ms = 100): SceneSample {
  return { at, ms, outcome: 'error' };
}

/** 造一个候选。 */
function cand(
  source: string,
  order: number,
  samples: readonly SceneSample[],
  extra: Partial<CandidateInput> = {},
): CandidateInput {
  return { source, order, samples, ...extra };
}

/** 选择上下文。 */
function ctx(
  now: number,
  extra: Partial<Parameters<typeof select>[1]> = {},
): Parameters<typeof select>[1] {
  return { now, budgetMs: 2_000, ...extra };
}

describe('select', () => {
  it('没有候选时返回 undefined', () => {
    expect(select([], ctx(1_000))).toBeUndefined();
  });

  it('只有一项时直接选它，不探测也不熔断', () => {
    const decision = select(
      [cand('a', 1, [], { breakerUntil: 9_000 })],
      ctx(1_000),
    );
    expect(decision?.source).toBe('a');
    expect(decision?.reason).toBe('only-candidate');
  });

  it('冷启动优先补样本最少的候选', () => {
    const now = 10 * MINUTE;
    const decision = select(
      [
        cand('a', 1, [ok(now - MINUTE)]),
        // b 没有任何样本：应当先试它。
        cand('b', 2, []),
        cand('c', 3, [ok(now - MINUTE), ok(now - 2 * MINUTE)]),
      ],
      ctx(now),
    );
    expect(decision?.source).toBe('b');
    expect(decision?.reason).toBe('probe-cold');
  });

  it('not-covered 只更新最近尝试，不让冷探测每拍重试', () => {
    const now = 10 * MINUTE;
    const decision = select(
      [
        // a 刚被试过 10s，但只是「不覆盖」：不该再作为冷启动目标。
        cand('a', 1, [{ at: now - 10 * SECOND, ms: 100, outcome: 'error', code: 'not-covered' }]),
        cand('b', 2, [ok(now - MINUTE), ok(now - 2 * MINUTE), ok(now - 3 * MINUTE)]),
      ],
      ctx(now),
    );
    expect(decision?.source).toBe('b');
    expect(decision?.reason).toBe('max-utility');
  });

  it('同一候选的两次冷探测至少间隔 30s', () => {
    const now = 10 * MINUTE;
    const decision = select(
      [
        // 只有 1 个样本，但刚试过 10s：现在不该再探它。
        cand('a', 1, [ok(now - 10 * SECOND)]),
        cand('b', 2, [ok(now - MINUTE), ok(now - 2 * MINUTE), ok(now - 3 * MINUTE)]),
        cand('c', 3, [ok(now - MINUTE), ok(now - 2 * MINUTE), ok(now - 3 * MINUTE)]),
      ],
      ctx(now),
    );
    expect(decision?.source).toBe('b');
    expect(decision?.reason).toBe('max-utility');
  });

  it('样本都够时按 utility 选，不再打扰更差的源', () => {
    const now = 10 * MINUTE;
    const decision = select(
      [
        cand('fast', 1, Array.from({ length: 10 }, (_, i) => ok(now - (i + 1) * SECOND, 50))),
        cand('slow', 2, Array.from({ length: 10 }, (_, i) => ok(now - (i + 1) * SECOND, 1_500))),
      ],
      ctx(now),
    );
    expect(decision?.source).toBe('fast');
    expect(decision?.reason).toBe('max-utility');
  });

  it('已建立的候选每 30 分钟至少再探一次', () => {
    const now = 60 * MINUTE;
    const samples = (at: number): SceneSample[] => [ok(at), ok(at - SECOND), ok(at - 2 * SECOND)];
    const decision = select(
      [
        // 31 分钟没试过：即使 utility 不差，也要再探。
        cand('a', 1, samples(now - 31 * MINUTE)),
        cand('b', 2, samples(now - 5 * MINUTE)),
      ],
      ctx(now),
    );
    expect(decision?.source).toBe('a');
    expect(decision?.reason).toBe('probe-refresh');
  });

  it('挑战者没超出 δ 时保留现任（粘滞）', () => {
    const now = 10 * MINUTE;
    const a = Array.from({ length: 20 }, (_, i) => ok(now - (i + 1) * SECOND, 100));
    const b = [...Array.from({ length: 19 }, (_, i) => ok(now - (i + 1) * SECOND, 100)), bad(now - 30 * SECOND, 100)];
    const decision = select(
      [cand('a', 1, a), cand('b', 2, b)],
      ctx(now, { incumbent: { source: 'b', since: now - 61 * SECOND } }),
    );
    expect(decision?.source).toBe('b');
  });

  it('挑战者明显更好且现任已驻留 60s 时换人', () => {
    const now = 10 * MINUTE;
    const a = Array.from({ length: 20 }, (_, i) => ok(now - (i + 1) * SECOND, 100));
    const b = [
      ...Array.from({ length: 10 }, (_, i) => ok(now - (i + 1) * SECOND, 100)),
      ...Array.from({ length: 10 }, (_, i) => bad(now - (i + 11) * SECOND, 100)),
    ];
    const decision = select(
      [cand('a', 1, a), cand('b', 2, b)],
      ctx(now, { incumbent: { source: 'b', since: now - 61 * SECOND } }),
    );
    expect(decision?.source).toBe('a');
  });

  it('现任还没驻留满 60s 时不换，哪怕挑战者更好', () => {
    const now = 10 * MINUTE;
    const a = Array.from({ length: 20 }, (_, i) => ok(now - (i + 1) * SECOND, 100));
    const b = [
      ...Array.from({ length: 10 }, (_, i) => ok(now - (i + 1) * SECOND, 100)),
      ...Array.from({ length: 10 }, (_, i) => bad(now - (i + 11) * SECOND, 100)),
    ];
    const decision = select(
      [cand('a', 1, a), cand('b', 2, b)],
      ctx(now, { incumbent: { source: 'b', since: now - 10 * SECOND } }),
    );
    expect(decision?.source).toBe('b');
  });

  it('熔断中的候选不参与选择；全熔断时选最不坏的', () => {
    const now = 10 * MINUTE;
    const a = Array.from({ length: 10 }, (_, i) => ok(now - (i + 1) * SECOND, 50));
    const b = Array.from({ length: 10 }, (_, i) => bad(now - (i + 1) * SECOND, 50));
    const oneBroken = select(
      [cand('a', 1, a, { breakerUntil: now + MINUTE }), cand('b', 2, b)],
      ctx(now),
    );
    expect(oneBroken?.source).toBe('b');

    const allBroken = select(
      [
        cand('a', 1, a, { breakerUntil: now + MINUTE }),
        cand('b', 2, b, { breakerUntil: now + MINUTE }),
      ],
      ctx(now),
    );
    expect(allBroken?.source).toBe('a');
    expect(allBroken?.reason).toBe('all-breaker-open');
  });

  it('冷却结束的候选以半开探测优先试一次', () => {
    const now = 10 * MINUTE;
    const decision = select(
      [
        cand('a', 1, [ok(now - MINUTE)], { probation: true }),
        cand('b', 2, [ok(now - MINUTE), ok(now - 2 * MINUTE), ok(now - 3 * MINUTE)]),
      ],
      ctx(now),
    );
    expect(decision?.source).toBe('a');
    expect(decision?.reason).toBe('probe-half-open');
  });

  it('软降级中的候选让位给下一个', () => {
    const now = 10 * MINUTE;
    const a = Array.from({ length: 10 }, (_, i) => ok(now - (i + 1) * SECOND, 50));
    const b = Array.from({ length: 10 }, (_, i) => ok(now - (i + 1) * SECOND, 900));
    const decision = select(
      [cand('a', 1, a, { demoteUntil: now + 10 * SECOND }), cand('b', 2, b)],
      ctx(now),
    );
    expect(decision?.source).toBe('b');
  });

  it('回退选择只看 utility，不触发探测与粘滞', () => {
    const now = 10 * MINUTE;
    const decision = select(
      [
        cand('a', 1, Array.from({ length: 10 }, (_, i) => ok(now - (i + 1) * SECOND, 50))),
        cand('b', 2, []),
        cand('c', 3, Array.from({ length: 10 }, (_, i) => ok(now - (i + 1) * SECOND, 900))),
      ],
      ctx(now, { forwardOnly: true, excluded: ['a'] }),
    );
    expect(decision?.source).toBe('c');
    expect(decision?.reason).toBe('forward-only');
  });

  it('排除的候选不参与选择', () => {
    const now = 10 * MINUTE;
    const decision = select(
      [
        cand('a', 1, Array.from({ length: 10 }, (_, i) => ok(now - (i + 1) * SECOND, 50))),
        cand('b', 2, Array.from({ length: 10 }, (_, i) => ok(now - (i + 1) * SECOND, 900))),
      ],
      ctx(now, { excluded: ['a'] }),
    );
    expect(decision?.source).toBe('b');
  });

  it('分数相同时按声明顺序，再按 source 稳定排序', () => {
    const now = 10 * MINUTE;
    const samples = Array.from({ length: 10 }, (_, i) => ok(now - (i + 1) * SECOND, 100));
    const decision = select(
      [cand('b', 2, samples), cand('a', 1, samples)],
      ctx(now),
    );
    expect(decision?.source).toBe('a');
  });

  it('pin 压过排除与自动调度，理由是 pinned', () => {
    const now = 10 * MINUTE;
    const samples = Array.from({ length: 10 }, (_, i) => ok(now - (i + 1) * SECOND, 100));
    const decision = select(
      [cand('a', 1, samples), cand('b', 2, [])],
      ctx(now, { pinned: 'b', excluded: ['b'] }),
    );
    expect(decision?.source).toBe('b');
    expect(decision?.reason).toBe('pinned');
  });

  it('pin 的源不在候选里时按正常调度', () => {
    const now = 10 * MINUTE;
    const samples = Array.from({ length: 10 }, (_, i) => ok(now - (i + 1) * SECOND, 100));
    const decision = select([cand('a', 1, samples)], ctx(now, { pinned: 'z:z' }));
    expect(decision?.source).toBe('a');
    expect(decision?.reason).toBe('only-candidate');
  });

  it('pin 遇硬熔断给 pinned-blocked，软降级不算', () => {
    const now = 10 * MINUTE;
    const samples = Array.from({ length: 10 }, (_, i) => ok(now - (i + 1) * SECOND, 100));
    const breaker = select(
      [cand('a', 1, samples, { breakerUntil: now + 30_000 }), cand('b', 2, samples)],
      ctx(now, { pinned: 'a' }),
    );
    expect(breaker?.source).toBe('a');
    expect(breaker?.reason).toBe('pinned-blocked');
    const demoted = select(
      [cand('a', 1, samples, { demoteUntil: now + 30_000 }), cand('b', 2, samples)],
      ctx(now, { pinned: 'a' }),
    );
    expect(demoted?.reason).toBe('pinned');
  });

  it('候选视图里的分数与 scoreOf 一致，便于诊断复用', () => {
    const now = 10 * MINUTE;
    const samples = [ok(now - SECOND, 100), bad(now - 2 * SECOND, 100)];
    const decision = select([cand('a', 1, samples)], ctx(now));
    expect(decision?.candidates[0]?.utility).toBeCloseTo(
      scoreOf(samples, now, 2_000).utility,
      12,
    );
  });

  it('prior 放大 utility，不改 tie-break', () => {
    const now = 10 * MINUTE;
    const samples = Array.from({ length: 3 }, (_, i) => ok(now - (i + 1) * SECOND, 100));
    const decision = select(
      [
        cand('a', 1, samples, { prior: 0.5 }),
        cand('b', 2, samples, { prior: 1 }),
      ],
      ctx(now),
    );
    expect(decision?.source).toBe('b');
  });

  it('prior 缺省为 1', () => {
    const now = 10 * MINUTE;
    const samples = Array.from({ length: 3 }, (_, i) => ok(now - (i + 1) * SECOND, 100));
    const decision = select([cand('a', 1, samples)], ctx(now));
    expect(decision?.candidates[0]?.utility)
      .toBeCloseTo(scoreOf(samples, now, 2_000).utility, 12);
  });
});

