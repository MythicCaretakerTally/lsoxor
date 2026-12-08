// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 字典注册表与本地回退翻译。
 *
 * 值取不到的 key 会沿 harness 的语言回退链落到英文,再落到 key 本身
 * (active → en → common → key)。这个模块只做汇总与**离线回退**。
 * @module dsh-invest/client/i18n
 */

import { DICT_EN as ACTION_UI_DICT_EN, DICT_ZH as ACTION_UI_DICT_ZH } from 'dsh-invest-executor-action-ui';
import { DICT_EN as SESSION_UI_DICT_EN, DICT_ZH as SESSION_UI_DICT_ZH } from 'dsh-invest-executor-session-ui';
import { DICT_EN as TICKET_DICT_EN, DICT_ZH as TICKET_DICT_ZH } from 'dsh-invest-executor-ticket';
import { DEFAULT_LOCALE, type LocaleId } from '../shared/locale.ts';
import { COMMON_EN, DICT_EN } from './i18nEn.ts';
import { COMMON_ZH, DICT_ZH } from './i18nZh.ts';

export { DICT_ZH, type DictKey } from './i18nZh.ts';
export { DICT_EN } from './i18nEn.ts';

/*
 * 执行会话的三块 UI（session-ui / ticket / action-ui）不是独立的 Cordis 插件，
 * 没有自己的 locale 注入点：核心把它们的字典并进 `dsh-invest` 命名空间注册。
 * **离线回退也必须用同一份合并字典** —— 否则没装 locale 插件的部署里，
 * `boundTranslate` 退到这里时只会命中核心自己的 key，正文会显示一屏
 * `executor.*`（harness 的 translate 只在装了语言服务时才会查 common 命名空间）。
 */
export const ALL_DICT_ZH: Readonly<Record<string, string>> = {
  ...DICT_ZH, ...SESSION_UI_DICT_ZH, ...TICKET_DICT_ZH, ...ACTION_UI_DICT_ZH,
};
export const ALL_DICT_EN: Readonly<Record<string, string>> = {
  ...DICT_EN, ...SESSION_UI_DICT_EN, ...TICKET_DICT_EN, ...ACTION_UI_DICT_EN,
};

/*
 * `common` 命名空间归宿主的 locale 插件所有（`back` / `retry` / `cancel`…）。
 * 装了语言服务时，harness 的查找链会在 `dsh-invest` 未命中后自动查 `common`；
 * **离线回退没有这条链**，所以这里留一份只用于回退的本地副本。它刻意不并进
 * `ALL_DICT_*`（注册字典只放本插件自己的 key），common 的归属权仍在宿主。
 */


/**
 * 翻译函数。
 *
 * key 刻意声明为 `string` 而不是 `DictKey` 联合:`ctx.locale.bind()` 返回的就是
 * 这个签名,把这里收紧只会让每个调用点都需要一次断言,而收益是零(key 的完整性
 * 已经由两份字典之间的 `satisfies` 关系守住了)。
 */
export type Translate = ((key: string, params?: Record<string, string | number>) => string) & {
  /** 当前语言;没有语言服务时缺省(调用方按 `DEFAULT_LOCALE` 处理)。 */
  readonly locale?: LocaleId;
};

/** 按语言 id 索引的字典。 */
const DICTS: Record<LocaleId, Readonly<Record<string, string>>> = {
  zh: { ...COMMON_ZH, ...ALL_DICT_ZH },
  en: { ...COMMON_EN, ...ALL_DICT_EN },
};

/**
 * 一个按语言 id 的离线翻译器（详情图这类没有语言服务注入点的组件用）。
 * @param locale - 语言 id。
 * @returns `t`。
 */
export function translatorFor(locale: LocaleId): Translate {
  const dict = DICTS[locale] ?? DICTS[DEFAULT_LOCALE];
  const t = ((key: string, params?: Record<string, string | number>): string =>
    interpolate(dict[key] ?? key, params)) as Translate;
  (t as { locale?: LocaleId }).locale = locale;
  return t;
}

/**
 * 按 `{name}` 语法插值。
 *
 * ⚠️ 这套占位符语法是**照 harness 抄的**(`ctx.locale` 的 translate 用同一套),
 * 因为我们只在自己没有语言服务时才用它 —— 两条路径必须对同一份字典给出同一个
 * 结果,否则「装没装 locale 插件」会改变文案的渲染结果。`tests/client/i18n.spec.ts`
 * 断言两份字典的占位符集合一致,把这条约束钉在数据上。
 * @param template - 模板字符串。
 * @param params - 占位符的值;缺的占位符原样保留(便于一眼看出漏传)。
 * @returns 插值后的字符串。
 */
export function interpolate(template: string, params?: Record<string, string | number>): string {
  if (params === undefined) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    (Object.hasOwn(params, name) ? String(params[name]) : match));
}

/**
 * 选复数分支 key。
 *
 * en 与 zh 的 `one` 都只覆盖 1,其余(含 0)走 `other`。字典必须同时提供
 * `<key>.one` 与 `<key>.other`,否则缺的那条会在回退链里原样显示 key ——
 * 这也是为什么调用点只传根 key,由这里决定后缀。
 * @param key - 复数文案的根 key。
 * @param count - 决定 one/other 的数量。
 * @returns 带 `.one` 或 `.other` 后缀的 key。
 */
export function pluralKey(key: string, count: number): string {
  return count === 1 ? `${key}.one` : `${key}.other`;
}

/**
 * 没有语言服务时的翻译:走默认语言字典,并保留同一套插值语法。
 *
 * 为什么要有它:语言服务走延迟注入(见 `index.ts`),一个没有装
 * `@deepseek-ai/dsh-client-locale` 的部署仍然应该看到**英文界面**,而不是
 * 一堆 `settings.panelSwitch` 这样的 key。
 * @param key - 字典 key。
 * @param params - 插值参数。
 * @returns 默认语言下的字符串;key 不存在时返回 key 本身。
 */
export function fallbackTranslate(key: string, params?: Record<string, string | number>): string {
  // 用 DEFAULT_LOCALE 索引而不是写死 DICT_EN:默认语言改了这里自动跟上。
  const template = DICTS[DEFAULT_LOCALE][key] ?? key;
  return interpolate(template, params);
}
