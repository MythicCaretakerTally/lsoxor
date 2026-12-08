// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { HistoryQuery } from 'dsh-invest';
import { EXCHANGE_VENUES, type ExchangeVenue } from '../src/shared/descriptor.ts';
import { classifyTushareError, TushareError } from '../src/host/errors.ts';
import { createTushareHistory } from '../src/host/history.ts';
import { createTushareClient } from '../src/host/http.ts';
import {
  apiErrorEnvelope,
  dailyRow,
  emptyEnvelope,
  factorRow,
  FACTOR_FIELDS,
  HISTORY_FIELDS,
  okEnvelope,
  routedPort,
  type FakeResponse,
  type RecordedPort,
} from './helpers.ts';

/** 固定「现在」：2026-11-21T03:00:00Z（北京时间 11:00）。 */
const NOW = Date.UTC(2026, 10, 21, 3, 0, 0);

/** 一天的 UTC 毫秒。 */
const DAY = 86_400_000;

/** 五个交易日的午夜（UTC）。2026-11-16 是周一。 */
const D = {
  mon: Date.UTC(2026, 10, 16),
  tue: Date.UTC(2026, 10, 17),
  wed: Date.UTC(2026, 10, 18),
  thu: Date.UTC(2026, 10, 19),
  fri: Date.UTC(2026, 10, 20),
};

/** 沪市的 venue 声明。 */
const SH_VENUE: ExchangeVenue = EXCHANGE_VENUES.find((one) => one.exchange === 'SH')!;

/** 锚窗口的起点（NOW 往前 400 天）。 */
const ANCHOR_START = '20251017';

/** 一次历史读取的默认查询。 */
function query(overrides: Partial<HistoryQuery> = {}): HistoryQuery {
  return {
    series: {
      venue: 'tushare',
      family: 'stock',
      symbol: '600519',
      timeframe: '1d',
      adjust: 'qfq',
    },
    from: D.mon,
    to: D.fri + DAY - 1,
    limit: 10,
    ...overrides,
  };
}

/**
 * 造一个历史切面：假上游 + 固定时钟 + 固定 token。
 * @param port - 假出站面。
 * @param warn - 诊断出口。
 * @returns 切面。
 */
/** 真实客户端（不带兜底 token：切面每次调用都会自己带一个）。 */
const client = createTushareClient({});

function facetOf(_port: RecordedPort, warn?: (message: string) => void, venue: ExchangeVenue = SH_VENUE) {
  return createTushareHistory({
    client,
    venue,
    now: () => NOW,
    environment: () => ({ TUSHARE_TOKEN: 'test-token-not-real' }),
    ...(warn === undefined ? {} : { warn }),
  });
}

/** 五根日线（close 都是 10，方便算复权系数）。 */
function fiveDays(): FakeResponse {
  const prices = { open: 10, high: 11, low: 9, close: 10 };
  return okEnvelope(HISTORY_FIELDS, [
    dailyRow('600519.SH', '20261116', prices),
    dailyRow('600519.SH', '20261117', prices),
    dailyRow('600519.SH', '20261118', prices),
    dailyRow('600519.SH', '20261119', prices),
    dailyRow('600519.SH', '20261120', prices),
  ]);
}

/** 因子：16 日起是 1，20 日除权变成 1.25。 */
function factors(): FakeResponse {
  return okEnvelope(FACTOR_FIELDS, [
    factorRow('600519.SH', '20261116', 1),
    factorRow('600519.SH', '20261120', 1.25),
  ]);
}

/** 覆盖某个接口的响应。 */
interface FixtureOverrides {
  readonly daily?: FakeResponse;
  readonly factors?: FakeResponse;
  readonly anchor?: FakeResponse;
}

/**
 * 按接口名分派：`adj_factor` 的两次调用靠 `start_date` 区分（窗口因子 vs 锚）。
 * @param overrides - 覆盖某个接口的响应。
 * @returns 假出站面。
 */
