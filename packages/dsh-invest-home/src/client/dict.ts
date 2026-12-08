// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 内建页面的字典读取：按当前语言取中文或英文字典，并做 `{name}` 插值。
 *
 * 只服务首页自己的内建页面。provider 注册的 tab 用自己的命名空间，不从这里取词。
 *
 * @module dsh-invest-home/client/dict
 */

import { DICT_EN } from './i18nEn.ts';
import { DICT_ZH, type DictKey } from './i18nZh.ts';

/** 当前语言的字典。 */
export function dictOf(locale: string | undefined): Readonly<Record<DictKey, string>> {
  return locale?.toLowerCase().startsWith('en') === true ? DICT_EN : DICT_ZH;
}

/** 把 `{name}` 换成参数值；缺参数时保留占位符，便于定位漏传的那一项。 */
export function interp(template: string, params: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match: string, name: string) =>
    (Object.hasOwn(params, name) ? String(params[name]) : match));
}

/** 绑好语言的翻译函数。 */
export function dictTranslate(
  locale: string | undefined,
): (key: DictKey, params?: Record<string, string | number>) => string {
  const dict = dictOf(locale);
  return (key, params) => (params === undefined ? dict[key] : interp(dict[key], params));
}
