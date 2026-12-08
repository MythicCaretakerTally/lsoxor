// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 东财场内基金的行情湖驱动。
 *
 * 与腾讯那份的形状一样（`BarSource`），差别只在身份：
 *  · 市场类型是 `etf`（与 manifest 的 `family` 一致），不是 `stock`；
 *  · 标的来自东财自己的 ETF 目录，代码段已经由 `eastmoneySymbolOf` 收窄。
 *
 * 湖是**历史**存储：它按 `[from, to]` 一页页回填，并要求驱动给出确定区间内的
 * 已收线 K 线。东财的 `kline/get` 支持 `beg`/`end`，但**周/月线是上游聚合的**
 * （`klt=102/103`），与日线对不上时会静默产生两种口径；所以这里只声明日线，
 * 其它周期直接报错，让订阅页看到一句可读失败。
 *
 * @module dsh-invest-provider-eastmoney/host/lake
 */

import type {
  Bar,
  BarPage,
  BarRequest,
  BarSource,
  FetchJson,
  InstrumentFile,
  MarketCalendar,
  Timeframe,
  VenueErrorKind,
} from 'dsh-invest';
import { KLINE_BASE, KLINE_UT, SOURCE_ID, venueDeclOf } from '../shared/descriptor.ts';
import { fetchCatalog } from './catalog.ts';
import { A_SHARE_HOLIDAYS, parseEastmoneyKline } from './facets.ts';
import { LEGACY_A_SHARE_HOLIDAYS } from './legacy-holidays.ts';
import { eastmoneySymbolOf } from './symbol.ts';

/** 湖里的市场类型，与 manifest 的 `family` 同一取值。 */
export const LAKE_MARKET_TYPE = 'etf';

/**
 * venue → 湖的市场类型：北交所是股票，其余是场内基金。
 * @param venue - `eastmoney.sh` / `.sz` / `.bj`。
 * @returns 市场类型。
 */
export function lakeMarketTypeOf(venue: string): string {
  const type = venueDeclOf(venue)?.marketType;
  if (type === undefined) throw new TypeError(`eastmoney: 不认识的 venue ${venue}`);
  return type;
}

/** 一次回填最多要多少根（与 history 的 `MAX_LIMIT` 无关：湖按区间推进）。 */
const MAX_DAILY_ROWS = 5000;

/** A 股收盘：15:00 CST = 07:00 UTC（日线 `eventTime` 是当天 00:00 UTC）。 */
const DAILY_CLOSE_OFFSET_MS = 7 * 60 * 60 * 1000;

