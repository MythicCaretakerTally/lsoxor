// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 本包的翻译接缝。
 *
 * 依赖方向是 core → 本包,所以本包**不 import 核心的 `i18n.ts`**,只复述它的
 * 函数形状:核心把自己的 `Translate`(带 `.locale`)原样传下来,结构兼容即可。
 * 本地字典只用于测试与「调用方忘了传 t」的降级 —— 生产路径上 t 由核心注入,
 * 核心把三份 executor 字典并进自己的 `dsh-invest` 命名空间(见核心的 index.ts)。
 *
 * @module dsh-invest-executor-session-ui/i18n
 */

import { formatNumberText } from 'dsh-invest-executor-ui';
import { DICT_EN as ACTION_EN, DICT_ZH as ACTION_ZH } from 'dsh-invest-executor-action-ui';
import { DICT_EN as TICKET_EN, DICT_ZH as TICKET_ZH } from 'dsh-invest-executor-ticket';
import { COMMON_EN, DICT_EN } from './i18nEn.ts';
import { COMMON_ZH, DICT_ZH, type DictKey } from './i18nZh.ts';

export { DICT_EN, DICT_ZH, type DictKey };

/*
 * 本包的本地降级要覆盖整棵 executor 子树:票据与审批卡用的是各自包的字典,而
 * 调用方只传一个 `t`。生产路径上核心把三份字典并进同一个命名空间;测试/单独
 * 挂载时这里做同样的合并,否则一张票会渲染成 `executor.ticket.*` 的 key。
 */
/* `back` / `retry` 是宿主 `common` 词表；本地降级单独补一份，生产路径走宿主链。 */
const MERGED_ZH: Readonly<Record<string, string>> = { ...COMMON_ZH, ...DICT_ZH, ...TICKET_ZH, ...ACTION_ZH };
const MERGED_EN: Readonly<Record<string, string>> = { ...COMMON_EN, ...DICT_EN, ...TICKET_EN, ...ACTION_EN };

/** 本包随界面持有的两种语言。 */
export type LocaleId = 'zh' | 'en';

/** 没有语言面时的默认语言(与核心一致)。 */
export const DEFAULT_LOCALE: LocaleId = 'en';

/**
 * 翻译函数。
 *
 * `locale` 让日期/数字格式化跟着语言走:宿主只保证文案可翻,不保证
 * `toLocaleString` 的默认区域,所以两件事必须一起传。
 */
export type Translate = ((key: string, params?: Record<string, string | number>) => string) & {
  readonly locale?: LocaleId;
};

const DICTS: Record<LocaleId, Readonly<Record<string, string>>> = { zh: MERGED_ZH, en: MERGED_EN };

/**
 * 按 `{name}` 语法插值;缺的占位符原样保留(便于一眼看出漏传)。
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
 * @returns 默认语言下的字符串;key 不存在时返回 key 本身。
 */
export function fallbackTranslate(key: string, params?: Record<string, string | number>): string {
  return interpolate(DICTS[DEFAULT_LOCALE][key] ?? key, params);
}

/**
 * 造一个本地字典的翻译函数(测试与没有语言面的调用方用)。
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
 * @returns 格式化日期/数字时该用的语言。
 */
export function localeOf(t: Translate | undefined): LocaleId {
  return t?.locale ?? DEFAULT_LOCALE;
}

/**
 * 把语言 id 折成 `toLocaleString` 能用的 BCP 47 标签。
 * @param t - 翻译函数。
 * @returns `zh-CN` 或 `en-US`。
 */
export function dateLocale(t: Translate | undefined): string {
  return localeOf(t) === 'zh' ? 'zh-CN' : 'en-US';
}

/**
 * 数字格式化;`undefined` 折成占位符。
 * @param t - 翻译函数。
 * @param value - 数字。
 * @param digits - 小数位;缺省为两位。
 * @returns 千分位字符串。
 */
export function money(t: Translate | undefined, value: number | undefined, digits = 2): string {
  if (value === undefined || !Number.isFinite(value)) return '—';
  // 结算币的浮盈和敞口可能小于一分，不能把非零值显示成 0.00。
  const maximum = Math.abs(value) < 10 ** -digits ? Math.max(8, digits) : digits;
  return formatNumberText(value, dateLocale(t), maximum, digits);
}

/**
 * 本包的中文文案翻译函数。
 *
 * 公开组件的 `t` 都是可选的:生产路径由核心逐层传入(带当前语言),而单独挂载
 * (测试、story)时退回本包随界面发布的中文文案。这样「忘传 t」不会渲染出一屏
 * 字典 key,同时核心的接线仍由类型检查盯着。
 */
export const LOCAL_TRANSLATE: Translate = translatorFor('zh');
