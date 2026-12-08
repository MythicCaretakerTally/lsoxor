/**
 * Token Plan 的账户面:登录态、余额、模型清单与最近一次失败。
 *
 * 一份可观察快照同时喂三处:「我的」行状态、详情页、SSE。所有写操作完成后只
 * `publish` 一次;读失败保留上一份可用数字,并把稳定码放进 `error`。
 *
 * @module dsh-invest-ai/host/account
 */

import {
  DEFAULT_BASE_URL,
  MODELS_TTL_MS,
  STATUS_TTL_MS,
} from '../shared/descriptor.ts';
import type {
  AiBalance,
  AiFailure,
  AiPlan,
  AiStatus,
  AiUser,
} from '../shared/wire.ts';
import type { AiConfig } from '../config.ts';
import { openExternal } from './open-external.ts';
import { createSessionStore, type CredentialsLike, type SessionState } from './session.ts';
import {
  createUpstream,
  rechargeUrlOf,
  registerUrlOf,
  type ApiResult,
  type FetchLike,
  type LoginOutcome,
  type SelfUser,
  type SiteInfo,
} from './upstream.ts';

/** 登录结果。 */
export type AccountLoginResult =
  | { readonly ok: true; readonly status: AiStatus }
  | { readonly ok: true; readonly twoFactor: { readonly flowToken: string; readonly methods: readonly string[] } }
  | { readonly ok: false; readonly code: string; readonly message?: string };

/** 账户面。 */
export interface AiAccount {
  attachCredentials(face: CredentialsLike | undefined): void;
  /** 从凭据域恢复并拉一次状态;失败保持匿名。 */
  restore(): Promise<void>;
  status(request?: { readonly refresh?: boolean }): Promise<AiStatus>;
  snapshot(): AiStatus;
  subscribe(listener: () => void): () => void;
  /** 模型清单变化(不是每次余额变化)。 */
  onModels(listener: (models: readonly string[]) => void): () => void;
  models(): readonly string[];
  refreshModels(): Promise<{ readonly models: readonly string[]; readonly count: number; readonly code?: string }>;
  apiKey(): Promise<string | undefined>;
  invalidateKey(): Promise<void>;
  login(username: string, password: string, turnstile?: string): Promise<AccountLoginResult>;
  register(input: { username: string; password: string; email?: string; code?: string }): Promise<AccountLoginResult>;
  login2fa(flowToken: string, code: string): Promise<AccountLoginResult>;
  logout(): Promise<AiStatus>;
  refresh(): Promise<AiStatus>;
  plans(): Promise<readonly AiPlan[]>;
  rechargeBalance(planId: number): Promise<{ readonly ok: boolean; readonly code?: string }>;
  openRecharge(): Promise<{ readonly url: string; readonly opened: boolean }>;
  /** 打开站点注册页;本包不创建账号。 */
  openRegister(): Promise<{ readonly url: string; readonly opened: boolean }>;
  recordFailure(code: string): void;
  clearFailure(): void;
  site(): Promise<SiteInfo | undefined>;
  oauthState(provider: string): Promise<string | undefined>;
  oauthExchange(provider: string, code: string, state: string): Promise<AccountLoginResult>;
  session(): SessionState;
  dispose(): void;
}

/** 空状态。 */
function anonymous(baseUrl: string, credentials: 'host' | 'memory', info?: SiteInfo): AiStatus {
  const siteUrl = baseUrl === '' ? DEFAULT_BASE_URL : baseUrl;
  return {
    loggedIn: false,
    credentials,
    models: { count: 0 },
    key: { configured: false },
    oauth: info?.oauthProviders ?? [],
    ...(info?.turnstile === true ? { turnstile: true } : {}),
    endpoints: {
      baseUrl: siteUrl,
      siteUrl,
      rechargeUrl: rechargeUrlOf(siteUrl),
    },
  };
}

/** 用户投影。 */
function userOf(user: SelfUser): AiUser {
  return {
    id: user.id,
    username: user.username,
    ...(user.displayName === undefined ? {} : { displayName: user.displayName }),
    ...(user.email === undefined ? {} : { email: user.email }),
    ...(user.group === undefined ? {} : { group: user.group }),
  };
}

