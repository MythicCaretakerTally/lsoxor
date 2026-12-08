/**
 * 入口配置:`baseUrl` 指向 Viben 部署(默认线上社区;本地开发改成 3000 端口的部署)。
 *
 * 与其它 provider 同一条纪律:字段 `.volatile()`(在线改不重挂)+ `.loose()`
 * (过期值降级为默认)。`.volatile()` 解析出来是 `Volatile` 引用,读当前值必须
 * `get()` —— 见 `currentValue`。
 *
 * 本包**不**在配置里存凭据:OAuth bearer 由 host 的本地缓存单独保管(0600,
 * 见 `host/session.ts`)。
 *
 * @module dsh-invest-provider-viben/config
 */

import z from '@deepseek-ai/schemastery';
import { DEFAULT_BASE_URL } from './shared/descriptor.ts';

/**
 * 在宿主真的提供 `.volatile()` 时标上它。
 * @param field - 字段 schema。
 * @returns 标好(或原样)的字段 schema。
 */
export function volatileField<S extends z>(field: S): S {
  const volatile = (field as unknown as { volatile?: () => S }).volatile;
  return typeof volatile === 'function' ? volatile.call(field) : field;
}

/** 入口配置 schema。 */
export const Config = z.object({
  baseUrl: volatileField(z.string().default(DEFAULT_BASE_URL).loose()),
  /** 点登录后用 host 的默认浏览器打开授权页;远程/SSH 会自动跳过。 */
  openBrowser: volatileField(z.boolean().default(true).loose()),
});

/** loader 行 `config:` 的形状(volatile 字段不是普通值)。 */
export interface ConfigInput {
  readonly baseUrl?: unknown;
  readonly openBrowser?: unknown;
}

/**
 * 从配置里读一项的**当前值**。
 * @param field - 配置字段(可能是 Volatile 引用)。
 * @returns 当前值。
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

/**
 * 归一一个 base URL:只接受 http/https,去掉查询/片段与尾斜杠;读不懂就用默认值。
 * @param raw - 配置原值。
 * @returns 可用的基址(不带尾斜杠)。
 */
export function normalizeBaseUrl(raw: unknown): string {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (text === '') return DEFAULT_BASE_URL;
  try {
    const url = new URL(text);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return DEFAULT_BASE_URL;
    url.hash = '';
    url.search = '';
    return url.toString().replace(/\/+$/, '');
  } catch {
    return DEFAULT_BASE_URL;
  }
}

/** 解析后的配置。 */
export interface VibenConfig {
  readonly baseUrl: string;
  readonly openBrowser: boolean;
}

/**
 * 把入口配置收窄成一份可用配置。
 * @param config - loader 行 `config:`(可空)。
 * @returns 配置。
 */
export function readConfig(config: ConfigInput | undefined): VibenConfig {
  const openBrowser = currentValue(config?.openBrowser);
  return {
    baseUrl: normalizeBaseUrl(currentValue(config?.baseUrl)),
    openBrowser: openBrowser !== false,
  };
}
