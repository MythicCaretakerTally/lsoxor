// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * ai.dsh-invest.com(new-api)的账户客户端。
 *
 * 只做三件事:把 HTTP 结果折成判别联合、管住 15 分钟 access token 的续期、
 * 在登录后拿到一个可用的 `sk-` key。所有方法都不抛网络错误 —— 界面要对每一种
 * 失败给出可断言的文案。
 *
 * 凭据不在这里落盘:登录结果交给 `session`,由它写宿主凭据域。
 *
 * @module dsh-invest-ai/host/upstream
 */

import {
  API_TOKEN_NAME,
  SITE_PATHS,
  UPSTREAM_TIMEOUT_MS,
} from '../shared/descriptor.ts';
import type {
  AiPlan,
  AiSubscription,
  AiUser,
} from '../shared/wire.ts';
import { encryptPassword, PasswordEncryptionUnsupported } from './password.ts';
import type { SessionStore } from './session.ts';

/** 出站 fetch(测试注入)。 */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** 一次请求的成功/失败。 */
export type ApiResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: string; readonly message?: string; readonly status?: number };

/** 登录结果。 */
export type LoginOutcome =
  | { readonly ok: true; readonly kind: 'done' }
  | {
    readonly ok: true;
    readonly kind: 'two-factor';
    readonly flowToken: string;
    readonly methods: readonly string[];
  }
  | { readonly ok: false; readonly code: string; readonly message?: string };

/** 站点公开状态里本包关心的字段。 */
export interface SiteInfo {
  readonly version?: string;
  readonly quotaPerUnit: number;
  readonly displayType: 'currency' | 'tokens';
  readonly symbol: string;
  readonly currency: string;
  /** USD → 展示货币的倍率。 */
  readonly rate: number;
  readonly serverAddress: string;
  readonly registerEnabled: boolean;
  readonly passwordLoginEnabled: boolean;
  readonly passwordRegisterEnabled: boolean;
  readonly passwordEncryption: boolean;
  readonly turnstile: boolean;
  readonly emailVerification: boolean;
  readonly oauthProviders: readonly string[];
  readonly githubClientId?: string;
  readonly discordClientId?: string;
  readonly oidcEndpoint?: string;
  readonly oidcClientId?: string;
  readonly linuxdoClientId?: string;
}

/** 站点用户。 */
export interface SelfUser extends AiUser {
  readonly quota: number;
  readonly usedQuota: number;
  readonly requestCount: number;
}

/** 上游面。 */
export interface Upstream {
  site(force?: boolean): Promise<ApiResult<SiteInfo>>;
  login(input: { username: string; password: string; turnstile?: string }): Promise<LoginOutcome>;
  register(input: {
    username: string;
    password: string;
    email?: string;
    code?: string;
  }): Promise<LoginOutcome>;
  login2fa(flowToken: string, code: string): Promise<LoginOutcome>;
  logout(): Promise<void>;
  refresh(): Promise<{ readonly ok: boolean; readonly code?: string }>;
  self(): Promise<ApiResult<SelfUser>>;
  subscriptions(): Promise<ApiResult<AiSubscription | undefined>>;
  plans(): Promise<ApiResult<readonly AiPlan[]>>;
  models(): Promise<ApiResult<readonly string[]>>;
  ensureApiKey(): Promise<ApiResult<string>>;
  invalidateKey(): Promise<void>;
  rechargeBalance(planId: number): Promise<ApiResult<void>>;
  oauthState(provider: string): Promise<ApiResult<string>>;
  oauthExchange(provider: string, code: string, state: string): Promise<LoginOutcome>;
}

/** 一次 HTTP 响应的内部形状。 */
interface Envelope {
  readonly status: number;
  readonly headers: Headers;
  readonly body: unknown;
  readonly error?: string;
}

/** 把未知值收窄成普通对象。 */
function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

