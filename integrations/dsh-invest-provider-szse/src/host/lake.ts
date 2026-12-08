// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 深交所 ETF 的行情湖驱动。
 *
 * 深交所只给**日线**（`dayk`），所以湖里也只声明 `1d`；周/月由历史切面聚合，
 * 不进湖 —— 两套口径混在一起会让覆盖判定与回测周期对不上。
 *
 * 目录复用 `catalog.ts` 的分页读取；`listInstruments` 只补湖需要的字段：
 * 一手 100 份（ETF 的最小交易单位），没有 tick 精度信息时留空。
 *
 * @module dsh-invest-provider-sse/host/lake
 */

import type { Bar, BarSource, BarRequest, FetchJson, InstrumentFile, MarketCalendar, Timeframe } from 'dsh-invest';
import { MAX_LIMIT, SITE_BASE } from '../shared/descriptor.ts';
import { fetchCatalog } from './catalog.ts';
import { LEGACY_A_SHARE_HOLIDAYS } from './legacy-holidays.ts';
import { A_SHARE_HOLIDAYS, klineRequestOf, parseSzseDaily } from './facets.ts';
import { szseCodeOf } from './symbol.ts';

/** 湖里的市场类型，与 manifest 的 `family`（`etf`）一致。 */
export const LAKE_MARKET_TYPE = 'etf';

/** 交易所站点要求带 Referer，否则 403。 */
const REFERER = 'https://www.sse.com.cn/';

/** 一天的毫秒数；日线的收盘判定用它。 */
const DAY_MS = 86_400_000;

/** 周末也要显式列进 holidays：MarketCalendar 没有隐含的周末规则。 */
function weekendHolidays(fromYear: number, toYear: number): string[] {
  const out: string[] = [];
  for (let time = Date.UTC(fromYear, 0, 1); time < Date.UTC(toYear + 1, 0, 1); time += DAY_MS) {
    const day = new Date(time).getUTCDay();
    if (day === 0 || day === 6) out.push(new Date(time).toISOString().slice(0, 10));
  }
  return out;
}

/**
 * 湖日历：日线标在 UTC 零点；周末与沪深交易所休市日都算 closed。
 *
 * 缺少它时市场退到 24x7：周末会被算成缺口，任何跨周末的日线下载都永远补不完。
 */
export const LAKE_CALENDAR: MarketCalendar = {
  timezone: 'UTC',
  sessions: [{ open: '00:00', close: '24:00' }],
  holidays: [...A_SHARE_HOLIDAYS, ...LEGACY_A_SHARE_HOLIDAYS, ...weekendHolidays(1990, 2030)],
  firstDay: '1991-07-03',
};

/**
 * 造深交所日线驱动。
 * @param http - 出站面（注入而不是直接用 fetch）。
 * @param now - 时钟；用来丢掉还没收线的日线。
 * @returns 湖用的 `BarSource`。
 */
export function createSzseEtfDriver(http: FetchJson, now: () => number = Date.now): BarSource & { readonly timeframes: readonly Timeframe[] } {
  return {
    id: 'szse',
    marketTypes: [LAKE_MARKET_TYPE],
    kinds: ['trade'],
    calendar: LAKE_CALENDAR,
    // fetchBars 只实现日线；不声明的话市场元数据会退到全部周期，界面就会提供
    // 1m/1h 这些驱动根本不支持的下载，选中即 fatal。
    timeframes: ['1d'],
    // 交易所站点不公开配额，edge 对突发敏感；30/min（2 秒一个，调度器再摊平）。
    limits: { weightPerMinute: 30, cost: () => 1 },
    async listInstruments(): Promise<readonly InstrumentFile[]> {
      const instruments = await fetchCatalog(http, { base: SITE_BASE });
      return instruments.map((one) => ({
        schemaVersion: 1,
        venue: 'szse',
        marketType: LAKE_MARKET_TYPE,
        symbol: one.code,
        name: one.name,
        status: 'active',
        // ETF 最小交易单位 100 份；tick 精度上游不给，留给执行器用自身规则。
        stepSize: 100,
        minQty: 100,
        listings: [{ validFrom: 0 }],
      }));
    },
    async fetchBars(request: BarRequest) {
      if (request.kind !== 'trade') throw new TypeError('szse: 只支持 trade');
      if (request.tf !== '1d') throw new TypeError(`szse: 只有日线（${request.tf} 不支持）`);
      const code = szseCodeOf(request.symbol);
      if (code === undefined) throw new Error(`${request.symbol} 不是深交所 ETF 代码。`);
      const kline = klineRequestOf(code);
      const response = await http(kline.url, kline.init);
      if (response.status === 429) throw Object.assign(new Error('深交所 K 线接口限速(HTTP 429)。'), { status: 429 });
      if (response.status < 200 || response.status >= 300) {
        throw Object.assign(new Error(`深交所 K 线接口返回 HTTP ${response.status}。`), { status: response.status });
      }
      const daily = parseSzseDaily(response.body);
      const closeCutoff = now();
      const records = daily
        .filter((bar) => bar.time >= request.from && bar.time <= request.to && bar.time + DAY_MS <= closeCutoff)
        .slice(0, Math.max(1, Math.min(MAX_LIMIT, Math.floor(request.limit))))
        .map((bar): Bar => ({
          eventTime: bar.time as Bar['eventTime'],
          open: bar.open,
          high: bar.high,
          low: bar.low,
          close: bar.close,
          ...(bar.volume === undefined ? {} : { volume: bar.volume }),
        }));
      const last = records.at(-1);
      return { records, ...(last === undefined ? {} : { nextFrom: last.eventTime + DAY_MS }) };
    },
    classifyError(error) {
      const status = (error as { status?: unknown }).status;
      if (status === 429) return { kind: 'rate-limit', retryAfterMs: 60_000 };
      if (typeof status === 'number' && status >= 500) return { kind: 'transient' };
      return { kind: 'fatal' };
    },
  };
}