function fixtures(overrides: FixtureOverrides = {}): RecordedPort {
  return routedPort({
    daily: overrides.daily ?? fiveDays(),
    adj_factor: (call) => {
      const start = String(call.params['start_date'] ?? '');
      if (start === ANCHOR_START) return overrides.anchor ?? factors();
      return overrides.factors ?? factors();
    },
  });
}

describe('tushare history：日线与时间戳', () => {
  it('日线时间戳是交易日 00:00 UTC，且升序', async () => {
    const port = fixtures();
    const { bars } = await facetOf(port).fetch(query(), port);
    expect(bars.map((bar) => bar.eventTime)).toEqual([D.mon, D.tue, D.wed, D.thu, D.fri]);
    expect(bars[0]!.eventTime).toBe(Date.parse('2026-11-16T00:00:00Z'));
  });

  it('空表是空页：返回 []，不抛错', async () => {
    const port = routedPort({ daily: emptyEnvelope() });
    await expect(facetOf(port).fetch(
      query({ from: Date.UTC(2000, 0, 1), to: Date.UTC(2000, 0, 31) }),
      port,
    )).resolves.toEqual({ bars: [] });
  });

  it('limit=2 返回窗口里最新的两根，不是最旧的两根', async () => {
    const port = fixtures();
    const { bars } = await facetOf(port).fetch(query({ limit: 2 }), port);
    expect(bars.map((bar) => bar.eventTime)).toEqual([D.thu, D.fri]);
  });

  it('同一时刻的重复行保留最后一条', async () => {
    const port = routedPort({
      daily: okEnvelope(HISTORY_FIELDS, [
        dailyRow('600519.SH', '20261116', { close: 10 }),
        dailyRow('600519.SH', '20261116', { close: 99 }),
      ]),
      adj_factor: okEnvelope(FACTOR_FIELDS, [factorRow('600519.SH', '20261116', 1)]),
    });
    const { bars } = await facetOf(port).fetch(query({ from: D.mon, to: D.mon + DAY - 1 }), port);
    expect(bars).toHaveLength(1);
    expect(bars[0]!.close).toBe(99);
  });

  it('成交额从千元换算成元，成交量保持手', async () => {
    const port = routedPort({
      daily: okEnvelope(HISTORY_FIELDS, [dailyRow('600519.SH', '20261116', { vol: 1234, amount: 5 })]),
      adj_factor: okEnvelope(FACTOR_FIELDS, [factorRow('600519.SH', '20261116', 1)]),
    });
    const { bars } = await facetOf(port).fetch(query({ from: D.mon, to: D.mon + DAY - 1 }), port);
    expect(bars[0]!.volume).toBe(1234);
    expect(bars[0]!.amount).toBe(5000);
  });

  it('坏行（close 为 null）抛错，不补 0', async () => {
    const port = routedPort({
      daily: okEnvelope(HISTORY_FIELDS, [['600519.SH', '20261116', 10, 11, 9, null, 100, 1]]),
      adj_factor: okEnvelope(FACTOR_FIELDS, [factorRow('600519.SH', '20261116', 1)]),
    });
    const error = await facetOf(port)
      .fetch(query({ from: D.mon, to: D.mon + DAY - 1 }), port)
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TushareError);
    expect(classifyTushareError(error)).toBe('upstream-error');
  });
});

