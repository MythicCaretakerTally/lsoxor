// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 消息列表的时间文案：分组用自然日，行内用相对时间。
 *
 * 与图表轴的时间不同：这里说的是「多久以前」，不是行情时刻，所以按用户本地
 * 时区分组，不走 UTC。
 *
 * @module dsh-invest/client/outbox/time
 */

import type { LocaleId } from '../../shared/locale.ts';
import type { Translate } from '../i18n.ts';

const DAY = 86_400_000;

function tagOf(locale: LocaleId | undefined): string {
  return locale === 'zh' ? 'zh-CN' : 'en-US';
}

function startOfDay(value: number): number {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function dayDiff(value: number, now: number): number {
  return Math.round((startOfDay(now) - startOfDay(value)) / DAY);
}

function dateLabel(value: number, now: number, locale: LocaleId | undefined): string {
  const date = new Date(value);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return new Intl.DateTimeFormat(tagOf(locale), {
    ...(sameYear ? {} : { year: 'numeric' }),
    month: 'short',
    day: 'numeric',
  }).format(date);
}

/**
 * 分组标题：今天 / 昨天 / 日期。
 * @param iso - 消息时刻。
 * @param now - 当前时刻。
 * @param locale - 界面语言。
 * @param t - 翻译函数。
 * @returns 分组标题。
 */
export function groupLabelOf(iso: string, now: number, locale: LocaleId | undefined, t: Translate): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return '';
  const diff = dayDiff(at, now);
  if (diff === 0) return t('outbox.group.today');
  if (diff === 1) return t('outbox.group.yesterday');
  return dateLabel(at, now, locale);
}

/**
 * 行内时间：刚刚 / N 分钟前 / N 小时前 / 昨天 / 日期。
 * @param iso - 消息时刻。
 * @param now - 当前时刻。
 * @param locale - 界面语言。
 * @param t - 翻译函数。
 * @returns 一行时间文案。
 */
export function relativeTimeOf(iso: string, now: number, locale: LocaleId | undefined, t: Translate): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return '';
  const diff = Math.max(0, now - at);
  if (diff < 60_000) return t('outbox.time.now');
  if (diff < 3_600_000) return t('outbox.time.minutes', { count: Math.floor(diff / 60_000) });
  if (diff < DAY && dayDiff(at, now) === 0) return t('outbox.time.hours', { count: Math.floor(diff / 3_600_000) });
  if (dayDiff(at, now) === 1) return t('outbox.time.yesterday');
  return dateLabel(at, now, locale);
}
