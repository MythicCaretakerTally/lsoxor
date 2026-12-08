// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * provider 配置的浏览器侧 HTTP 客户端。
 *
 * 与 `settings-api` 同一条纪律：请求头里的会话 id 在调用时读，响应先做形状再证，
 * 失败折成一句可读的 Error。**secret 值不会从这里返回**：宿主只给
 * `configured` / `source` / `masked`。
 *
 * @module dsh-invest/client/provider-config-api
 */

import { withSessionHeader } from './session.ts';
import type { FetchLike, FetchResponseLike } from './shell.ts';
import type { ProviderConfigView } from '../shared/provider-config.ts';

const DEFAULT_TIMEOUT_MS = 10_000;

/** 列表结果：一个 provider 读失败不带走整张表。 */
export interface ProviderConfigList {
  readonly providers: readonly ProviderConfigView[];
  readonly errors: readonly { readonly id: string; readonly message: string }[];
}

/** 客户端面。 */
export interface ProviderConfigApi {
  list(): Promise<ProviderConfigList>;
  read(id: string): Promise<ProviderConfigView>;
  write(id: string, values: Readonly<Record<string, string | number | boolean>>): Promise<ProviderConfigView>;
}

/** 构造参数。 */
export interface ProviderConfigApiOptions {
  readonly fetchImpl?: FetchLike;
  readonly timeoutMs?: number;
}

/** 读 JSON；非 JSON 回 null。 */
async function jsonOf(response: FetchResponseLike): Promise<Record<string, unknown> | null> {
  try {
    const value: unknown = await response.json();
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? value as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

/** 从错误信封里取一句可读的话。 */
function messageOf(body: Record<string, unknown> | null): string | undefined {
  const message = body?.['message'];
  return typeof message === 'string' && message !== '' ? message : undefined;
}

/** 收窄一份配置视图；坏项整条丢掉（列表里由 errors 兜底）。 */
export function providerConfigOf(value: unknown): ProviderConfigView | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const id = typeof record['id'] === 'string' ? record['id'] : '';
  if (id === '') return undefined;
  const label = record['label'];
  if (typeof label !== 'object' || label === null) return undefined;
  const zh = (label as Record<string, unknown>)['zh'];
  const en = (label as Record<string, unknown>)['en'];
  if (typeof zh !== 'string' || typeof en !== 'string') return undefined;
  const fields = Array.isArray(record['fields'])
    ? record['fields'].filter((field): field is ProviderConfigView['fields'][number] =>
      typeof field === 'object' && field !== null && typeof (field as Record<string, unknown>)['key'] === 'string')
    : [];
  const values = typeof record['values'] === 'object' && record['values'] !== null
    ? record['values'] as ProviderConfigView['values']
    : {};
  const secrets = typeof record['secrets'] === 'object' && record['secrets'] !== null
    ? record['secrets'] as ProviderConfigView['secrets']
    : {};
  return {
    id,
    label: { zh, en },
    ...(typeof record['description'] === 'object' && record['description'] !== null
      ? { description: record['description'] as ProviderConfigView['description'] }
      : {}),
    ...(typeof record['plugin'] === 'string' ? { plugin: record['plugin'] } : {}),
    fields,
    values,
    secrets,
    configured: record['configured'] === true,
    writable: record['writable'] !== false,
  };
}

/**
 * 造一个 provider 配置客户端。
 * @param options - 注入的 fetch 与超时。
 * @returns 客户端。
 */
export function createProviderConfigApi(options: ProviderConfigApiOptions = {}): ProviderConfigApi {
  const doFetch: FetchLike = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return {
    async list() {
      const response = await doFetch('/dsh-invest/provider-config', {
        method: 'GET',
        headers: withSessionHeader(),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const body = await jsonOf(response);
      if (!response.ok) throw new Error(messageOf(body) ?? `读取 provider 配置失败(HTTP ${response.status})`);
      const providers = Array.isArray(body?.['providers'])
        ? body['providers'].map(providerConfigOf).filter((one): one is ProviderConfigView => one !== undefined)
        : [];
      const errors = Array.isArray(body?.['errors'])
        ? body['errors'].flatMap((entry) => {
          if (typeof entry !== 'object' || entry === null) return [];
          const record = entry as Record<string, unknown>;
          return typeof record['id'] === 'string' && typeof record['message'] === 'string'
            ? [{ id: record['id'], message: record['message'] }]
            : [];
        })
        : [];
      return { providers, errors };
    },

    async read(id) {
      const response = await doFetch(`/dsh-invest/provider-config/${encodeURIComponent(id)}`, {
        method: 'GET',
        headers: withSessionHeader(),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const body = await jsonOf(response);
      if (!response.ok) throw new Error(messageOf(body) ?? `读取 ${id} 配置失败(HTTP ${response.status})`);
      const provider = providerConfigOf(body?.['provider']);
      if (provider === undefined) throw new Error(`读取 ${id} 配置失败:响应形状不认识`);
      return provider;
    },

    async write(id, values) {
      const response = await doFetch(`/dsh-invest/provider-config/${encodeURIComponent(id)}`, {
        method: 'POST',
        headers: withSessionHeader({ 'content-type': 'application/json' }),
        body: JSON.stringify(values),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const body = await jsonOf(response);
      if (!response.ok) throw new Error(messageOf(body) ?? `保存 ${id} 配置失败(HTTP ${response.status})`);
      const provider = providerConfigOf(body?.['provider']);
      if (provider === undefined) throw new Error(`保存 ${id} 配置失败:响应形状不认识`);
      return provider;
    },
  };
}
