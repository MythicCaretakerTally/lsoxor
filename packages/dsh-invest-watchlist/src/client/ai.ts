// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * AI 列客户端 API:读值、刷新。
 *
 * 与动态分组的客户端一样,只做 wire 层;值的缓存、轮询与单飞在 `ai-values.ts`。
 *
 * @module dsh-invest-watchlist/client/ai
 */

import type { AiGroupSnapshot, AiRun, AiUsage } from '../shared/ai.ts';
import { normalizeAiRuns, normalizeAiSnapshot } from '../shared/ai.ts';
import { workspaceHeader, type FetchInitLike, type FetchLike } from './api.ts';

/** 一次刷新的结果。 */
export interface AiRefreshPayload {
  readonly snapshot: AiGroupSnapshot;
  readonly calls: number;
  readonly usage?: AiUsage;
  readonly failed: number;
  readonly truncated: boolean;
}

/** 失败。 */
export interface AiFailure {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
  readonly retryAfterMs?: number;
}

/** API。 */
export interface AiApi {
  values(groupId: string): Promise<{ ok: true; snapshot: AiGroupSnapshot } | AiFailure>;
  refresh(
    groupId: string,
    columnId: string,
    locale: string,
    membershipId?: string,
  ): Promise<{ ok: true; result: AiRefreshPayload } | AiFailure>;
  runs(
    groupId: string,
    columnId: string,
    limit?: number,
  ): Promise<{ ok: true; runs: AiRun[] } | AiFailure>;
}

interface Options {
  readonly fetcher: FetchLike;
  readonly sessionId?: () => string | undefined;
  readonly workspace?: () => string | undefined;
  readonly scope?: 'workspace' | 'global';
  readonly basePath?: string;
}

function messageOf(payload: unknown, fallback: string): string {
  if (typeof payload === 'object' && payload !== null) {
    const message = (payload as { message?: unknown }).message;
    if (typeof message === 'string' && message !== '') return message;
  }
  return fallback;
}

/**
 * 2xx 响应体里仍可能是一个 `{ok:false}` 的业务失败(代理/网关把错误包成 200,
 * 或宿主版本不一致)。把它当空快照会覆盖缓存,所以先认这个字段。
 */
function failureOf(payload: unknown): AiFailure | undefined {
  if (typeof payload !== 'object' || payload === null) return undefined;
  if ((payload as { ok?: unknown }).ok !== false) return undefined;
  const code = typeof (payload as { code?: unknown }).code === 'string'
    ? (payload as { code: string }).code
    : 'host-error';
  return { ok: false, code, message: messageOf(payload, '宿主返回了一个失败结果') };
}

/**
 * 造 AI 列客户端。
 * @param options - fetch、会话、工作区与作用域。
 * @returns API。
 */
export function createAiApi(options: Options): AiApi {
  const base = options.basePath ?? '/dsh-invest-watchlist/ai';
  const headers = (extra: Record<string, string> = {}): Record<string, string> => {
    const sessionId = options.sessionId?.();
    const workspace = options.workspace?.();
    return {
      ...extra,
      ...(sessionId === undefined || sessionId === '' ? {} : { 'x-dsh-invest-session': sessionId }),
      ...(workspace === undefined || workspace === '' ? {} : { 'x-dsh-invest-workspace': workspaceHeader(workspace) }),
    };
  };
  const send = async (path: string, init?: FetchInitLike): Promise<
    { ok: true; payload: unknown } | AiFailure
  > => {
    try {
      const response = await options.fetcher(`${base}${path}`, init);
      let payload: unknown;
      try { payload = await response.json(); } catch { payload = undefined; }
      if (response.ok) return { ok: true, payload };
      const code = typeof payload === 'object' && payload !== null && typeof (payload as { code?: unknown }).code === 'string'
        ? (payload as { code: string }).code
        : `http-${String(response.status)}`;
      const retryAfterMs = typeof payload === 'object' && payload !== null
        && typeof (payload as { retryAfterMs?: unknown }).retryAfterMs === 'number'
        ? (payload as { retryAfterMs: number }).retryAfterMs
        : undefined;
      return {
        ok: false,
        code,
        message: messageOf(payload, `HTTP ${String(response.status)}`),
        ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
      };
    } catch (error) {
      return { ok: false, code: 'network', message: String(error) };
    }
  };
  return {
    async values(groupId) {
      const scopeQuery = options.scope === 'global' ? '&scope=global' : '';
      const result = await send(`/values?groupId=${encodeURIComponent(groupId)}${scopeQuery}`, { method: 'GET', headers: headers() });
      if (!result.ok) return result;
      const rejected = failureOf(result.payload);
      if (rejected !== undefined) return rejected;
      const snapshot = normalizeAiSnapshot(result.payload, groupId);
      if (snapshot === undefined) return { ok: false, code: 'bad-shape', message: '值快照形状不对' };
      return { ok: true, snapshot };
    },
    async refresh(groupId, columnId, locale, membershipId) {
      const result = await send(`/refresh${options.scope === 'global' ? '?scope=global' : ''}`, {
        method: 'POST',
        headers: headers({ 'content-type': 'application/json' }),
        body: JSON.stringify({
          groupId,
          columnId,
          locale,
          ...(membershipId === undefined ? {} : { membershipId }),
        }),
      });
      if (!result.ok) return result;
      const rejected = failureOf(result.payload);
      if (rejected !== undefined) return rejected;
      const snapshot = normalizeAiSnapshot(result.payload, groupId);
      if (snapshot === undefined) return { ok: false, code: 'bad-shape', message: '刷新结果形状不对' };
      const record = typeof result.payload === 'object' && result.payload !== null
        ? result.payload as Record<string, unknown>
        : {};
      const usage = record['usage'];
      return {
        ok: true,
        result: {
          snapshot,
          calls: typeof record['calls'] === 'number' ? record['calls'] : 0,
          failed: typeof record['failed'] === 'number' ? record['failed'] : 0,
          truncated: record['truncated'] === true,
          ...(typeof usage === 'object' && usage !== null
            ? { usage: usage as AiUsage }
            : {}),
        },
      };
    },
    async runs(groupId, columnId, limit) {
      const params = new URLSearchParams({ groupId, columnId });
      if (limit !== undefined) params.set('limit', String(limit));
      if (options.scope === 'global') params.set('scope', 'global');
      const result = await send(`/runs?${params.toString()}`, { method: 'GET', headers: headers() });
      if (!result.ok) return result;
      const rejected = failureOf(result.payload);
      if (rejected !== undefined) return rejected;
      const raw = typeof result.payload === 'object' && result.payload !== null
        ? (result.payload as Record<string, unknown>)['runs']
        : undefined;
      return { ok: true, runs: normalizeAiRuns(raw) };
    },
  };
}