describe('tushare history：翻页', () => {
  it('两页 tiling：第二页紧邻 to，且不与第一页重叠', async () => {
    const rows = Array.from({ length: 10 }, (_, index) => {
      const day = Date.UTC(2026, 9, 5 + index);
      const date = new Date(day);
      const ymd = `${String(date.getUTCFullYear())}${String(date.getUTCMonth() + 1).padStart(2, '0')}${String(date.getUTCDate()).padStart(2, '0')}`;
      return dailyRow('600519.SH', ymd, { close: 10 + index });
    });
    const port = routedPort({
      daily: okEnvelope(HISTORY_FIELDS, rows),
      adj_factor: okEnvelope(FACTOR_FIELDS, [factorRow('600519.SH', '20261001', 1)]),
    });
    const facet = facetOf(port);
    const first = await facet.fetch(query({
      from: Date.UTC(2026, 9, 1),
      to: Date.UTC(2026, 9, 31),
      limit: 4,
    }), port);
    expect(first.bars).toHaveLength(4);
    const oldest = first.bars[0]!.eventTime;
    const second = await facet.fetch(query({
      from: Date.UTC(2026, 9, 1),
      to: oldest - 1,
      limit: 4,
    }), port);
    expect(second.bars).toHaveLength(4);
    expect(second.bars[second.bars.length - 1]!.eventTime).toBeLessThan(oldest);
    const times = new Set([...first.bars, ...second.bars].map((bar) => bar.eventTime));
    expect(times.size).toBe(8);
  });
});

describe('tushare history：复权', () => {
  it('前复权：除权日之前按「因子 ÷ 最新因子」缩放，之后不动', async () => {
    const port = fixtures();
    const { bars } = await facetOf(port).fetch(query(), port);
    expect(bars.slice(0, 4).map((bar) => bar.close)).toEqual([8, 8, 8, 8]);
    expect(bars[4]!.close).toBe(10);
    expect(bars[0]!.high).toBeCloseTo(8.8, 10);
    expect(bars[0]!.low).toBeCloseTo(7.2, 10);
  });

  it('后复权：直接乘当日因子，不查锚', async () => {
    const port = fixtures();
    const { bars } = await facetOf(port).fetch(query({
      series: { venue: 'tushare', family: 'stock', symbol: '600519', timeframe: '1d', adjust: 'hfq' },
    }), port);
    expect(bars.slice(0, 4).map((bar) => bar.close)).toEqual([10, 10, 10, 10]);
    expect(bars[4]!.close).toBe(12.5);
    // hfq 不需要锚：只有 daily + 窗口因子两次调用。
    expect(port.calls.map((call) => call.api)).toEqual(['daily', 'adj_factor']);
  });

  it('前复权只查一次锚（同标的三次读取共用缓存）', async () => {
    const port = fixtures();
    const facet = facetOf(port);
    await facet.fetch(query(), port);
    await facet.fetch(query(), port);
    await facet.fetch(query(), port);
    const anchors = port.calls.filter(
      (call) => call.api === 'adj_factor' && call.params['start_date'] === ANCHOR_START,
    );
    expect(anchors).toHaveLength(1);
  });

  it('锚取不到时退回本页末根，并给出诊断（不是静默）', async () => {
    const notes: string[] = [];
    const port = fixtures({ anchor: emptyEnvelope() });
    const { bars } = await facetOf(port, (message) => notes.push(message)).fetch(query(), port);
    expect(bars).toHaveLength(5);
    expect(notes.join('\n')).toContain('前复权按本页末根归一');
  });

  it('复权因子为空时报错，而不是按 1 缩放', async () => {
    const port = fixtures({ factors: emptyEnvelope(), anchor: emptyEnvelope() });
    const error = await facetOf(port).fetch(query(), port).catch((caught: unknown) => caught);
    expect((error as TushareError).message).toContain('复权因子为空');
  });
});

