// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 纯格式化:金额、百分比、时间与时长。
 *
 * 全部接受显式 locale:调用方从 `LocaleHub` 拿当前语言,不读 document。
 * 读不到的数字约定是 `null`(不是 0),格式化器必须把 null 画成 `—`。
 * @module dsh-invest-executor-context/client/format
 */
import type { LocaleId } from './i18n.ts';

/** 千分位数字;小数位按量级收紧(权益两位,占比一位)。 */
export function formatNumber(value: number, locale: LocaleId, digits = 2): string {
  if (!Number.isFinite(value)) return '—';
  return value.toLocaleString(locale === 'zh' ? 'zh-CN' : 'en-US', {
    minimumFractionDigits: Math.min(digits, 2),
    maximumFractionDigits: digits,
  });
}

/**
 * 金额 + 币种。币种为空串时只画数字。
 * @param value - 数值。
 * @param currency - 币种代码(USDT / HKD / '');多币种由调用方先判。
 * @param locale - 语言。
 * @returns 可读金额。
 */
export function formatMoney(value: number | null, currency: string, locale: LocaleId): string {
  if (value === null) return '—';
  const text = formatNumber(value, locale);
  return currency === '' ? text : `${text} ${currency}`;
}

/** 带符号金额(盈亏);0 不带符号。 */
export function formatSigned(value: number | null, currency: string, locale: LocaleId): string {
  if (value === null) return '—';
  const sign = value > 0 ? '+' : '';
  return `${sign}${formatMoney(value, currency, locale)}`;
}

/** 百分比;0 到 1。 */
export function formatPct(value: number, locale: LocaleId): string {
  if (!Number.isFinite(value)) return '—';
  return `${formatNumber(value * 100, locale, 1)}%`;
}

/** 时钟:HH:mm:ss(24 小时制)。 */
export function formatClock(time: number, locale: LocaleId): string {
  return new Date(time).toLocaleTimeString(locale === 'zh' ? 'zh-CN' : 'en-US', { hour12: false });
}

/** 日期:用于动作事件的日分隔行。 */
export function formatDay(time: number, locale: LocaleId): string {
  return new Date(time).toLocaleDateString(locale === 'zh' ? 'zh-CN' : 'en-US', {
    month: 'short',
    day: 'numeric',
    weekday: 'short',
  });
}

/** 倒计时:mm:ss;超过一小时给 h:mm:ss。 */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const two = (value: number): string => String(value).padStart(2, '0');
  return hours > 0 ? `${hours}:${two(minutes)}:${two(seconds)}` : `${two(minutes)}:${two(seconds)}`;
}

/** 延迟:毫秒级给 ms,秒级给 s。 */
export function formatLatency(ms: number): string {
  return ms >= 1000 ? `${formatNumber(ms / 1000, 'en', 1)}s` : `${Math.round(ms)}ms`;
}
