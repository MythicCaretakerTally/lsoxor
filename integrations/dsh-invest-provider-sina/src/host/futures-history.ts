// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 期货 / 贵金属的日线切面。
 *
 * 上游是新浪的两个 JSONP 端点（带 Referer 才稳定）：
 *
 *  · `InnerFuturesNewService.getDailyKLine?symbol=AU0` —— 中金所 / 上期所 / 大商所 /
 *    郑商所的连续合约，行是 `{ d, o, h, l, c, v }`；
 *  · `GlobalFuturesService.getGlobalFuturesDailyKLine?symbol=GC` —— 外盘，行是
 *    `{ date, open, high, low, close, volume }`。
 *
 * 两边的键名不同、代码也不同（`AU0` 与 `GC` 都不是行情端点的 `nf_` / `hf_` 写法），
 * 映射见 `shared/futures.ts`。上游只有日线，周/月在这里从日线聚合（规则与 sse/szse
 * 完全一致：桶起点、open 首根、close 末根、high/low 极值、volume 求和）。
 *
 * 这条切面只回答「这段日线是什么」，连接/重试/缓存属于核心的 Router。
 *
 * @module dsh-invest-provider-sina/host/futures-history
 */

import type { Bar, EgressPort, HistoryFacet, HistoryQuery } from 'dsh-invest';
import { SINA_REFERER, USER_AGENT } from '../shared/datasets.ts';
import { sinaFuturesHistoryOf } from '../shared/futures.ts';

/** JSONP 端点前缀；`_dsh` 只是回调变量名，上游按最后一个 `/` 之后的路径分发。 */
const KLINE_BASE = 'https://stock2.finance.sina.com.cn/futures/api/jsonp.php/var%20_dsh=/';

/** 两条上游服务的方法名。 */
const SERVICES = {
  inner: 'InnerFuturesNewService.getDailyKLine',
  global: 'GlobalFuturesService.getGlobalFuturesDailyKLine',
} as const;

/** 一天。时间戳都是 UTC 零点，按整天相减不会漂。 */
const DAY_MS = 86_400_000;

/** 能由日线聚合出来的周期。 */
type AggregateTimeframe = 'W' | 'M';

/** 上游一行的两种写法。 */
interface RawRow {
  readonly date?: unknown;
  readonly d?: unknown;
  readonly open?: unknown;
  readonly o?: unknown;
  readonly high?: unknown;
  readonly h?: unknown;
  readonly low?: unknown;
  readonly l?: unknown;
  readonly close?: unknown;
  readonly c?: unknown;
  readonly volume?: unknown;
  readonly v?: unknown;
}

/** 对象但不是数组。 */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/**
 * 从 JSONP 文本里取出数组正文。
 *
 * 响应形如 `/*<script>…</script>*\/\nvar _dsh=([{…},{…}]);`，外面还套着上游的
 * 反爬跳转脚本。取**第一个 `[` 到最后一个 `]`** 就够了，且不会把前面那段脚本里的
 * 方括号算进来（脚本里没有数组字面量，但即使有，`lastIndexOf(']')` 仍锁定正文）。
 * @param body - 出站响应体（非 JSON 时核心保留原文）。
 * @returns 解析后的数组。
 * @throws 响应不是文本或没有 JSON 数组时抛错。
 */
export function parseJsonpArray(body: unknown): readonly unknown[] {
  if (typeof body !== 'string') throw new Error('新浪期货 K 线响应不是文本。');
  const start = body.indexOf('[');
  const end = body.lastIndexOf(']');
  if (start < 0 || end <= start) throw new Error('新浪期货 K 线响应里没有 JSON 数组。');
  const parsed: unknown = JSON.parse(body.slice(start, end + 1));
  if (!Array.isArray(parsed)) throw new Error('新浪期货 K 线响应不是数组。');
  return parsed;
}

/** 数字字段：上游给字符串也认；空串/占位符拒绝（否则会被画成 0）。 */
function numberOf(value: unknown, where: string): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  throw new Error(`新浪期货 K 线 ${where} 不是数字：${String(value)}`);
}

/** `YYYY-MM-DD` → 该日 `00:00 UTC`；坏日期拒绝，不让它滚到下一天。 */
function timeOf(raw: unknown): number {
  const text = typeof raw === 'string' ? raw.trim() : '';
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (match === null) throw new Error(`新浪期货 K 线日期形状不符：${String(raw)}`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const time = Date.UTC(year, month - 1, day);
  const date = new Date(time);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new Error(`新浪期货 K 线日期不合法：${text}`);
  }
  return time;
}

/** 一行 → 一根日线；内盘与外盘的键名二选一。 */
function barOf(row: RawRow): Bar {
  const close = row.close ?? row.c;
  const open = row.open ?? row.o;
  const high = row.high ?? row.h;
  const low = row.low ?? row.l;
  if (close === undefined || open === undefined || high === undefined || low === undefined) {
    throw new Error('新浪期货 K 线行缺开高低收。');
  }
  const volume = row.volume ?? row.v;
  const volumeValue = volume === undefined ? undefined : numberOf(volume, 'volume');
  return {
    eventTime: timeOf(row.date ?? row.d) as Bar['eventTime'],
    open: numberOf(open, 'open'),
    high: numberOf(high, 'high'),
    low: numberOf(low, 'low'),
    close: numberOf(close, 'close'),
    ...(volumeValue === undefined ? {} : { volume: volumeValue }),
  };
}