/** 余额投影。 */
function balanceOf(user: SelfUser, site: SiteInfo | undefined): AiBalance {
  const perUnit = site?.quotaPerUnit !== undefined && site.quotaPerUnit > 0 ? site.quotaPerUnit : 500_000;
  return {
    remainingQuota: user.quota,
    usedQuota: user.usedQuota,
    requestCount: user.requestCount,
    perUnit,
    currency: site?.currency ?? 'USD',
    symbol: site?.symbol ?? '$',
    display: site?.displayType ?? 'currency',
    rate: site?.rate ?? 1,
  };
}

/** 确认两组模型清单是否相同。 */
function sameModels(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((one, index) => one === b[index]);
}

/** 键序无关的 JSON 串:同一份快照不同构造路径下也能比出相等。 */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** 造一个账户面。 */
export function createAiAccount(options: {
  readonly config: () => AiConfig;
  readonly fetcher?: FetchLike;
  readonly warn?: (message: string) => void;
  readonly openBrowser?: (url: string) => Promise<boolean>;
}): AiAccount {
  const warn = options.warn ?? (() => undefined);
  const session = createSessionStore();
  const upstream = createUpstream({
    baseUrl: () => options.config().baseUrl,
    session,
    ...(options.fetcher === undefined ? {} : { fetcher: options.fetcher }),
    warn,
  });
  let site: SiteInfo | undefined;
  let models: readonly string[] = [];
  let modelsAt: number | undefined;
  let plansCache: { at: number; value: readonly AiPlan[] } | undefined;
  let lastFailure: AiFailure | undefined;
  let statusAt = 0;
  let status: AiStatus = anonymous(options.config().baseUrl, 'memory');
  let disposed = false;
  const listeners = new Set<() => void>();
  const modelListeners = new Set<(models: readonly string[]) => void>();
  let notifiedModels: readonly string[] = [];
  /**
   * sk- key 的创建是单飞的。
   *
   * 登录与并发进来的 /status 都可能发现「有会话、还没有 key」;两路各建一次会给
   * 账号留下两个同名 token。这里让第二路等第一路。
   */
  let keyInFlight: Promise<ApiResult<string>> | undefined;

  const endpoints = (): AiStatus['endpoints'] => {
    const baseUrl = options.config().baseUrl;
    return { baseUrl, siteUrl: baseUrl, rechargeUrl: rechargeUrlOf(baseUrl) };
  };

  const errorOf = (code: string, message?: string): AiStatus['error'] => ({
    code,
    ...(message === undefined ? {} : { message }),
  });

  /*
   * 只在快照真的变了时通知。
   *
   * 读一次状态也会走到这里(`/status` 路由),而监听者那头是 SSE 的 `changed`:
   * 读一次就广播一次,谁收到广播谁再读一次 —— 一条两端互相喂的往返,单页就能
   * 打到每秒上百个请求(整页刷新时把隧道限流一起触发)。
   */
  const publish = (next: AiStatus, modelsChanged = false): void => {
    if (disposed) return;
    const statusChanged = canonical(next) !== canonical(status);
    status = next;
    statusAt = Date.now();
    if (statusChanged || modelsChanged) {
      for (const listener of [...listeners]) {
        try {
          listener();
        } catch {
          /* 订阅者抛错不影响账户面 */
        }
      }
    }
    const changed = modelsChanged || !sameModels(models, notifiedModels);
    if (changed) {
      notifiedModels = models;
      for (const listener of [...modelListeners]) {
        try {
          listener(models);
        } catch {
          /* 同上 */
        }
      }
    }
  };

  /** 单飞地确保 sk- key;已有就立即返回。 */
  const ensureKey = (): Promise<ApiResult<string>> => {
    const current = session.get().apiKey;
    if (current !== undefined) return Promise.resolve({ ok: true, value: current });
    if (keyInFlight !== undefined) return keyInFlight;
    const run = upstream.ensureApiKey().finally(() => {
      if (keyInFlight === run) keyInFlight = undefined;
    });
    keyInFlight = run;
    return run;
  };

  /**
   * 确保站点公开状态;失败返回 undefined,不阻断登录尝试。
   * `force` 只给手动刷新用:登录方式、OAuth、Turnstile 这些站点开关可以在线改。
   */
  const ensureSite = async (force = false): Promise<SiteInfo | undefined> => {
    if (!force && site !== undefined) return site;
    const result = await upstream.site(force);
    if (!result.ok) return undefined;
    site = result.value;
    return site;
  };

  /** 拉模型清单;失败保留旧清单。 */
  const loadModels = async (): Promise<{ readonly code?: string; readonly changed: boolean }> => {
    const result = await upstream.models();
    if (!result.ok) return { code: result.code, changed: false };
    const next = result.value;
    const changed = !sameModels(next, models);
    models = next;
    modelsAt = Date.now();
    return { changed };
  };

  /** 拉一次状态。 */
  const loadStatus = async (refresh: boolean): Promise<AiStatus> => {
    const info = await ensureSite(refresh);
    if (session.get().refreshToken === undefined && session.get().accessToken === undefined) {
      return anonymous(options.config().baseUrl, session.mode(), info);
    }
    if (!refresh && status.loggedIn && Date.now() - statusAt < STATUS_TTL_MS) return status;
    const [self, subscription] = await Promise.all([upstream.self(), upstream.subscriptions()]);
    if (!self.ok) {
      if (self.code === 'auth') {
        await session.clear();
        return {
          ...anonymous(options.config().baseUrl, session.mode(), info),
          endpoints: endpoints(),
          error: errorOf(self.code),
        };
      }
      return { ...status, endpoints: endpoints(), error: errorOf(self.code) };
    }
    const user = self.value;
    const staleModels = modelsAt === undefined || (refresh && Date.now() - modelsAt > MODELS_TTL_MS);
    const modelResult = staleModels ? await loadModels() : { changed: false };
    let key = session.get().apiKey;
    let keyError: string | undefined;
    const sessionNow = session.get();
    if (key === undefined && (sessionNow.accessToken !== undefined || sessionNow.refreshToken !== undefined)) {
      const ensured = await ensureKey();
      key = session.get().apiKey;
      if (!ensured.ok) keyError = ensured.code;
    }
    const errorCode = modelResult.code ?? keyError;
    return {
      loggedIn: true,
      user: userOf(user),
      credentials: session.mode(),
      balance: balanceOf(user, info),
      ...(subscription.ok && subscription.value !== undefined ? { subscription: subscription.value } : {}),
      models: {
        count: models.length,
        ...(modelsAt === undefined ? {} : { updatedAt: modelsAt }),
      },
      ...(lastFailure === undefined ? {} : { lastFailure }),
      key: {
        configured: key !== undefined,
        ...(key === undefined || key.length < 4 ? {} : { last4: key.slice(-4) }),
      },
      oauth: info?.oauthProviders ?? [],
      ...(info?.turnstile === true ? { turnstile: true } : {}),
      endpoints: endpoints(),
      ...(errorCode === undefined ? {} : { error: errorOf(errorCode) }),
    };
  };

  /** 登录成功后的收尾:拉状态(内部会确保模型 key)。 */
  const finishLogin = async (): Promise<AccountLoginResult> => {
    const next = await loadStatus(true);
    publish(next, true);
    return { ok: true, status: next };
  };

  /** 登录结果 → 账户结果。 */
  const loginOutcome = async (
    outcome: LoginOutcome,
  ): Promise<AccountLoginResult> => {
    if (!outcome.ok) {
      return { ok: false, code: outcome.code, ...(outcome.message === undefined ? {} : { message: outcome.message }) };
    }
    if (outcome.kind === 'two-factor') {
      return { ok: true, twoFactor: { flowToken: outcome.flowToken, methods: outcome.methods } };
    }
    return finishLogin();
  };

  const refresh = async (): Promise<AiStatus> => {
    try {
      const next = await loadStatus(true);
      publish(next, true);
      return next;
    } catch (error) {
      const next: AiStatus = {
        ...status,
        endpoints: endpoints(),
        error: errorOf('network', error instanceof Error ? error.message : String(error)),
      };
      publish(next, false);
      return next;
    }
  };

  return {
    attachCredentials(face) {
      session.attach(face);
    },
    async restore() {
      await session.load();
      const loaded = session.get();
      if (loaded.refreshToken === undefined && loaded.accessToken === undefined) {
        publish(anonymous(options.config().baseUrl, session.mode()), false);
        return;
      }
      await refresh();
    },
    async status(request: { readonly refresh?: boolean } = {}) {
      try {
        const next = await loadStatus(request.refresh === true);
        publish(next, false);
        return next;
      } catch (error) {
        const next: AiStatus = {
          ...status,
          endpoints: endpoints(),
          error: errorOf('network', error instanceof Error ? error.message : String(error)),
        };
        publish(next, false);
        return next;
      }
    },
    snapshot: () => status,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    onModels(listener) {
      modelListeners.add(listener);
      return () => { modelListeners.delete(listener); };
    },
    models: () => models,
    async refreshModels() {
      const result = await loadModels();
      publish({
        ...status,
        models: {
          count: models.length,
          ...(modelsAt === undefined ? {} : { updatedAt: modelsAt }),
        },
        ...(result.code === undefined ? {} : { error: errorOf(result.code) }),
      }, result.changed);
      return { models, count: models.length, ...(result.code === undefined ? {} : { code: result.code }) };
    },
    async apiKey() {
      const result = await ensureKey();
      return result.ok ? result.value : undefined;
    },
    async invalidateKey() {
      await upstream.invalidateKey();
    },
    login: (username, password, turnstile) => upstream.login({ username, password, ...(turnstile === undefined ? {} : { turnstile }) }).then(loginOutcome),
    register: (input) => upstream.register(input).then(loginOutcome),
    login2fa: (flowToken, code) => upstream.login2fa(flowToken, code).then(loginOutcome),
    async logout() {
      await upstream.logout();
      models = [];
      modelsAt = undefined;
      lastFailure = undefined;
      plansCache = undefined;
      const next = anonymous(options.config().baseUrl, session.mode(), site);
      publish(next, true);
      return next;
    },
    refresh,
    async plans() {
      if (plansCache !== undefined && Date.now() - plansCache.at < MODELS_TTL_MS) return plansCache.value;
      const result = await upstream.plans();
      if (!result.ok) return plansCache?.value ?? [];
      plansCache = { at: Date.now(), value: result.value };
      return result.value;
    },
    async rechargeBalance(planId) {
      const result = await upstream.rechargeBalance(planId);
      if (!result.ok) return { ok: false, code: result.code };
      await refresh();
      return { ok: true };
    },
    async openRecharge() {
      const url = rechargeUrlOf(options.config().baseUrl);
      const opened = await (options.openBrowser ?? openExternal)(url);
      return { url, opened };
    },
    async openRegister() {
      const url = registerUrlOf(options.config().baseUrl);
      const opened = await (options.openBrowser ?? openExternal)(url);
      return { url, opened };
    },
    recordFailure(code) {
      lastFailure = { code, at: Date.now() };
      publish({ ...status, lastFailure }, false);
    },
    clearFailure() {
      if (lastFailure === undefined) return;
      lastFailure = undefined;
      const next = { ...status } as AiStatus & { lastFailure?: AiFailure };
      delete next.lastFailure;
      publish(next, false);
    },
    async site() {
      return ensureSite();
    },
    oauthState: (provider) => upstream.oauthState(provider).then((result) => (result.ok ? result.value : undefined)),
    oauthExchange: (provider, code, state) => upstream.oauthExchange(provider, code, state).then(loginOutcome),
    session: () => session.get(),
    dispose() {
      disposed = true;
      listeners.clear();
      modelListeners.clear();
    },
  };
}
