// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 字典、回退与语言面持有者。
 *
 * 本包不是独立的 Cordis 语言插件:语言服务由宿主提供,可能晚到、也可能缺席。
 * 所以组件不直接读 `document.documentElement.lang`,只订阅这里的 hub:
 * 宿主语言面到达/切换时,页签文案与正文一起重画。
 *
 * @module dsh-invest-executor-context/client/i18n
 */

import { DICT_EN } from './i18nEn.ts';
import { DICT_ZH, type DictKey } from './i18nZh.ts';
import type { LocaleFace } from './types.ts';

export { DICT_EN, DICT_ZH, type DictKey };

/** 本插件的字典命名空间。 */
export const NAMESPACE = 'dsh-invest-executor-context';

/** 没有语言面时的默认语言(与核心 `shared/locale.ts` 一致)。 */
export type LocaleId = 'zh' | 'en';

/** 缺省语言。 */
export const DEFAULT_LOCALE: LocaleId = 'en';

/** 翻译函数:{name} 插值,缺 key 回退本地字典。 */
export type Translate = (key: string, params?: Record<string, string | number>) => string;

const DICTS: Record<LocaleId, Record<string, string>> = { zh: DICT_ZH, en: DICT_EN };

/**
 * `{name}` 插值;缺的占位符原样保留(便于一眼看出漏传)。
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
 * @param locale - 回退语言。
 * @returns 该语言下的字符串;key 不存在时原样返回。
 */
export function fallbackTranslate(key: string, params?: Record<string, string | number>, locale: LocaleId = DEFAULT_LOCALE): string {
  const template = DICTS[locale]?.[key] ?? key;
  return interpolate(template, params);
}

/** 语言面的可观察持有者;快照是递增版本号,供 `useSyncExternalStore` 用。 */
export interface LocaleHub {
  subscribe(listener: () => void): () => void;
  getSnapshot(): number;
  /**
   * 接上/摘掉语言面。
   * @param face - 语言面;undefined 表示降级到本地字典。
   */
  attach(face: LocaleFace | undefined): void;
  /** 当前语言下的文案。 */
  t: Translate;
  /** 当前语言 id;数字/日期格式化跟着它走。 */
  locale(): LocaleId;
}

/**
 * 造一个语言面持有者。
 * @param fallback - 语言面缺席时用的字典语言。
 * @returns 持有者。
 */
export function createLocaleHub(fallback: LocaleId = DEFAULT_LOCALE): LocaleHub {
  let face: LocaleFace | undefined;
  let version = 0;
  let offFace: (() => void) | undefined;
  const listeners = new Set<() => void>();
  const notify = (): void => {
    version += 1;
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        /* 一个订阅者抛错不该带走其它订阅者 */
      }
    }
  };
  const locale = (): LocaleId => {
    if (face === undefined) return fallback;
    try {
      const snapshot = face.getSnapshot();
      if (snapshot !== null && typeof snapshot === 'object') {
        const id = (snapshot as Record<string, unknown>)['locale'];
        if (id === 'zh' || id === 'en') return id;
      }
    } catch {
      /* 语言面的快照坏了就按回退语言算 */
    }
    return fallback;
  };
  const t: Translate = (key, params) => {
    if (face !== undefined) {
      try {
        const bound = face.bind(NAMESPACE);
        const text = bound(key, params);
        if (text !== key) return text;
      } catch {
        /* 语言面坏掉时回退本地字典 */
      }
    }
    return fallbackTranslate(key, params, fallback);
  };
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot: () => version,
    attach(next) {
      if (next === face) return;
      if (typeof offFace === 'function') offFace();
      offFace = undefined;
      face = next;
      if (next !== undefined) {
        try {
          offFace = next.subscribe(notify);
        } catch {
          offFace = undefined;
        }
      }
      notify();
    },
    t,
    locale,
  };
}

/**
 * 形状再证语言面。
 * @param value - `ctx.get('locale')` / 注入得到的原始值。
 * @returns 合法的语言面;形状不符时 undefined。
 */
export function localeFaceOf(value: unknown): LocaleFace | undefined {
  if (value === null || typeof value !== 'object') return undefined;
  const row = value as Record<string, unknown>;
  return typeof row['register'] === 'function'
    && typeof row['bind'] === 'function'
    && typeof row['subscribe'] === 'function'
    ? value as LocaleFace
    : undefined;
}
