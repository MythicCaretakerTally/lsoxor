// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `stk_mins` 的解析：`trade_time`（`Asia/Shanghai` 本地裸串）→ epoch ms。
 *
 * 中国没有夏令时，固定 `+08:00` 折算即可。上游按**倒序**返回，这里统一升序并去重
 * （同刻留最后一条），再把 `vol`（股）与 `amount`（元）原样交给 `Bar`。
 *
 * @module dsh-invest-provider-tushare/host/minutes
 */

import type { Bar } from 'dsh-invest';
import { numberOf, optionalNumberOf } from './parse.ts';

const TRADE_TIME = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/;

/**
 * 本地时间串 → epoch 毫秒。
 * @param raw - 上游的 `trade_time`。
 * @param where - 错误消息里的来源。
 * @returns epoch 毫秒。
 */
function timeOf(raw: string, where: string): number {
  const match = TRADE_TIME.exec(raw.trim());
  if (match === null) throw new Error(`${where} 的时间不是 YYYY-MM-DD HH:mm:ss：${raw}`);
  const [, year, month, day, hour, minute, second] = match;
  const millis = Date.UTC(
    Number(year), Number(month) - 1, Number(day),
    Number(hour) - 8, Number(minute), Number(second),
  );
  if (!Number.isFinite(millis)) throw new Error(`${where} 的时间无法折算：${raw}`);
  return millis;
}

/**
 * 一行上游表格 → 一根 `Bar`。
 * @param rows - 上游 `data.items` 折成的行对象。
 * @param where - 错误消息里的来源。
 * @returns 升序、去重后的 bar。
 */
export function minuteBarsOf(
  rows: readonly Readonly<Record<string, unknown>>[],
  where: string,
): Bar[] {
  const byTime = new Map<number, Bar>();
  for (const row of rows) {
    const raw = row['trade_time'];
    if (typeof raw !== 'string') throw new Error(`${where} 缺 trade_time`);
    const eventTime = timeOf(raw, where);
    const open = numberOf(row['open'], `${where} 的 open`);
    const high = numberOf(row['high'], `${where} 的 high`);
    const low = numberOf(row['low'], `${where} 的 low`);
    const close = numberOf(row['close'], `${where} 的 close`);
    const volume = optionalNumberOf(row['vol'], `${where} 的 vol`);
    const amount = optionalNumberOf(row['amount'], `${where} 的 amount`);
    byTime.set(eventTime, {
      eventTime: eventTime as unknown as Bar['eventTime'],
      open, high, low, close,
      ...(volume === undefined ? {} : { volume }),
      ...(amount === undefined ? {} : { amount }),
    });
  }
  return [...byTime.values()].sort((left, right) => left.eventTime - right.eventTime);
}

/**
 * 窗口端点 → 上游的 `YYYY-MM-DD HH:mm:ss`（`Asia/Shanghai`）。
 * @param ms - epoch 毫秒。
 * @returns 本地时间串。
 */
export function minuteStampOf(ms: number): string {
  const local = new Date(ms + 8 * 3_600_000);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())} `
    + `${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}:${pad(local.getUTCSeconds())}`;
}
