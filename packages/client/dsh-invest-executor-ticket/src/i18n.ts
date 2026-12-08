// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 本包的翻译接缝。
 *
 * 依赖方向是 core → 本包,所以这里复述翻译函数的形状而不是 import 核心的 `i18n.ts`。
 * 生产路径上 `t` 由核心(再经 session-ui)传下来;本地字典只用于测试与缺省降级。
 *
 * @module dsh-invest-executor-ticket/i18n
 */

import { DICT_EN } from './i18nEn.ts';
import { DICT_ZH, type DictKey } from './i18nZh.ts';

export { DICT_EN, DICT_ZH, type DictKey };

/** 本包随界面持有的两种语言。 */
export type LocaleId = 'zh' | 'en';

/** 没有语言面时的默认语言(与核心一致)。 */
export const DEFAULT_LOCALE: LocaleId = 'en';

/** 翻译函数;`locale` 让价格/日期的区域格式跟着语言走。 */
export type Translate = ((key: string, params?: Record<string, string | number>) => string) & {
  readonly locale?: LocaleId;
};

const DICTS: Record<LocaleId, Record<string, string>> = { zh: DICT_ZH, en: DICT_EN };

/**
 * 按 `{name}` 语法插值;缺的占位符原样保留。
 * @param template - 模板。
 * @param params - 值。
 * @returns 插值后的字符串。
 */
export function interpolate(template: string, params?: Record<string, string | number>): string {
  if (params === undefined) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    (Object.hasOwn(params, name) ? String(params[name]) : match));
}

/**
 * 没有语言面时的翻译。
 * @param key - 字典 key。
 * @param params - 插值参数。
 * @returns 默认语言下的字符串。
 */
export function fallbackTranslate(key: string, params?: Record<string, string | number>): string {
  return interpolate(DICTS[DEFAULT_LOCALE][key] ?? key, params);
}

/**
 * 造一个本地字典的翻译函数(测试用)。
 * @param locale - 目标语言。
 * @returns 带 `.locale` 的翻译函数。
 */
export function translatorFor(locale: LocaleId): Translate {
  const dict = DICTS[locale];
  const translate = (key: string, params?: Record<string, string | number>): string =>
    interpolate(dict[key] ?? key, params);
  return Object.assign(translate, { locale });
}

/**
 * 翻译函数当前的语言;缺席时按默认语言算。
 * @param t - 翻译函数(可缺席)。
 * @returns 格式化数字时该用的语言。
 */
export function localeOf(t: Translate | undefined): LocaleId {
  return t?.locale ?? DEFAULT_LOCALE;
}

/**
 * `toLocaleString` 用的区域标签。
 * @param t - 翻译函数。
 * @returns `zh-CN` 或 `en-US`。
 */
export function numberLocale(t: Translate | undefined): string {
  return localeOf(t) === 'zh' ? 'zh-CN' : 'en-US';
}

/**
 * 本包的中文文案翻译函数。
 *
 * 公开组件的 `t` 都是可选的:生产路径由核心逐层传入(带当前语言),而单独挂载
 * (测试、story)时退回本包随界面发布的中文文案。这样「忘传 t」不会渲染出一屏
 * 字典 key,同时核心的接线仍由类型检查盯着。
 */
export const LOCAL_TRANSLATE: Translate = translatorFor('zh');
