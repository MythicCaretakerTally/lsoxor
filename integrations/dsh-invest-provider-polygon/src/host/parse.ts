// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/** `results[]` → `Bar[]`；日线折到 `00:00 UTC`。 */

import type { Bar } from 'dsh-invest';

const DAY = 86_400_000;

function numberOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function barsOf(body: unknown, timeframe: string): Bar[] {
  const results = (body as { results?: unknown } | undefined)?.results;
  if (!Array.isArray(results)) return [];
  const byTime = new Map<number, Bar>();
  for (const row of results) {
    const record = row as Record<string, unknown>;
    const t = numberOf(record['t']);
    const open = numberOf(record['o']);
    const high = numberOf(record['h']);
    const low = numberOf(record['l']);
    const close = numberOf(record['c']);
    if (t === undefined || open === undefined || high === undefined || low === undefined || close === undefined) continue;
    const volume = numberOf(record['v']);
    const eventTime = timeframe === '1d' ? Math.floor(t / DAY) * DAY : t;
    byTime.set(eventTime, {
      eventTime: eventTime as unknown as Bar['eventTime'],
      open, high, low, close,
      ...(volume === undefined ? {} : { volume }),
    });
  }
  return [...byTime.values()].sort((left, right) => left.eventTime - right.eventTime);
}
