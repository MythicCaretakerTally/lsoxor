// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 本插件的字典选择与「当前语言」。
 *
 * 自选列的标题拿不到 `HomeCardProps.locale`，只跟 `locale` 服务；服务缺席时按中文。
 *
 * @module dsh-invest-provider-tencent-finance/client/locale
 */

import type { LocaleFace } from 'dsh-invest/client/service';
import { DICT_EN } from './i18nEn.ts';
import { DICT_ZH, type DictKey } from './i18nZh.ts';

/** 是否英文界面（与首页的 `CardFrame` / `DetailStack` 一致，只认 `en`）。 */
export function isEnglish(locale: string | undefined): boolean {
  return locale === 'en';
}

/** 文案函数。 */
export type Translate = (key: DictKey, params?: Readonly<Record<string, string | number>>) => string;

/** 按语言取文案函数，并展开 `{name}` 占位符。 */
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
    // 订阅不上就只在设置时读一次。
  }
}

/** 用当前语言翻译（标题与不跟 `ctx` 的地方用它）。 */
export function translateNow(): Translate {
  return translator(active);
}
