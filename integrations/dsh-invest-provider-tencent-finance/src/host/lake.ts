/**
 * 腾讯 A 股行情湖驱动。
 *
 * 湖是**历史**存储:它按 `[from, to]` 一页页回填,并要求驱动给出确定区间内的
 * 已收线 K 线。腾讯只有日/周/月端点支持日期区间;分钟端点只给「最近 N 根」,
 * 拿不到一段历史。所以这个驱动**只声明日线**(`1d`),别的周期直接报错 —— 让
 * 订阅页看到一句可读失败,而不是安静地反复拉同一段最新分钟线。
 *
 * @module dsh-invest-provider-tencent-finance/host/lake
 */

import type {
  BarPage,
  BarRequest,
  BarSource,
  FetchJson,
  InstrumentFile,
  Timeframe,
  VenueErrorKind,
} from 'dsh-invest';
import type { MarketCalendar } from 'dsh-invest';
import { DAILY_BASE_URL, SOURCE_ID } from '../shared/descriptor.ts';
import { USER_AGENT } from '../shared/datasets.ts';
import { fetchWithHostFallback } from './kline-hosts.ts';
import { fetchCatalog, httpStatusError, statusOf, type TencentInstrument } from './catalog.ts';
import { bar, timeframeMs, type Bar } from './lake-types.ts';
import { parseDaily, utcDateOfTime } from './parse.ts';
import { tencentSymbolOf } from './symbol.ts';
import { LEGACY_A_SHARE_HOLIDAYS } from './legacy-holidays.ts';
import { A_SHARE_HOLIDAYS } from './holidays.ts';

/** 湖里的市场类型,与 `ctx.invest` 的 `marketType` 同一取值。 */
export const LAKE_MARKET_TYPE = 'stock';

/** 日线端点一次最多给约 320 根。 */
const MAX_DAILY_ROWS = 320;

/**
 * A 股收盘时间:15:00 CST = 07:00 UTC。
 *
 * 日线的 `eventTime` 固定在该日的 00:00 UTC(见 `parse.ts`),所以「这根已经收盘」
 * 不能用 `eventTime + 1d <= now` —— 那会把当天收盘后的日线压到第二天 08:00 CST
 * 才进湖。用 7 小时偏移,收盘那一刻起就算已收线。
 */
const DAILY_CLOSE_OFFSET_MS = 7 * 60 * 60 * 1000;

/**
 * 日线湖的日历：按「整日」而不是「盘中时段」判休市。
 *
 * 日线 `eventTime` 固定在该日 00:00 UTC；若复用 venue 的 09:30–11:30/13:00–15:00
 * 盘中时钟，零点会落在 session 之外，覆盖会判出一堆假 `closed`。湖只需要知道
 * 「这一天有没有开市」，所以 session 用 00:00–24:00，周末和法定假日都列进 holidays
 * （MarketCalendar 没有隐含的周末规则）。
 */
