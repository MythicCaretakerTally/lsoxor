import { describe, expect, it } from 'vitest';
import { barOpenAtOrBefore, createMarket, lastClosedBar, marketOfDriver, openRanges, type Market } from '../../../src/host/lake/market.ts';
import { DEFAULT_LAKE_TIMEFRAMES } from '../../../src/host/lake/types.ts';
import type { MarketDriver } from '../../../src/host/lake/venues/types.ts';
import { ALWAYS_OPEN_CALENDAR } from '../../../src/shared/lake/driver.ts';

/** 北京时间 → epoch 毫秒。期望值一律按「当地钟面」写，避免手算 UTC 偏移漂移。 */
function beijing(date: string, time: string): number {
  return Date.parse(`${date}T${time}:00+08:00`);
}

/** A 股日历：午休把一天切成两段。2026-10-01 是周四。 */
function aShareCalendar(holidays: readonly string[] = []) {
  return {
    timezone: 'Asia/Shanghai',
    sessions: [
      { open: '09:30', close: '11:30' },
      { open: '13:00', close: '15:00' },
    ],
    holidays,
  };
}

function aShare(holidays: readonly string[] = []): Market {
  return createMarket({
    venue: 'sse',
    marketType: 'etf',
    kinds: ['trade'],
    calendar: aShareCalendar(holidays),
  });
}

describe('createMarket', () => {
  it('缺省补 label / timeframes；日历缺失直接报错', () => {
    // @ts-expect-error 日历缺失是运行期错误；这里故意绕过类型
    expect(() => createMarket({ venue: 'binance', marketType: 'usdm', kinds: ['trade'] }))
      .toThrow(/交易日历/);
    const market = createMarket({ venue: 'binance', marketType: 'usdm', kinds: ['trade'], calendar: ALWAYS_OPEN_CALENDAR });
    expect(market.label).toBe('binance · usdm');
    expect(market.timeframes).toEqual(DEFAULT_LAKE_TIMEFRAMES);
    expect(market.calendar).toEqual({
      timezone: 'UTC',
      sessions: [{ open: '00:00', close: '24:00' }],
      holidays: [],
    });
    expect(market.volumeOf).toBeUndefined();
  });

  it('显式 label / timeframes / calendar / volumeOf 原样保留', async () => {
    const market = createMarket({
      venue: 'sse',
      marketType: 'etf',
      kinds: ['trade'],
      label: '上交所 ETF',
      timeframes: ['1d'],
      calendar: aShareCalendar(['2026-10-01']),
      volumeOf: async (symbol) => (symbol === '510300' ? 42 : undefined),
    });
    expect(market.label).toBe('上交所 ETF');
    expect(market.timeframes).toEqual(['1d']);
    expect(market.calendar).toEqual(aShareCalendar(['2026-10-01']));
    expect(await market.volumeOf?.('510300')).toBe(42);
    expect(await market.volumeOf?.('999999')).toBeUndefined();
  });

  it('坏 session 与坏时区在归一化时就报错', () => {
    const base = { venue: 'sse', marketType: 'etf', kinds: ['trade'] as const };
    expect(() => createMarket({ ...base, calendar: { ...aShareCalendar(), sessions: [{ open: '9:30', close: '11:30' }] } }))
      .toThrow(/session/);
    expect(() => createMarket({ ...base, calendar: { ...aShareCalendar(), sessions: [{ open: '15:00', close: '09:30' }] } }))
      .toThrow(/session/);
    expect(() => createMarket({ ...base, calendar: { ...aShareCalendar(), timezone: 'Mars/Olympus' } }))
      .toThrow(/时区/);
  });
});

describe('marketOfDriver', () => {
  const driver: MarketDriver = {
    id: 'binance',
    marketTypes: ['usdm'],
    kinds: ['trade', 'markPrice'],
    limits: { weightPerMinute: 1200, cost: () => 1 },
    listInstruments: async () => [],
    fetchBars: async () => ({ records: [] }),
    classifyError: () => ({ kind: 'transient' }),
    label: '币安 U 本位',
    timeframes: ['5m', '1d'],
    calendar: aShareCalendar(),
  };

  it('用 driver 的 label/timeframes/calendar 归一化', () => {
    expect(marketOfDriver(driver, 'usdm')).toEqual({
      venue: 'binance',
      marketType: 'usdm',
      kinds: ['trade', 'markPrice'],
      label: '币安 U 本位',
      timeframes: ['5m', '1d'],
      calendar: aShareCalendar(),
    });
  });

  it('driver 的 limits.maxWindowMs 传进市场；没声明时不补字段', () => {
    const wide: MarketDriver = { ...driver, limits: { ...driver.limits, maxWindowMs: 30 * 86_400_000 } };
    expect(marketOfDriver(wide, 'usdm').maxWindowMs).toBe(30 * 86_400_000);
    expect(marketOfDriver(driver, 'usdm').maxWindowMs).toBeUndefined();
  });

  it('driver 没给 label/timeframes 时补缺省，日历沿用驱动的', () => {
    const bare: MarketDriver = { ...driver, label: undefined, timeframes: undefined };
    const market = marketOfDriver(bare, 'usdm');
    expect(market.label).toBe('binance · usdm');
    expect(market.timeframes).toEqual(DEFAULT_LAKE_TIMEFRAMES);
    expect(market.calendar).toEqual(aShareCalendar());
  });
});

