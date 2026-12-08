import { describe, expect, it } from 'vitest';
import type { CoverageSegment } from '../../../src/host/lake/coverage.ts';
import type { Intent, Selector, Target } from '../../../src/host/lake/intents.ts';
import { createMarket, lastClosedBar, type Market } from '../../../src/host/lake/market.ts';
import { seriesIdOf } from '../../../src/host/lake/paths.ts';
import {
  projectIntent,
  projectTasks,
  type AttemptSummary,
  type IntentView,
  type SeriesView,
  type SeriesWant,
} from '../../../src/host/lake/projections.ts';
import type { Settlement } from '../../../src/host/lake/settlements.ts';
import type { SuppressionsFile } from '../../../src/host/lake/suppressions.ts';
import type { DataKind, Timeframe } from '../../../src/host/lake/types.ts';
import { ALWAYS_OPEN_CALENDAR } from '../../../src/shared/lake/driver.ts';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 1);
const NOW = T0 + 100 * DAY;
const SYMBOL = 'BTCUSDT';

/** 24x7、能力齐全的市场：`lastClosedBar` 是 UTC floor 再退一根，断言好写。 */
const MARKET: Market = createMarket({
  venue: 'binance',
  marketType: 'usdm',
  kinds: ['trade', 'markPrice', 'indexPrice', 'premiumIndex'],

calendar: ALWAYS_OPEN_CALENDAR,
});

const NO_SUPPRESSIONS: SuppressionsFile = { version: 1, items: [] };

function intent(overrides: {
  readonly id?: string;
  readonly venue?: string;
  readonly marketType?: string;
  readonly target?: Target;
  readonly selector?: Selector;
  readonly kinds?: readonly DataKind[];
  readonly tfs?: readonly Timeframe[];
  readonly createdAt?: number;
} = {}): Intent {
  return {
    id: overrides.id ?? 'in_1',
    venue: overrides.venue ?? 'binance',
    marketType: overrides.marketType ?? 'usdm',
    target: overrides.target ?? { kind: 'range', from: T0, to: T0 + 10 * DAY },
    selector: overrides.selector ?? { kind: 'list', symbols: [SYMBOL], frozen: true },
    kinds: overrides.kinds ?? ['trade'],
    tfs: overrides.tfs ?? ['1d'],
    createdAt: overrides.createdAt ?? T0 + 5,
  };
}

interface SeriesOptions {
  readonly venue?: string;
  readonly marketType?: string;
  readonly symbol?: string;
  readonly kind?: DataKind;
  readonly tf?: Timeframe;
  /** false = 还没有任何数据事实（无 part、无 tail、无首末时间戳）。 */
  readonly facts?: boolean;
  readonly firstTs?: number;
  readonly lastTs?: number;
  readonly parts?: number;
  readonly tailRows?: number;
  readonly bytes?: number;
  readonly segments?: readonly CoverageSegment[];
  readonly wantedBy?: readonly SeriesWant[];
  readonly blockedBy?: readonly string[];
}

function series(overrides: SeriesOptions = {}): SeriesView {
  const venue = overrides.venue ?? 'binance';
  const marketType = overrides.marketType ?? 'usdm';
  const symbol = overrides.symbol ?? SYMBOL;
  const kind = overrides.kind ?? 'trade';
  const tf = overrides.tf ?? '1d';
  const facts = overrides.facts ?? true;
  return {
    seriesId: seriesIdOf({ venue, marketType, symbol, kind, tf }),
    venue,
    marketType,
    symbol,
    kind,
    tf,
    ...(facts ? { firstTs: overrides.firstTs ?? T0, lastTs: overrides.lastTs ?? T0 + 200 * DAY } : {}),
    parts: facts ? overrides.parts ?? 1 : 0,
    tailRows: facts ? overrides.tailRows ?? 0 : 0,
    bytes: facts ? overrides.bytes ?? 1024 : 0,
    segments: overrides.segments ?? [],
    wantedBy: overrides.wantedBy ?? [],
    ...(overrides.blockedBy === undefined ? {} : { blockedBy: overrides.blockedBy }),
  };
}

function covered(from: number, to: number): CoverageSegment {
  return { from, to, status: 'covered' };
}

function missing(from: number, to: number): CoverageSegment {
  return { from, to, status: 'missing' };
}

function unknown(from: number, to: number): CoverageSegment {
  return { from, to, status: 'unknown' };
}

function verifiedEmpty(from: number, to: number): CoverageSegment {
  return { from, to, status: 'verified-empty' };
}

function project(overrides: {
  readonly intent?: Intent;
  readonly series?: readonly SeriesView[];
  readonly market?: Market;
  readonly suppressions?: SuppressionsFile;
  readonly completion?: { readonly resolvedTo: number; readonly at: number };
  readonly settlement?: Settlement;
  readonly lastAttempt?: AttemptSummary;
  readonly attemptsPerMinute?: number;
  readonly now?: number;
} = {}): IntentView {
  return projectIntent({
    intent: overrides.intent ?? intent(),
    series: overrides.series ?? [],
    market: overrides.market ?? MARKET,
    suppressions: overrides.suppressions ?? NO_SUPPRESSIONS,
    ...(overrides.completion === undefined ? {} : { completion: overrides.completion }),
    ...(overrides.settlement === undefined ? {} : { settlement: overrides.settlement }),
    ...(overrides.lastAttempt === undefined ? {} : { lastAttempt: overrides.lastAttempt }),
    ...(overrides.attemptsPerMinute === undefined ? {} : { attemptsPerMinute: overrides.attemptsPerMinute }),
    now: overrides.now ?? NOW,
  });
}

