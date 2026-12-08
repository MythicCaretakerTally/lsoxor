import { describe, expect, it, vi } from 'vitest';
import type { AttemptEvent, AttemptRecord } from '../../../src/host/lake/attempts.ts';
import type { CompletionsFile } from '../../../src/host/lake/completions.ts';
import type { CoverageSegment } from '../../../src/host/lake/coverage.ts';
import type { Intent, Selector, Target } from '../../../src/host/lake/intents.ts';
import { createMarket, lastClosedBar, type Market } from '../../../src/host/lake/market.ts';
import { seriesIdOf } from '../../../src/host/lake/paths.ts';
import type { SuppressionsFile } from '../../../src/host/lake/suppressions.ts';
import type { SeriesKey } from '../../../src/host/lake/types.ts';
import { planWork, marketKeyOf, targetEnd, targetStart, type PlanWorkDeps, type WorkItem } from '../../../src/host/lake/work.ts';
import { ALWAYS_OPEN_CALENDAR } from '../../../src/shared/lake/driver.ts';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 1);
const NOW = T0 + 250 * DAY;

/** 24x7 的市场：`lastClosedBar` 是 UTC floor 减一根，断言好写。 */
const MARKET: Market = createMarket({ venue: 'binance', marketType: 'usdm', kinds: ['trade', 'markPrice'],
calendar: ALWAYS_OPEN_CALENDAR,
});
const USDM_KEY = marketKeyOf('binance', 'usdm');
const USDM_MARKETS: ReadonlyMap<string, Market> = new Map([[USDM_KEY, MARKET]]);
const SYMBOL = 'BTCUSDT';

function intent(overrides: {
  readonly id?: string;
  readonly venue?: string;
  readonly marketType?: string;
  readonly target?: Target;
  readonly selector?: Selector;
  readonly kinds?: readonly ('trade' | 'markPrice')[];
  readonly tfs?: readonly ('1m' | '1h' | '1d')[];
} = {}): Intent {
  return {
    id: overrides.id ?? 'in_1',
    venue: overrides.venue ?? 'binance',
    marketType: overrides.marketType ?? 'usdm',
    target: overrides.target ?? { kind: 'range', from: T0, to: T0 + 200 * DAY },
    selector: overrides.selector ?? { kind: 'list', symbols: [SYMBOL], frozen: true },
    kinds: overrides.kinds ?? ['trade'],
    tfs: overrides.tfs ?? ['1d'],
    createdAt: T0,
  };
}

const NO_SUPPRESSIONS: SuppressionsFile = { version: 1, items: [] };
const NO_COMPLETIONS: CompletionsFile = { version: 1, items: {} };

/** 默认：查询区间整段 missing。 */
const missingAll: PlanWorkDeps['coverage'] = async (_key, range) => [
  { from: range.from, to: range.to, status: 'missing' },
];

function plan(overrides: Partial<PlanWorkDeps> = {}): Promise<WorkItem[]> {
  return planWork({
    intents: [intent()],
    suppressions: NO_SUPPRESSIONS,
    completions: NO_COMPLETIONS,
    attempts: [],
    markets: USDM_MARKETS,
    now: NOW,
    coverage: missingAll,
    symbolsOf: () => {
      throw new Error('once 不应该重新解析 selector');
    },
    ...overrides,
  });
}

function attempt(overrides: Partial<AttemptRecord> & Pick<AttemptRecord, 'from' | 'to' | 'at' | 'outcome'>): AttemptRecord {
  return {
    type: 'attempt',
    intentId: 'in_1',
    seriesId: seriesIdOf({ venue: 'binance', marketType: 'usdm', symbol: SYMBOL, kind: 'trade', tf: '1d' }),
    ...overrides,
  };
}

function maxToOf(work: readonly WorkItem[], tf: string): number | undefined {
  const ends = work.filter((item) => item.key.tf === tf).map((item) => item.to);
  return ends.length === 0 ? undefined : Math.max(...ends);
}