describe('lastClosedBar', () => {
  it('24x7 的 lastClosedBar 是 UTC floor 减一根', () => {
    const market = createMarket({ venue: 'binance', marketType: 'usdm', kinds: ['trade'], calendar: ALWAYS_OPEN_CALENDAR });
    expect(lastClosedBar(market, '5m', Date.UTC(2026, 9, 1, 0, 7))).toBe(Date.UTC(2026, 9, 1, 0, 0));
  });

  it('24x7 落在整根边界上时那一根已经收盘', () => {
    const market = createMarket({ venue: 'binance', marketType: 'usdm', kinds: ['trade'], calendar: ALWAYS_OPEN_CALENDAR });
    expect(lastClosedBar(market, '5m', Date.UTC(2026, 9, 1, 0, 10))).toBe(Date.UTC(2026, 9, 1, 0, 5));
    expect(lastClosedBar(market, '1d', Date.UTC(2026, 9, 1, 0, 7))).toBe(Date.UTC(2026, 8, 30, 0, 0));
  });

  it('A 股 15:00 收盘后最后一根是 14:55', () => {
    const market = createMarket({
      venue: 'sse',
      marketType: 'etf',
      kinds: ['trade'],
      calendar: {
        timezone: 'Asia/Shanghai',
        sessions: [{ open: '09:30', close: '11:30' }, { open: '13:00', close: '15:00' }],
        holidays: [],
      },
    });
    expect(lastClosedBar(market, '5m', Date.UTC(2026, 9, 1, 7, 30))).toBe(Date.UTC(2026, 9, 1, 6, 55));
  });

  it('午休里最后一根是 11:25，而不是午休前那一根以外的任何时间', () => {
    expect(lastClosedBar(aShare(), '5m', beijing('2026-10-01', '11:35'))).toBe(beijing('2026-10-01', '11:25'));
  });

  it('开盘前回落到上一交易日的 14:55', () => {
    expect(lastClosedBar(aShare(), '5m', beijing('2026-10-01', '09:29'))).toBe(beijing('2026-09-30', '14:55'));
  });

  it('假期里回落到假期前最后一个交易日的 14:55', () => {
    // 2026-10-01/02 是国庆假期（周四/周五），9-30 是周三。
    const market = aShare(['2026-10-01', '2026-10-02']);
    expect(lastClosedBar(market, '5m', beijing('2026-10-02', '15:30'))).toBe(beijing('2026-09-30', '14:55'));
  });

  it('1h 的网格锚在开盘（09:30/10:30），不是当地整点', () => {
    // 按零点取整会得到 10:00–11:00 / 11:00–12:00 这种不存在的 bar。
    expect(lastClosedBar(aShare(), '1h', beijing('2026-10-01', '10:45'))).toBe(beijing('2026-10-01', '09:30'));
    expect(lastClosedBar(aShare(), '1h', beijing('2026-10-01', '13:59'))).toBe(beijing('2026-10-01', '10:30'));
  });

  it('日历按 IANA 时区换算，夏令时两侧都对', () => {
    const market = createMarket({
      venue: 'fmp',
      marketType: 'stock',
      kinds: ['trade'],
      calendar: {
        timezone: 'America/New_York',
        sessions: [{ open: '09:30', close: '16:00' }],
        holidays: [],
      },
    });
    expect(lastClosedBar(market, '5m', Date.parse('2026-07-15T15:30:00-04:00')))
      .toBe(Date.parse('2026-07-15T15:25:00-04:00'));
    expect(lastClosedBar(market, '5m', Date.parse('2026-11-02T15:30:00-05:00')))
      .toBe(Date.parse('2026-11-02T15:25:00-05:00'));
  });

  it('日线按交易日整根算，标在该日 00:00 UTC', () => {
    // 现有 provider（腾讯/东财/上交所/FMP）的日线 eventTime 都是交易日 00:00 UTC。
    expect(lastClosedBar(aShare(), '1d', beijing('2026-10-01', '15:30'))).toBe(Date.UTC(2026, 9, 1));
    expect(lastClosedBar(aShare(), '1d', beijing('2026-10-01', '13:00'))).toBe(Date.UTC(2026, 8, 30));
  });

  it('比整个 session 还长的周期没有对应的 bar', () => {
    expect(() => lastClosedBar(aShare(), '4h', beijing('2026-10-01', '15:30'))).toThrow(/4h/);
  });
});