function intentView(overrides: Partial<IntentView> & Pick<IntentView, 'id'>): IntentView {
  return {
    id: overrides.id,
    venue: overrides.venue ?? 'binance',
    marketType: overrides.marketType ?? 'usdm',
    target: overrides.target ?? { kind: 'range', from: T0, to: T0 + 10 * DAY },
    selector: overrides.selector ?? { kind: 'list', symbols: [SYMBOL], frozen: true },
    kinds: overrides.kinds ?? ['trade'],
    tfs: overrides.tfs ?? ['1d'],
    createdAt: overrides.createdAt ?? T0,
    attemptsPerMinute: overrides.attemptsPerMinute ?? 0,
    startedAt: overrides.startedAt ?? overrides.createdAt ?? T0,
    state: overrides.state ?? 'running',
    ...(overrides.reason === undefined ? {} : { reason: overrides.reason }),
    degraded: overrides.degraded ?? 0,
    seriesTotal: overrides.seriesTotal ?? 1,
    seriesDone: overrides.seriesDone ?? 0,
    coveragePct: overrides.coveragePct ?? 0,
    ...(overrides.resolvedTo === undefined ? {} : { resolvedTo: overrides.resolvedTo }),
    ...(overrides.finishedAt === undefined ? {} : { finishedAt: overrides.finishedAt }),
    ...(overrides.detail === undefined ? {} : { detail: overrides.detail }),
    ...(overrides.lastAttempt === undefined ? {} : { lastAttempt: overrides.lastAttempt }),
  };
}

/** 深冻结：投影若改写入参，严格模式下会直接抛错。 */
function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null) return value;
  Object.freeze(value);
  for (const key of Object.keys(value)) {
    deepFreeze((value as Record<string, unknown>)[key]);
  }
  return value;
}

describe('projectIntent 覆盖与进度', () => {
  it('一条 Intent 多个标的：seriesTotal/Done 按 symbol×kind×tf 展开，coveragePct 取序列平均', () => {
    const range = { from: T0, to: T0 + 10 * DAY };
    const view = project({
      intent: intent({
        target: { kind: 'range', ...range },
        selector: { kind: 'list', symbols: ['BTCUSDT', 'ETHUSDT'], frozen: true },
      }),
      series: [
        series({ symbol: 'BTCUSDT', segments: [covered(range.from, range.to)] }),
        series({ symbol: 'ETHUSDT', segments: [missing(range.from, range.to)] }),
      ],
    });

    expect(view.seriesTotal).toBe(2);
    expect(view.seriesDone).toBe(1);
    expect(view.coveragePct).toBe(50);
    expect(view.state).toBe('running');
    expect(view.degraded).toBe(0);
  });

  it('once 全部 covered（无 missing/unknown）→ done；follow 同样事实 → live', () => {
    const range = { from: T0, to: T0 + 10 * DAY };
    const rows = [series({ segments: [covered(range.from, range.to)] })];

    const once = project({ intent: intent({ target: { kind: 'range', ...range } }), series: rows });
    expect(once.state).toBe('done');

    const follow = project({
      intent: intent({ target: { kind: 'follow', from: range.from } }),
      series: [series({ segments: [covered(range.from, lastClosedBar(MARKET, '1d', NOW))] })],
    });
    expect(follow.state).toBe('live');
  });

  it('verified-empty 算覆盖；它退回 missing 时 coverage 回退，state 回 running', () => {
    const target = { from: T0, to: T0 + 10 * DAY };
    const verified = project({
      intent: intent({ target: { kind: 'range', ...target } }),
      series: [series({ segments: [covered(target.from, T0 + 5 * DAY), verifiedEmpty(T0 + 5 * DAY, target.to)] })],
    });
    expect(verified.state).toBe('done');
    expect(verified.coveragePct).toBe(100);

    const regressed = project({
      intent: intent({ target: { kind: 'range', ...target } }),
      series: [series({ segments: [covered(target.from, T0 + 5 * DAY), missing(T0 + 5 * DAY, target.to)] })],
    });
    expect(regressed.state).toBe('running');
    expect(regressed.seriesDone).toBe(0);
    expect(regressed.coveragePct).toBe(50);
  });

  it('没有数据、但核对表把整段标成 verified-empty 的序列算完成（Task 14 的接入形状）', () => {
    const target = { from: T0, to: T0 + 10 * DAY };
    const view = project({
      intent: intent({ target: { kind: 'range', ...target } }),
      series: [series({ facts: false, segments: [verifiedEmpty(target.from, target.to)] })],
    });

    expect(view.state).toBe('done');
    expect(view.seriesDone).toBe(1);
    expect(view.coveragePct).toBe(100);
  });

  it('latest 用 completion.resolvedTo 作为终点，不追到此刻', () => {
    const resolvedTo = T0 + 5 * DAY;
    const view = project({
      intent: intent({ target: { kind: 'latest', from: T0 } }),
      series: [series({ segments: [covered(T0, resolvedTo)] })],
      completion: { resolvedTo, at: NOW },
    });

    expect(view.resolvedTo).toBe(resolvedTo);
    expect(view.state).toBe('done');
  });

  it('latest 没有 completion 时按 tf 的最后一根已收盘 bar 收口', () => {
    const end = lastClosedBar(MARKET, '1d', NOW);
    const view = project({
      intent: intent({ target: { kind: 'latest', from: T0 } }),
      series: [series({ segments: [covered(T0, end)] })],
    });
    expect(view.state).toBe('done');
  });

  it('空区间（to < from）没有可下的窗口，按已完成处理且不算不可用', () => {
    const view = project({
      intent: intent({ target: { kind: 'latest', from: NOW + 10 * DAY } }),
      series: [series({ blockedBy: ['in_1'], segments: [] })],
    });
    expect(view.state).toBe('done');
    expect(view.coveragePct).toBe(100);
    // 空窗口把一段 fatal 算进来会得出「failed 却 100%」，所以不可用要求窗口非空。
    expect(view.degraded).toBe(0);
  });

  it('follow 的 all/rank 用 series 的 wantedBy 补 selector 快照', () => {
    const end = lastClosedBar(MARKET, '1d', NOW);
    const view = project({
      intent: intent({
        target: { kind: 'follow', from: T0 },
        selector: { kind: 'all', symbols: [], frozen: false },
      }),
      series: [
        series({
          segments: [covered(T0, end)],
          wantedBy: [{ intentId: 'in_1', from: T0, to: null, target: 'follow' }],
        }),
        // 同一个 wantedBy、但 tf 不在请求里：不能把 SOLUSDT 扩张进目标集合。
        series({
          symbol: 'SOLUSDT',
          tf: '1h',
          segments: [covered(T0, end)],
          wantedBy: [{ intentId: 'in_1', from: T0, to: null, target: 'follow' }],
        }),
      ],
    });

    expect(view.seriesTotal).toBe(1);
    expect(view.state).toBe('live');
  });
});

