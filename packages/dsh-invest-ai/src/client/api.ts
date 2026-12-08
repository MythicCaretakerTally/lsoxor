// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * `/dsh-invest-ai/*` 的浏览器客户端。
 *
 * 每个方法只做「发请求 + 把 `{ok:false}` 与网络错误折成同一个结果形状」。
 * 不缓存;状态由 host 的 SSE 推 `changed` 后重读。
 *
 * @module dsh-invest-ai/client/api
 */

import { ROUTE_PREFIX } from '../shared/descriptor.ts';
import type {
  AiModelsPayload,
  AiPlansPayload,
  AiStatus,
  AiTurnstileChallenge,
  AiTurnstilePoll,
} from '../shared/wire.ts';

/** 失败。`code` 是服务端码,或客户端补的 `network` / `bad-response`。 */
export interface ApiFailure {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
}

/** 成功。 */
export interface ApiSuccess<T> {
  readonly ok: true;
  readonly value: T;
}

/** 请求结果。 */
export type ApiResult<T> = ApiSuccess<T> | ApiFailure;

/** 登录成功但需要两步验证。 */
export interface TwoFactorChallenge {
  readonly twoFactor: {
    readonly flowToken: string;
    readonly methods: readonly string[];
  };
}

/** 登录成功后的状态。 */
export interface LoginOk {
  readonly status: AiStatus;
}

/** 登录结果。 */
export type LoginPayload = LoginOk | TwoFactorChallenge | { readonly turnstile: AiTurnstileChallenge };

/** OAuth 开始。 */
export interface OAuthStartPayload {
  readonly state: string;
  readonly url: string;
  readonly opened: boolean;
}

/** OAuth 轮询。 */
export interface OAuthPollPayload {
  readonly status: 'pending' | 'done' | 'error' | 'expired';
  readonly code?: string;
}

/** HTTP 客户端。 */
export interface TokenPlanApi {
  status(refresh?: boolean): Promise<ApiResult<AiStatus>>;
  login(username: string, password: string): Promise<ApiResult<LoginPayload>>;
  login2fa(flowToken: string, code: string): Promise<ApiResult<LoginPayload>>;
  turnstilePoll(state: string): Promise<ApiResult<AiTurnstilePoll>>;
  turnstileCancel(state: string): Promise<ApiResult<unknown>>;
  logout(): Promise<ApiResult<AiStatus>>;
  refresh(): Promise<ApiResult<AiStatus>>;
  models(refresh?: boolean): Promise<ApiResult<AiModelsPayload>>;
  plans(): Promise<ApiResult<AiPlansPayload>>;
  recharge(planId: number): Promise<ApiResult<{ readonly planId: number; readonly status: AiStatus }>>;
  oauthStart(provider: string): Promise<ApiResult<OAuthStartPayload>>;
  oauthPoll(state: string): Promise<ApiResult<OAuthPollPayload>>;
  oauthCancel(state: string): Promise<ApiResult<unknown>>;
}

/** 一次请求的超时。 */
const TIMEOUT_MS = 15_000;

/** 解析一次响应。 */
async function request<T>(
  path: string,
  init?: { readonly method?: string; readonly body?: unknown },
): Promise<ApiResult<T>> {
  const controller = new AbortController();
  const timer = setTimeout(() => { controller.abort(); }, TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(`${ROUTE_PREFIX}${path}`, {
      method: init?.method ?? 'GET',
      headers: init?.body === undefined
        ? { accept: 'application/json' }
        : { accept: 'application/json', 'content-type': 'application/json' },
      ...(init?.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      signal: controller.signal,
      credentials: 'same-origin',
    });
  } catch (error) {
    return {
      ok: false,
      code: error instanceof Error && error.name === 'AbortError' ? 'timeout' : 'network',
      message: error instanceof Error ? error.message : String(error),
    };
  } finally {
    clearTimeout(timer);
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return { ok: false, code: 'bad-response', message: `HTTP ${String(response.status)} 没有 JSON 响应` };
  }
  if (response.ok) {
    return { ok: true, value: payload as T };
  }
  const record = typeof payload === 'object' && payload !== null ? payload as { code?: unknown; message?: unknown } : {};
  return {
    ok: false,
    code: typeof record.code === 'string' && record.code !== '' ? record.code : `http-${String(response.status)}`,
    message: typeof record.message === 'string' && record.message !== '' ? record.message : `HTTP ${String(response.status)}`,
  };
}

/** 造一个客户端。 */
export function createTokenPlanApi(): TokenPlanApi {
  return {
    status(refresh = false) {
      return request<AiStatus>(`/status${refresh ? '?refresh=1' : ''}`);
    },
    login(username, password) {
      return request<LoginPayload>('/login', { method: 'POST', body: { username, password } });
    },
    login2fa(flowToken, code) {
      return request<LoginPayload>('/login/2fa', { method: 'POST', body: { flowToken, code } });
    },
    turnstilePoll(state) {
      return request<AiTurnstilePoll>(`/turnstile/poll?${new URLSearchParams({ state }).toString()}`);
    },
    turnstileCancel(state) {
      return request<unknown>('/turnstile/cancel', { method: 'POST', body: { state } });
    },
    logout() {
      return request<AiStatus>('/logout', { method: 'POST', body: {} });
    },
    refresh() {
      return request<AiStatus>('/refresh', { method: 'POST', body: {} });
    },
    models(refresh = false) {
      return request<AiModelsPayload>(`/models${refresh ? '?refresh=1' : ''}`);
    },
    plans() {
      return request<AiPlansPayload>('/plans');
    },
    recharge(planId) {
      return request<{ readonly planId: number; readonly status: AiStatus }>('/recharge/balance', {
        method: 'POST',
        body: { planId },
      });
    },
    oauthStart(provider) {
      return request<OAuthStartPayload>('/oauth/start', { method: 'POST', body: { provider } });
    },
    oauthPoll(state) {
      return request<OAuthPollPayload>(`/oauth/poll?${new URLSearchParams({ state }).toString()}`);
    },
    oauthCancel(state) {
      return request<unknown>('/oauth/cancel', { method: 'POST', body: { state } });
    },
  };
}
