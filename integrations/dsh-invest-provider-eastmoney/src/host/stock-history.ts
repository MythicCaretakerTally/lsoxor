/**
 * 港股 / 美股个股的 `push2his` K 线。
 *
 * 行情页的港美股报价来自新浪（`sina:hk` / `sina:us`），但新浪没有个股 K 线；
 * 东财的 `push2his` 有，且免 Key：
 *
 *  · 港股：`116.<5 位代码>`（`116.00700`）；
 *  · 美股：按交易所分三个市场号 —— `105` NASDAQ、`106` NYSE、`107` AMEX，
 *    `105.AAPL` / `106.BABA`。**一只票属于哪个市场，只有上游知道**，所以美股
 *    依次试三个；命中的那个结果会被本模块记住，后续同一标的只打一次。
 *
 * 周期按市场分开声明，因为上游不是每个市场都有分钟：
 *  · 港股有 5/15/30/60 分钟（`kline/get` 的 `klt`）；
 *  · 美股只有日/周/月，**没有分钟 K 线**；
 *  · 两者的 1 分钟都只有 `trends2`（最近 5 个交易日），见 `facets.ts`。
 *
 * @module dsh-invest-provider-eastmoney/host/stock-history
 */

import type { Bar, EgressPort, FeedBar, HistoryFacet, HistoryQuery, Resolution } from 'dsh-invest';
import { KLINE_BASE, KLINE_UT } from '../shared/descriptor.ts';
import { fetchEastmoneyTrends, parseEastmoneyKline } from './facets.ts';
import { classifyPacing, pacedFetchJson } from './pacing.ts';

/** 周期 → 上游 `klt`；1 分钟不在表里（它只有 `trends2`）。 */
const KLT: Readonly<Record<EastmoneyOverseasKind, Readonly<Record<string, number>>>> = {
  hk: { '5m': 5, '15m': 15, '30m': 30, '1h': 60, '1d': 101, '1w': 102, '1M': 103 },
  us: { '1d': 101, '1w': 102, '1M': 103 },
};

/** 各市场真有的周期；声明看不见的周期等于让用户点了才炸。 */
const TIMEFRAMES: Readonly<Record<EastmoneyOverseasKind, readonly Resolution[]>> = {
  hk: ['1m', '5m', '15m', '30m', '1h', '1d', '1w', '1M'],
  us: ['1m', '1d', '1w', '1M'],
};

/** 两套上游市场号。 */
const MARKETS = {
  hk: { codes: [116], label: '港股', timezone: 'Asia/Hong_Kong', valid: /^\d{5}$/ },
  us: { codes: [105, 106, 107], label: '美股', timezone: 'America/New_York', valid: /^[A-Z][A-Z0-9.-]{0,9}$/ },
} as const;

/** 这个 history 供哪个市场用。 */
export type EastmoneyOverseasKind = keyof typeof MARKETS;

const stampFormatters = new Map<string, Intl.DateTimeFormat>();

/**
 * epoch 毫秒 → 东财 `beg`/`end` 要的 `YYYYMMDD`（**市场本地**日期）。
 *
 * 不能用 UTC 日期：美股晚上 22:00 ET 已是 UTC 次日，`beg` 会跳过当天早盘。
 * @param value - epoch 毫秒。
 * @param timeZone - 市场时区。
 * @returns `YYYYMMDD`。
 */
function stampOf(value: number, timeZone: string): string {
  let formatter = stampFormatters.get(timeZone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    stampFormatters.set(timeZone, formatter);
  }
  const parts = formatter.formatToParts(new Date(value));
  const read = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? '';
  return `${read('year')}${read('month')}${read('day')}`;
}

/** 旧 `FeedBar` → 契约 `Bar`。 */
function toBar(bar: { time: number; open: number; high: number; low: number; close: number; volume?: number; quoteVolume?: number }): Bar {
  return {
    eventTime: bar.time as Bar['eventTime'],
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    ...(bar.volume === undefined ? {} : { volume: bar.volume }),
    ...(bar.quoteVolume === undefined ? {} : { amount: bar.quoteVolume }),
  };
}

/**
 * 美股代码 → 市场号的小缓存。
 *
 * 只记「已经探测成功的那个」，上限 512 条：一只票只试错一次，之后每次 K 线读取
 * 都直接命中。进程级、不落盘 —— 探测结果随上游变动重新学一次即可。
 */
const US_MARKET_OF = new Map<string, number>();
const US_CACHE_LIMIT = 512;

/** 记一条美股市场号；满了先清最旧的一半（Map 的插入序就是 FIFO）。 */
export function rememberUsMarketOf(symbol: string, market: number): void {
  if (US_MARKET_OF.size >= US_CACHE_LIMIT) {
    const drop = Math.ceil(US_CACHE_LIMIT / 2);
    let removed = 0;
    for (const key of US_MARKET_OF.keys()) {
      US_MARKET_OF.delete(key);
      if (++removed >= drop) break;
    }
  }
  US_MARKET_OF.set(symbol, market);
}

/**
 * 美股代码的候选市场号；探测成功的那个排第一。
 *
 * 分时（`trends2`）与 K 线（`kline/get`）共用这一份探测结果：同一只票在同一个
 * 进程里只试错一次。
 * @param symbol - 大写美股代码。
 * @returns `105/106/107` 的一个排列。
 */