describe('projectIntent 暂停', () => {
  it('intent 级暂停压过一切：市场缺失也报 paused，而不是 venue-unavailable', () => {
    const view = projectIntent({
      intent: intent(),
      series: [],
      market: undefined,
      suppressions: {
        version: 1,
        items: [{ scope: { kind: 'intent', intentId: 'in_1' }, pausedAt: T0 }],
      },
      now: NOW,
    });

    expect(view.state).toBe('paused');
    expect(view.reason).toBeUndefined();
  });

  it('symbol 级暂停要求 venue/marketType/symbol 全给齐才命中', () => {
    const view = project({
      intent: intent({ selector: { kind: 'list', symbols: ['BTCUSDT', 'ETHUSDT'], frozen: true } }),
      series: [
        series({ symbol: 'BTCUSDT', segments: [covered(T0, T0 + 10 * DAY)] }),
        series({ symbol: 'ETHUSDT', segments: [covered(T0, T0 + 10 * DAY)] }),
      ],
      suppressions: {
        version: 1,
        items: [{
          scope: { kind: 'symbol', venue: 'binance', marketType: 'usdm', symbol: 'ETHUSDT' },
          pausedAt: T0,
        }],
      },
    });
    expect(view.state).toBe('paused');
  });

  it('series 级暂停只暂停它所在的那条序列；不在目标集合里的序列不影响', () => {
    const pausedSeries = seriesIdOf({
      venue: 'binance', marketType: 'usdm', symbol: SYMBOL, kind: 'trade', tf: '1h',
    });
    const view = project({
      intent: intent({ tfs: ['1h', '1d'] }),
      series: [series({ tf: '1h', segments: [missing(T0, T0 + 10 * DAY)] })],
      suppressions: { version: 1, items: [{ scope: { kind: 'series', seriesId: pausedSeries }, pausedAt: T0 }] },
    });
    expect(view.state).toBe('paused');

    const otherSeries = seriesIdOf({
      venue: 'binance', marketType: 'usdm', symbol: 'ETHUSDT', kind: 'trade', tf: '1h',
    });
    const untouched = project({
      intent: intent({ tfs: ['1h', '1d'] }),
      series: [series({ tf: '1h', segments: [missing(T0, T0 + 10 * DAY)] })],
      suppressions: { version: 1, items: [{ scope: { kind: 'series', seriesId: otherSeries }, pausedAt: T0 }] },
    });
    expect(untouched.state).toBe('running');
  });

  it('series 级暂停在没有数据行时也命中（seriesId 由目标序列算出来）', () => {
    const pausedSeries = seriesIdOf({
      venue: 'binance', marketType: 'usdm', symbol: SYMBOL, kind: 'trade', tf: '1h',
    });
    const view = project({
      intent: intent({ tfs: ['1h'] }),
      series: [],
      suppressions: { version: 1, items: [{ scope: { kind: 'series', seriesId: pausedSeries }, pausedAt: T0 }] },
    });
    expect(view.state).toBe('paused');
  });
});

