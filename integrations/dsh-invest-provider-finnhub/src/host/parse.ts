// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/** 上游 JSON → 契约形状：K 线、周/月聚合与通用取值。 */

import type { Bar } from 'dsh-invest';

const DAY = 86_400_000;

export function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

export function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

export function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

/** `Bar.eventTime` 的品牌类型转换；核心没有导出构造器。 */
export function barTime(value: number): Bar['eventTime'] {
  return Math.floor(value) as unknown as Bar['eventTime'];
}

/** UTC 周起点（周一 00:00）。 */
export function startOfUtcWeek(ms: number): number {
  const day = new Date(ms).getUTCDay();
  return ms - ((day + 6) % 7) * DAY;
}

/** UTC 月起点（1 日 00:00）。 */
export function startOfUtcMonth(ms: number): number {
  const date = new Date(ms);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
}

/**
 * `/stock/candle` → `Bar[]`。
 *
 * `{"s":"no_data"}` 是**合法的一页空数据**（区间里没有交易日），不是错误。
 * 日线按 UTC 日取整：上游把日线时间给在纽约午夜（04:00/05:00 UTC），
 * 契约要求 00:00 UTC。
 *
 * @param body - 上游 JSON。
 * @param timeframe - 请求的契约周期（`1d` 或分钟档）。
 * @returns 升序、按时间去重后的 K 线。
 */
export function barsOf(body: unknown, timeframe: string): Bar[] {
  const record = recordOf(body);
  if (record === undefined) return [];
  const status = record['s'];
  if (status === 'no_data') return [];
  if (status !== 'ok') return [];

  const times = record['t'];
  const closes = record['c'];
  const highs = record['h'];
  const lows = record['l'];
  const opens = record['o'];
  if (!Array.isArray(times) || !Array.isArray(closes) || !Array.isArray(highs)
    || !Array.isArray(lows) || !Array.isArray(opens)) {
    return [];
  }
  const volumes = Array.isArray(record['v']) ? record['v'] : [];
  const count = Math.min(times.length, closes.length, highs.length, lows.length, opens.length);
  const byTime = new Map<number, Bar>();
  for (let index = 0; index < count; index += 1) {
    const seconds = numberOf(times[index]);
    const open = numberOf(opens[index]);
    const high = numberOf(highs[index]);
    const low = numberOf(lows[index]);
    const close = numberOf(closes[index]);
    if (seconds === undefined || open === undefined || high === undefined
      || low === undefined || close === undefined) continue;
    const millis = seconds * 1000;
    if (!Number.isFinite(millis)) continue;
    const eventTime = timeframe === '1d' ? Math.floor(millis / DAY) * DAY : millis;
    const volume = numberOf(volumes[index]);
    byTime.set(eventTime, {
      eventTime: barTime(eventTime),
      open, high, low, close,
      ...(volume === undefined ? {} : { volume }),
    });
  }
  return [...byTime.values()].sort((left, right) => left.eventTime - right.eventTime);
}

/**
 * 日线 → 周/月线。
 *
 * 上游的 `W` / `M` 分辨率会把周锚在「那一周的第一个交易日」上（周一是假日的周
 * 就落到周二），跨请求不稳定；契约要求周期起点恒为 UTC 周一 / 1 日，所以自己聚合。
 *
 * @param bars - 升序日线。
 * @param timeframe - `1w` 或 `1M`。
 * @returns 升序周期线。
 */
export function aggregateBars(bars: readonly Bar[], timeframe: '1w' | '1M'): Bar[] {
  const buckets = new Map<number, { open: number; high: number; low: number; close: number; volume: number; hasVolume: boolean }>();
  for (const bar of bars) {
    const start = timeframe === '1w' ? startOfUtcWeek(bar.eventTime) : startOfUtcMonth(bar.eventTime);
    const bucket = buckets.get(start);
    if (bucket === undefined) {
      buckets.set(start, {
        open: bar.open, high: bar.high, low: bar.low, close: bar.close,
        volume: bar.volume ?? 0, hasVolume: bar.volume !== undefined,
      });
      continue;
    }
    bucket.high = Math.max(bucket.high, bar.high);
    bucket.low = Math.min(bucket.low, bar.low);
    bucket.close = bar.close;
    if (bar.volume !== undefined) {
      bucket.volume += bar.volume;
      bucket.hasVolume = true;
    }
  }
  return [...buckets.entries()]
    .sort(([left], [right]) => left - right)
    .map(([eventTime, bucket]) => ({
      eventTime: barTime(eventTime),
      open: bucket.open,
      high: bucket.high,
      low: bucket.low,
      close: bucket.close,
      ...(bucket.hasVolume ? { volume: bucket.volume } : {}),
    }));
}

/**
 * 裁窗口并取尾部 N 根。
 * @param bars - 升序 K 线。
 * @param from - 起始（含）。
 * @param to - 结束（含）。
 * @param limit - 最多几根。
 * @returns 尾部那一页。
 */
export function sliceWindow(bars: readonly Bar[], from: number, to: number, limit: number): Bar[] {
  const inside = bars.filter((bar) => bar.eventTime >= from && bar.eventTime <= to);
  return inside.length > limit ? inside.slice(inside.length - limit) : inside;
}

/** 一根线占的毫秒数（周/月用 7 / 31 天估算请求窗口）。 */
export function barSpanMs(timeframe: string): number {
  if (timeframe === '1d') return DAY;
  if (timeframe === '1w') return 7 * DAY;
  if (timeframe === '1M') return 31 * DAY;
  if (timeframe === '1h') return 3_600_000;
  return Number(timeframe.replace('m', '')) * 60_000;
}