export function usMarketCandidates(symbol: string): readonly number[] {
  const cached = US_MARKET_OF.get(symbol);
  const codes = MARKETS.us.codes;
  return cached === undefined ? codes : [cached, ...codes.filter((one) => one !== cached)];
}

/** 429 / 5xx 不该被当成「换一个市场号再试」——直接抛，让 Router 退避。 */
function isFatalUpstream(error: unknown): boolean {
  return error instanceof Error && /HTTP (429|5\d\d)/.test(error.message);
}

/**
 * 读一页 `kline/get`（日/周/月与港股 5–60 分钟）。
 * @param port - 出站端口。
 * @param input - 端点、secid、周期与窗口。
 * @returns 窗口内、离 `to` 最近的至多 `limit` 根。
 */
async function klinePage(
  port: EgressPort,
  input: {
    readonly baseUrl: string;
    readonly secid: string;
    readonly klt: number;
    readonly from: number;
    readonly to: number;
    readonly limit: number;
    readonly label: string;
    readonly timezone: string;
  },
): Promise<FeedBar[]> {
  const params = new URLSearchParams({
    secid: input.secid,
    ut: KLINE_UT,
    fields1: 'f1,f2,f3,f4,f5,f6',
    fields2: 'f51,f52,f53,f54,f55,f56,f57',
    klt: String(input.klt),
    fqt: '0',
    beg: input.from > 0 ? stampOf(input.from, input.timezone) : '0',
    end: input.to > 0 ? stampOf(input.to, input.timezone) : '20500101',
    lmt: String(input.limit),
  });
  const response = await pacedFetchJson(port, `${input.baseUrl}/api/qt/stock/kline/get?${params.toString()}`);
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`东方财富${input.label} K 线返回 HTTP ${response.status}。`);
  }
  const inside = parseEastmoneyKline(response.body)
    .filter((bar) => bar.time >= input.from && bar.time <= input.to);
  return inside.length > input.limit ? inside.slice(inside.length - input.limit) : inside;
}

/**
 * 造港美股个股的 history 切面。
 * @param kind - `hk` 用 `116.`，`us` 依次试 `105/106/107`。
 * @param baseUrl - 端点 origin（测试可换）。
 * @returns history 切面。
 */
export function eastmoneyOverseasHistoryFacet(
  kind: EastmoneyOverseasKind,
  baseUrl: string = KLINE_BASE,
): HistoryFacet {
  const meta = MARKETS[kind];
  return {
    caps: {
      markets: ['stock'],
      timeframes: [...TIMEFRAMES[kind]],
      pageSize: 1000,
      adjust: ['none'],
      notCoveredStatus: [],
      // 港股与美股是两套代码/时钟/上游市场号，互相不能顶替。
      planes: { stock: kind === 'us' ? 'stock:us' : 'stock:hk' },
    },
    async fetch(q: HistoryQuery, port: EgressPort) {
      const symbol = kind === 'us'
        ? q.series.symbol.trim().toUpperCase()
        : q.series.symbol.trim();
      if (!meta.valid.test(symbol)) throw new Error(`${symbol} 不是合法的${meta.label}代码。`);
      const timeframe = q.series.timeframe;
      if (!TIMEFRAMES[kind].includes(timeframe)) {
        throw new Error(`eastmoney ${meta.label}不支持周期 ${String(timeframe)}。`);
      }
      const klt = KLT[kind][timeframe];
      const limit = Math.max(1, Math.min(1000, Math.floor(q.limit ?? 1000)));
      const from = q.from ?? 0;
      const to = q.to ?? Date.now();

      const codes = kind === 'us' ? usMarketCandidates(symbol) : meta.codes;
      let lastError: unknown;
      let sawEmpty = false;
      for (const market of codes) {
        const secid = `${market}.${symbol}`;
        let parsed: FeedBar[];
        try {
          parsed = klt === undefined
            ? await fetchEastmoneyTrends({ port, baseUrl, secid, from, to, limit })
            : await klinePage(port, {
              baseUrl,
              secid,
              klt,
              from,
              to,
              limit,
              label: meta.label,
              timezone: meta.timezone,
            });
        } catch (error) {
          if (isFatalUpstream(error)) throw error;
          lastError = error;
          continue;
        }
        if (parsed.length === 0) {
          // 窗口内没有交易日 / 还没开盘都是合法空页;但要先把三个市场号试完,
          // 否则「美股这只票在别的交易所」会被误判成没有数据。
          sawEmpty = true;
          continue;
        }
        if (kind === 'us') rememberUsMarketOf(symbol, market);
        return { bars: parsed.map(toBar) };
      }
      if (sawEmpty) return { bars: [] };
      throw lastError instanceof Error
        ? lastError
        : new Error(`东方财富${meta.label} K 线取不到：${symbol}。`);
    },
    classifyError(error) {
      const paced = classifyPacing(error);
      if (paced !== undefined) return paced;
      if (error instanceof Error && /HTTP 429/.test(error.message)) return 'rate-limited';
      return undefined;
    },
  };
}

/** 测试用：清掉美股市场号缓存（模块级状态不能在用例之间串）。 */
export function resetOverseasMarketCache(): void {
  US_MARKET_OF.clear();
}