describe('projectIntent 阻塞', () => {
  it('市场不在注册表（未注册/未启用）→ blocked(venue-unavailable)，seriesTotal 仍按请求全集报', () => {
    const view = projectIntent({
      intent: intent({ selector: { kind: 'list', symbols: ['BTCUSDT', 'ETHUSDT'], frozen: true } }),
      series: [],
      market: undefined,
      suppressions: NO_SUPPRESSIONS,
      now: NOW,
    });

    expect(view.state).toBe('blocked');
    expect(view.reason).toBe('venue-unavailable');
    expect(view.seriesTotal).toBe(2);
    expect(view.seriesDone).toBe(0);
  });

  it('目标区间存在 unknown 段 → blocked(indexing)', () => {
    const view = project({
      intent: intent({ target: { kind: 'range', from: T0, to: T0 + 10 * DAY } }),
      series: [series({
        segments: [covered(T0, T0 + 5 * DAY), unknown(T0 + 5 * DAY, T0 + 10 * DAY)],
      })],
    });

    expect(view.state).toBe('blocked');
    expect(view.reason).toBe('indexing');
    expect(view.seriesDone).toBe(0);
    // unknown 不是 missing，但也不是 covered：进度只算已知覆盖的那一半。
    expect(view.coveragePct).toBe(50);
  });

  it('有数据事实但没有覆盖索引（segments 为空）→ blocked(indexing)', () => {
    const view = project({
      intent: intent(),
      series: [series({ parts: 3, segments: [] })],
    });
    expect(view.state).toBe('blocked');
    expect(view.reason).toBe('indexing');
  });

  it('市场能力不支持 kind → blocked(unsupported)：被裁过的 Intent 永远不会完成', () => {
    const market = createMarket({ venue: 'binance', marketType: 'usdm', kinds: ['trade'],
    calendar: ALWAYS_OPEN_CALENDAR,
});
    const view = project({
      intent: intent({ kinds: ['trade', 'markPrice'] }),
      market,
      series: [
        series({ kind: 'trade', segments: [covered(T0, T0 + 10 * DAY)] }),
        series({ kind: 'markPrice', segments: [covered(T0, T0 + 10 * DAY)] }),
      ],
    });

    expect(view.state).toBe('blocked');
    expect(view.reason).toBe('unsupported');
    expect(view.seriesTotal).toBe(2);
    expect(view.seriesDone).toBe(1);
    expect(view.coveragePct).toBe(50);
  });

  it('市场能力不支持 tf → blocked(unsupported)', () => {
    const market = createMarket({ venue: 'binance', marketType: 'usdm', kinds: ['trade'], timeframes: ['1h'],
    calendar: ALWAYS_OPEN_CALENDAR,
});
    const view = project({ intent: intent({ tfs: ['1d'] }), market, series: [] });
    expect(view.state).toBe('blocked');
    expect(view.reason).toBe('unsupported');
  });

  it('indexing 压过 unsupported：unknown 段先报，索引补齐后才会暴露裁剪', () => {
    const market = createMarket({ venue: 'binance', marketType: 'usdm', kinds: ['trade'],
    calendar: ALWAYS_OPEN_CALENDAR,
});
    const view = project({
      intent: intent({ kinds: ['trade', 'markPrice'] }),
      market,
      series: [
        series({ kind: 'trade', segments: [covered(T0, T0 + 5 * DAY), unknown(T0 + 5 * DAY, T0 + 10 * DAY)] }),
        series({ kind: 'markPrice', segments: [covered(T0, T0 + 10 * DAY)] }),
      ],
    });

    expect(view.state).toBe('blocked');
    expect(view.reason).toBe('indexing');
  });

  it('venue-unavailable 压过 indexing：没有市场时连覆盖都不可信', () => {
    const view = projectIntent({
      intent: intent(),
      series: [series({ segments: [unknown(T0, T0 + 10 * DAY)] })],
      market: undefined,
      suppressions: NO_SUPPRESSIONS,
      now: NOW,
    });

    expect(view.state).toBe('blocked');
    expect(view.reason).toBe('venue-unavailable');
  });

  it('市场时钟算不出该 tf 的已收盘 bar（调度器会裁掉它）→ blocked(unsupported)', () => {
    const intraday = createMarket({
      venue: 'binance',
      marketType: 'spot',
      kinds: ['trade'],
      timeframes: ['6h', '1d'],
      calendar: {
        timezone: 'Asia/Shanghai',
        sessions: [{ open: '09:30', close: '15:00' }],
        holidays: [],
      },
    });
    const view = project({
      intent: intent({ marketType: 'spot', target: { kind: 'follow', from: T0 }, tfs: ['6h'] }),
      market: intraday,
      now: Date.UTC(2026, 0, 5, 8, 0),
    });

    expect(view.state).toBe('blocked');
    expect(view.reason).toBe('unsupported');
  });

  it('不可移植的 selector 标的（seriesIdOf 抛错）→ blocked(unsupported)，与调度器的裁剪同口径', () => {
    const view = project({
      intent: intent({ selector: { kind: 'list', symbols: ['BAD:SYMBOL'], frozen: true } }),
      series: [],
    });
    expect(view.state).toBe('blocked');
    expect(view.reason).toBe('unsupported');
    expect(view.seriesTotal).toBe(1);

    // 合法 + 非法混在一起：能下的那条照下，但整条 Intent 永远不会完成。
    const mixed = project({
      intent: intent({ selector: { kind: 'list', symbols: [SYMBOL, 'BAD:SYMBOL'], frozen: true } }),
      series: [series({ segments: [covered(T0, T0 + 10 * DAY)] })],
    });
    expect(mixed.state).toBe('blocked');
    expect(mixed.reason).toBe('unsupported');
    expect(mixed.seriesTotal).toBe(2);
    expect(mixed.seriesDone).toBe(1);
    expect(mixed.coveragePct).toBe(50);
  });
});