/** 非空字符串。 */
function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** 有限数字。 */
function numberOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** 布尔,缺省 fallback。 */
function boolOf(value: unknown, fallback = false): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/** 站点消息 → 稳定码。 */
export function errorCodeOfMessage(message: string): string {
  const text = message.toLowerCase();
  if (text.includes('username or password is incorrect') || text.includes('user has been banned')) return 'invalid-credentials';
  if (text.includes('password login has been disabled')) return 'login-disabled';
  if (text.includes('registration has been disabled') || text.includes('password registration has been disabled')) return 'register-disabled';
  if (text.includes('email verification is enabled') || text.includes('verification code is incorrect')) return 'email-verification';
  if (text.includes('turnstile')) return 'turnstile';
  if (text.includes('username already exists')) return 'user-exists';
  if (text.includes('email address is already in use')) return 'email-in-use';
  if (text.includes('maximum number of tokens')) return 'token-limit';
  /*
   * 套餐购买的业务失败是 HTTP 200 + success:false。不映射就会折成 `server`,
   * 界面只能说“站点暂时不可用”,而真实原因(余额不够、套餐关停…)一律丢掉。
   */
  if (text.includes('insufficient balance')) return 'insufficient-balance';
  if (text.includes('does not allow balance redemption')) return 'balance-pay-disabled';
  if (text.includes('purchase limit for this plan has been reached')) return 'purchase-limit';
  if (text.includes('subscription plan is not enabled') || text.includes('plan not found')) return 'plan-unavailable';
  if (text.includes('payment, redemption, subscription')) return 'payment-disabled';
  if (text.includes('invalid parameters') || text.includes('invalid input')) return 'bad-args';
  return 'server';
}

/** 状态码 + 机器码 → 稳定码。 */
export function errorCodeOf(status: number, code: string | undefined, message: string | undefined): string {
  if (code !== undefined && code !== '') {
    if (code === 'TWOFA_CODE_INVALID') return 'two-factor';
    if (code === 'AUTH_ORIGIN_FORBIDDEN') return 'origin';
    if (code === 'AUTH_SESSION_LIMIT' || code === 'AUTH_SESSION_ISSUANCE_LIMIT') return 'session-limit';
    if (code.startsWith('AUTH_') || code.startsWith('ACCESS_TOKEN_')) return 'auth';
    if (code.startsWith('SECURITY_')) return 'verification';
  }
  if (status === 401 || status === 403) return 'auth';
  if (status === 402) return 'quota';
  if (status === 409) return 'conflict';
  if (status === 429) return 'rate-limit';
  if (status >= 500) return 'server';
  if (message !== undefined) return errorCodeOfMessage(message);
  return 'server';
}

