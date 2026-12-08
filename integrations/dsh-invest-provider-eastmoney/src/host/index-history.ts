/**
 * 指数/板块/全球指数的 `push2his` K 线切面。
 *
 * 市场页的指数卡与板块热点不再走腾讯（当前网络 501 WAF）；`push2his` 的
 * `secid=1.<code>` / `90.<BK>` / `100.<CODE>` 实测可用。
 *
 * 全球指数（日经 / 富时 / DAX / CAC）与沪深指数是**不同市场号**：东财把海外
 * 指数放在 `100.` 下，代码是 `N225` / `FTSE` / `GDAXI` / `FCHI` 这类字母串。
 * 腾讯只有恒生与美股三条，剩下四条以前只能画报价；这里补上同一个 `push2his`
 * 端点，不引入第二条上游。
 *
 * @module dsh-invest-provider-eastmoney/host/index-history
 */

import type { Bar, EgressPort, HistoryFacet, HistoryQuery } from 'dsh-invest';
import { KLINE_BASE, KLINE_UT } from '../shared/descriptor.ts';
import { fetchEastmoneyTrends } from './facets.ts';
import { parseEastmoneyKline } from './facets.ts';
import { classifyPacing, pacedFetchJson } from './pacing.ts';

/** 三类 K 线共享的周期表。 */
const KLT: Readonly<Record<string, number>> = { '1d': 101, '1w': 102, '1M': 103 };

/** K 线的种类 → 东财 secid 前缀、代码形状与错误文案。 */
const KINDS = {
  index: { secid: '1.', label: '指数', valid: /^\d{6}$/ },
  board: { secid: '90.', label: '板块', valid: /^BK\d{4}$/ },
  world: { secid: '100.', label: '全球指数', valid: /^[A-Z][A-Z0-9.]{1,9}$/ },
} as const;

/** 这条 history 供哪个种类用。 */
export type EastmoneyHistoryKind = keyof typeof KINDS;

/** 日期戳（东财 `beg/end` 用 `YYYYMMDD`）。 */
function stampOf(value: number): string {
  const date = new Date(value);
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}${m}${d}`;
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
 * 造指数/板块/全球指数 history。
 * @param kind - `index` 用 `1.`，`board` 用 `90.`，`world` 用 `100.`。
 * @param baseUrl - 端点 origin（测试可换）。
 * @returns history 切面。
 */
export function eastmoneyIndexHistoryFacet(
  kind: EastmoneyHistoryKind,
  baseUrl: string = KLINE_BASE,
): HistoryFacet {
  const meta = KINDS[kind];
  return {
    caps: {
      markets: ['stock'],
      // 全球指数跨时区，`trends2` 的本地裸串折不准，所以只有日周月。
      timeframes: kind === 'world' ? ['1d', '1w', '1M'] : ['1m', '1d', '1w', '1M'],
      pageSize: 1000,
      adjust: ['none'],
      notCoveredStatus: [],
      // 指数/板块与个股互斥：它们的 ticker 语法不同，谁也不能回答对方的请求。
      planes: { stock: kind === 'world' ? 'index:world' : kind === 'board' ? 'board:cn' : 'index:cn' },
    },
    async fetch(q: HistoryQuery, port: EgressPort) {
      const symbol = q.series.symbol.trim().toUpperCase();
      if (!meta.valid.test(symbol)) throw new Error(`${symbol} 不是合法的${meta.label}代码。`);
      const timeframe = q.series.timeframe;
      const klt = KLT[timeframe];
      const minute = timeframe === '1m';
      if (klt === undefined && !minute) {
        throw new Error(`eastmoney 不支持周期 ${String(timeframe)}。`);
      }
      const limit = Math.max(1, Math.min(1000, Math.floor(q.limit ?? 1000)));
      const from = q.from ?? 0;
      const to = q.to ?? Date.now();
      const secid = `${meta.secid}${symbol}`;
      if (minute) {
        const bars = await fetchEastmoneyTrends({ port, baseUrl, secid, from, to, limit });
        return { bars: bars.map(toBar) };
      }
      const params = new URLSearchParams({
        secid,
        ut: KLINE_UT,
        fields1: 'f1,f2,f3,f4,f5,f6',
        fields2: 'f51,f52,f53,f54,f55,f56,f57',
        klt: String(klt),
        fqt: '0',
        beg: from > 0 ? stampOf(from) : '0',
        end: to > 0 ? stampOf(to) : '20500101',
        lmt: String(limit),
      });
      const response = await pacedFetchJson(port, `${baseUrl}/api/qt/stock/kline/get?${params.toString()}`);
      if (response.status < 200 || response.status >= 300) {
        throw new Error(`东方财富${meta.label} K 线返回 HTTP ${response.status}。`);
      }
      const inside = parseEastmoneyKline(response.body).filter((bar) => bar.time >= from && bar.time <= to);
      const sliced = inside.length > limit ? inside.slice(inside.length - limit) : inside;
      return { bars: sliced.map(toBar) };
    },
    classifyError(error) {
      const paced = classifyPacing(error);
      if (paced !== undefined) return paced;
      if (error instanceof Error && /HTTP 429/.test(error.message)) return 'rate-limited';
      return undefined;
    },
  };
}