function weekendHolidays(fromYear: number, toYear: number): string[] {
  const out: string[] = [];
  for (let year = fromYear; year <= toYear; year += 1) {
    for (let month = 0; month < 12; month += 1) {
      const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
      for (let day = 1; day <= last; day += 1) {
        const date = new Date(Date.UTC(year, month, day));
        const weekday = date.getUTCDay();
        if (weekday === 0 || weekday === 6) {
          out.push(`${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
        }
      }
    }
  }
  return out;
}

export const LAKE_CALENDAR: MarketCalendar = {
  timezone: 'UTC',
  sessions: [{ open: '00:00', close: '24:00' }],
  holidays: [...A_SHARE_HOLIDAYS, ...LEGACY_A_SHARE_HOLIDAYS, ...weekendHolidays(1990, 2030)],
  firstDay: '1990-12-19',
};

/**
 * 日线请求 URL。
 * @param symbol - 腾讯写法(`sh600519`)。
 * @param from - 区间起点(epoch 毫秒)。
 * @param to - 区间终点(epoch 毫秒)。
 * @param limit - 根数上限。
 * @param base - origin(默认首选主机;主备回退时由调用方传入)。
 * @returns 完整 URL。
 */
export function tencentDailyUrl(
  symbol: string,
  from: number,
  to: number,
  limit: number,
  base: string = DAILY_BASE_URL,
): string {
  const capped = Math.max(1, Math.min(MAX_DAILY_ROWS, Math.floor(limit)));
  return `${base}/appstock/app/newfqkline/get?param=${symbol},day,${utcDateOfTime(from)},${utcDateOfTime(to)},${capped},qfq`;
}

/** 目录行 → `instrument.json`。非 A 股返回 undefined。 */
function instrumentOf(instrument: TencentInstrument): InstrumentFile | undefined {
  if (instrument.type !== 'equity') return undefined;
  return {
    schemaVersion: 1,
    venue: SOURCE_ID,
    marketType: LAKE_MARKET_TYPE,
    symbol: instrument.ticker,
    status: 'TRADING',
    // 目录里已经有中文简称;不带上它,选标的列表里只剩 6 位代码。
    name: instrument.name,
    // A 股最小价格变动是 0.01 元;目录里只有 A 股,指数不参与湖订阅。
    tickSize: 0.01,
    listings: [{ validFrom: 0 }],
  };
}

/**
 * HTTP/网络错误 → 湖的三分类。
 * @param error - 任意异常。
 * @returns 湖认识的分类。
 */
export function classifyTencentLakeError(error: unknown): VenueErrorKind {
  const status = statusOf(error);
  if (status === 429) return { kind: 'rate-limit', retryAfterMs: 60_000 };
  /*
   * 腾讯的 WAF 用 501/403/412 挡入口（不是服务端 5xx）。实测连续取几十个窗口后
   * 就整段 501，连 curl 都一起挡；按 transient 每拍重试只会把封禁拖长。按限流
   * 长退避 5 分钟，等 WAF 放行再继续。
   */
  if (status === 403 || status === 412 || status === 501) {
    return { kind: 'rate-limit', retryAfterMs: 300_000 };
  }
  if (status !== undefined && status >= 500) return { kind: 'transient' };
  if (error instanceof Error && /超时|timeout|ECONN|ENOTFOUND|EAI_AGAIN|fetch failed|socket/i.test(error.message)) {
    return { kind: 'transient' };
  }
  return { kind: 'fatal' };
}

/**
 * 造腾讯 A 股湖驱动。
 * @param http - 核心的出站面(已按工作区代理/超时配置)。
 * @param now - 时钟(测试注入)。
 * @returns `BarSource`。
 */
export function createTencentStockDriver(http: FetchJson, now: () => number = Date.now): BarSource & { readonly timeframes: readonly Timeframe[] } {
  return {
    id: SOURCE_ID,
    marketTypes: [LAKE_MARKET_TYPE],
    kinds: ['trade'],
    // 湖只回填日线；UI 的 /markets 从这里读周期，不能让它以为 11 档都能采。
    timeframes: ['1d'],
    calendar: LAKE_CALENDAR,
    // 腾讯不给配额文档，WAF 在几十个窗口后会回 501；日线窗口又已按休市合并，
    // 20/min（3 秒一个）足够保守。480 天≈320 个交易日，正好一页；十年只需 8 个窗口。
    limits: { weightPerMinute: 20, cost: () => 1, maxWindowMs: 480 * 86_400_000 },
    /*
     * A 股日线：空窗口是确定没有交易（上市前、长假、停牌），不是缺口；上游从
     * 首个可用 bar 开始返回，首根之前也确定没有数据。两条一起用，全市场十年的
     * 上市前窗口才能收敛成 verified-empty。
     */
    emptyIsVerified: true,
    startsAtFirstBar: true,

    async listInstruments(): Promise<readonly InstrumentFile[]> {
      const instruments = await fetchCatalog(http);
      const files: InstrumentFile[] = [];
      for (const item of instruments) {
        const file = instrumentOf(item);
        // 一只形状不对只丢那一只,不让整个 A 股名录作废。
        if (file !== undefined) files.push(file);
      }
      return files;
    },

    async fetchBars(request: BarRequest): Promise<BarPage> {
      if (request.kind !== 'trade') {
        throw new TypeError(`tencent: 湖驱动只支持 trade,收到 ${request.kind}`);
      }
      if (request.tf !== '1d') {
        throw new TypeError(
          `tencent: 湖驱动只支持日线(1d);${request.tf} 没有可回填的历史窗口。`,
        );
      }
      const symbol = tencentSymbolOf(request.symbol);
      if (symbol === undefined) throw new TypeError(`tencent: ${request.symbol} 不是 A 股代码。`);

      const limit = Math.max(1, Math.min(MAX_DAILY_ROWS, Math.floor(request.limit)));
      /*
       * 和 datasets 的成交额读取同一组头：腾讯的 WAF 对没有 UA / Referer 的
       * K 线请求回 501。湖这条链路以前只传 URL，下载每拍都吃 501（E2E 里
       * 表现为「触发限流」、Intent 永远 queued），补上和其它入口一致的头部。
       */
      const lakeHttp = (url: string): ReturnType<typeof http> => http(url, {
        headers: { 'user-agent': USER_AGENT, referer: 'https://gu.qq.com/' },
      });
      const response = await fetchWithHostFallback(
        lakeHttp,
        DAILY_BASE_URL,
        'daily',
        (host) => tencentDailyUrl(symbol, request.from, request.to, limit, host),
      );
      if (response.status < 200 || response.status >= 300) {
        throw httpStatusError(response.status, '腾讯日线');
      }

      const at = now();
      const records: Bar[] = [];
      for (const feedBar of parseDaily(response.body, symbol, 'day')) {
        // 解析器会按响应里的日期给行;这里再按请求区间裁一次(上游的 count 只是提示)。
        if (feedBar.time < request.from || feedBar.time > request.to) continue;
        // 湖只存已收线的 bar:当天收盘后即可入库。
        if (feedBar.time + DAILY_CLOSE_OFFSET_MS > at) continue;
        records.push(bar(
          feedBar.time,
          feedBar.open,
          feedBar.high,
          feedBar.low,
          feedBar.close,
          feedBar.volume,
          feedBar.quoteVolume,
        ));
      }
      const last = records.at(-1);
      return {
        records,
        ...(last === undefined ? {} : { nextFrom: last.eventTime + timeframeMs('1d') }),
      };
    },

    classifyError: classifyTencentLakeError,
  };
}