/** 周末也列进 holidays：`MarketCalendar` 没有隐含的周末规则。 */
function weekendHolidays(fromYear: number, toYear: number): string[] {
  const out: string[] = [];
  for (let year = fromYear; year <= toYear; year += 1) {
    for (let month = 0; month < 12; month += 1) {
      const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
      for (let day = 1; day <= last; day += 1) {
        const weekday = new Date(Date.UTC(year, month, day)).getUTCDay();
        if (weekday === 0 || weekday === 6) {
          out.push(`${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
        }
      }
    }
  }
  return out;
}

/**
 * 一个东财湖市场的日历：交易日集合相同，`firstDay` 按交易所分开
 * （沪 1990-12-19 / 深 1991-07-03 / 北 2021-11-15）。
 * @param venue - 湖 market 的 venue id。
 * @returns 日历。
 */
export function lakeCalendarOf(venue: string): MarketCalendar {
  if (venue.includes('.bj.')) return { ...LAKE_CALENDAR, firstDay: '2021-11-15' };
  if (venue.includes('.sz.')) return { ...LAKE_CALENDAR, firstDay: '1991-07-03' };
  return LAKE_CALENDAR;
}

/** 日线湖的日历：按「整日」判休市（00:00–24:00），不是盘中时段。 */
export const LAKE_CALENDAR: MarketCalendar = {
  timezone: 'UTC',
  sessions: [{ open: '00:00', close: '24:00' }],
  holidays: [...A_SHARE_HOLIDAYS, ...LEGACY_A_SHARE_HOLIDAYS, ...weekendHolidays(1990, 2030)],
  firstDay: '1990-12-19',
};

/** 一根 Bar。`eventTime` 是品牌类型，只能在边界处断言一次（同腾讯那份的理由）。 */
function barOf(
  eventTime: number,
  open: number,
  high: number,
  low: number,
  close: number,
  volume?: number,
  amount?: number,
): Bar {
  if (!Number.isFinite(eventTime) || eventTime <= 0) throw new TypeError(`不是合法时间戳:${String(eventTime)}`);
  return {
    eventTime: Math.floor(eventTime) as unknown as Bar['eventTime'],
    open,
    high,
    low,
    close,
    ...(volume === undefined ? {} : { volume }),
    ...(amount === undefined ? {} : { amount }),
  };
}

/** epoch 毫秒 → 东财的 `YYYYMMDD`（按上海日期）。 */
function stampOf(value: number): string {
  const date = new Date(value + 8 * 3600 * 1000);
  return `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, '0')}${String(date.getUTCDate()).padStart(2, '0')}`;
}

/** 日线请求 URL（`fqt=1` 前复权，与 history 同一口径）。 */
export function eastmoneyDailyUrl(code: string, market: 0 | 1, from: number, to: number, limit: number, base: string = KLINE_BASE): string {
  const params = new URLSearchParams({
    secid: `${market}.${code}`,
    ut: KLINE_UT,
    fields1: 'f1,f2,f3,f4,f5,f6',
    fields2: 'f51,f52,f53,f54,f55,f56,f57',
    klt: '101',
    fqt: '1',
    beg: stampOf(from),
    end: stampOf(to),
    lmt: String(Math.max(1, Math.min(MAX_DAILY_ROWS, Math.floor(limit)))),
  });
  return `${base}/api/qt/stock/kline/get?${params.toString()}`;
}

/** HTTP/网络错误 → 湖的三分类。 */
export function classifyEastmoneyLakeError(error: unknown): VenueErrorKind {
  const match = error instanceof Error ? /HTTP (\d{3})/.exec(error.message) : null;
  const status = match === null ? undefined : Number(match[1]);
  if (status === 429) return { kind: 'rate-limit', retryAfterMs: 60_000 };
  if (status !== undefined && status >= 500) return { kind: 'transient' };
  if (error instanceof Error && /超时|timeout|ECONN|ENOTFOUND|EAI_AGAIN|fetch failed|socket/i.test(error.message)) {
    return { kind: 'transient' };
  }
  return { kind: 'fatal' };
}

/** 目录行 → `instrument.json`。 */
function instrumentOf(venue: string, item: { readonly code: string; readonly name: string }): InstrumentFile {
  return {
    schemaVersion: 1,
    venue,
    marketType: lakeMarketTypeOf(venue),
    symbol: item.code,
    status: 'TRADING',
    name: item.name,
    // 场内基金最小价格变动 0.001 元（ETF 报价三位小数）。
    tickSize: 0.001,
    listings: [{ validFrom: 0 }],
  };
}

/**
 * 造东财场内基金的湖驱动。
 * @param http - 核心的出站面（代理/超时/计量都在里面）。
 * @param now - 时钟（测试注入）。
 * @returns `BarSource`。
 */
export function createEastmoneyEtfDriver(
  venue: string,
  http: FetchJson,
  now: () => number = Date.now,
): BarSource & { readonly timeframes: readonly Timeframe[] } {
  return {
    id: venue,
    marketTypes: [lakeMarketTypeOf(venue)],
    kinds: ['trade'],
    timeframes: ['1d'],
    calendar: lakeCalendarOf(venue),
    // 东财没有配额文档，push2 对突发很敏感；30/min（2 秒一个）。
    limits: { weightPerMinute: 30, cost: () => 1 },

    async listInstruments(): Promise<readonly InstrumentFile[]> {
      const instruments = await fetchCatalog(venue, http);
      return instruments.map((item) => instrumentOf(venue, item));
    },

    async fetchBars(request: BarRequest): Promise<BarPage> {
      if (request.kind !== 'trade') {
        throw new TypeError(`eastmoney: 湖驱动只支持 trade，收到 ${request.kind}`);
      }
      if (request.tf !== '1d') {
        throw new TypeError(`eastmoney: 湖驱动只支持日线（1d）；${request.tf} 没有可回填的历史窗口。`);
      }
      const symbol = eastmoneySymbolOf(request.venue, request.symbol);
      if (symbol === undefined) throw new TypeError(`eastmoney: ${request.symbol} 不是场内基金代码。`);

      const limit = Math.max(1, Math.min(MAX_DAILY_ROWS, Math.floor(request.limit)));
      const response = await http(eastmoneyDailyUrl(symbol.code, symbol.market, request.from, request.to, limit));
      if (response.status < 200 || response.status >= 300) {
        throw new Error(`东方财富日线返回 HTTP ${response.status}。`);
      }

      const at = now();
      const records: Bar[] = [];
      for (const feedBar of parseEastmoneyKline(response.body)) {
        if (feedBar.time < request.from || feedBar.time > request.to) continue;
        // 只存已收线的 bar：当天收盘（15:00 CST）之后即可入库。
        if (feedBar.time + DAILY_CLOSE_OFFSET_MS > at) continue;
        records.push(barOf(feedBar.time, feedBar.open, feedBar.high, feedBar.low, feedBar.close, feedBar.volume, feedBar.quoteVolume));
      }
      const last = records.at(-1);
      return {
        records,
        ...(last === undefined ? {} : { nextFrom: last.eventTime + 86_400_000 }),
      };
    },

    classifyError: classifyEastmoneyLakeError,
  };
}
