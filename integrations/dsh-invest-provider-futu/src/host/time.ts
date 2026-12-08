// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/** 市场时区的本地串 ↔ epoch 毫秒（带 DST）。 */

const FORMATTERS = new Map<string, Intl.DateTimeFormat>();

function formatterOf(timeZone: string): Intl.DateTimeFormat {
  let formatter = FORMATTERS.get(timeZone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    });
    FORMATTERS.set(timeZone, formatter);
  }
  return formatter;
}

function offsetOf(timeZone: string, at: number): number {
  const parts = formatterOf(timeZone).formatToParts(new Date(at));
  const read = (type: Intl.DateTimeFormatPartTypes): number => Number(parts.find((one) => one.type === type)?.value ?? '0');
  const hour = read('hour') === 24 ? 0 : read('hour');
  return Date.UTC(read('year'), read('month') - 1, read('day'), hour, read('minute'), read('second')) - at;
}

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/;

/** 市场本地 `YYYY-MM-DD HH:mm:ss` → epoch 毫秒。 */
export function zonedMsOf(local: string, timeZone: string): number {
  const match = LOCAL.exec(local.trim());
  if (match === null) throw new Error(`时间格式不对：${local}`);
  const [, y, mo, d, h, mi, s] = match;
  const guess = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s));
  return guess - offsetOf(timeZone, guess);
}

/** epoch 毫秒 → 市场本地的 `YYYY-MM-DD`。 */
export function dateOf(ms: number, timeZone: string): string {
  const parts = formatterOf(timeZone).formatToParts(new Date(ms));
  const read = (type: Intl.DateTimeFormatPartTypes): string => parts.find((one) => one.type === type)?.value ?? '00';
  return `${read('year')}-${read('month')}-${read('day')}`;
}


/** epoch 毫秒 → 市场本地 `YYYY-MM-DD HH:mm:ss`（历史订单过滤条件要的格式）。 */
export function localTimeOf(ms: number, timeZone: string): string {
  const parts = formatterOf(timeZone).formatToParts(new Date(ms));
  const read = (type: Intl.DateTimeFormatPartTypes): string => parts.find((one) => one.type === type)?.value ?? '00';
  const hour = read('hour') === '24' ? '00' : read('hour');
  return `${read('year')}-${read('month')}-${read('day')} ${hour}:${read('minute')}:${read('second')}`;
}