describe('barOpenAtOrBefore', () => {
  const x24 = createMarket({ venue: 'binance', marketType: 'usdm', kinds: ['trade'], calendar: ALWAYS_OPEN_CALENDAR });

  it('24x7 按 epoch 向下取整，落在这一刻所在的那根', () => {
    expect(barOpenAtOrBefore(x24, '5m', Date.UTC(2026, 9, 1, 0, 7))).toBe(Date.UTC(2026, 9, 1, 0, 5));
    expect(barOpenAtOrBefore(x24, '1h', Date.UTC(2026, 9, 1, 0, 7))).toBe(Date.UTC(2026, 9, 1, 0, 0));
    expect(barOpenAtOrBefore(x24, '1d', Date.UTC(2026, 9, 1, 0, 7))).toBe(Date.UTC(2026, 9, 1, 0, 0));
  });

  it('A 股 1h 锚在开盘：10:00 属于 09:30 那根，收盘后是 14:00', () => {
    expect(barOpenAtOrBefore(aShare(), '1h', beijing('2026-10-01', '10:00'))).toBe(beijing('2026-10-01', '09:30'));
    expect(barOpenAtOrBefore(aShare(), '1h', beijing('2026-10-01', '15:30'))).toBe(beijing('2026-10-01', '14:00'));
    expect(barOpenAtOrBefore(aShare(), '1h', beijing('2026-10-01', '12:00'))).toBe(beijing('2026-10-01', '10:30'));
  });

  it('午休/开盘前回落到上一根真实存在的 bar', () => {
    expect(barOpenAtOrBefore(aShare(), '5m', beijing('2026-10-01', '12:00'))).toBe(beijing('2026-10-01', '11:25'));
    expect(barOpenAtOrBefore(aShare(), '5m', beijing('2026-10-01', '09:29'))).toBe(beijing('2026-09-30', '14:55'));
  });

  it('取到的是整根网格点，不是入参原样', () => {
    const at = beijing('2026-10-01', '10:07') + 337;
    expect(barOpenAtOrBefore(aShare(), '5m', at)).toBe(beijing('2026-10-01', '10:05'));
  });
});

describe('openRanges', () => {
  it('firstDay 之前不判开市', () => {
    const market = createMarket({
      venue: 'sse',
      marketType: 'etf',
      kinds: ['trade'],
      calendar: {
        timezone: 'UTC',
        sessions: [{ open: '00:00', close: '24:00' }],
        holidays: [],
        firstDay: '2026-01-02',
      },
    });
    expect(openRanges(market, {
      from: Date.UTC(2026, 0, 1),
      to: Date.UTC(2026, 0, 3),
    })).toEqual([{ from: Date.UTC(2026, 0, 2), to: Date.UTC(2026, 0, 3) }]);
  });

  it('24x7 直接返回输入区间', () => {
    const market = createMarket({ venue: 'binance', marketType: 'usdm', kinds: ['trade'], calendar: ALWAYS_OPEN_CALENDAR });
    expect(openRanges(market, { from: 1000, to: 2000 })).toEqual([{ from: 1000, to: 2000 }]);
    expect(openRanges(market, { from: 1000, to: 1000 })).toEqual([]);
  });

  it('A 股按当地日展开 session 并裁到输入区间', () => {
    const market = aShare();
    expect(openRanges(market, {
      from: beijing('2026-10-01', '10:00'),
      to: beijing('2026-10-01', '14:00'),
    })).toEqual([
      // 收盘是开区间右端：可交易到 11:29:59.999，收盘那一毫秒不归 session。
      { from: beijing('2026-10-01', '10:00'), to: beijing('2026-10-01', '11:30') - 1 },
      { from: beijing('2026-10-01', '13:00'), to: beijing('2026-10-01', '14:00') },
    ]);
  });

  it('跳过 holidays 里的整天（含周末），多天区间逐日展开', () => {
    // 2026-10-10/11 是周六/周日；交易日历把它们列进 holidays。
    const market = aShare(['2026-10-10', '2026-10-11']);
    expect(openRanges(market, {
      from: beijing('2026-10-09', '00:00'),
      to: beijing('2026-10-12', '00:00'),
    })).toEqual([
      { from: beijing('2026-10-09', '09:30'), to: beijing('2026-10-09', '11:30') - 1 },
      { from: beijing('2026-10-09', '13:00'), to: beijing('2026-10-09', '15:00') - 1 },
    ]);
  });

  it('相邻 session 合并成一段', () => {
    const market = createMarket({
      venue: 'sse',
      marketType: 'etf',
      kinds: ['trade'],
      calendar: {
        timezone: 'Asia/Shanghai',
        sessions: [{ open: '09:00', close: '12:00' }, { open: '12:00', close: '15:00' }],
        holidays: [],
      },
    });
    expect(openRanges(market, {
      from: beijing('2026-10-01', '08:00'),
      to: beijing('2026-10-01', '16:00'),
    })).toEqual([{ from: beijing('2026-10-01', '09:00'), to: beijing('2026-10-01', '15:00') - 1 }]);
  });
});
