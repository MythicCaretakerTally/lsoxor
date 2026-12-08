// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * provider 状态的浏览器侧客户端。
 *
 * 与 `provider-config-api` 同一条纪律：同源 GET、带会话头、超时、形状再证；
 * 失败折成一句可读的 Error。只读 —— 状态不是配置，写操作在 `/provider-config`。
 *
 * @module dsh-invest/client/provider-status-api
 */

import { withSessionHeader } from './session.ts';
import type { FetchLike, FetchResponseLike } from './shell.ts';
import type { ProviderStatusEntry, ProviderStatusList } from '../shared/provider-status.ts';

const DEFAULT_TIMEOUT_MS = 8_000;

/** 客户端面。 */
export interface ProviderStatusApi {
  list(): Promise<ProviderStatusList>;
}

/** 构造参数。 */
export interface ProviderStatusApiOptions {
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

/** 收窄一个 provider 条目；坏项整条丢掉。 */
export function providerStatusEntryOf(value: unknown): ProviderStatusEntry | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const name = record['package'];
  if (typeof name !== 'string' || name.trim() === '') return undefined;
  const strings = (input: unknown): string[] =>
    Array.isArray(input) ? input.filter((one): one is string => typeof one === 'string') : [];
  const inUse = typeof record['inUse'] === 'object' && record['inUse'] !== null
    ? record['inUse'] as Record<string, unknown>
    : {};
  const healthRaw = typeof record['health'] === 'object' && record['health'] !== null
    ? record['health'] as Record<string, unknown>
    : undefined;
  const errorRaw = healthRaw === undefined || typeof healthRaw['lastError'] !== 'object' || healthRaw['lastError'] === null
    ? undefined
    : healthRaw['lastError'] as Record<string, unknown>;
  const lastError = errorRaw === undefined
    || typeof errorRaw['at'] !== 'number'
    || typeof errorRaw['message'] !== 'string'
    || typeof errorRaw['venue'] !== 'string'
    ? undefined
    : { at: errorRaw['at'], message: errorRaw['message'], venue: errorRaw['venue'] };
  const lastSuccess = healthRaw === undefined || typeof healthRaw['lastSuccess'] !== 'number'
    ? undefined
    : healthRaw['lastSuccess'];
  return {
    package: name,
    venues: strings(record['venues']),
    configs: strings(record['configs']),
    datasets: strings(record['datasets']),
    configured: record['configured'] === true,
    writable: record['writable'] === true,
    inUse: {
      charts: typeof inUse['charts'] === 'number' ? inUse['charts'] : 0,
      watchlist: typeof inUse['watchlist'] === 'number' ? inUse['watchlist'] : 0,
    },
    ...(lastSuccess === undefined && lastError === undefined
      ? {}
      : { health: { ...(lastSuccess === undefined ? {} : { lastSuccess }), ...(lastError === undefined ? {} : { lastError }) } }),
  };
}

/** 收窄整张表；`providers` 不是数组时返回 undefined（形状不认）。 */
export function providerStatusListOf(value: unknown): ProviderStatusList | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  if (!Array.isArray(record['providers'])) return undefined;
  const errors = Array.isArray(record['errors'])
    ? record['errors'].flatMap((entry) => {
      if (typeof entry !== 'object' || entry === null) return [];
      const row = entry as Record<string, unknown>;
      return typeof row['id'] === 'string' && typeof row['message'] === 'string'
        ? [{ id: row['id'], message: row['message'] }]
        : [];
    })
    : [];
  return {
    revision: typeof record['revision'] === 'number' ? record['revision'] : 0,
    providers: record['providers']
      .map(providerStatusEntryOf)
      .filter((entry): entry is ProviderStatusEntry => entry !== undefined),
    errors,
  };
}

/**
 * 造一个状态客户端。
 * @param options - 注入的 fetch 与超时。
 * @returns 客户端。
 */
export function createProviderStatusApi(options: ProviderStatusApiOptions = {}): ProviderStatusApi {
  const doFetch: FetchLike = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  return {
    async list() {
      const response = await doFetch('/dsh-invest/provider-status', {
        method: 'GET',
        headers: withSessionHeader(),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const body = await jsonOf(response);
      if (!response.ok) throw new Error(messageOf(body) ?? `读取 provider 状态失败(HTTP ${response.status})`);
      const parsed = providerStatusListOf(body);
      if (parsed === undefined) throw new Error('读取 provider 状态失败:响应形状不认识');
      return parsed;
    },
  };
}