describe('targetEnd', () => {
  const completion = { resolvedTo: T0 + 10 * DAY, at: T0 + 11 * DAY };

  it('range 用 target.to；未超过最后收盘时原样返回', () => {
    const target: Target = { kind: 'range', from: T0, to: T0 + 5 * DAY };
    expect(targetEnd(intent({ target }), MARKET, completion, NOW, '1d')).toBe(T0 + 5 * DAY);
  });

  it('range 的 to 超过最后收盘时裁到 lastClosed；1d 再向下取整', () => {
    const target: Target = { kind: 'range', from: T0, to: NOW + 100 * DAY };
    const end = targetEnd(intent({ target }), MARKET, completion, NOW, '1d');
    expect(end).toBeLessThanOrEqual(lastClosedBar(MARKET, '1d', NOW));
    expect(end % DAY).toBe(0);
  });

  it('range 的 to 落在 bar 中间时向下取整到那根 bar', () => {
    const target: Target = { kind: 'range', from: T0, to: T0 + 5 * 3_600_000 + 20 * 60_000 };
    expect(targetEnd(intent({ target }), MARKET, undefined, NOW, '1h')).toBe(T0 + 5 * 3_600_000);
  });

  it('1d 的起点从本地午夜向上取整到 UTC 日线网格', () => {
    const target: Target = { kind: 'range', from: T0 + 8 * 3_600_000, to: T0 + 5 * DAY };
    expect(targetStart(intent({ target }), MARKET, '1d')).toBe(T0 + DAY);
    expect(targetStart(intent({ target }), MARKET, '1h')).toBe(T0 + 8 * 3_600_000);
  });

  it('分钟/小时线的起点取这一刻所在的那根 bar，不把它整根跳过', () => {
    const target: Target = { kind: 'range', from: T0 + 90 * 60_000, to: T0 + 5 * 3_600_000 };
    expect(targetStart(intent({ target }), MARKET, '1h')).toBe(T0 + 3_600_000);
    expect(targetStart(intent({ target }), MARKET, '1m')).toBe(T0 + 90 * 60_000);
  });

  it('latest 优先用 completion.resolvedTo（冻结终点不随新 bar 复活）', () => {
    const target: Target = { kind: 'latest', from: T0 };
    expect(targetEnd(intent({ target }), MARKET, completion, NOW, '1d')).toBe(T0 + 10 * DAY);
  });

  it('latest 没有 completion 时用 lastClosedBar，按各自的 tf', () => {
    const target: Target = { kind: 'latest', from: T0 };
    expect(targetEnd(intent({ target }), MARKET, undefined, NOW, '1h'))
      .toBe(lastClosedBar(MARKET, '1h', NOW));
    expect(targetEnd(intent({ target }), MARKET, undefined, NOW, '1d'))
      .toBe(lastClosedBar(MARKET, '1d', NOW));
  });

  it('follow 永远追到现在的 lastClosedBar，忽略 completion', () => {
    const target: Target = { kind: 'follow', from: T0 };
    expect(targetEnd(intent({ target }), MARKET, completion, NOW, '1h'))
      .toBe(lastClosedBar(MARKET, '1h', NOW));
  });
});

