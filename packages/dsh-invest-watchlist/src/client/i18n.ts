// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 字典注册表、离线回退与插值。
 *
 * `{name}` 占位符语法沿用 harness —— 装了语言服务时走 `ctx.locale.bind`,
 * 没装时走 `fallbackTranslate`,两条路径必须对同一份字典给出同一个结果。
 * 否则「有没有 locale 插件」会改变文案渲染结果。
 *
 * @module dsh-invest-watchlist/client/i18n
 */

import type { LocaleFace } from './types.ts';
import { DICT_EN } from './i18nEn.ts';
import { DICT_ZH, type DictKey } from './i18nZh.ts';

export { DICT_EN, DICT_ZH, type DictKey };

/** 本插件的字典命名空间。 */
export const NAMESPACE = 'dsh-invest-watchlist';

/** 没有语言服务时的默认语言(与核心一致)。 */
export const DEFAULT_LOCALE = 'en';

/** 翻译函数。 */
export type Translate = (key: string, params?: Record<string, string | number>) => string;

/** 按语言 id 索引的字典。 */
const DICTS: Record<string, Record<string, string>> = { zh: DICT_ZH, en: DICT_EN };

/**
 * 按 `{name}` 语法插值。缺的占位符原样保留(便于一眼看出漏传)。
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
 * 没有语言服务时的翻译。
 * @param key - 字典 key。
 * @param params - 插值参数。
 * @returns 默认语言下的字符串;key 不存在时返回 key 本身。
 */
export function fallbackTranslate(key: string, params?: Record<string, string | number>): string {
  const template = DICTS[DEFAULT_LOCALE]?.[key] ?? key;
  return interpolate(template, params);
}

/**
 * 绑一个命名空间的翻译函数,并兜住未命中的 key。
 *
 * harness 的翻译未命中时原样返回 key;界面上显示 `surface.loading` 是不可接受的,
 * 所以命中不到就退到本地默认字典。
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

/** 语言面的可观察持有者(服务可能比 tab 晚到)。 */
export interface LocaleSource {
  subscribe(listener: () => void): () => void;
  getSnapshot(): LocaleFace | undefined;
  set(face: LocaleFace | undefined): void;
}

/**
 * 造一个语言面持有者。
 * @returns 空的持有者。
 */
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

/**
 * 非组件路径的翻译(tab 标题/guide 是回调,不是渲染)。
 * @param source - 持有者。
 * @param key - key。
 * @param params - 参数。
 * @returns 当前语言下的字符串。
 */
export function translateWith(
  source: LocaleSource,
  key: string,
  params?: Record<string, string | number>,
): string {
  return boundTranslate(source.getSnapshot())(key, params);
}