/** 读一次 Set-Cookie 里的 refresh token。 */
export function refreshCookieOf(headers: Headers): string | undefined {
  const many = (headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.() ?? [];
  const all = many.length > 0 ? many : [headers.get('set-cookie') ?? ''];
  for (const one of all) {
    const match = /(?:^|,\s*)new_api_refresh=([^;,\s]+)/.exec(one);
    if (match?.[1] !== undefined) return match[1];
  }
  return undefined;
}

/** 从登录响应的 `data` 里取会话。 */
interface LoginBundle {
  readonly accessToken: string;
  readonly expiresAt?: number;
  readonly sessionId?: string;
  readonly user: SelfUser;
}

/** 解析登录 `data`。 */
function loginBundleOf(data: unknown): LoginBundle | undefined {
  const record = asRecord(data);
  if (record === null) return undefined;
  const accessToken = textOf(record['access_token']);
  const user = selfUserOf(record['user']);
  if (accessToken === undefined || user === undefined) return undefined;
  const session = asRecord(record['session']);
  return {
    accessToken,
    ...(numberOf(record['access_expires_at']) === undefined ? {} : { expiresAt: numberOf(record['access_expires_at'])! * 1000 }),
    ...(textOf(session?.['sid']) === undefined ? {} : { sessionId: textOf(session?.['sid'])! }),
    user,
  };
}

/** 解析用户。 */
export function selfUserOf(value: unknown): SelfUser | undefined {
  const record = asRecord(value);
  if (record === null) return undefined;
  const id = numberOf(record['id']);
  const username = textOf(record['username']);
  if (id === undefined || username === undefined) return undefined;
  return {
    id,
    username,
    ...(textOf(record['display_name']) === undefined ? {} : { displayName: textOf(record['display_name'])! }),
    ...(textOf(record['email']) === undefined ? {} : { email: textOf(record['email'])! }),
    ...(textOf(record['group']) === undefined ? {} : { group: textOf(record['group'])! }),
    quota: numberOf(record['quota']) ?? 0,
    usedQuota: numberOf(record['used_quota']) ?? 0,
    requestCount: numberOf(record['request_count']) ?? 0,
  };
}

/** 解析套餐。 */
function planOf(value: unknown): AiPlan | undefined {
  const record = asRecord(value);
  if (record === null) return undefined;
  const id = numberOf(record['id']);
  const title = textOf(record['title']);
  if (id === undefined || title === undefined || boolOf(record['enabled'], true) === false) return undefined;
  return {
    id,
    title,
    ...(textOf(record['subtitle']) === undefined ? {} : { subtitle: textOf(record['subtitle'])! }),
    price: numberOf(record['price_amount']) ?? 0,
    currency: textOf(record['currency']) ?? 'USD',
    totalAmount: numberOf(record['total_amount']) ?? 0,
    allowBalancePay: boolOf(record['allow_balance_pay'], true),
    durationUnit: textOf(record['duration_unit']) ?? 'month',
    durationValue: numberOf(record['duration_value']) ?? 1,
  };
}

/** 解析订阅。 */
function subscriptionOf(value: unknown): AiSubscription | undefined {
  const outer = asRecord(value);
  const record = asRecord(outer?.['subscription']);
  if (record === null) return undefined;
  const status = textOf(record['status']) ?? 'active';
  const planId = numberOf(record['plan_id']);
  if (planId === undefined || status !== 'active') return undefined;
  const total = numberOf(record['amount_total']) ?? 0;
  const used = numberOf(record['amount_used']) ?? 0;
  const endTime = numberOf(record['end_time']) ?? 0;
  if (endTime > 0 && endTime < Math.floor(Date.now() / 1000)) return undefined;
  return {
    planId,
    status,
    amountTotal: total,
    amountUsed: used,
    remaining: total === 0 ? -1 : Math.max(0, total - used),
    startTime: numberOf(record['start_time']) ?? 0,
    endTime,
    ...(numberOf(record['next_reset_time']) === undefined ? {} : { nextResetTime: numberOf(record['next_reset_time'])! }),
    allowWalletOverflow: boolOf(record['allow_wallet_overflow'], true),
  };
}

/** 造一个上游客户端。 */
export function createUpstream(options: {
  readonly baseUrl: () => string;
  readonly session: SessionStore;
  readonly fetcher?: FetchLike;
  readonly warn?: (message: string) => void;
}): Upstream {
  const fetcher: FetchLike = options.fetcher ?? ((input, init) => fetch(input, init));
  let siteCache: { at: number; value: SiteInfo } | undefined;
  let refreshing: Promise<{ ok: boolean; code?: string }> | undefined;

  /** 一次带超时的 fetch。 */
  const request = async (
    path: string,
    init: RequestInit & { readonly cookie?: string; readonly auth?: string; readonly origin?: string } = {},
  ): Promise<Envelope> => {
    const controller = new AbortController();
    const timer = setTimeout(() => { controller.abort(); }, UPSTREAM_TIMEOUT_MS);
    const signal = init.signal;
    const onAbort = (): void => { controller.abort(); };
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const headers = new Headers(init.headers);
      headers.set('accept', 'application/json');
      if (init.body !== undefined) headers.set('content-type', 'application/json');
      if (init.cookie !== undefined) headers.set('cookie', init.cookie);
      if (init.auth !== undefined) headers.set('authorization', `Bearer ${init.auth}`);
      if (init.origin !== undefined) headers.set('origin', init.origin);
      const response = await fetcher(`${options.baseUrl()}${path}`, {
        ...init,
        headers,
        signal: controller.signal,
        redirect: 'manual',
        cache: 'no-store',
      });
      const text = await response.text();
      let body: unknown;
      if (text.trim() !== '') {
        try {
          body = JSON.parse(text);
        } catch {
          return { status: response.status, headers: response.headers, body: undefined, error: 'bad-json' };
        }
      }
      return { status: response.status, headers: response.headers, body };
    } catch (error) {
      return {
        status: 0,
        headers: new Headers(),
        body: undefined,
        error: error instanceof Error && error.name === 'AbortError' ? 'timeout' : 'network',
      };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  };

  /** 把响应折成数据/错误。new-api 的业务错误是 HTTP 200 + success:false。 */
  const envelope = <T>(response: Envelope): ApiResult<T> => {
    if (response.error !== undefined) {
      return { ok: false, code: response.error === 'timeout' ? 'timeout' : 'network' };
    }
    const record = asRecord(response.body);
    const success = record?.['success'];
    const code = textOf(record?.['code']);
    const message = textOf(record?.['message']);
    if (success === false) {
      return { ok: false, code: errorCodeOf(response.status, code, message), ...(message === undefined ? {} : { message }), status: response.status };
    }
    if (response.status < 200 || response.status >= 300) {
      return { ok: false, code: errorCodeOf(response.status, code, message), ...(message === undefined ? {} : { message }), status: response.status };
    }
    if (record !== null && success === true) {
      return { ok: true, value: record['data'] as T };
    }
    return { ok: true, value: response.body as T };
  };

  /** 站点公开状态(缓存 5 分钟;`force` 给手动刷新用)。 */
  const site = async (force = false): Promise<ApiResult<SiteInfo>> => {
    if (!force && siteCache !== undefined && Date.now() - siteCache.at < 5 * 60_000) {
      return { ok: true, value: siteCache.value };
    }
    const response = await request('/api/status');
    const result = envelope<Record<string, unknown>>(response);
    if (!result.ok) return result;
    const data = asRecord(result.value) ?? {};
    const display = textOf(data['quota_display_type']) ?? 'USD';
    const customSymbol = textOf(data['custom_currency_symbol']) ?? '¤';
    const value: SiteInfo = {
      ...(textOf(data['version']) === undefined ? {} : { version: textOf(data['version'])! }),
      quotaPerUnit: numberOf(data['quota_per_unit']) ?? 500_000,
      displayType: display === 'TOKENS' ? 'tokens' : 'currency',
      symbol: display === 'CNY' ? '¥' : display === 'CUSTOM' ? customSymbol : '$',
      currency: display,
      rate: display === 'CNY'
        ? (numberOf(data['usd_exchange_rate']) ?? 1)
        : display === 'CUSTOM'
          ? (numberOf(data['custom_currency_exchange_rate']) ?? 1)
          : 1,
      serverAddress: textOf(data['server_address']) ?? options.baseUrl(),
      registerEnabled: boolOf(data['register_enabled'], true),
      passwordLoginEnabled: boolOf(data['password_login_enabled'], true),
      passwordRegisterEnabled: boolOf(data['password_register_enabled'], true),
      passwordEncryption: boolOf(data['password_login_encryption_enabled']),
      turnstile: boolOf(data['turnstile_check']),
      emailVerification: boolOf(data['email_verification']),
      oauthProviders: oauthProvidersOf(data),
      ...(textOf(data['github_client_id']) === undefined ? {} : { githubClientId: textOf(data['github_client_id'])! }),
      ...(textOf(data['discord_client_id']) === undefined ? {} : { discordClientId: textOf(data['discord_client_id'])! }),
      ...(textOf(data['oidc_authorization_endpoint']) === undefined ? {} : { oidcEndpoint: textOf(data['oidc_authorization_endpoint'])! }),
      ...(textOf(data['oidc_client_id']) === undefined ? {} : { oidcClientId: textOf(data['oidc_client_id'])! }),
      ...(textOf(data['linuxdo_client_id']) === undefined ? {} : { linuxdoClientId: textOf(data['linuxdo_client_id'])! }),
    };
    siteCache = { at: Date.now(), value };
    return { ok: true, value };
  };

  /** 登录响应 → 会话。 */
  const storeLogin = async (response: Envelope, data: unknown): Promise<LoginOutcome> => {
    const bundle = loginBundleOf(data);
    if (bundle === undefined) return { ok: false, code: 'bad-response' };
    const refresh = refreshCookieOf(response.headers);
    await options.session.set({
      ...(refresh === undefined ? {} : { refreshToken: refresh }),
      accessToken: bundle.accessToken,
      ...(bundle.expiresAt === undefined ? {} : { accessExpiresAt: bundle.expiresAt }),
      ...(bundle.sessionId === undefined ? {} : { sessionId: bundle.sessionId }),
      user: bundle.user,
    });
    return { ok: true, kind: 'done' };
  };

  /** 登录请求(密码明文或加密)。 */
  const loginRequest = async (input: { username: string; password: string; turnstile?: string }): Promise<LoginOutcome> => {
    const info = await site();
    const flags = info.ok ? info.value : undefined;
    if (flags !== undefined && !flags.passwordLoginEnabled) return { ok: false, code: 'login-disabled' };
    if (flags?.turnstile === true && (input.turnstile === undefined || input.turnstile === '')) {
      return { ok: false, code: 'turnstile' };
    }
    let body: Record<string, unknown> = { username: input.username, password: input.password };
    if (flags?.passwordEncryption === true) {
      const keyResponse = await request('/api/user/login/encryption-key');
      const keyResult = envelope<Record<string, unknown>>(keyResponse);
      if (!keyResult.ok) return { ok: false, code: keyResult.code, ...(keyResult.message === undefined ? {} : { message: keyResult.message }) };
      const keyId = textOf(keyResult.value?.['kid']);
      const publicKey = textOf(keyResult.value?.['public_key']);
      if (keyId === undefined || publicKey === undefined) return { ok: false, code: 'password-encryption' };
      try {
        body = {
          username: input.username,
          password_encrypted: encryptPassword(input.password, { keyId, publicKey }),
          encryption_key_id: keyId,
        };
      } catch (error) {
        if (error instanceof PasswordEncryptionUnsupported) return { ok: false, code: 'password-encryption' };
        return { ok: false, code: 'password-encryption' };
      }
    }
    const query = input.turnstile === undefined || input.turnstile === ''
      ? ''
      : `?${new URLSearchParams({ turnstile: input.turnstile }).toString()}`;
    const response = await request(`/api/user/login${query}`, { method: 'POST', body: JSON.stringify(body) });
    const result = envelope<unknown>(response);
    if (!result.ok) return { ok: false, code: result.code, ...(result.message === undefined ? {} : { message: result.message }) };
    const data = asRecord(result.value);
    if (data?.['require_verification'] === true) {
      const flowToken = textOf(data['flow_token']);
      if (flowToken === undefined) return { ok: false, code: 'bad-response' };
      const methods = Array.isArray(data['methods'])
        ? data['methods'].flatMap((one) => {
          const record = asRecord(one);
          const method = textOf(record?.['method']);
          return method !== undefined && record?.['available'] !== false ? [method] : [];
        })
        : [];
      return { ok: true, kind: 'two-factor', flowToken, methods };
    }
    return storeLogin(response, result.value);
  };

  /** 续期。 */
  const refresh = async (): Promise<{ ok: boolean; code?: string }> => {
    if (refreshing !== undefined) return refreshing;
    const current = options.session.get();
    if (current.refreshToken === undefined) return { ok: false, code: 'auth' };
    const run = (async (): Promise<{ ok: boolean; code?: string }> => {
      const url = new URL(options.baseUrl());
      const response = await request('/api/user/auth/refresh', {
        method: 'POST',
        cookie: `new_api_refresh=${current.refreshToken}`,
        origin: url.origin,
        ...(current.sessionId === undefined ? {} : { headers: { 'x-auth-session': current.sessionId } }),
        body: '',
      });
      const result = envelope<unknown>(response);
      if (!result.ok) {
        // 401/403/409 是凭据链路断了;网络错误保留会话等下一次。
        if (result.status === 401 || result.status === 403 || result.status === 409) {
          await options.session.clear();
        }
        return { ok: false, code: result.code };
      }
      const bundle = loginBundleOf(result.value);
      if (bundle === undefined) return { ok: false, code: 'bad-response' };
      const rotated = refreshCookieOf(response.headers);
      await options.session.patch({
        ...(rotated === undefined ? {} : { refreshToken: rotated }),
        accessToken: bundle.accessToken,
        ...(bundle.expiresAt === undefined ? {} : { accessExpiresAt: bundle.expiresAt }),
        ...(bundle.sessionId === undefined ? {} : { sessionId: bundle.sessionId }),
        user: bundle.user,
      });
      return { ok: true };
    })().finally(() => { refreshing = undefined; });
    refreshing = run;
    return run;
  };

  /** 确保 access token 还没过期。 */
  const ensureAccess = async (): Promise<ApiResult<string>> => {
    const current = options.session.get();
    if (current.accessToken !== undefined && (current.accessExpiresAt === undefined || current.accessExpiresAt - Date.now() > 60_000)) {
      return { ok: true, value: current.accessToken };
    }
    if (current.refreshToken === undefined) return { ok: false, code: 'auth' };
    const result = await refresh();
    const next = options.session.get();
    if (!result.ok || next.accessToken === undefined) return { ok: false, code: result.code ?? 'auth' };
    return { ok: true, value: next.accessToken };
  };

  /** 带 Bearer 的请求;401 时续期一次。 */
  const authed = async <T>(path: string, init: RequestInit = {}): Promise<ApiResult<T>> => {
    const access = await ensureAccess();
    if (!access.ok) return access;
    let response = await request(path, { ...init, auth: access.value });
    let result = envelope<T>(response);
    if (!result.ok && response.status === 401) {
      const refreshed = await refresh();
      const next = options.session.get();
      if (refreshed.ok && next.accessToken !== undefined) {
        response = await request(path, { ...init, auth: next.accessToken });
        result = envelope<T>(response);
      }
    }
    if (!result.ok && response.status === 401) await options.session.clear();
    return result;
  };

  /** 列 sk- token。 */
  const listTokens = async (): Promise<ApiResult<readonly Record<string, unknown>[]>> => {
    const result = await authed<unknown>('/api/token/?p=1&page_size=100');
    if (!result.ok) return result;
    const page = asRecord(result.value);
    const items = page?.['items'];
    if (!Array.isArray(items)) return { ok: false, code: 'bad-response' };
    return { ok: true, value: items.flatMap((one) => (asRecord(one) === null ? [] : [asRecord(one)!])) };
  };

  /** 确保有一个可用的 sk- key。 */
  const ensureApiKey = async (): Promise<ApiResult<string>> => {
    const current = options.session.get();
    if (current.apiKey !== undefined) return { ok: true, value: current.apiKey };
    const tokens = await listTokens();
    if (!tokens.ok) return tokens;
    const usable = tokens.value.filter((token) => {
      if (token['name'] !== API_TOKEN_NAME) return false;
      if (token['status'] !== 1) return false;
      const expired = numberOf(token['expired_time']) ?? -1;
      return expired === -1 || expired === 0 || expired > Math.floor(Date.now() / 1000);
    });
    let target = usable.sort((a, b) => (numberOf(b['created_time']) ?? 0) - (numberOf(a['created_time']) ?? 0))[0];
    if (target === undefined) {
      const created = await authed<unknown>('/api/token/', {
        method: 'POST',
        body: JSON.stringify({
          name: API_TOKEN_NAME,
          expired_time: -1,
          remain_quota: 0,
          unlimited_quota: true,
          model_limits_enabled: false,
          model_limits: '',
          allow_ips: '',
          group: '',
          cross_group_retry: false,
          allow_user_quota_query: true,
          auto_groups: [],
        }),
      });
      if (!created.ok) return created;
      const again = await listTokens();
      if (!again.ok) return again;
      target = again.value
        .filter((token) => token['name'] === API_TOKEN_NAME)
        .sort((a, b) => (numberOf(b['created_time']) ?? 0) - (numberOf(a['created_time']) ?? 0))[0];
      if (target === undefined) return { ok: false, code: 'token-unavailable' };
    }
    const id = numberOf(target['id']);
    if (id === undefined) return { ok: false, code: 'token-unavailable' };
    const revealed = await authed<unknown>(`/api/token/${id}/key`, { method: 'POST' });
    if (!revealed.ok) return revealed;
    const raw = textOf(asRecord(revealed.value)?.['key']);
    if (raw === undefined) return { ok: false, code: 'token-unavailable' };
    const apiKey = raw.startsWith('sk-') ? raw : `sk-${raw}`;
    await options.session.patch({ apiKey });
    return { ok: true, value: apiKey };
  };

  return {
    site,
    login: loginRequest,
    async register(input) {
      const info = await site();
      const flags = info.ok ? info.value : undefined;
      if (flags !== undefined && !flags.registerEnabled) return { ok: false, code: 'register-disabled' };
      if (flags !== undefined && !flags.passwordRegisterEnabled) return { ok: false, code: 'register-disabled' };
      if (flags?.turnstile === true) return { ok: false, code: 'turnstile' };
      const response = await request('/api/user/register', {
        method: 'POST',
        body: JSON.stringify({
          username: input.username,
          password: input.password,
          ...(input.email === undefined || input.email === '' ? {} : { email: input.email }),
          ...(input.code === undefined || input.code === '' ? {} : { verification_code: input.code }),
        }),
      });
      const result = envelope<unknown>(response);
      if (!result.ok) return { ok: false, code: result.code, ...(result.message === undefined ? {} : { message: result.message }) };
      return loginRequest({ username: input.username, password: input.password });
    },
    async login2fa(flowToken, code) {
      const response = await request('/api/user/login/verify', {
        method: 'POST',
        body: JSON.stringify({ flow_token: flowToken, method: '2fa', code }),
      });
      const result = envelope<unknown>(response);
      if (!result.ok) return { ok: false, code: result.code, ...(result.message === undefined ? {} : { message: result.message }) };
      return storeLogin(response, result.value);
    },
    async logout() {
      const current = options.session.get();
      try {
        await request('/api/user/auth/logout', {
          method: 'POST',
          ...(current.refreshToken === undefined ? {} : { cookie: `new_api_refresh=${current.refreshToken}` }),
          ...(current.accessToken === undefined ? {} : { auth: current.accessToken }),
          ...(current.sessionId === undefined ? {} : { headers: { 'x-auth-session': current.sessionId } }),
          body: '',
        });
      } catch {
        /* 尽力而为 */
      }
      await options.session.clear();
    },
    refresh,
    async self() {
      const result = await authed<unknown>('/api/user/self');
      if (!result.ok) return result;
      const user = selfUserOf(result.value);
      return user === undefined ? { ok: false, code: 'bad-response' } : { ok: true, value: user };
    },
    async subscriptions() {
      const result = await authed<unknown>('/api/subscription/self');
      if (!result.ok) return result;
      const data = asRecord(result.value);
      const list = Array.isArray(data?.['subscriptions']) ? data!['subscriptions'] : [];
      let best: AiSubscription | undefined;
      for (const item of list) {
        const one = subscriptionOf(item);
        if (one === undefined) continue;
        if (best === undefined || one.endTime > best.endTime) best = one;
      }
      return { ok: true, value: best };
    },
    async plans() {
      const result = await authed<unknown>('/api/subscription/plans');
      if (!result.ok) return result;
      const list = Array.isArray(result.value) ? result.value : [];
      return {
        ok: true,
        value: list.flatMap((item) => {
          const plan = planOf(asRecord(item)?.['plan']);
          return plan === undefined ? [] : [plan];
        }),
      };
    },
    async models() {
      const result = await authed<unknown>('/api/user/models');
      if (!result.ok) return result;
      if (!Array.isArray(result.value)) return { ok: false, code: 'bad-response' };
      const seen = new Set<string>();
      const models: string[] = [];
      for (const one of result.value) {
        if (typeof one !== 'string' || one.trim() === '' || seen.has(one)) continue;
        seen.add(one);
        models.push(one);
      }
      models.sort((a, b) => a.localeCompare(b, 'en'));
      return { ok: true, value: models };
    },
    ensureApiKey,
    async invalidateKey() {
      await options.session.patch({ apiKey: undefined });
    },
    async rechargeBalance(planId) {
      const result = await authed<unknown>('/api/subscription/balance/pay', {
        method: 'POST',
        body: JSON.stringify({ plan_id: planId }),
      });
      return result.ok ? { ok: true, value: undefined } : result;
    },
    async oauthState(provider) {
      const result = await request('/api/oauth/state', {
        method: 'POST',
        body: JSON.stringify({ provider, intent: 'login' }),
      });
      const parsed = envelope<unknown>(result);
      if (!parsed.ok) return parsed;
      const record = asRecord(parsed.value);
      const token = textOf(record?.['flow_token']);
      return token === undefined ? { ok: false, code: 'bad-response' } : { ok: true, value: token };
    },
    async oauthExchange(provider, code, state) {
      const response = await request(
        `/api/oauth/${encodeURIComponent(provider)}?${new URLSearchParams({ code, state }).toString()}`,
      );
      const result = envelope<unknown>(response);
      if (!result.ok) return { ok: false, code: result.code, ...(result.message === undefined ? {} : { message: result.message }) };
      return storeLogin(response, result.value);
    },
  };
}

/** 站点公开状态里的 OAuth 提供商。 */
function oauthProvidersOf(data: Record<string, unknown>): readonly string[] {
  const providers: string[] = [];
  if (data['github_oauth'] === true) providers.push('github');
  if (data['discord_oauth'] === true) providers.push('discord');
  if (data['oidc_enabled'] === true) providers.push('oidc');
  if (data['linuxdo_oauth'] === true) providers.push('linuxdo');
  return providers;
}

/** 站点钱包页。 */
export function rechargeUrlOf(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, '')}${SITE_PATHS.wallet}`;
}

/** 站点注册页(注册只在网页完成)。 */
export function registerUrlOf(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, '')}${SITE_PATHS.signUp}`;
}