describe('projectIntent 失败与降级', () => {
  it('全部目标序列被 blockedBy 挡死 → failed，degraded 报全量', () => {
    const view = project({
      intent: intent({ selector: { kind: 'list', symbols: ['BTCUSDT', 'ETHUSDT'], frozen: true } }),
      series: [
        series({ symbol: 'BTCUSDT', blockedBy: ['in_1'], segments: [missing(T0, T0 + 10 * DAY)] }),
        series({ symbol: 'ETHUSDT', blockedBy: ['in_1'], segments: [missing(T0, T0 + 10 * DAY)] }),
      ],
    });

    expect(view.state).toBe('failed');
    expect(view.degraded).toBe(2);
    expect(view.seriesDone).toBe(0);
  });

  it('部分序列被挡死时仍是 running，但 degraded 不为 0（不隐藏）', () => {
    const view = project({
      intent: intent({ selector: { kind: 'list', symbols: ['BTCUSDT', 'ETHUSDT'], frozen: true } }),
      series: [
        series({ symbol: 'BTCUSDT', segments: [covered(T0, T0 + 10 * DAY)] }),
        series({ symbol: 'ETHUSDT', blockedBy: ['in_1'], segments: [missing(T0, T0 + 10 * DAY)] }),
      ],
    });

    expect(view.state).toBe('running');
    expect(view.degraded).toBe(1);
    expect(view.seriesDone).toBe(1);
    expect(view.coveragePct).toBe(50);
  });

  it('blockedBy 按 Intent 粒度生效：别的 Intent 的 fatal 不影响本 Intent', () => {
    const target = { from: T0, to: T0 + 10 * DAY };
    const segments = [covered(target.from, T0 + 5 * DAY), missing(T0 + 5 * DAY, target.to)];

    const other = project({ intent: intent(), series: [series({ blockedBy: ['in_other'], segments })] });
    expect(other.state).toBe('running');
    expect(other.degraded).toBe(0);

    const own = project({ intent: intent(), series: [series({ blockedBy: ['in_1'], segments })] });
    expect(own.state).toBe('failed');
    expect(own.degraded).toBe(1);
    expect(own.seriesDone).toBe(0);
    // 被挡死只关 done，不清零已知进度。
    expect(own.coveragePct).toBe(50);
  });

  it('degraded 恒在视图里（即使状态是 paused）', () => {
    const view = project({
      intent: intent(),
      series: [series({ blockedBy: ['in_1'], segments: [missing(T0, T0 + 10 * DAY)] })],
      suppressions: {
        version: 1,
        items: [{ scope: { kind: 'intent', intentId: 'in_1' }, pausedAt: T0 }],
      },
    });
    expect(view.state).toBe('paused');
    expect(view.degraded).toBe(1);
  });
});

describe('projectIntent 排队', () => {
  it('没有任何序列事实 → queued（不能凭「没有事实」宣布 done）', () => {
    const view = project({
      intent: intent({ selector: { kind: 'list', symbols: ['BTCUSDT', 'ETHUSDT'], frozen: true } }),
      series: [],
    });

    expect(view.state).toBe('queued');
    expect(view.seriesTotal).toBe(2);
    expect(view.seriesDone).toBe(0);
    expect(view.coveragePct).toBe(0);
  });

  it('序列行存在但没有任何数据事实（空目录）→ 仍然 queued', () => {
    const view = project({
      intent: intent(),
      series: [series({ facts: false, segments: [missing(T0, T0 + 10 * DAY)] })],
    });
    expect(view.state).toBe('queued');
  });
});

describe('projectIntent 输出形状', () => {
  it('只输出 wire 字段，不含 rate/ETA/backoff（这些归 /markets.health）', () => {
    const view = project({
      intent: intent(),
      series: [series({ segments: [missing(T0, T0 + 10 * DAY)] })],
    });

    expect(Object.keys(view).sort()).toEqual([
      'attemptsPerMinute', 'coveragePct', 'createdAt', 'degraded', 'id', 'kinds', 'marketType',
      'selector', 'seriesDone', 'seriesTotal', 'startedAt', 'state', 'target', 'tfs', 'venue',
    ]);
    // host 速率字段总是存在；默认 0。
    expect(view.attemptsPerMinute).toBe(0);
    // 没有 settlement / attempt 时不能凭空出现完成时间与原因。
    expect('finishedAt' in view).toBe(false);
    expect('detail' in view).toBe(false);
    expect('lastAttempt' in view).toBe(false);
    for (const forbidden of ['rate', 'eta', 'backoff', 'ratePerMinute', 'barsPerMinute']) {
      expect(Object.keys(view)).not.toContain(forbidden);
    }
  });

  it('resolvedTo 只在有 completion 时出现；reason 只在 blocked 时出现', () => {
    const running = project({
      intent: intent(),
      series: [series({ segments: [missing(T0, T0 + 10 * DAY)] })],
    });
    expect('resolvedTo' in running).toBe(false);
    expect('reason' in running).toBe(false);

    const blocked = project({
      intent: intent(),
      series: [series({ segments: [unknown(T0, T0 + 10 * DAY)] })],
    });
    expect(Object.keys(blocked)).toContain('reason');
    expect('resolvedTo' in blocked).toBe(false);
  });

  it('不修改入参（深冻结后调用）', () => {
    const spec = deepFreeze(intent({
      selector: { kind: 'list', symbols: ['BTCUSDT', 'ETHUSDT'], frozen: true },
      tfs: ['1h', '1d'],
    }));
    const rows = deepFreeze([
      series({
        symbol: 'BTCUSDT',
        tf: '1h',
        segments: [covered(T0, T0 + 10 * DAY)],
        wantedBy: [{ intentId: 'in_1', from: T0, to: T0 + 10 * DAY, target: 'range' }],
      }),
      series({ symbol: 'ETHUSDT', tf: '1d', blockedBy: ['in_1'], segments: [missing(T0, T0 + 10 * DAY)] }),
    ]);
    const suppressions = deepFreeze<SuppressionsFile>({ version: 1, items: [] });
    const completion = deepFreeze({ resolvedTo: T0 + 10 * DAY, at: NOW });

    const before = JSON.stringify({ spec, rows, suppressions, completion });
    const view = project({ intent: spec, series: rows, suppressions, completion });
    const after = JSON.stringify({ spec, rows, suppressions, completion });

    expect(after).toBe(before);
    expect(view.seriesTotal).toBe(4);
  });

  it('now 不是有限数时响亮失败，不把调用方的 bug 折成 unsupported', () => {
    expect(() => projectIntent({
      intent: intent({ target: { kind: 'follow', from: T0 } }),
      series: [],
      market: MARKET,
      suppressions: NO_SUPPRESSIONS,
      now: Number.NaN,
    })).toThrow(TypeError);
  });
});