describe('tushare history：周线与月线', () => {
  it('周/月的 vol 是股、amount 是元：折算成手与元（与日线同口径）', async () => {
    // 上游实测：一周的日线成交量（手）乘 100 等于 weekly 的 vol；
    // 日线成交额（千元）乘 1000 等于 weekly 的 amount。
    const port = routedPort({
      weekly: okEnvelope(HISTORY_FIELDS, [dailyRow('600519.SH', '20261120', { vol: 193_619.77, amount: 29_523_747_262 })]),
      monthly: okEnvelope(HISTORY_FIELDS, [dailyRow('600519.SH', '20261130', { vol: 95_504_236, amount: 138_235_611_490 })]),
      adj_factor: okEnvelope(FACTOR_FIELDS, [factorRow('600519.SH', '20260101', 1)]),
    });
    const facet = facetOf(port);
    const weekly = await facet.fetch(query({
      series: { venue: 'tushare', family: 'stock', symbol: '600519', timeframe: '1w', adjust: 'hfq' },
    }), port);
    expect(weekly.bars[0]!.volume).toBeCloseTo(1936.1977, 6);
    expect(weekly.bars[0]!.amount).toBe(29_523_747_262);

    const monthly = await facet.fetch(query({
      from: Date.UTC(2026, 10, 1),
      series: { venue: 'tushare', family: 'stock', symbol: '600519', timeframe: '1M', adjust: 'hfq' },
    }), port);
    expect(monthly.bars[0]!.volume).toBeCloseTo(955_042.36, 6);
    expect(monthly.bars[0]!.amount).toBe(138_235_611_490);
  });

  it('事件时间是周期起点（周一 / 1 日 UTC）', async () => {
    const port = routedPort({
      weekly: okEnvelope(HISTORY_FIELDS, [dailyRow('600519.SH', '20261120')]),
      monthly: okEnvelope(HISTORY_FIELDS, [dailyRow('600519.SH', '20261130')]),
      adj_factor: okEnvelope(FACTOR_FIELDS, [factorRow('600519.SH', '20260101', 1)]),
    });
    const facet = facetOf(port);
    const weekly = await facet.fetch(query({
      series: { venue: 'tushare', family: 'stock', symbol: '600519', timeframe: '1w', adjust: 'hfq' },
    }), port);
    expect(weekly.bars[0]!.eventTime).toBe(D.mon);

    const monthly = await facet.fetch(query({
      from: Date.UTC(2026, 10, 1),
      series: { venue: 'tushare', family: 'stock', symbol: '600519', timeframe: '1M', adjust: 'hfq' },
    }), port);
    expect(monthly.bars[0]!.eventTime).toBe(Date.UTC(2026, 10, 1));
  });

  it('周线按 trade_date（期末）的因子缩放，不按周期起点', async () => {
    // 除权日 11-18 落在这一周中间；周线收盘 10 是除权后的实际价。
    const port = routedPort({
      weekly: okEnvelope(HISTORY_FIELDS, [dailyRow('600519.SH', '20261120', { close: 10, high: 11, low: 9 })]),
      adj_factor: (call) => (String(call.params['start_date'] ?? '') === ANCHOR_START
        ? okEnvelope(FACTOR_FIELDS, [factorRow('600519.SH', '20261116', 1), factorRow('600519.SH', '20261118', 1.25)])
        : okEnvelope(FACTOR_FIELDS, [factorRow('600519.SH', '20261116', 1), factorRow('600519.SH', '20261118', 1.25)])),
    });
    const { bars } = await facetOf(port).fetch(query({
      series: { venue: 'tushare', family: 'stock', symbol: '600519', timeframe: '1w', adjust: 'qfq' },
    }), port);
    // 期因子 1.25 ÷ 锚 1.25 = 1；按起点（1.0）算会得到 8。
    expect(bars[0]!.close).toBeCloseTo(10, 10);
    expect(bars[0]!.eventTime).toBe(D.mon);
  });

  it('窗口往前放宽一个周期（否则跨过 from 的那根会整根丢掉）', async () => {
    const port = routedPort({
      weekly: okEnvelope(HISTORY_FIELDS, [dailyRow('600519.SH', '20261120')]),
      adj_factor: okEnvelope(FACTOR_FIELDS, [factorRow('600519.SH', '20260101', 1)]),
    });
    await facetOf(port).fetch(query({
      from: D.wed,
      series: { venue: 'tushare', family: 'stock', symbol: '600519', timeframe: '1w', adjust: 'hfq' },
    }), port);
    const weekly = port.calls.find((call) => call.api === 'weekly');
    expect(weekly?.params['start_date']).toBe('20261111');
  });
});

