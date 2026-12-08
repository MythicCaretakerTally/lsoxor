/**
 * `ecb.fx` 的日线切面。
 *
 * 上游是 ECB 的每日参考汇率，一天一个数、没有 OHLC 与成交量。这里把它画成
 * 「开=高=低=收」的日线，周/月由日线聚合（与 sse / sina 的桶规则一致），
 * 让参考汇率也能进同一张图表。
 *
 * ## 交叉盘不是另一条上游序列
 *
 * ECB 只发布「1 欧元 = N 个货币」。`USDJPY` 这种交叉盘由两条欧元序列相除得到：
 *
 *   EURUSD = 1.10, EURJPY = 165  →  USDJPY = 165 / 1.10 = 150
 *
 * 两条序列的日期取交集：某天只发布了其中一条时，那天的交叉盘没有可靠值。
 *
 * @module dsh-invest-provider-ecb/host/fx-history
 */

import type { Bar, EgressPort, HistoryFacet, HistoryQuery } from 'dsh-invest';
import { DatasetError, parseCsvSeries, seriesUrl, type TimeWindow } from './datasets.ts';
import {
  ECB_FX_FREQ,
  ECB_FX_KEY_SUFFIX,
  ECB_FX_LIMIT_DEFAULT,
  ECB_FX_PAGE_SIZE,
  ECB_FX_TIMEFRAMES,
  ecbFxPairOf,
  type EcbFxPair,
} from '../shared/fx.ts';
import { USER_AGENT, type SeriesPoint } from '../shared/datasets.ts';

/** 一天。日线时间戳都是 UTC 零点。 */
const DAY_MS = 86_400_000;

/** 能由日线聚合出来的周期。 */
type AggregateTimeframe = '1w' | '1M';

/** ECB 日线里的一行 → 某个货币的「N 个该货币 / 1 欧元」。 */
function rateMapOf(points: readonly SeriesPoint[]): Map<string, number> {
  return new Map(points.map((point) => [point.date, point.value]));
}

/** `YYYY-MM-DD` → 该日 `00:00 UTC`；形状或日期不合法时抛错。 */
function timeOfDate(date: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (match === null) throw new DatasetError('upstream-error', `ECB 汇率日期形状不符：${date}`);
  const time = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const parsed = new Date(time);
  if (parsed.getUTCFullYear() !== Number(match[1])
    || parsed.getUTCMonth() !== Number(match[2]) - 1
    || parsed.getUTCDate() !== Number(match[3])) {
    throw new DatasetError('upstream-error', `ECB 汇率日期不合法：${date}`);
  }
  return time;
}

