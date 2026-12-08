// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 图表响应 → `Bar[]`。
 *
 * 上游的 `indicators.quote[0]` 是**按槽位对齐的四条数组**，非交易时段给 `null`。
 * 四个价里缺一个就丢整行（不补 0：0 是真实价格，补进去会在图上画出一根到底的针）。
 *
 * @module dsh-invest-provider-yahoo/host/parse
 */

import type { Bar } from 'dsh-invest';

const DAY = 86_400_000;

/** 上游明确拒绝时的错误；`kind` 直接喂给 `classifyError`。 */
export class YahooError extends Error {
  constructor(message: string, readonly kind: 'not-covered' | 'upstream-error') {
    super(message);
    this.name = 'YahooError';
  }
}

/** 读一个数，非有限值算缺失。 */
function numberOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * 一个响应里的所有 bar。
 * @param body - 上游 JSON。
 * @param timeframe - 契约周期（决定时间戳的取整口径）。
 * @returns 升序、去重后的 bar；窗口空时是空数组。
 */
export function barsOf(body: unknown, timeframe: string): Bar[] {
  const chart = (body as { chart?: Record<string, unknown> } | undefined)?.chart;
  if (chart === undefined) return [];

  const result = chart['result'];
  if (!Array.isArray(result) || result.length === 0) {
    const error = chart['error'];
    if (error !== undefined && error !== null) {
      const record = error as Record<string, unknown>;
      const code = typeof record['code'] === 'string' ? record['code'] : '';
      const description = typeof record['description'] === 'string' ? record['description'] : code;
      throw new YahooError(
        `Yahoo ${code === '' ? '错误' : code}: ${description}`,
        code === 'Not Found' ? 'not-covered' : 'upstream-error',
      );
    }
    return [];
  }

  const first = result[0] as Record<string, unknown> | undefined;
  const timestamps = first?.['timestamp'];
  if (!Array.isArray(timestamps) || timestamps.length === 0) return [];
  const quote = ((first?.['indicators'] as Record<string, unknown> | undefined)?.['quote'] as unknown[] | undefined)?.[0];
  if (quote === undefined || quote === null) return [];
  const series = quote as Record<string, unknown>;
  const column = (name: string): unknown[] => {
    const value = series[name];
    return Array.isArray(value) ? value : [];
  };
  const opens = column('open');
  const highs = column('high');
  const lows = column('low');
  const closes = column('close');
  const volumes = column('volume');

  const byTime = new Map<number, Bar>();
  for (let index = 0; index < timestamps.length; index += 1) {
    const seconds = numberOf(timestamps[index]);
    const open = numberOf(opens[index]);
    const high = numberOf(highs[index]);
    const low = numberOf(lows[index]);
    const close = numberOf(closes[index]);
    if (seconds === undefined || open === undefined || high === undefined || low === undefined || close === undefined) {
      continue;
    }
    const volume = numberOf(volumes[index]);
    const millis = seconds * 1000;
    const eventTime = timeframe === '1d' ? Math.floor(millis / DAY) * DAY : millis;
    // 上游偶发同一时刻两条（除权/补数），留后出现的那条。
    byTime.set(eventTime, {
      eventTime: eventTime as unknown as Bar['eventTime'],
      open,
      high,
      low,
      close,
      ...(volume === undefined ? {} : { volume }),
    });
  }

  return [...byTime.values()].sort((left, right) => left.eventTime - right.eventTime);
}
