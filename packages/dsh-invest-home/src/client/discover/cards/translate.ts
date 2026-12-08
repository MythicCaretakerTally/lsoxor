// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 卡片 body 的文案函数。
 *
 * 首页的卡片 body 一律走这里取字典：卡片与发现面其余部分共用一份字典，换语言时
 * 标题与 body 不会各走一套判断（`en-US` 这类值按 `en` 处理）。
 *
 * @module dsh-invest-home/client/discover/cards/translate
 */

import { DICT_EN } from '../../i18nEn.ts';
import { DICT_ZH, type DictKey } from '../../i18nZh.ts';

/** 文案函数。 */
export type Translate = (key: DictKey, params?: Readonly<Record<string, string | number>>) => string;

/**
 * 是否英文界面。
 * @param locale - 宿主语言。
 * @returns 英文时为 true。
 */
export function isEnglish(locale: string | undefined): boolean {
  return locale !== undefined && locale.toLowerCase().startsWith('en');
}

/**
 * 按语言取文案函数，并展开 `{name}` 占位符。
 * @param locale - 宿主语言；缺省中文。
 * @returns 文案函数。
 */
export function translator(locale: string | undefined): Translate {
  const dictionary: Readonly<Record<DictKey, string>> = isEnglish(locale) ? DICT_EN : DICT_ZH;
  return (key, params) => {
    const template = dictionary[key];
    if (params === undefined) return template;
    return template.replace(/\{(\w+)\}/g, (match, name: string) => {
      const value = params[name];
      return value === undefined ? match : String(value);
    });
  };
}