describe('planWork 目标区间', () => {
  it('range 只排 missing：窗口不超过 90 天、newest first、跳过 covered/unknown', async () => {
    const coveredFrom = T0 + 100 * DAY;
    const coveredTo = T0 + 110 * DAY;
    const coverage = vi.fn<PlanWorkDeps['coverage']>(async () => [
      { from: T0, to: coveredFrom, status: 'missing' },
      { from: coveredFrom, to: T0 + 105 * DAY, status: 'covered' },
      { from: T0 + 105 * DAY, to: coveredTo, status: 'unknown' },
      { from: coveredTo, to: T0 + 200 * DAY, status: 'missing' },
    ]);

    const work = await plan({ coverage });

    expect(work.length).toBeGreaterThan(1);
    expect(work[0]!.to).toBe(T0 + 200 * DAY);
    expect(work[0]!.from).toBeGreaterThan(work[1]!.from);
    for (const item of work) {
      expect(item.key).toEqual({
        venue: 'binance', marketType: 'usdm', symbol: SYMBOL, kind: 'trade', tf: '1d',
      });
      expect(item.to - item.from).toBeLessThanOrEqual(90 * DAY);
      // 不同状态的段可以在端点相接；窗口不能伸进 covered/unknown 的内部。
      expect(item.from < coveredTo && item.to > coveredFrom).toBe(false);
      expect(item.from).toBeLessThanOrEqual(item.to);
    }
    expect(coverage).toHaveBeenCalledTimes(1);
  });

  it('窗口上限按市场声明的 maxWindowMs，显式值优先', async () => {
    const wide = createMarket({
      venue: 'binance', marketType: 'usdm', kinds: ['trade'],
      calendar: ALWAYS_OPEN_CALENDAR,
      maxWindowMs: 30 * DAY,
    });
    const markets = new Map([[USDM_KEY, wide]]);
    const work = await plan({ markets });
    expect(work.length).toBeGreaterThan(1);
    for (const item of work) expect(item.to - item.from).toBeLessThanOrEqual(30 * DAY);
    expect(work[0]!.to).toBe(T0 + 200 * DAY);

    // 调用方显式给的上限压过市场声明：100 天 → 两段。
    const override = await plan({ markets, maxWindowMs: 100 * DAY });
    expect(override).toHaveLength(2);
    for (const item of override) expect(item.to - item.from).toBeLessThanOrEqual(100 * DAY);
  });

  it('windows 首尾相接且没有空/反向窗口；全 covered 时没有 work', async () => {
    const work = await plan();
    // [T0, T0+200d] 按 90 天从新往旧切：不丢点、不重叠。
    const ascending = [...work].sort((left, right) => left.from - right.from);
    expect(ascending[0]!.from).toBe(T0);
    expect(ascending.at(-1)!.to).toBe(T0 + 200 * DAY);
    for (let index = 1; index < ascending.length; index += 1) {
      expect(ascending[index]!.from).toBe(ascending[index - 1]!.to + 1);
    }

    const covered = await plan({
      coverage: async (_key, range) => [{ from: range.from, to: range.to, status: 'covered' }],
    });
    expect(covered).toEqual([]);
  });

  it('latest 用 completion.resolvedTo 作为终点，不再往后追', async () => {
    const completion = { resolvedTo: T0 + 10 * DAY, at: T0 + 11 * DAY };
    const coverage = vi.fn<PlanWorkDeps['coverage']>(async (_key, range) => [
      { from: range.from, to: range.to, status: 'missing' },
    ]);
    const work = await plan({
      intents: [intent({ target: { kind: 'latest', from: T0 } })],
      completions: { version: 1, items: { in_1: completion } },
      coverage,
    });

    expect(coverage).toHaveBeenCalledTimes(1);
    expect(coverage.mock.calls[0]![1]).toEqual({ from: T0, to: T0 + 10 * DAY });
    expect(Math.max(...work.map((item) => item.to))).toBe(T0 + 10 * DAY);
  });

  it('latest 没有 completion 时按每个 tf 各自的 lastClosedBar 收口', async () => {
    const now = T0 + 100 * DAY + 7 * 3_600_000 + 30 * 60_000;
    const work = await plan({
      intents: [intent({ target: { kind: 'latest', from: T0 }, tfs: ['1h', '1d'] })],
      now,
    });
    expect(maxToOf(work, '1h')).toBe(lastClosedBar(MARKET, '1h', now));
    expect(maxToOf(work, '1d')).toBe(lastClosedBar(MARKET, '1d', now));
  });

  it('from 晚于目标终点时没有 work（不产生反向窗口）', async () => {
    const work = await plan({
      intents: [intent({ target: { kind: 'latest', from: NOW + 10 * DAY } })],
    });
    expect(work).toEqual([]);
  });

  it('Intent 自己的市场不在映射里时整条跳过', async () => {
    const work = await plan({ markets: new Map() });
    expect(work).toEqual([]);
  });

  it('同名标的在两个市场是两条序列，各自用自己的日历收口', async () => {
    const spot = createMarket({
      venue: 'binance',
      marketType: 'spot',
      kinds: ['trade'],
      calendar: {
        timezone: 'Asia/Shanghai',
        sessions: [{ open: '09:30', close: '15:00' }],
        holidays: [],
      },
    });
    // 2026-01-05（周一）16:00 北京：spot 当天已收盘，usdm 是 24x7。
    const now = Date.UTC(2026, 0, 5, 8, 0);
    const work = await plan({
      intents: [
        intent({ id: 'in_usdm', target: { kind: 'latest', from: T0 } }),
        intent({ id: 'in_spot', marketType: 'spot', target: { kind: 'latest', from: T0 } }),
      ],
      markets: new Map([[USDM_KEY, MARKET], [marketKeyOf('binance', 'spot'), spot]]),
      now,
    });

    const usdm = work.filter((item) => item.intentId === 'in_usdm');
    const spotItems = work.filter((item) => item.intentId === 'in_spot');
    expect(usdm.length).toBeGreaterThan(0);
    expect(spotItems.length).toBeGreaterThan(0);
    expect(usdm.every((item) => item.key.marketType === 'usdm')).toBe(true);
    expect(spotItems.every((item) => item.key.marketType === 'spot')).toBe(true);
    expect(maxToOf(usdm, '1d')).toBe(lastClosedBar(MARKET, '1d', now));
    expect(maxToOf(spotItems, '1d')).toBe(lastClosedBar(spot, '1d', now));
    expect(maxToOf(usdm, '1d')).not.toBe(maxToOf(spotItems, '1d'));
    // 同一个 BTCUSDT、同一个 kind/tf，在两个市场是两条不同序列。
    expect(new Set(work.map((item) => seriesIdOf(item.key))).size).toBe(2);
  });
});

