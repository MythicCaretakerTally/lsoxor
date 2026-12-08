// free signals: https://194-242-56-10.sslip.io/m/gh
/** `values[]` → `Bar[]`；`status:'error'` 必须抛，不能当空页。 */

import type { Bar } from 'dsh-invest';

const DAY = 86_400_000;
const DATETIME = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/;

function timeOf(raw: string): number | undefined {
  const match = DATETIME.exec(raw.trim());
  if (match === null) return undefined;
  const [, year, month, day, hour = '0', minute = '0', second = '0'] = match;
  return Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second));
}

function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

export function barsOf(body: unknown, timeframe: string): Bar[] {
  const record = (body ?? {}) as Record<string, unknown>;
  if (record['status'] === 'error') {
    const code = record['code'];
    throw new Error(`Twelve Data ${String(code)}：${String(record['message'] ?? '')}`);
  }
  const values = record['values'];
  if (!Array.isArray(values)) return [];
  const byTime = new Map<number, Bar>();
  for (const row of values) {
    const item = row as Record<string, unknown>;
    const raw = item['datetime'];
    if (typeof raw !== 'string') continue;
    const millis = timeOf(raw);
    const open = numberOf(item['open']);
    const high = numberOf(item['high']);
    const low = numberOf(item['low']);
    const close = numberOf(item['close']);
    if (millis === undefined || open === undefined || high === undefined || low === undefined || close === undefined) continue;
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