describe('tushare history：错误与凭据', () => {
  it('不认识的标的 / 周期 / 复权方式都是 not-covered', async () => {
    const port = fixtures();
    const facet = facetOf(port);
    const bare = await facet.fetch(query({
      series: { venue: 'tushare', family: 'stock', symbol: '510050', timeframe: '1d', adjust: 'qfq' },
    }), port).catch((caught: unknown) => caught);
    expect(classifyTushareError(bare)).toBe('not-covered');

    const minute = await facet.fetch(query({
      series: { venue: 'tushare', family: 'stock', symbol: '600519', timeframe: '7m', adjust: 'qfq' },
    }), port).catch((caught: unknown) => caught);
    expect(classifyTushareError(minute)).toBe('not-covered');

    const none = await facet.fetch(query({
      series: { venue: 'tushare', family: 'stock', symbol: '600519', timeframe: '1d', adjust: 'none' },
    }), port).catch((caught: unknown) => caught);
    expect(classifyTushareError(none)).toBe('not-covered');
  });

  it('号段不属于这个 venue 的票是 not-covered，并指出去哪个 venue', async () => {
    const port = fixtures();
    const error = await facetOf(port).fetch(query({
      series: { venue: 'tushare.sh.stock', family: 'stock', symbol: '000001', timeframe: '1d', adjust: 'qfq' },
    }), port).catch((caught: unknown) => caught);
    expect(classifyTushareError(error)).toBe('not-covered');
    expect((error as TushareError).message).toContain('tushare.sh.stock');
    expect(port.calls).toHaveLength(0);
  });

  it('没有 Token 时是一条可操作的错误', async () => {
    const port = fixtures();
    const facet = createTushareHistory({
      client: createTushareClient({}),
      venue: SH_VENUE,
      now: () => NOW,
      environment: () => ({}),
    });
    const error = await facet.fetch(query(), port).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TushareError);
    expect((error as TushareError).message).toContain('TUSHARE_TOKEN');
  });

  it('按工作区的凭据优先于环境变量', async () => {
    const port = fixtures();
    const tokens: (string | undefined)[] = [];
    const facet = createTushareHistory({
      client: {
        call: (egress, call) => {
          tokens.push(call.token);
          return client.call(egress, call);
        },
      },
      venue: SH_VENUE,
      now: () => NOW,
      environment: () => ({ TUSHARE_TOKEN: 'env-token' }),
    });
    await facet.fetch(query({ credentials: { TUSHARE_TOKEN: 'workspace-token' } }), port);
    expect(tokens.every((token) => token === 'workspace-token')).toBe(true);
  });

  it('业务码 2002（权限）说清要多少积分', async () => {
    const port = routedPort({ daily: apiErrorEnvelope(2002, '抱歉，您没有访问该接口的权限') });
    const error = await facetOf(port).fetch(query(), port).catch((caught: unknown) => caught);
    // 日线是 120 积分档；目录/复权才是 2000，别把两档说成一个数。
    expect((error as TushareError).message).toContain('120 积分');
  });

  it('业务码里的「每分钟」折成 rate-limited', async () => {
    const port = routedPort({ daily: apiErrorEnvelope(40203, '抱歉，您每分钟最多访问该接口50次') });
    const error = await facetOf(port).fetch(query(), port).catch((caught: unknown) => caught);
    expect(classifyTushareError(error)).toBe('rate-limited');
  });

  it('HTTP 429 折成 rate-limited', async () => {
    const port = routedPort({ daily: { status: 429, body: null } });
    const error = await facetOf(port).fetch(query(), port).catch((caught: unknown) => caught);
    expect(classifyTushareError(error)).toBe('rate-limited');
  });

  it('POST 到唯一端点、带 token、列名里有时不用全字段', async () => {
    const port = fixtures();
    await facetOf(port).fetch(query(), port);
    const [first] = port.calls;
    expect(first!.method).toBe('POST');
    expect(first!.url).toBe('https://api.tushare.pro');
    expect(first!.hasToken).toBe(true);
    expect(first!.params['ts_code']).toBe('600519.SH');
    expect(first!.fields).toContain('trade_date');
  });
});