describe('planWork selector', () => {
  it('follow 的 all/rank 每轮重新解析 selector', async () => {
    const symbolsOf = vi.fn(() => ['ETHUSDT']);
    const work = await plan({
      intents: [intent({
        target: { kind: 'follow', from: T0 },
        selector: { kind: 'all', symbols: [SYMBOL], frozen: false },
      })],
      markets: USDM_MARKETS,
      symbolsOf,
    });

    expect(symbolsOf).toHaveBeenCalledTimes(1);
    expect(symbolsOf).toHaveBeenCalledWith(expect.objectContaining({ id: 'in_1' }));
    expect(work.length).toBeGreaterThan(0);
    expect(work.every((item) => item.key.symbol === 'ETHUSDT')).toBe(true);
    expect(work.some((item) => item.key.symbol === SYMBOL)).toBe(false);
  });

  it('once 的 all/rank 用创建时的冻结快照，不重新解析', async () => {
    const symbolsOf = vi.fn(() => ['ETHUSDT']);
    const work = await plan({
      intents: [intent({
        target: { kind: 'range', from: T0, to: T0 + 2 * DAY },
        selector: { kind: 'rank', symbols: [SYMBOL], rank: 10, frozen: true },
      })],
      markets: USDM_MARKETS,
      symbolsOf,
    });

    expect(symbolsOf).not.toHaveBeenCalled();
    expect(work.length).toBeGreaterThan(0);
    expect(work.every((item) => item.key.symbol === SYMBOL)).toBe(true);
  });

  it('follow 的 list 用列出的标的，不重新解析', async () => {
    const work = await plan({
      intents: [intent({
        target: { kind: 'follow', from: T0 },
        selector: { kind: 'list', symbols: ['ETHUSDT'], frozen: false },
      })],
      markets: USDM_MARKETS,
      symbolsOf: () => {
        throw new Error('list 没有可解析的 selector');
      },
    });
    expect(work.length).toBeGreaterThan(0);
    expect(work.every((item) => item.key.symbol === 'ETHUSDT')).toBe(true);
  });
});

