// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 余额、日期与失败码的展示格式。
 *
 * 金额用站点给的 `perUnit` / `symbol`;站点切到 tokens 展示时不再硬换算成钱。
 *
 * @module dsh-invest-ai/client/format
 */

import type { AiBalance, AiPlan, AiSubscription } from '../shared/wire.ts';
import type { Translate } from './i18n.ts';

/** 千分位。 */
function group(value: number): string {
  try {
    return new Intl.NumberFormat('en-US').format(value);
  } catch {
    return String(value);
  }
}

/** 额度 → 展示字符串。 */
export function formatQuota(quota: number, balance: AiBalance | undefined, t: Translate): string {
  if (balance === undefined) return '—';
  if (balance.display === 'tokens') return `${group(quota)} ${t('balance.tokens')}`;
  const perUnit = balance.perUnit > 0 ? balance.perUnit : 500_000;
  const money = (quota / perUnit) * (balance.rate ?? 1);
  return `${balance.symbol}${money.toFixed(2)}`;
}

/** 1 额度对应的展示货币;用于「1 额度 = …」的说明。 */
export function formatUnitRate(balance: AiBalance | undefined): string {
  if (balance === undefined || balance.display === 'tokens') return '—';
  const perUnit = balance.perUnit > 0 ? balance.perUnit : 500_000;
  const value = (1 / perUnit) * (balance.rate ?? 1);
  const digits = value >= 0.01 ? 2 : 6;
  return `${balance.symbol}${value.toFixed(digits)}`;
}

/** 套餐价格。 */
export function formatPrice(plan: AiPlan): string {
  const symbol = plan.currency === 'USD' ? '$' : '';
  return `${symbol}${plan.price.toFixed(2)}`;
}

/** 有效剩余额度:订阅优先,溢出允许时加钱包;不限量返回 unlimited。 */
export function effectiveRemaining(status: {
  readonly balance?: AiBalance;
  readonly subscription?: AiSubscription;
}): number | 'unlimited' {
  const wallet = status.balance?.remainingQuota ?? 0;
  const subscription = status.subscription;
  if (subscription === undefined) return wallet;
  if (subscription.amountTotal === 0) return 'unlimited';
  const sub = subscription.remaining >= 0 ? subscription.remaining : 0;
  return subscription.allowWalletOverflow === false ? sub : sub + wallet;
}

/** 订阅剩余比例(0–1);不限量或没有总额时 undefined。 */
export function subscriptionRatio(subscription: AiSubscription | undefined): number | undefined {
  if (subscription === undefined || subscription.amountTotal <= 0) return undefined;
  const used = Math.max(0, Math.min(subscription.amountUsed, subscription.amountTotal));
  return used / subscription.amountTotal;
}

/** 订阅剩余额度;不限量时 -1。 */
export function subscriptionRemaining(subscription: AiSubscription | undefined): number | undefined {
  if (subscription === undefined) return undefined;
  return subscription.amountTotal === 0 ? -1 : Math.max(0, subscription.amountTotal - subscription.amountUsed);
}

/** 时间戳(秒)→ 短日期。 */
export function formatDate(seconds: number | undefined, locale: string | undefined): string {
  if (seconds === undefined || seconds <= 0) return '—';
  const date = new Date(seconds * 1000);
  const now = new Date();
  const options: Intl.DateTimeFormatOptions = date.getFullYear() === now.getFullYear()
    ? { month: 'short', day: 'numeric' }
    : { year: 'numeric', month: 'short', day: 'numeric' };
  try {
    return new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en', options).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

/** 时间戳(毫秒)→ 相对时间。 */
export function formatRelative(at: number | undefined, locale: string | undefined): string {
  if (at === undefined) return '—';
  const delta = Math.round((at - Date.now()) / 1000);
  const abs = Math.abs(delta);
  const [value, unit] = abs < 60
    ? [delta, 'second']
    : abs < 3600
      ? [Math.round(delta / 60), 'minute']
      : abs < 86_400
        ? [Math.round(delta / 3600), 'hour']
        : [Math.round(delta / 86_400), 'day'];
  try {
    return new Intl.RelativeTimeFormat(locale === 'zh' ? 'zh-CN' : 'en', { numeric: 'auto' })
      .format(value, unit as Intl.RelativeTimeFormatUnit);
  } catch {
    return new Date(at).toISOString();
  }
}

/** 失败码 → 可读文案;未知码退回通用句。 */
export function failureText(t: Translate, code: string | undefined): string {
  if (code === undefined || code === '') return '';
  const key = `error.${code}`;
  const text = t(key);
  return text === key ? t('error.unknown') : text;
}