/** epoch 毫秒 → `YYYY-MM-DD`（UTC）。 */
function dateOf(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

/** 把查询的窗口与点数上限折成上游参数。 */
function windowOf(q: HistoryQuery): Required<Pick<TimeWindow, 'limit'>> & TimeWindow {
  const limit = Math.max(
    1,
    Math.min(Math.floor(q.limit ?? ECB_FX_LIMIT_DEFAULT), ECB_FX_PAGE_SIZE),
  );
  const from = q.from !== undefined && Number.isFinite(q.from) && q.from > 0 ? dateOf(q.from) : undefined;
  const to = q.to !== undefined && Number.isFinite(q.to) && q.to > 0 ? dateOf(q.to) : undefined;
  return {
    limit,
    ...(from === undefined ? {} : { from }),
    ...(to === undefined ? {} : { to }),
  };
}

/** 一条货币系列的上游路径（`EXR/D.USD.EUR.SP00.A`）。 */
function seriesPath(currency: string): string {
  return `EXR/${ECB_FX_FREQ}.${currency}.${ECB_FX_KEY_SUFFIX}`;
}

/** 按状态码折失败。 */
function failureOf(status: number): DatasetError | undefined {
  if (status === 429) return new DatasetError('rate-limited', 'ECB 限流（HTTP 429），请稍后再读。');
  if (status === 404 || status === 410) {
    return new DatasetError('not-covered', `ECB 没有这个货币的参考汇率（HTTP ${status}）。`);
  }
  if (status < 200 || status >= 300) {
    return new DatasetError('upstream-error', `ECB 返回 HTTP ${status}。`);
  }
  return undefined;
}

/**
 * 读一条货币序列。
 * @param currency - 三位货币代码（`USD`）。
 * @param window - 时间窗口与点数上限。
 * @param port - 出站面。
 * @returns 日期 → 汇率。
 */
async function readRates(
  currency: string,
  window: TimeWindow,
  port: EgressPort,
): Promise<Map<string, number>> {
  const url = seriesUrl(seriesPath(currency), window);
  let response: Awaited<ReturnType<EgressPort['fetchJson']>>;
  try {
    response = await port.fetchJson(url, { headers: { 'user-agent': USER_AGENT } });
  } catch (error) {
    throw new DatasetError(
      'upstream-error',
      `ECB 汇率请求失败：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const failure = failureOf(response.status);
  if (failure !== undefined) throw failure;
  // 200 + 空体：这段区间没有观测，是合法的空序列。
  if (response.body === undefined) return new Map();
  if (typeof response.body !== 'string') {
    throw new DatasetError('upstream-error', 'ECB 没有返回 CSV 文本，接口可能已变。');
  }
  const points = parseCsvSeries(response.body, 'day');
  if (points === undefined) {
    throw new DatasetError('upstream-error', 'ECB 汇率响应不认识，接口可能已变。');
  }
  return rateMapOf(points);
}

/** 两条日期集合的交集（升序）。 */
function intersectDates(left: ReadonlySet<string>, right: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const date of left) if (right.has(date)) out.push(date);
  return out.sort();
}

/** 一个货币对的每日换算函数。 */
function valueOfPair(
  pair: EcbFxPair,
  rates: ReadonlyMap<string, ReadonlyMap<string, number>>,
): (date: string) => number | undefined {
  const baseRate = (date: string): number | undefined => pair.base === 'EUR'
    ? 1
    : rates.get(pair.base)?.get(date);
  const quoteRate = (date: string): number | undefined => pair.quote === 'EUR'
    ? 1
    : rates.get(pair.quote)?.get(date);
  return (date) => {
    const base = baseRate(date);
    const quote = quoteRate(date);
    if (base === undefined || quote === undefined || base === 0) return undefined;
    return quote / base;
  };
}

/** 周期起点（UTC 零点）。 */
function bucketStartOf(time: number, timeframe: AggregateTimeframe): number {
  if (timeframe === '1M') {
    const date = new Date(time);
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
  }
  // ISO 周从周一开始：getUTCDay() 的 0 是周日。
  return time - ((new Date(time).getUTCDay() + 6) % 7) * DAY_MS;
}

/** 一根 K 线覆盖区间的右端（开区间）。 */
function bucketEndOf(time: number, timeframe: '1d' | AggregateTimeframe): number {
  if (timeframe === '1d') return time + DAY_MS;
  if (timeframe === '1w') return time + 7 * DAY_MS;
  const date = new Date(time);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
}

/**
 * 日线 → 周线 / 月线。
 * @param bars - 日线（升序）。
 * @param timeframe - 周或月。
 * @returns 升序聚合结果；参考价没有成交量，所以不输出 volume。
 */
export function aggregateRateBars(bars: readonly Bar[], timeframe: AggregateTimeframe): Bar[] {
  const out: Array<{ eventTime: number; open: number; high: number; low: number; close: number }> = [];
  for (const bar of bars) {
    const time = bucketStartOf(bar.eventTime, timeframe);
    const last = out[out.length - 1];
    if (last === undefined || last.eventTime !== time) {
      out.push({
        eventTime: time,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
      });
      continue;
    }
    last.high = Math.max(last.high, bar.high);
    last.low = Math.min(last.low, bar.low);
    last.close = bar.close;
  }
  return out.map((bar) => ({ ...bar, eventTime: bar.eventTime as Bar['eventTime'] }));
}

/**
 * 造 `ecb.fx` 的 history 切面。
 * @returns history 切面。
 */
export function ecbFxHistoryFacet(): HistoryFacet {
  return {
    caps: {
      markets: ['fx'],
      timeframes: [...ECB_FX_TIMEFRAMES],
      pageSize: ECB_FX_PAGE_SIZE,
      adjust: ['none'],
      notCoveredStatus: [404, 410],
      // 参考汇率不是盘中报价；不声明会和别的外汇源落进同一个 `fx` 组。
      planes: { fx: 'fx:ecb' },
    },
    async fetch(q: HistoryQuery, port: EgressPort) {
      const pair = ecbFxPairOf(q.series.symbol);
      if (pair === undefined) {
        throw new DatasetError('not-covered', `${q.series.symbol} 不在 ecb.fx 的货币对里。`);
      }
      const timeframe = q.series.timeframe;
      if (!ECB_FX_TIMEFRAMES.includes(timeframe as (typeof ECB_FX_TIMEFRAMES)[number])) {
        throw new DatasetError('not-covered', `ecb.fx 不提供周期 ${String(timeframe)}。`);
      }
      const asked = q.series.adjust;
      if (asked !== undefined && asked !== 'none') {
        throw new DatasetError('not-covered', `ecb.fx 只提供未复权的参考汇率（${String(asked)} 不在其中）。`);
      }

      const window = windowOf(q);
      const currencies = [...new Set([pair.base, pair.quote])].filter((currency) => currency !== 'EUR');
      const rates = new Map<string, ReadonlyMap<string, number>>();
      for (const currency of currencies) {
        rates.set(currency, await readRates(currency, window, port));
      }

      const valueOf = valueOfPair(pair, rates);
      const dates = currencies.length === 2
        ? intersectDates(
          new Set(rates.get(currencies[0]!)!.keys()),
          new Set(rates.get(currencies[1]!)!.keys()),
        )
        : [...(rates.get(currencies[0]!)?.keys() ?? [])].sort();

      const daily: Bar[] = [];
      for (const date of dates) {
        const value = valueOf(date);
        if (value === undefined) continue;
        daily.push({
          eventTime: timeOfDate(date) as Bar['eventTime'],
          open: value,
          high: value,
          low: value,
          close: value,
        });
      }

      const bars = timeframe === '1d'
        ? daily
        : aggregateRateBars(daily, timeframe === '1w' ? '1w' : '1M');
      const from = q.from ?? 0;
      const to = q.to ?? Date.now();
      const limit = Math.max(1, Math.min(Math.floor(q.limit ?? ECB_FX_LIMIT_DEFAULT), ECB_FX_PAGE_SIZE));
      const inside = bars.filter((bar) => bar.eventTime <= to
        && bucketEndOf(bar.eventTime, timeframe as '1d' | AggregateTimeframe) > from);
      return { bars: inside.length > limit ? inside.slice(inside.length - limit) : inside };
    },
    classifyError(error) {
      if (error instanceof DatasetError && error.code !== 'bad-args') return error.code;
      return undefined;
    },
  };
}
