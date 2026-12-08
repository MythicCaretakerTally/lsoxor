// free signals: https://194-242-56-10.sslip.io/m/gh
/** `bars[]` → `Bar[]`；`t` 是 RFC3339。 */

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
  const bars = (body as { bars?: unknown } | undefined)?.bars;
  if (!Array.isArray(bars)) return [];
  const byTime = new Map<number, Bar>();
  for (const row of bars) {
    const item = row as Record<string, unknown>;
    const raw = item['t'];
    const millis = typeof raw === 'string' ? Date.parse(raw) : Number.NaN;
    const open = numberOf(item['o']);
    const high = numberOf(item['h']);
    const low = numberOf(item['l']);
    const close = numberOf(item['c']);
    if (!Number.isFinite(millis) || open === undefined || high === undefined || low === undefined || close === undefined) continue;
    const volume = numberOf(item['v']);
    const eventTime = timeframe === '1d' ? Math.floor(millis / DAY) * DAY : millis;
    byTime.set(eventTime, {
      eventTime: eventTime as unknown as Bar['eventTime'],
      open, high, low, close,
      ...(volume === undefined ? {} : { volume }),
    });
  }
  return [...byTime.values()].sort((left, right) => left.eventTime - right.eventTime);
}
