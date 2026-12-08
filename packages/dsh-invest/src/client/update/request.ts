// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 向 host 要一份更新结论。
 *
 * 检查可能真的去问 registry(每个新版本一次 `pnpm view`),所以超时按**分钟**算,
 * 而不是设置读写那种 10 秒;超时只影响这一次展示,host 那边的 24h 缓存会记住结果。
 *
 * @module dsh-invest/client/update/request
 */

import { DEFAULT_UPDATE_CHANNEL, isUpdateChannel, type InvestUpdateSnapshot } from '../../shared/update.ts';
import { withSessionHeader } from '../session.ts';

/** 默认超时:一次检查可能包含多次 registry 查询。 */
export const DEFAULT_UPDATE_TIMEOUT_MS = 90_000;

/** 一次请求。 */
export type UpdateRequest = (force: boolean) => Promise<InvestUpdateSnapshot>;

/** fetch 的最小切面(与 settings-api 同一条纪律:便于替身)。 */
export interface FetchResponseLike {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

/** fetch 替身类型。 */
export type FetchLike = (input: string, init?: {
  method?: string;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}) => Promise<FetchResponseLike>;

/** 一个值的普通对象视图。 */
function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

/** 认得的检查状态。 */
function recognized(check: Record<string, unknown>): boolean {
  const state = check['state'];
  return state === 'available' || state === 'up-to-date' || state === 'blocked'
    || state === 'unavailable' || state === 'error';
}

/** 读响应体。 */
async function bodyOf(response: FetchResponseLike): Promise<Record<string, unknown> | null> {
  try {
    return asRecord(await response.json()) ?? null;
  } catch {
    return null;
  }
}

/**
 * 造一个请求口。
 * @param options - fetch 与超时(测试)。
 * @returns 请求口。
 */
export function createUpdateRequest(options: {
  readonly fetchImpl?: FetchLike;
  readonly timeoutMs?: number;
} = {}): UpdateRequest {
  const doFetch: FetchLike = options.fetchImpl
    ?? ((input, init) => globalThis.fetch(input, init) as unknown as Promise<FetchResponseLike>);
  const timeoutMs = options.timeoutMs ?? DEFAULT_UPDATE_TIMEOUT_MS;
  return async (force) => {
    const response = await doFetch(`/dsh-invest/update-check${force ? '?force=1' : ''}`, {
      method: 'GET',
      headers: withSessionHeader(),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body = await bodyOf(response);
    if (!response.ok) {
      const message = body?.['message'] ?? body?.['error'];
      throw new Error(typeof message === 'string' ? message : `检查插件更新失败(HTTP ${response.status})`);
    }
    if (body === null) throw new Error('检查插件更新失败:响应不是 JSON 对象。');
    const check = asRecord(body['check']);
    if (check === undefined || !recognized(check)) {
      throw new Error('检查插件更新失败:响应里的 check 形状不认识。');
    }
    return {
      check: check as unknown as InvestUpdateSnapshot['check'],
      // 老宿主的响应没有这个字段:按 `latest` 处理(它本来也只有正式版)。
      channel: isUpdateChannel(body['channel']) ? body['channel'] : DEFAULT_UPDATE_CHANNEL,
      checkedAt: typeof body['checkedAt'] === 'number' ? body['checkedAt'] : Date.now(),
      cached: body['cached'] === true,
    };
  };
}
