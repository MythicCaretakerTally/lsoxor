/**
 * 北京时间下的日期窗口。
 *
 * 上游的 `startDate`/`endDate` 是**北京时间**的自然日，而宿主进程可能在任意时区；
 * 用 `toISOString()` 直接切会差一天（UTC 的 16:00 之后就是北京的第二天）。
 *
 * @module dsh-invest-provider-lixinger/host/clock
 */

/** 北京时间的固定偏移（没有夏令时，所以不需要时区库）。 */
const BEIJING_OFFSET_MS = 8 * 3_600_000;

/**
 * 毫秒时间戳 → 北京时间自然日。
 * @param at - 毫秒时间戳。
 * @returns `YYYY-MM-DD`。
 */
export function beijingDate(at: number): string {
  return new Date(at + BEIJING_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * 取最近一条数据用的日期窗口。
 *
 * 给一个 30 天的窗口 + `limit: 1`：今天可能不是交易日，也可能上游还没更新；
 * 节假日最长也就十来天，30 天足够兜住，又不会把整段历史拉回来。
 * @param now - 毫秒时间戳。
 * @param days - 窗口长度；缺省 30。
 * @returns `startDate` / `endDate`（都是北京时间自然日）。
 */
export function latestWindow(now: number, days = 30): { startDate: string; endDate: string } {
  return {
    startDate: beijingDate(now - days * 86_400_000),
    endDate: beijingDate(now),
  };
}