describe('planWork 暂停', () => {
  it('symbol 级暂停后没有该标的的 work，其它标的照排', async () => {
    const work = await plan({
      intents: [intent({
        target: { kind: 'range', from: T0, to: T0 + 5 * DAY },
        selector: { kind: 'list', symbols: [SYMBOL, 'ETHUSDT'], frozen: true },
      })],
      markets: USDM_MARKETS,
      suppressions: {
        version: 1,
        items: [{
          scope: { kind: 'symbol', venue: 'binance', marketType: 'usdm', symbol: SYMBOL },
          pausedAt: T0,
        }],
      },
    });

    expect(work.length).toBeGreaterThan(0);
    expect(work.every((item) => item.key.symbol === 'ETHUSDT')).toBe(true);
  });

  it('series 级暂停只停那一条 (kind,tf)', async () => {
    const seriesId = seriesIdOf({
      venue: 'binance', marketType: 'usdm', symbol: SYMBOL, kind: 'trade', tf: '1h',
    });
    const work = await plan({
      intents: [intent({ tfs: ['1h', '1d'] })],
      suppressions: { version: 1, items: [{ scope: { kind: 'series', seriesId }, pausedAt: T0 }] },
    });

    expect(work.some((item) => item.key.tf === '1h')).toBe(false);
    expect(work.some((item) => item.key.tf === '1d')).toBe(true);
  });

  it('intent 级暂停优先：不解析 selector、不查覆盖，也不受其它作用域影响', async () => {
    const symbolsOf = vi.fn(() => ['ETHUSDT']);
    const coverage = vi.fn<PlanWorkDeps['coverage']>(missingAll);
    const work = await plan({
      intents: [intent({
        target: { kind: 'follow', from: T0 },
        selector: { kind: 'all', symbols: [], frozen: false },
        tfs: ['1h', '1d'],
      })],
      markets: USDM_MARKETS,
      symbolsOf,
      coverage,
      suppressions: {
        version: 1,
        items: [
          { scope: { kind: 'intent', intentId: 'in_1' }, pausedAt: T0 },
          {
            scope: { kind: 'symbol', venue: 'binance', marketType: 'usdm', symbol: 'ETHUSDT' },
            pausedAt: T0,
          },
        ],
      },
    });

    expect(work).toEqual([]);
    expect(symbolsOf).not.toHaveBeenCalled();
    expect(coverage).not.toHaveBeenCalled();
  });
});