describe('projectIntent 生命周期字段', () => {
  it('startedAt = createdAt；finishedAt 只来自 settlement', () => {
    const running = project({ intent: intent({ createdAt: T0 + 7 }) });
    expect(running.startedAt).toBe(T0 + 7);
    expect('finishedAt' in running).toBe(false);

    const settled = project({ settlement: { status: 'done', finishedAt: NOW } });
    expect(settled.startedAt).toBe(T0 + 5);
    expect(settled.finishedAt).toBe(NOW);
  });

  it('detail 优先 settlement.detail，其次最近 attempt 的 message；lastAttempt 原样透传', () => {
    const attempt = {
      at: NOW - 10,
      outcome: 'error' as const,
      code: 'http-429',
      message: '请求过于频繁',
    };
    expect(project({ lastAttempt: attempt }).detail).toBe('请求过于频繁');

    // 已结算但没写 detail：旧 attempt 不是完成原因，不能再回退。
    const settled = project({ lastAttempt: attempt, settlement: { status: 'done', finishedAt: NOW } });
    expect(settled.detail).toBeUndefined();

    const both = project({
      lastAttempt: attempt,
      settlement: { status: 'done', finishedAt: NOW, detail: '全部完成' },
    });
    expect(both.detail).toBe('全部完成');
    expect(both.lastAttempt).toEqual(attempt);
  });

  it('settlement 不带 detail 且没有 attempt 时不编原因', () => {
    const view = project({ settlement: { status: 'done', finishedAt: NOW } });
    expect('detail' in view).toBe(false);
  });
});

