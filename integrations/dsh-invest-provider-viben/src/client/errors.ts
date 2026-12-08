// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 机器码 → 界面文案。
 *
 * host 半只回机器码(它不知道界面语言),翻译在这里做。每个已知码都映射到一个
 * **有限**的字典 key,未知码统一落到 `error.unknown` —— 界面上不会出现裸码。
 *
 * @module dsh-invest-provider-viben/client/errors
 */

import type { Translate } from './i18n.ts';
import type { DictKey } from './i18nZh.ts';

/** 已知错误码 → 字典 key。 */
const ERROR_KEYS = {
  network: 'error.network',
  'login-required': 'error.login-required',
  'rate-limited': 'error.rateLimited',
  'feed-failed': 'error.feed-failed',
  'hot-failed': 'error.hot-failed',
  'too-large': 'error.unknown',
  'bad-json': 'error.unknown',
  'method-not-allowed': 'error.unknown',
  forbidden: 'error.unknown',
  'not-found': 'error.unknown',
  server: 'error.server',
} as const;

/**
 * 把错误码翻成一句话。
 * @param t - 翻译函数。
 * @param code - 机器码。
 * @returns 界面文案。
 */
export function errorText(t: Translate, code: string): string {
  const key = (ERROR_KEYS as Record<string, DictKey | undefined>)[code];
  return key === undefined ? t('error.unknown') : t(key);
}
