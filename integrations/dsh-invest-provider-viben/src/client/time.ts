// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 时间格式:相对时间(跟随语言),解析不了就什么都不显示而不是编一个日期。
 *
 * @module dsh-invest-provider-viben/client/time
 */

/** `Intl.RelativeTimeFormat` 的单位。 */
type RelativeUnit = 'second' | 'minute' | 'hour' | 'day' | 'month' | 'year';

/**
 * 相对现在的时间。
 * @param iso - ISO 时间串。
 * @param locale - 当前语言(缺省中文,与卡片/面板正文的缺省一致)。
 * @param now - 现在(测试注入)。
 * @returns 例如「3 小时前」;解析失败时空串。
 */
export function timeAgo(iso: string, locale?: string, now: number = Date.now()): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return '';
  const deltaSeconds = Math.round((at - now) / 1000);
  const absolute = Math.abs(deltaSeconds);
  let value = deltaSeconds;
  let unit: RelativeUnit = 'second';
  if (absolute >= 31_536_000) {
    value = Math.round(deltaSeconds / 31_536_000);
    unit = 'year';
  } else if (absolute >= 2_592_000) {
    value = Math.round(deltaSeconds / 2_592_000);
    unit = 'month';
  } else if (absolute >= 86_400) {
    value = Math.round(deltaSeconds / 86_400);
    unit = 'day';
  } else if (absolute >= 3_600) {
    value = Math.round(deltaSeconds / 3_600);
    unit = 'hour';
  } else if (absolute >= 60) {
    value = Math.round(deltaSeconds / 60);
    unit = 'minute';
  }
  try {
    return new Intl.RelativeTimeFormat(locale ?? 'zh', { numeric: 'auto' }).format(value, unit);
  } catch {
    return new Date(at).toLocaleDateString();
  }
}
