// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 字典、插值与语言面持有者。
 *
 * 装了 `ctx.locale` 时走它的 `bind`;没装时走本地 en/zh 字典。两条路径对同一份
 * key 给同一句话 —— 页面不能因为语言服务晚到而变成一片 key。
 *
 * @module dsh-invest-schedule/client/i18n
 */

import { SCHEDULE_NAMESPACE } from '../shared/constants.ts';
import type { LocaleFace } from './types.ts';
import { DICT_EN } from './i18nEn.ts';
import { DICT_ZH, type DictKey } from './i18nZh.ts';

export { DICT_EN, DICT_ZH, type DictKey };

/** 本插件的 locale 命名空间。 */
export const NAMESPACE = SCHEDULE_NAMESPACE;

/** 没有语言服务时的默认语言。 */
export const DEFAULT_LOCALE = 'en';

/** 翻译函数。 */
export type Translate = (key: string, params?: Record<string, string | number>) => string;

const DICTS: Record<string, Record<string, string>> = { zh: DICT_ZH, en: DICT_EN };

/**
 * `{name}` 插值;缺的参数原样保留,便于一眼看出漏传。
 * @param template - 模板。
 * @param params - 参数。
 * @returns 插值后的字符串。
 */
export function interpolate(template: string, params?: Record<string, string | number>): string {
  if (params === undefined) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    (Object.hasOwn(params, name) ? String(params[name]) : match));
}

/** 没有语言服务时的翻译。 */
export function fallbackTranslate(key: string, params?: Record<string, string | number>): string {
  const template = DICTS[DEFAULT_LOCALE]?.[key] ?? key;
  return interpolate(template, params);
}

/**
 * 绑一个命名空间的翻译,并兜住未命中的 key。
 * @param face - 语言面(可缺席)。
 * @param namespace - 命名空间。
 * @returns 翻译函数。
 */
export function boundTranslate(face: LocaleFace | undefined, namespace = NAMESPACE): Translate {
  if (face === undefined) return fallbackTranslate;
  const bound = face.bind(namespace);
  return (key, params) => {
    try {
      const translated = bound(key, params);
      return translated === key ? fallbackTranslate(key, params) : translated;
    } catch {
      return fallbackTranslate(key, params);
    }
  };
}

/** 当前语言 id;语言面缺席时按默认值。 */
export function localeIdOf(face: LocaleFace | undefined): string {
  try {
    const snapshot = face?.getSnapshot();
    return snapshot?.active ?? snapshot?.locale ?? DEFAULT_LOCALE;
  } catch {
    return DEFAULT_LOCALE;
  }
}

/** 语言面的可观察持有者(服务可能比页面晚到)。 */
export interface LocaleSource {
  subscribe(listener: () => void): () => void;
  getSnapshot(): LocaleFace | undefined;
  set(face: LocaleFace | undefined): void;
}

/** 造一个空的持有者。 */
export function createLocaleSource(): LocaleSource {
  let face: LocaleFace | undefined;
  const listeners = new Set<() => void>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot: () => face,
    set(next) {
      if (next === face) return;
      face = next;
      for (const listener of [...listeners]) {
        try {
          listener();
        } catch {
          /* 订阅者抛错不该带走持有者 */
        }
      }
    },
  };
}

/** 非组件路径的翻译。 */
export function translateWith(
  source: LocaleSource,
  key: string,
  params?: Record<string, string | number>,
): string {
  return boundTranslate(source.getSnapshot())(key, params);
}

/** 已知处理器的展示名;未知处理器原样显示 id。 */
export function handlerLabel(t: Translate, handler: string): string {
  const key = `handler.${handler}`;
  const translated = t(key);
  return translated === key ? handler : translated;
}
