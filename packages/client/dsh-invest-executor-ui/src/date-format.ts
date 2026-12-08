// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 订单卡 / 记录页的日期格式化。
 *
 * 与数字一样，`Intl.DateTimeFormat` 按 locale + 精度缓存：一张卡一次渲染只取一次
 * 时间，但 45 行的历史页会重复构造同一个格式化器。返回 `undefined` 让调用方决定
 * 占位符（不同界面用 `—` 或空串）。
 *
 * @module dsh-invest-executor-ui/date-format
 */

export type DateTextVariant = 'short' | 'full';

const FORMATS = new Map<string, Intl.DateTimeFormat>();

function formatterOf(locale: string, variant: DateTextVariant): Intl.DateTimeFormat {
  const key = `${locale}|${variant}`;
  const cached = FORMATS.get(key);
  if (cached !== undefined) return cached;
  const created = variant === 'full'
    ? new Intl.DateTimeFormat(locale, {
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
    })
    : new Intl.DateTimeFormat(locale, {
      month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
    });
  FORMATS.set(key, created);
  return created;
}

/**
 * 格式化一个时间戳。
 * @param time - epoch ms；`undefined` / 非有限值返回 `undefined`。
 * @param locale - `Intl.DateTimeFormat` 的 BCP 47 标签。
 * @param variant - `short`（MM/DD HH:mm）或 `full`（含年份与秒）。
 * @returns 本地时间文本。
 */
export function formatDateText(
  time: number | undefined,
  locale: string,
  variant: DateTextVariant = 'short',
): string | undefined {
  if (time === undefined || !Number.isFinite(time)) return undefined;
  return formatterOf(locale, variant).format(new Date(time));
}
