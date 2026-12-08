// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 入口配置:loader 行 `config:` 与 Plugins 页表单的同一份 schema。
 *
 * 三个字段都是随时可改的(`.volatile()` 在线改不重挂 entry),所以**读它们必须走
 * {@link currentValue}**:`.volatile()` 解析出来是 cosmokit 的 `Volatile` 引用,
 * 直接读会得到 `{}`。`chat` 面同理 —— 引用名改了,下一次请求就用新名字。
 *
 * 但三者**生效时机不同**:`apiKey`/`apiKeyEnv` 每次请求重新解析;`intraday` 决定
 * manifest 的周期表,而 manifest 是注册期数据 —— 在线改它只改到下一次注册,要换
 * 周期表必须重新加载插件。README 与注册日志都写了这条。
 *
 * `apiKey` 是**明文逃生口**(`role('secret')` 让宿主把它当密码框),`apiKeyEnv` 才是
 * 正路:一个**引用名**,值由宿主凭据域/启动环境持有。本包不新增任何密钥存储。
 *
 * @module dsh-invest-provider-fmp/config
 */

import z from '@deepseek-ai/schemastery';
import { DEFAULT_API_KEY_ENV } from './shared/descriptor.ts';

/**
 * 在宿主真的提供 `.volatile()` 时标上它。
 * @param field - 待标记的字段 schema。
 * @returns 标好(或原样)的字段 schema。
 */
export function volatileField<S extends z>(field: S): S {
  const volatile = (field as unknown as { volatile?: () => S }).volatile;
  return typeof volatile === 'function' ? volatile.call(field) : field;
}

/**
 * 在宿主真的提供 `.role()` 时标上它。
 *
 * 老 schemastery 没有这个修饰符 —— 那时字段仍然能校验,只是设置页按普通文本框
 * 渲染(而不是密码框/凭据引用选择器)。
 * @param field - 字段 schema。
 * @param role - `secret` / `credential-ref`。
 * @returns 标好(或原样)的字段 schema。
 */
export function roleField<S extends z>(field: S, role: 'secret' | 'credential-ref'): S {
  const apply = (field as unknown as { role?: (name: string) => S }).role;
  return typeof apply === 'function' ? apply.call(field, role) : field;
}

/**
 * 入口配置 schema。
 *
 * 字段逐个写出来(schemastery 要字面量字典);「默认值/类型与读取端一致」由
 * `tests/config.spec.ts` 钉住。
 */
export const Config = z.object({
  apiKey: roleField(volatileField(z.string().default('').loose()), 'secret'),
  apiKeyEnv: roleField(volatileField(z.string().default(DEFAULT_API_KEY_ENV).loose()), 'credential-ref'),
  intraday: volatileField(z.boolean().default(false).loose()),
});

/** loader 行 `config:` 的形状(volatile 字段不是普通值)。 */
export interface ConfigInput {
  readonly apiKey?: unknown;
  readonly apiKeyEnv?: unknown;
  readonly intraday?: unknown;
}

/**
 * 从配置里读一项的**当前值**。
 *
 * `.volatile()` 字段是 `Volatile` 引用;更老的 schemastery 会解析成普通值。
 * 两条路径都通向「当前值」。
 * @param field - 配置字段。
 * @returns 当前值;引用读不出来时 undefined。
 */
export function currentValue(field: unknown): unknown {
  if (typeof field !== 'object' || field === null) return field;
  const get = (field as { get?: unknown }).get;
  if (typeof get !== 'function') return field;
  try {
    return (get as () => unknown).call(field);
  } catch {
    return undefined;
  }
}

/** 解析后的配置(每次请求重新读)。 */
export interface FmpConfig {
  /** 明文 Key;空串归一成 undefined。 */
  readonly literalApiKey?: string;
  /** 凭据引用名;空串保留(表示用户明确不要引用)。 */
  readonly credentialRef: string;
  /** 是否声明盘中周期(需要付费订阅);manifest 在注册期只读它一次。 */
  readonly intraday: boolean;
}

/**
 * 把入口配置收窄成一份可用的选项。
 * @param config - loader 行 `config:`(可能为空)。
 * @returns 归一后的选项。
 */
export function readConfig(config: ConfigInput | undefined): FmpConfig {
  const literal = currentValue(config?.apiKey);
  const ref = currentValue(config?.apiKeyEnv);
  const intraday = currentValue(config?.intraday);
  const text = typeof literal === 'string' ? literal.trim() : '';
  return {
    ...(text === '' ? {} : { literalApiKey: text }),
    credentialRef: typeof ref === 'string' ? ref.trim() : DEFAULT_API_KEY_ENV,
    // 只有显式 true 才打开:过期的 `"yes"` 一类值按关处理,而不是让周期表漂移。
    intraday: intraday === true,
  };
}
