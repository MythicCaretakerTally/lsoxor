// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/** 数组响应 → `Bar[]`；`date` 带时区偏移。 */

import type { Bar } from 'dsh-invest';

const DAY = 86_400_000;

function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

export function barsOf(body: unknown, timeframe: string): Bar[] {
  if (!Array.isArray(body)) {
    const detail = (body as { detail?: unknown } | undefined)?.detail;
    if (typeof detail === 'string') throw new Error(`Tiingo：${detail}`);
    return [];
  }
  const byTime = new Map<number, Bar>();
  for (const row of body) {
    const item = row as Record<string, unknown>;
    const raw = item['date'];
    const millis = typeof raw === 'string' ? Date.parse(raw) : Number.NaN;
    const open = numberOf(item['open']);
    const high = numberOf(item['high']);
    const low = numberOf(item['low']);
    const close = numberOf(item['close']);
    if (!Number.isFinite(millis) || open === undefined || high === undefined || low === undefined || close === undefined) continue;
    const volume = numberOf(item['volume']);
    const eventTime = timeframe === '1d' ? Math.floor(millis / DAY) * DAY : millis;
    byTime.set(eventTime, {
      eventTime: eventTime as unknown as Bar['eventTime'],
      open, high, low, close,
      ...(volume === undefined ? {} : { volume }),
    });
  }
  return [...byTime.values()].sort((left, right) => left.eventTime - right.eventTime);
}