describe('planWork 尝试与重试', () => {
  it('fatal 的开放上界被裁到目标终点，不会溢出，也不会吞掉更早的窗口', async () => {
    const fatalFrom = T0 + 110 * DAY;
    const work = await plan({
      attempts: [attempt({
        from: fatalFrom,
        to: T0 + 200 * DAY,
        at: NOW,
        outcome: 'error',
        code: '-1121',
      })],
    });

    expect(work.length).toBeGreaterThan(0);
    expect(work.every((item) => item.to <= fatalFrom)).toBe(true);
    expect(work.every((item) => Number.isSafeInteger(item.from) && Number.isSafeInteger(item.to))).toBe(true);
    expect(work.every((item) => item.to - item.from <= 90 * DAY)).toBe(true);

    // fatal 从起点开始：整段都不可用，且不会因为开放上界溢出而漏出窗口。
    const blockedAll = await plan({
      attempts: [attempt({ from: T0, to: T0 + DAY, at: NOW, outcome: 'error' })],
    });
    expect(blockedAll).toEqual([]);
  });

  it('retry 之后的尝试才算数：重试前 fatal/empty 不再挡窗口', async () => {
    const fatal = attempt({ from: T0 + 110 * DAY, to: T0 + 200 * DAY, at: T0 + 1000, outcome: 'error' });
    const empties = [
      attempt({ from: T0, to: T0 + 20 * DAY, at: T0 + 1000, outcome: 'empty' }),
      attempt({ from: T0, to: T0 + 20 * DAY, at: T0 + 2000, outcome: 'empty' }),
      attempt({ from: T0, to: T0 + 20 * DAY, at: T0 + 3000, outcome: 'empty' }),
    ];
    const retry: AttemptEvent = { type: 'retry', intentId: 'in_1', at: T0 + 10_000 };

    const afterRetry = await plan({ attempts: [fatal, ...empties, retry] });
    expect(maxToOf(afterRetry, '1d')).toBe(T0 + 200 * DAY);

    const beforeRetry = await plan({ attempts: [fatal, ...empties] });
    expect(beforeRetry.every((item) => item.to <= T0 + 110 * DAY)).toBe(true);
  });

  it('只把 fatal 当 fatal：bars 打断 empty 计数', async () => {
    const attempts: AttemptRecord[] = [
      attempt({ from: T0, to: T0 + DAY, at: T0 + 1, outcome: 'empty' }),
      attempt({ from: T0, to: T0 + DAY, at: T0 + 2, outcome: 'empty' }),
      attempt({ from: T0, to: T0 + DAY, at: T0 + 3, outcome: 'bars' }),
    ];
    const work = await plan({ attempts });
    expect(work.some((item) => item.from === T0)).toBe(true);
  });
});

describe('planWork 去重', () => {
  it('同一 intent/key/from/to 只出现一次（selector 给出重复标的不算两遍）', async () => {
    const symbolsOf = vi.fn(() => [SYMBOL, SYMBOL, SYMBOL]);
    const work = await plan({
      intents: [intent({
        target: { kind: 'follow', from: T0 },
        selector: { kind: 'all', symbols: [], frozen: false },
      })],
      symbolsOf,
    });

    const keys = work.map((item) => `${item.intentId}|${seriesIdOf(item.key)}|${item.from}|${item.to}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(work.filter((item) => item.key.symbol === SYMBOL && item.to === maxToOf(work, '1d'))).toHaveLength(1);
  });

  it('重复传入同一条 Intent 也只排一遍', async () => {
    const duplicate = intent({ target: { kind: 'range', from: T0, to: T0 + 2 * DAY } });
    const work = await plan({ intents: [duplicate, duplicate] });
    const keys = new Set(work.map((item) => `${item.from}|${item.to}`));
    expect(work).toHaveLength(keys.size);
  });
});

describe('planWork 依赖形状', () => {
  it('接受 IntentsFile 形状（调用点不必先摊开）', async () => {
    const file = {
      version: 1 as const,
      revision: 3,
      intents: [intent({ target: { kind: 'range', from: T0, to: T0 + 2 * DAY } })],
    };
    const work = await planWork({
      intents: file,
      suppressions: NO_SUPPRESSIONS,
      completions: NO_COMPLETIONS,
      attempts: [],
      markets: USDM_MARKETS,
      now: NOW,
      coverage: missingAll,
      symbolsOf: () => [],
    });
    expect(work.length).toBeGreaterThan(0);
    expect(work[0]!.intentId).toBe('in_1');
  });

  it('每个 (kind,tf) 各查一次覆盖', async () => {
    const coverage = vi.fn<PlanWorkDeps['coverage']>(missingAll);
    await plan({
      intents: [intent({ kinds: ['trade', 'markPrice'], tfs: ['1h', '1d'] })],
      coverage,
    });
    expect(coverage).toHaveBeenCalledTimes(4);
    const keys = coverage.mock.calls.map((call) => call[0] as SeriesKey);
    expect(new Set(keys.map((key) => seriesIdOf(key))).size).toBe(4);
  });
});
