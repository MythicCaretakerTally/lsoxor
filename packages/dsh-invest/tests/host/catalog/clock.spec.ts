import { describe, expect, it } from 'vitest';
import {
  nextRefreshAt,
  periodOfTimeframes,
  refreshMultiplier,
  spreadOffset,
} from '../../../src/host/catalog/clock.ts';
import type { CatalogCadence } from '../../../src/shared/invest/catalog.ts';

const SHANGHAI = {
  kind: 'daily' as const,
  close: '15:00',
  delayMs: 15 * 60_000,
  timezone: 'Asia/Shanghai',
};

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Dec 1 2026 15:16 Asia/Shanghai：刚过当天收盘 + 15 分钟。 */
const AFTER_CLOSE = Date.UTC(2026, 11, 1, 7, 16);

describe('periodOfTimeframes', () => {
  it('按最细档位落到日 / 周 / 月', () => {
    expect(periodOfTimeframes(undefined)).toBe('day');
    expect(periodOfTimeframes(['1m', '1d'])).toBe('day');
    expect(periodOfTimeframes(['1d', '1w'])).toBe('day');
    expect(periodOfTimeframes(['1w', '1M'])).toBe('week');
    expect(periodOfTimeframes(['1M'])).toBe('month');
  });
});

describe('spreadOffset', () => {
  it('同一个 slot 稳定，落在窗口内', () => {
    const window = 60 * MINUTE;
    const first = spreadOffset('sse:etf', window);
    expect(spreadOffset('sse:etf', window)).toBe(first);
    expect(first).toBeGreaterThanOrEqual(0);
    expect(first).toBeLessThan(window);
  });
});

describe('refreshMultiplier', () => {
  it('连续未变越多，周期越长', () => {
    expect(refreshMultiplier(0)).toBe(1);
    expect(refreshMultiplier(3)).toBe(2);
    expect(refreshMultiplier(7)).toBe(7);
    expect(refreshMultiplier(14)).toBe(30);
  });
});

describe('nextRefreshAt', () => {
  it('日更：下一个交易日收盘 + delay + 错峰', () => {
    const cadence: CatalogCadence = { ...SHANGHAI, period: 'day' };
    const at = nextRefreshAt({ slotId: 'sse:etf', cadence, from: AFTER_CLOSE });
    const offset = spreadOffset('sse:etf', 60 * MINUTE);
    expect(at).toBe(Date.UTC(2026, 11, 2, 7, 15) + offset);
  });

  it('周更：本周最后一个交易日', () => {
    // Dec 2 2026 20:00 Asia/Shanghai，周内；本周最后一个交易日是周五 Dec 4。
    const from = Date.UTC(2026, 11, 2, 12, 0);
    const cadence: CatalogCadence = { ...SHANGHAI, period: 'week' };
    const at = nextRefreshAt({ slotId: 'sse:etf', cadence, from });
    const offset = spreadOffset('sse:etf', 2 * HOUR);
    expect(at).toBe(Date.UTC(2026, 11, 4, 7, 15) + offset);
  });

  it('周更：周五休市就落到周四', () => {
    const from = Date.UTC(2026, 11, 2, 12, 0);
    const cadence: CatalogCadence = { ...SHANGHAI, period: 'week', holidays: ['2026-12-04'] };
    const at = nextRefreshAt({ slotId: 'sse:etf', cadence, from });
    const offset = spreadOffset('sse:etf', 2 * HOUR);
    expect(at).toBe(Date.UTC(2026, 11, 3, 7, 15) + offset);
  });

  it('月更：本月最后一个交易日', () => {
    const from = Date.UTC(2026, 11, 2, 12, 0);
    const cadence: CatalogCadence = { ...SHANGHAI, period: 'month' };
    const at = nextRefreshAt({ slotId: 'sse:etf', cadence, from });
    const offset = spreadOffset('sse:etf', 6 * HOUR);
    expect(at).toBe(Date.UTC(2026, 11, 31, 7, 15) + offset);
  });

  it('连续未变 3 次后跳过下一个交易日', () => {
    const cadence: CatalogCadence = { ...SHANGHAI, period: 'day' };
    const offset = spreadOffset('sse:etf', 60 * MINUTE);
    const once = nextRefreshAt({ slotId: 'sse:etf', cadence, from: AFTER_CLOSE, unchangedStreak: 0 });
    const twice = nextRefreshAt({ slotId: 'sse:etf', cadence, from: AFTER_CLOSE, unchangedStreak: 3 });
    expect(once).toBe(Date.UTC(2026, 11, 2, 7, 15) + offset);
    expect(twice).toBe(Date.UTC(2026, 11, 3, 7, 15) + offset);
  });

  it('绝对上限截断：24h 间隔的 slot 最多放宽到 7 天', () => {
    const cadence: CatalogCadence = { kind: 'interval', softTtlMs: DAY };
    const at = nextRefreshAt({
      slotId: 'binance:spot',
      cadence,
      from: AFTER_CLOSE,
      unchangedStreak: 14,
      maxRefreshGapMs: 7 * DAY,
    });
    expect((at ?? 0) - AFTER_CLOSE).toBeLessThanOrEqual(7 * DAY + HOUR);
    expect((at ?? 0) - AFTER_CLOSE).toBeGreaterThan(6 * DAY);
  });

  it('预测市场：24h 上限', () => {
    const cadence: CatalogCadence = { kind: 'interval', softTtlMs: 6 * HOUR };
    const at = nextRefreshAt({
      slotId: 'polymarket:prediction',
      cadence,
      from: AFTER_CLOSE,
      unchangedStreak: 14,
      maxRefreshGapMs: DAY,
    });
    expect((at ?? 0) - AFTER_CLOSE).toBeLessThanOrEqual(DAY + HOUR);
    expect((at ?? 0) - AFTER_CLOSE).toBeGreaterThan(12 * HOUR);
  });

  it('static / demand 没有下一次', () => {
    expect(nextRefreshAt({ slotId: 'x:y', cadence: { kind: 'static' }, from: 0 })).toBeUndefined();
    expect(nextRefreshAt({ slotId: 'x:y', cadence: { kind: 'demand' }, from: 0 })).toBeUndefined();
  });
});
