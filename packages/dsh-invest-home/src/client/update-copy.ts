// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 更新文案的取值:把 store 的状态折成一行给界面用的文本。
 *
 * 标题解析刻意在这里重写一遍(而不是 value-import 核心的 `resolveUpdateTitle`):
 * 首页只许 `import type` 核心,多一行小函数比把核心打进首页产物便宜得多。
 *
 * @module dsh-invest-home/client/update-copy
 */

import type { InvestUpdateReceipt, InvestUpdateState } from './types.ts';
import type { Translate } from './i18n.ts';

/** bundle 标题:字符串原样用,语言表按当前语言挑,兜底包名。 */
export function updateTitleOf(
  title: string | Readonly<Record<string, string>> | undefined,
  name: string,
  locale: string | undefined,
): string {
  if (typeof title === 'string') return title.trim() === '' ? name : title;
  if (title === undefined) return name;
  return title[locale ?? ''] ?? title['zh'] ?? title['en'] ?? name;
}

/** 更新步骤 → 文案。 */
export function stepLabelOf(t: Translate, step: InvestUpdateState['step']): string {
  switch (step) {
    case 'checking': return t('update.step.checking');
    case 'removing': return t('update.step.removing');
    case 'installing': return t('update.step.installing');
    case 'restoring': return t('update.step.restoring');
    default: return t('update.updating');
  }
}

/**
 * 一次性提示的正文。
 * @param t - 翻译。
 * @param receipt - 结果。
 * @returns 一句话。
 */
export function receiptTextOf(t: Translate, receipt: InvestUpdateReceipt): string {
  switch (receipt.outcome) {
    case 'applied':
      return t('update.banner.applied', { version: receipt.to });
    case 'restart-required':
      return t('update.banner.restart', { version: receipt.to });
    case 'cancelled':
      return t('update.banner.cancelled');
    default:
      return receipt.restored === true
        ? t('update.banner.restored', { version: receipt.from })
        : t('update.banner.failed', { message: receipt.message ?? '' });
  }
}
