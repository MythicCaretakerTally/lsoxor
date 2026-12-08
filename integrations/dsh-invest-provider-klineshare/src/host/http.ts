// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import type { EgressPort } from 'dsh-invest';
import { BASE_URL } from '../shared/descriptor.ts';
import { providerError, type ProviderErrorCode } from './errors.ts';

export function classifyStatus(status: number): ProviderErrorCode {
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not-covered';
  if (status === 429) return 'rate-limited';
  return 'upstream-error';
}

export async function requestJson(
  port: EgressPort,
  path: string,
  params: Readonly<Record<string, string | number | undefined>>,
  apiKey: string,
): Promise<unknown> {
  const url = new URL(path, BASE_URL);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }
  const response = await port.fetchJson(url.toString(), {
    headers: { accept: 'application/json', 'X-API-Key': apiKey },
  });
  if (response.status < 200 || response.status >= 300) {
    throw providerError(classifyStatus(response.status), `KlineShare HTTP ${response.status}`);
  }
  const body = response.body;
  if (typeof body !== 'object' || body === null) {
    throw providerError('upstream-error', 'KlineShare 返回了非对象响应');
  }
  const record = body as { readonly success?: unknown; readonly code?: unknown; readonly message?: unknown };
  if (record.success === false) {
    const code = typeof record.code === 'number' ? record.code : 0;
    throw providerError(classifyStatus(code), `KlineShare ${String(record.message ?? code)}`);
  }
  return body;
}
