// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 入口配置:loader 行 `config:` 与 Plugins 页表单的同一份 schema。
 *
 * 三个字段都随时可改(`.volatile()` 在线改不重挂 entry),所以**读它们必须走
 * {@link currentValue}`:`.volatile()` 解析出来是 cosmokit 的 `Volatile` 引用,
 * 直接读会得到 `{}`。
 *
 * 这里刻意**不放 API Key**:
 *  - 值进 profile 的 `config:` 是明文,而本包已经有官方凭据域的配置卡
 *    (`providerConfig`)与 Plugins 页上的秘密输入框(写同一个凭据域);
 *  - `apiKeyEnv` 只放**引用名**,值仍由凭据域 / `.env` / 启动环境持有。
 *
 * 生效时机:
 *  - `requestIntervalMs` / `catalogTtlMinutes` 每次请求重新读(客户端与目录缓存都收
 *    getter),在线改下一次就生效;
 *  - `apiKeyEnv` 下一次解析凭据就生效,不需要重启。
 *
 * @module dsh-invest-provider-infoway/config
 */

import z from '@deepseek-ai/schemastery';
import {
  DEFAULT_CATALOG_TTL_MINUTES,
  DEFAULT_REQUEST_INTERVAL_MS,
  KEY_REF,
} from './shared/descriptor.ts';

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
 * 渲染(而不是凭据引用选择器)。
 * @param field - 字段 schema。
 * @param role - `secret` / `credential-ref`。
 * @returns 标好(或原样)的字段 schema。
 */
export function roleField<S extends z>(field: S, role: 'secret' | 'credential-ref'): S {
  const apply = (field as unknown as { role?: (name: string) => S }).role;
  return typeof apply === 'function' ? apply.call(field, role) : field;
}

/** 入口配置 schema。字段逐个写出来(schemastery 要字面量字典)。 */
export const Config = z.object({
  apiKeyEnv: roleField(volatileField(z.string().default(KEY_REF).loose()), 'credential-ref'),
  requestIntervalMs: volatileField(z.number().default(DEFAULT_REQUEST_INTERVAL_MS).loose()),
  catalogTtlMinutes: volatileField(z.number().default(DEFAULT_CATALOG_TTL_MINUTES).loose()),
});

/** loader 行 `config:` 的形状(volatile 字段不是普通值)。 */
export interface ConfigInput {
  readonly apiKeyEnv?: unknown;
  readonly requestIntervalMs?: unknown;
  readonly catalogTtlMinutes?: unknown;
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
export interface InfowaySettings {
  /** 凭据引用名(不是值);空串归一成默认的 `INFOWAY_API_KEY`。 */
  readonly credentialRef: string;
  /** 请求之间的基线间隔(毫秒)。 */
  readonly requestIntervalMs: number;
  /** 目录缓存时长(分钟)。 */
  readonly catalogTtlMinutes: number;
}

/** 夹到一个闭区间;非有限数用默认值。 */
function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.round(parsed)));
}

/**
 * 把入口配置收窄成一份可用的选项。
 * @param config - loader 行 `config:`(可能为空)。
 * @returns 归一后的设置。
 */
export function readConfig(config: ConfigInput | undefined): InfowaySettings {
  const ref = currentValue(config?.apiKeyEnv);
  const text = typeof ref === 'string' ? ref.trim() : '';
  return {
    credentialRef: text === '' ? KEY_REF : text,
    requestIntervalMs: clampNumber(
      currentValue(config?.requestIntervalMs),
      DEFAULT_REQUEST_INTERVAL_MS,
      0,
      5_000,
    ),
    catalogTtlMinutes: clampNumber(
      currentValue(config?.catalogTtlMinutes),
      DEFAULT_CATALOG_TTL_MINUTES,
      0,
      10_080,
    ),
  };
}
