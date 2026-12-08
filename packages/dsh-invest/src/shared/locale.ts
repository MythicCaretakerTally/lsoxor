// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 语言与双语文案 —— 双半共享的**单一真源**。
 *
 * 为什么阶段文案不放进 `i18nZh/En.ts` 的扁平字典:阶段模型是**领域数据**,
 * 不是界面装饰 —— host 半通过 `GET /dsh-invest/stages` 把它原样发出去。
 * 放进字典就等于让 HTTP 契约依赖客户端的 i18n 实现。
 *
 * 另一条理由更实际:`LocalizedText` 的两个字段都**必填**。新增一个阶段或一条
 * 产出物时,少写任何一种语言都过不了类型检查 —— 这是编译期不变量,比测试更硬。
 * (harness 的 `LocalizedText` 是 `string | { en: string; [locale]: string }`,
 * `en` 必填、其余可选;这里刻意更严,因为内置语言集合是已知且封闭的。)
 * @module dsh-invest/shared/locale
 */

/** 本插件随包发布的语言。键必须与 `dsh-client-locale` 注册的字典键一致。 */
export const SUPPORTED_LOCALES = ['zh', 'en'] as const;

/** 内置语言 id。 */
export type LocaleId = (typeof SUPPORTED_LOCALES)[number];

/**
 * 回退语言。
 *
 * 与 harness 一致(它的回退链终点就是英文):机器可读的默认值不该随作者的母语变化,
 * 否则同一份数据在不同构建里解析出不同的语言。
 */
export const DEFAULT_LOCALE: LocaleId = 'en';

/** 一段双语文本。两种语言都必填 —— 见文件头那条编译期不变量。 */
export type LocalizedText = {
  readonly zh: string;
  readonly en: string;
};

/**
 * 判断一个值是不是内置语言 id。
 * @param value - 待判定的值。
 * @returns 是 `'zh'` 或 `'en'` 时为 true。
 */
export function isLocaleId(value: unknown): value is LocaleId {
  return value === 'zh' || value === 'en';
}

/**
 * 把一个**语言标签**归一化成内置语言 id。
 *
 * 接受 `zh`、`zh-CN`、`zh-Hans-CN`、`en-US` 这类 BCP 47 标签(按主语言子标签匹配),
 * 也接受 `?locale=` 里可能出现的任意大小写与下划线写法。无法判定时返回
 * {@link DEFAULT_LOCALE} —— **不做「读不懂就用中文」的降级**:那会让英文用户在
 * 一个恰好解析失败的请求上突然收到中文。
 * @param value - 语言标签(通常是 `Accept-Language` 的一项或 `?locale=` 的值)。
 * @returns 归一化后的语言 id。
 */
export function localeFrom(value: unknown): LocaleId {
  if (typeof value !== 'string') return DEFAULT_LOCALE;
  // 只取主语言子标签:BCP 47 用 `-` 分隔(下划线是历史写法,一样容错),
  // 而语言子标签一定是开头的连续字母。
  const primary = /^[a-z]+/.exec(value.trim().toLowerCase())?.[0];
  return isLocaleId(primary) ? primary : DEFAULT_LOCALE;
}

/**
 * 取出一段双语文本在目标语言下的字符串。
 *
 * 这里**不查字典**:数据自带两种语言,所以回退只在本对象内发生(缺语言时用英文)。
 * 界面装饰词才走 `ctx.locale` 的字典回退链。
 * @param text - 双语文本。
 * @param locale - 目标语言。
 * @returns 该语言下的字符串。
 */
export function resolveText(text: LocalizedText, locale: LocaleId): string {
  const value = text[locale];
  return value === '' ? text[DEFAULT_LOCALE] : value;
}
