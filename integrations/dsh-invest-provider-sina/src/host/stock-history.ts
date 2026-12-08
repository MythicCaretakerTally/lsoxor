// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 沪深代码 K 线：新浪 `getKLineData` 的 1m/5m/…/1d/1w。
 *
 * 上游是 JSON（不是期货那套 JSONP），行 `{ day, open, high, low, close, volume, amount }`。
 * `day` 对分钟是北京时间 `YYYY-MM-DD HH:mm:ss`，对日/周是 `YYYY-MM-DD`；这里按
 * UTC+8 折成 epoch，再按 `from/to` 过滤、留尾部。
 *
 * 1 分钟行带 `amount`，映射到契约的 `Bar.amount`（核心随后映射成
 * `FeedBar.quoteVolume`），分时的均价线由此而来；日/周没有 amount 就不给。
 *
 * @module dsh-invest-provider-sina/host/stock-history
 */

import type { Bar, EgressPort, HistoryCaps, HistoryFacet, HistoryQuery } from 'dsh-invest';
import { SINA_REFERER, USER_AGENT } from '../shared/datasets.ts';
import { SINA_STOCK_SCALE, sinaStockAccepts } from '../shared/stock.ts';

/** 端点前缀；测试/镜像可换。 */
const KLINE_BASE = 'https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData';

/** 上游一次最多认多少根；请求大了会截断，所以自己留上限。 */
const MAX_ROWS = 1023;

/** 上游一行。 */
interface RawRow {
  readonly day?: unknown;
  readonly open?: unknown;
  readonly high?: unknown;
  readonly low?: unknown;
  readonly close?: unknown;
  readonly volume?: unknown;
  readonly amount?: unknown;
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/**
 * `day` → epoch 毫秒。分钟按北京时间（UTC+8）；日/周按 UTC 零点（与其它日线源一致）。
 * @param raw - 上游 `day`。
 * @returns epoch；形状不符时 undefined。
 */
function timeOf(raw: unknown): number | undefined {
  const text = typeof raw === 'string' ? raw.trim() : '';
  const minute = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/u.exec(text);
  if (minute !== null) {
    const [, year, month, day, hour, minuteOfHour, second] = minute;
    return Date.UTC(
      Number(year), Number(month) - 1, Number(day),
      Number(hour) - 8, Number(minuteOfHour), Number(second ?? '0'),
    );
  }
  const date = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(text);
  if (date !== null) {
    return Date.UTC(Number(date[1]), Number(date[2]) - 1, Number(date[3]));
  }
  return undefined;
}

function barOf(row: RawRow): Bar | undefined {
  const time = timeOf(row.day);
  const open = numberOf(row.open);
  const high = numberOf(row.high);
  const low = numberOf(row.low);
  const close = numberOf(row.close);
  if (time === undefined || open === undefined || high === undefined || low === undefined || close === undefined) {
    return undefined;
  }
  const volume = numberOf(row.volume);
  const amount = numberOf(row.amount);
  return {
    eventTime: time as Bar['eventTime'],
    open, high, low, close,
    ...(volume === undefined ? {} : { volume }),
    ...(amount === undefined ? {} : { amount }),
  };
}

/**
 * `sina.cn` 的 history 切面。
 * @param options - 端点前缀、覆盖的市场与平面。
 * @returns history 切面。
 */
export function sinaStockHistoryFacet(options: {
  readonly base?: string;
  readonly markets?: readonly string[];
  readonly planes?: NonNullable<HistoryCaps['planes']>;
} = {}): HistoryFacet {
  const base = options.base ?? KLINE_BASE;
  return {
    caps: {
      markets: options.markets ?? ['stock'],
      timeframes: ['1m', '5m', '15m', '30m', '1h', '1d', '1w'],
      pageSize: MAX_ROWS,
      adjust: ['none'],
      planes: options.planes ?? { stock: 'stock:cn' },
    },
    async fetch(q: HistoryQuery, port: EgressPort) {
      const symbol = q.series.symbol.trim().toLowerCase();
      if (!sinaStockAccepts(symbol)) throw new Error(`${symbol} 不是新浪代码（sh/sz + 6 位）。`);
      const timeframe = q.series.timeframe;
      const scale = SINA_STOCK_SCALE[timeframe];
      if (scale === undefined) throw new Error(`sina.cn 不支持周期 ${String(timeframe)}。`);
      const limit = Math.max(1, Math.min(MAX_ROWS, Math.floor(q.limit ?? 300)));
      const datalen = Math.min(MAX_ROWS, Math.max(limit + 30, 300));
      const url = `${base}?symbol=${encodeURIComponent(symbol)}&scale=${scale}&ma=no&datalen=${datalen}`;
      const response = await port.fetchJson(url, {
        headers: { referer: SINA_REFERER, 'user-agent': USER_AGENT },
      });
      if (response.status < 200 || response.status >= 300) {
        throw new Error(`新浪 K 线返回 HTTP ${response.status}。`);
      }
      const rows = Array.isArray(response.body) ? response.body : [];
      const bars = rows
        .map((row) => recordOf(row) as RawRow | undefined)
        .filter((row): row is RawRow => row !== undefined)
        .map(barOf)
        .filter((bar): bar is Bar => bar !== undefined)
        .sort((left, right) => left.eventTime - right.eventTime);
      const from = q.from ?? 0;
      const to = q.to ?? Date.now();
      const inside = bars.filter((bar) => bar.eventTime >= from && bar.eventTime <= to);
      return { bars: inside.length > limit ? inside.slice(inside.length - limit) : inside };
    },
  };
}