describe('projectTasks 聚合', () => {
  it('一条 Intent 多个标的 → 一标的一张卡，字段取自 Intent', () => {
    const tasks = projectTasks({
      intents: [intentView({
        id: 'in_1',
        selector: { kind: 'list', symbols: ['BTCUSDT', 'ETHUSDT'], frozen: true },
        kinds: ['trade', 'markPrice'],
        tfs: ['1h', '1d'],
        target: { kind: 'range', from: T0, to: T0 + 10 * DAY },
      })],
      series: [],
    });

    expect(tasks.map((task) => task.taskId)).toEqual([
      'task:binance:usdm:BTCUSDT',
      'task:binance:usdm:ETHUSDT',
    ]);
    const btc = tasks[0]!;
    expect(btc.venue).toBe('binance');
    expect(btc.marketType).toBe('usdm');
    expect(btc.symbol).toBe('BTCUSDT');
    expect(btc.intentIds).toEqual(['in_1']);
    expect(btc.kinds).toEqual(['trade', 'markPrice']);
    expect(btc.tfs).toEqual(['1h', '1d']);
    expect(btc.from).toBe(T0);
    expect(btc.to).toBe(T0 + 10 * DAY);
    expect(btc.seriesTotal).toBe(4);
    expect(btc.seriesDone).toBe(0);
    expect(btc.coveragePct).toBe(0);
    expect(btc.state).toBe('running');
  });

  it('多个 Intent 同一个标的 → 一张卡，intentIds 按 createdAt 排序，kinds/tfs 取并集', () => {
    const older = intentView({
      id: 'in_old',
      createdAt: T0,
      kinds: ['trade'],
      tfs: ['1d'],
      target: { kind: 'range', from: T0, to: T0 + 5 * DAY },
      state: 'done',
      seriesTotal: 1,
      seriesDone: 1,
      coveragePct: 100,
    });
    const newer = intentView({
      id: 'in_new',
      createdAt: T0 + 1000,
      kinds: ['trade', 'markPrice'],
      tfs: ['1h'],
      target: { kind: 'range', from: T0, to: T0 + 10 * DAY },
      state: 'running',
      seriesTotal: 2,
      seriesDone: 0,
      coveragePct: 0,
    });
    const tasks = projectTasks({
      // 故意倒序传入：输出顺序与 intentIds 排序都不能依赖入参顺序。
      intents: [newer, older],
      series: [
        series({ tf: '1d', lastTs: T0 + 5 * DAY, segments: [covered(T0, T0 + 5 * DAY)] }),
        series({ tf: '1h', lastTs: T0 + 10 * DAY, segments: [missing(T0, T0 + 10 * DAY)] }),
      ],
    });

    expect(tasks).toHaveLength(1);
    const task = tasks[0]!;
    expect(task.intentIds).toEqual(['in_old', 'in_new']);
    expect(task.kinds).toEqual(['trade', 'markPrice']);
    expect(task.tfs).toEqual(['1h', '1d']);
    expect(task.seriesTotal).toBe(3);
    // 1d 已 covered；1h 与 markPrice 没有完成事实。
    expect(task.seriesDone).toBe(1);
    expect(task.coveragePct).toBe(33);
    expect(task.state).toBe('running');
    expect(task.from).toBe(T0);
    expect(task.to).toBe(T0 + 10 * DAY);
  });

  it('状态优先级 paused > blocked > failed > running > queued > live > done', () => {
    const states = ['paused', 'blocked', 'failed', 'running', 'queued', 'live', 'done'] as const;
    const all = states.map((state, index) => intentView({
      id: `in_${state}`,
      createdAt: T0 + index,
      state,
      ...(state === 'blocked' ? { reason: 'indexing' as const } : {}),
      selector: { kind: 'list', symbols: [SYMBOL], frozen: true },
    }));

    for (let cut = 0; cut < states.length; cut += 1) {
      const tasks = projectTasks({ intents: all.slice(cut), series: [] });
      expect(tasks).toHaveLength(1);
      expect(tasks[0]!.state).toBe(states[cut]);
      expect(tasks[0]!.reason).toBe(states[cut] === 'blocked' ? 'indexing' : undefined);
    }
  });

  it('blocked 的原因按 venue-unavailable > indexing > unsupported 取最高优先级', () => {
    const reasonOf = (reasons: readonly ('venue-unavailable' | 'indexing' | 'unsupported')[]): string | undefined => {
      const tasks = projectTasks({
        intents: reasons.map((reason, index) => intentView({
          id: `in_${index}`,
          state: 'blocked',
          reason,
          selector: { kind: 'list', symbols: [SYMBOL], frozen: true },
        })),
        series: [],
      });
      return tasks[0]!.reason;
    };

    expect(reasonOf(['unsupported', 'indexing'])).toBe('indexing');
    expect(reasonOf(['indexing', 'venue-unavailable'])).toBe('venue-unavailable');
    expect(reasonOf(['unsupported'])).toBe('unsupported');
  });

  it('follow 的 selector 快照为空时靠 series 的 wantedBy 找到 Intent', () => {
    const follow = intentView({
      id: 'in_follow',
      target: { kind: 'follow', from: T0 },
      selector: { kind: 'all', symbols: [], frozen: false },
      state: 'live',
    });
    const tasks = projectTasks({
      intents: [follow],
      series: [series({
        symbol: 'ETHUSDT',
        lastTs: T0 + 3 * DAY,
        segments: [covered(T0, T0 + 3 * DAY)],
        wantedBy: [{ intentId: 'in_follow', from: T0, to: null, target: 'follow' }],
      })],
    });

    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.symbol).toBe('ETHUSDT');
    expect(tasks[0]!.intentIds).toEqual(['in_follow']);
    expect(tasks[0]!.state).toBe('live');
    // follow 没有有限终点：用该组已知的数据末端兜底。
    expect(tasks[0]!.to).toBe(T0 + 3 * DAY);
  });

  it('resolvedTo 参与任务的已知终点（latest 完成之后不再往后追）', () => {
    const latest = intentView({
      id: 'in_latest',
      target: { kind: 'latest', from: T0 },
      resolvedTo: T0 + 4 * DAY,
      state: 'done',
    });
    const tasks = projectTasks({ intents: [latest], series: [] });
    expect(tasks[0]!.to).toBe(T0 + 4 * DAY);
  });

  it('同一标的上没被请求过的序列（别的 tf）不把这张卡的时间范围撑大', () => {
    const task = projectTasks({
      intents: [intentView({
        id: 'in_1',
        tfs: ['1d'],
        target: { kind: 'range', from: T0, to: T0 + 5 * DAY },
      })],
      series: [
        series({ tf: '1d', lastTs: T0 + 5 * DAY, segments: [covered(T0, T0 + 5 * DAY)] }),
        // 1h 那条数据下到了很远，但它不属于这张卡请求的序列。
        series({ tf: '1h', lastTs: T0 + 200 * DAY, segments: [covered(T0, T0 + 200 * DAY)] }),
      ],
    })[0]!;

    expect(task.seriesTotal).toBe(1);
    expect(task.to).toBe(T0 + 5 * DAY);
  });

  it('任务只在成员 Intent 命中 blockedBy 时才不把序列算完成（进度不清零）', () => {
    const coveredRow = (blockedBy: readonly string[]): SeriesView => series({
      blockedBy,
      segments: [covered(T0, T0 + 10 * DAY)],
    });

    const other = projectTasks({
      intents: [intentView({ id: 'in_1' })],
      series: [coveredRow(['in_other'])],
    })[0]!;
    expect(other.seriesDone).toBe(1);
    expect(other.coveragePct).toBe(100);

    const own = projectTasks({
      intents: [intentView({ id: 'in_1', state: 'failed' })],
      series: [coveredRow(['in_1'])],
    })[0]!;
    expect(own.seriesDone).toBe(0);
    expect(own.coveragePct).toBe(100);
  });

  it('任务与 Intent 的百分比一致：blocked 只关 done，不清零进度', () => {
    const target: Target = { kind: 'range', from: T0, to: T0 + 10 * DAY };
    const segments = [covered(target.from, T0 + 5 * DAY), missing(T0 + 5 * DAY, target.to)];
    const row = series({ blockedBy: ['in_1'], segments });
    const view = project({ intent: intent({ target }), series: [row] });
    const task = projectTasks({ intents: [view], series: [row] })[0]!;

    expect(view.state).toBe('failed');
    expect(view.coveragePct).toBe(50);
    expect(view.seriesDone).toBe(0);
    expect(task.coveragePct).toBe(view.coveragePct);
    expect(task.seriesDone).toBe(view.seriesDone);
    expect(task.state).toBe('failed');
  });

  it('没有 Intent 认领的 series 不产生任务卡', () => {
    const tasks = projectTasks({
      intents: [],
      series: [series({ wantedBy: [{ intentId: 'in_missing', from: T0, to: null, target: 'latest' }] })],
    });
    expect(tasks).toEqual([]);
  });

  it('输出顺序稳定：按 venue/marketType/symbol 排序，与入参顺序无关', () => {
    const first = projectTasks({
      intents: [
        intentView({ id: 'in_eth', selector: { kind: 'list', symbols: ['ETHUSDT'], frozen: true } }),
        intentView({ id: 'in_btc', selector: { kind: 'list', symbols: [SYMBOL], frozen: true } }),
      ],
      series: [],
    });
    const second = projectTasks({
      intents: [
        intentView({ id: 'in_btc', selector: { kind: 'list', symbols: [SYMBOL], frozen: true } }),
        intentView({ id: 'in_eth', selector: { kind: 'list', symbols: ['ETHUSDT'], frozen: true } }),
      ],
      series: [],
    });

    expect(first.map((task) => task.symbol)).toEqual(['BTCUSDT', 'ETHUSDT']);
    expect(second.map((task) => task.symbol)).toEqual(['BTCUSDT', 'ETHUSDT']);
  });

  it('wire 形状：只含文档字段（blocked 时多一个 reason）', () => {
    const running = projectTasks({
      intents: [intentView({ id: 'in_1' })],
      series: [],
    })[0]!;
    expect(Object.keys(running).sort()).toEqual([
      'coveragePct', 'from', 'intentIds', 'kinds', 'marketType', 'seriesDone', 'seriesTotal',
      'startedAt', 'state', 'symbol', 'taskId', 'tfs', 'to', 'venue',
    ]);
    // 没有已完成成员时任务卡不报完成时间与原因（不从覆盖推算）。
    expect('finishedAt' in running).toBe(false);
    expect('detail' in running).toBe(false);
    expect('lastAttempt' in running).toBe(false);

    const blocked = projectTasks({
      intents: [intentView({ id: 'in_1', state: 'blocked', reason: 'venue-unavailable' })],
      series: [],
    })[0]!;
    expect(blocked.reason).toBe('venue-unavailable');
  });

  it('finishedAt 只在每个成员都 done 且都有完成时间时取最大值', () => {
    const mixed = projectTasks({
      intents: [
        intentView({ id: 'in_1', state: 'done', startedAt: 10, finishedAt: 200 }),
        intentView({ id: 'in_2', startedAt: 20 }),
      ],
      series: [],
    })[0]!;
    expect(mixed.finishedAt).toBeUndefined();
    expect(mixed.startedAt).toBe(10);

    const allDone = projectTasks({
      intents: [
        intentView({ id: 'in_1', state: 'done', startedAt: 30, finishedAt: 200 }),
        intentView({ id: 'in_2', state: 'done', startedAt: 20, finishedAt: 400 }),
      ],
      series: [],
    })[0]!;
    expect(allDone.startedAt).toBe(20);
    expect(allDone.finishedAt).toBe(400);

    // 全 done 但少一条完成时间：仍然不报完成时间。
    const missing = projectTasks({
      intents: [
        intentView({ id: 'in_1', state: 'done', finishedAt: 200 }),
        intentView({ id: 'in_2', state: 'done' }),
      ],
      series: [],
    })[0]!;
    expect(missing.finishedAt).toBeUndefined();
  });

  it('lastAttempt 取最晚一条；detail 取第一条已结算成员的，否则退回最晚 attempt 的 message', () => {
    const unsolicited = projectTasks({
      intents: [
        intentView({ id: 'in_1', lastAttempt: { at: 100, outcome: 'empty' } }),
        intentView({ id: 'in_2', lastAttempt: { at: 300, outcome: 'error', message: '请求过于频繁' } }),
      ],
      series: [],
    })[0]!;
    expect(unsolicited.lastAttempt).toMatchObject({ at: 300, outcome: 'error' });
    expect(unsolicited.detail).toBe('请求过于频繁');

    const settled = projectTasks({
      intents: [
        intentView({ id: 'in_1', state: 'done', finishedAt: 200, detail: '全部完成' }),
        intentView({ id: 'in_2', state: 'done', finishedAt: 400, detail: '后完成的那条' }),
      ],
      series: [],
    })[0]!;
    expect(settled.detail).toBe('全部完成');

    const doneWithoutDetail = projectTasks({
      intents: [
        intentView({
          id: 'in_1', state: 'done', finishedAt: 200,
          lastAttempt: { at: 100, outcome: 'error', message: '旧的 429' },
        }),
      ],
      series: [],
    })[0]!;
    expect(doneWithoutDetail.detail).toBeUndefined();
  });

  it('不修改入参（深冻结后调用）', () => {
    const intents = deepFreeze([
      intentView({
        id: 'in_1',
        selector: { kind: 'list', symbols: ['BTCUSDT', 'ETHUSDT'], frozen: true },
        kinds: ['trade'],
        tfs: ['1d'],
      }),
      intentView({ id: 'in_2', createdAt: T0 + 1, state: 'paused' }),
    ]);
    const rows = deepFreeze([
      series({
        segments: [covered(T0, T0 + 10 * DAY)],
        wantedBy: [{ intentId: 'in_1', from: T0, to: T0 + 10 * DAY, target: 'range' }],
      }),
    ]);

    const before = JSON.stringify({ intents, rows });
    const tasks = projectTasks({ intents, series: rows });
    expect(JSON.stringify({ intents, rows })).toBe(before);
    expect(tasks).toHaveLength(2);
    expect(tasks[0]!.intentIds).toEqual(['in_1', 'in_2']);
  });
});