/** 周期起点（UTC 零点）。 */
function bucketStartOf(time: number, timeframe: AggregateTimeframe): number {
  if (timeframe === 'M') {
    const date = new Date(time);
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
  }
  // ISO 周从周一开始：getUTCDay() 的 0 是周日。
  return time - ((new Date(time).getUTCDay() + 6) % 7) * DAY_MS;
}

/** 一根 K 线覆盖区间的右端（开区间）。 */
export function bucketEndOf(time: number, timeframe: 'D' | AggregateTimeframe): number {
  if (timeframe === 'D') return time + DAY_MS;
  if (timeframe === 'W') return time + 7 * DAY_MS;
  const date = new Date(time);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
}

/**
 * 日线 → 周线 / 月线。
 *
 * 与 sse / szse 的聚合同一条规则；输入乱序先排序，整桶没有成交量时不输出
 * `volume`（给 0 会变成「零成交」）。
 * @param bars - 日线。
 * @param timeframe - 周或月。
 * @returns 升序聚合结果。
 */
export function aggregateBars(bars: readonly Bar[], timeframe: AggregateTimeframe): Bar[] {
  const out: Array<{ eventTime: number; open: number; high: number; low: number; close: number; volume?: number }> = [];
  for (const bar of [...bars].sort((a, b) => a.eventTime - b.eventTime)) {
    const time = bucketStartOf(bar.eventTime, timeframe);
    const last = out[out.length - 1];
    if (last === undefined || last.eventTime !== time) {
      out.push({
        eventTime: time,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        ...(bar.volume === undefined ? {} : { volume: bar.volume }),
      });
      continue;
    }
    last.high = Math.max(last.high, bar.high);
    last.low = Math.min(last.low, bar.low);
    last.close = bar.close;
    if (bar.volume !== undefined) last.volume = (last.volume ?? 0) + bar.volume;
  }
  return out.map((bar) => ({ ...bar, eventTime: bar.eventTime as Bar['eventTime'] }));
}

/**
 * 造 `sina.futures` 的 history 切面。
 * @param baseUrl - 端点前缀（测试/代理镜像可换）。
 * @returns history 切面。
 */
export function sinaFuturesHistoryFacet(baseUrl: string = KLINE_BASE): HistoryFacet {
  return {
    caps: {
      markets: ['stock'],
      timeframes: ['1d', '1w', '1M'],
      pageSize: 2000,
      adjust: ['none'],
      notCoveredStatus: [],
      // 期货连续合约借 `stock` 市场轴存在（`future` 要逐合约的到期/结算），
      // 分组按品种走：它和个股/ETF 互相答不了对方的代码。
      planes: { stock: 'future:global' },
    },
    async fetch(q: HistoryQuery, port: EgressPort) {
      const id = q.series.symbol.trim().toLowerCase();
      const target = sinaFuturesHistoryOf(id);
      if (target === undefined) throw new Error(`${id} 不是新浪期货认的品种。`);
      const timeframe = q.series.timeframe;
      if (timeframe !== '1d' && timeframe !== '1w' && timeframe !== '1M') {
        throw new Error(`sina.futures 不支持周期 ${String(timeframe)}。`);
      }
      const url = `${baseUrl}${SERVICES[target.service]}?symbol=${target.symbol}`;
      const response = await port.fetchJson(url, {
        headers: { referer: SINA_REFERER, 'user-agent': USER_AGENT },
      });
      if (response.status < 200 || response.status >= 300) {
        throw new Error(`新浪期货 K 线返回 HTTP ${response.status}。`);
      }
      const rows = parseJsonpArray(response.body);
      const daily = rows
        .map((row) => recordOf(row) as RawRow | undefined)
        .filter((row): row is RawRow => row !== undefined)
        .map(barOf)
        .sort((a, b) => a.eventTime - b.eventTime);
      const bars = timeframe === '1d' ? daily : aggregateBars(daily, timeframe === '1w' ? 'W' : 'M');
      const from = q.from ?? 0;
      const to = q.to ?? Date.now();
      const limit = Math.max(1, Math.min(2000, Math.floor(q.limit ?? 2000)));
      const inside = bars.filter((bar) => bar.eventTime <= to
        && bucketEndOf(bar.eventTime, timeframe === '1w' ? 'W' : timeframe === '1M' ? 'M' : 'D') > from);
      return { bars: inside.length > limit ? inside.slice(inside.length - limit) : inside };
    },
    classifyError(error) {
      if (error instanceof Error && /HTTP 429/.test(error.message)) return 'rate-limited';
      return undefined;
    },
  };
}
