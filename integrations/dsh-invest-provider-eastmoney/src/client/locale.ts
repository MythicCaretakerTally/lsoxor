// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 本插件的字典选择与「当前语言」。
 *
 * 卡片拿得到宿主语言（`HomeCardProps.locale`），详情 tab 的**标题**拿不到
 * （`title()` 没有 `DetailContext`），所以语言还要从 `locale` 服务上跟一份；
 * 缺席时就按中文（key 集合的真源是 `DICT_ZH`）。
 *
 * @module dsh-invest-provider-eastmoney/client/locale
 */

import type { LocaleFace } from 'dsh-invest/client/service';
import { DICT_EN } from './i18nEn.ts';
import { DICT_ZH, type DictKey } from './i18nZh.ts';

/**
 * 是否英文界面。
 *
 * 与首页的 `CardFrame` / `DetailStack` 逐字一致（只认 `en`）：标题由它们画，若这里
 * 用 `startsWith('en')`，`en-US` 下会出现英文 body + 中文标题的撕裂。
 * @param locale - 宿主语言。
 * @returns 英文时为 true。
 */
export function isEnglish(locale: string | undefined): boolean {
  return locale === 'en';
}

/** 文案函数。 */
export type Translate = (key: DictKey, params?: Readonly<Record<string, string | number>>) => string;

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

/** 语言服务面在不在都行；只读它当前的活动语言。 */
let face: LocaleFace | undefined;
let unsubscribe: (() => void) | undefined;
let active = 'zh';

/** 语言面到达/离开；重复设置幂等。 */
export function setLocaleFace(next: LocaleFace | undefined): void {
  unsubscribe?.();
  unsubscribe = undefined;
  face = next;
  if (face === undefined) {
    active = 'zh';
    return;
  }
  const read = (): void => {
    try {
      active = face?.getSnapshot().active ?? 'zh';
    } catch {
      active = 'zh';
    }
  };
  read();
  try {
    unsubscribe = face.subscribe(read);
  } catch {
    // 订阅不上就只在设置时读一次：标题留在旧语言，不影响内容（内容走 ctx.locale）。
  }
}

/** 用当前语言翻译（titles 与不跟 ctx 的地方用它）。 */
export function translateNow(): Translate {
  return translator(active);
}
