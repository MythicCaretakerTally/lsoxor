// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import type { EgressPort } from 'dsh-invest';
import { BASE_URL } from '../shared/descriptor.ts';
import { providerError, type ProviderErrorCode } from './errors.ts';

function classify(code: number): ProviderErrorCode {
  if (code === 1001 || code === 1002) return 'unauthorized';
  if (code === 2002) return 'not-covered';
  if (code === 3001) return 'rate-limited';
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
    const code = response.status === 401 ? 1001 : response.status === 403 ? 1002 : response.status === 429 ? 3001 : 0;
    throw providerError(code === 0 ? 'upstream-error' : classify(code), `TickDB HTTP ${response.status}`);
  }
  const body = response.body;
  if (typeof body !== 'object' || body === null) throw providerError('upstream-error', 'TickDB 返回了非对象响应');
  const record = body as { readonly code?: unknown; readonly message?: unknown };
  const code = typeof record.code === 'number' ? record.code : 0;
  if (code !== 0) throw providerError(classify(code), `TickDB ${String(record.message ?? code)}`);
  return body;
}
