// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Token Plan 的浏览器 store。
 *
 * 一份状态同时喂「我的」行与详情页;SSE 只做「变了就重读」,不新开轮询。
 * 登录/退出/续期都在这里收口,页面只读快照。
 *
 * @module dsh-invest-ai/client/store
 */

import { ROUTE_PREFIX } from '../shared/descriptor.ts';
import type {
  AiPlan,
  AiStatus,
  AiTurnstileChallenge,
  AiTurnstilePoll,
} from '../shared/wire.ts';
import {
  createTokenPlanApi,
  type LoginPayload,
  type OAuthPollPayload,
  type OAuthStartPayload,
  type TokenPlanApi,
} from './api.ts';

/** 快照。 */
export interface TokenPlanSnapshot {
  readonly status: 'loading' | 'ready' | 'error';
  readonly value: AiStatus;
  /** 最近一次读失败;保留旧 value。 */
  readonly error?: string;
  /** 套餐清单(懒加载)。 */
  readonly plans: readonly AiPlan[];
  readonly plansLoading: boolean;
  /** 可用模型清单(懒加载)。 */
  readonly models: readonly string[];
  readonly modelsLoading: boolean;
}

/** 登录/注册的结果。 */
export type LoginResult =
  | { readonly ok: true; readonly twoFactor: { readonly flowToken: string; readonly methods: readonly string[] } }
  | { readonly ok: true; readonly turnstile: AiTurnstileChallenge }
  | { readonly ok: true; readonly status: AiStatus }
  | { readonly ok: false; readonly code: string; readonly message?: string };

/** 空状态。 */
function emptyStatus(): AiStatus {
  return {
    loggedIn: false,
    credentials: 'memory',
    models: { count: 0 },
    key: { configured: false },
    oauth: [],
    endpoints: { baseUrl: '', siteUrl: '', rechargeUrl: '' },
  };
}

/** 一次登录响应的收窄。 */
function loginResultOf(result: { ok: true; value: LoginPayload } | { ok: false; code: string; message?: string }): LoginResult {
  if (!result.ok) return { ok: false, code: result.code, ...(result.message === undefined ? {} : { message: result.message }) };
  if ('twoFactor' in result.value) return { ok: true, twoFactor: result.value.twoFactor };
  if ('turnstile' in result.value) return { ok: true, turnstile: result.value.turnstile };
  return { ok: true, status: result.value.status };
}

/** 造一个 store。 */
export class TokenPlanStore {
  private snapshot: TokenPlanSnapshot = {
    status: 'loading',
    value: emptyStatus(),
    plans: [],
    plansLoading: false,
    models: [],
    modelsLoading: false,
  };
  private readonly listeners = new Set<() => void>();
  private readonly api: TokenPlanApi;
  private source: EventSource | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private inFlight: Promise<void> | undefined;
  private pending = false;
  private plansInFlight = false;
  private modelsInFlight = false;
  /** 登录态换代:退登/重新登录后,上一代的懒加载结果不许再落到快照里。 */
  private generation = 0;
  private disposed = false;

  /**
   * @param api - HTTP 客户端;测试可替换。
   */
  constructor(api: TokenPlanApi = createTokenPlanApi()) {
    this.api = api;
  }

  /** 订阅快照。 */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  /** 当前快照。 */
  getSnapshot = (): TokenPlanSnapshot => this.snapshot;

  /** 开始订阅并读第一份状态。 */
  start(): void {
    if (this.disposed) return;
    this.openEvents();
    void this.refresh();
  }

  /** 停掉 SSE;页面卸载时调用。 */
  dispose(): void {
    this.disposed = true;
    this.source?.close();
    this.source = undefined;
    if (this.retryTimer !== undefined) clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    this.listeners.clear();
  }

  /** 读状态;并发调用合并成一次,后到的再跑一次。 */
  refresh(force = false): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (this.inFlight !== undefined) {
      this.pending = true;
      return this.inFlight;
    }
    const run = (async (): Promise<void> => {
      do {
        this.pending = false;
        const result = force ? await this.api.refresh() : await this.api.status(false);
        if (this.disposed) return;
        if (result.ok) {
          this.publish({
            status: 'ready',
            value: result.value,
            plans: this.snapshot.plans,
            plansLoading: this.snapshot.plansLoading,
            models: this.snapshot.models,
            modelsLoading: this.snapshot.modelsLoading,
          });
        } else {
          this.publish({
            ...this.snapshot,
            status: 'error',
            error: result.code,
          });
        }
        force = false;
      } while (this.pending && !this.disposed);
    })().finally(() => { this.inFlight = undefined; });
    this.inFlight = run;
    return run;
  }

  /** 登录。 */
  async login(username: string, password: string): Promise<LoginResult> {
    return this.applyLogin(await this.api.login(username, password));
  }

  /** 两步验证。 */
  async login2fa(flowToken: string, code: string): Promise<LoginResult> {
    return this.applyLogin(await this.api.login2fa(flowToken, code));
  }

  /** 轮询挑战页回调后的登录结果。 */
  async turnstilePoll(state: string): Promise<AiTurnstilePoll | undefined> {
    const result = await this.api.turnstilePoll(state);
    return result.ok ? result.value : undefined;
  }

  /** 挑战页回调已经完成登录:把结果落到快照。 */
  applyTurnstile(result: Extract<AiTurnstilePoll, { status: 'done' }>['result']): LoginResult {
    if ('twoFactor' in result) return { ok: true, twoFactor: result.twoFactor };
    this.resetLazy();
    this.publish({ status: 'ready', value: result.status, plans: [], plansLoading: false, models: [], modelsLoading: false });
    return { ok: true, status: result.status };
  }

  /** 取消挑战页等待。 */
  async turnstileCancel(state: string): Promise<void> {
    await this.api.turnstileCancel(state);
  }

  /** 退出。 */
  async logout(): Promise<{ readonly ok: boolean; readonly code?: string }> {
    const result = await this.api.logout();
    if (!result.ok) {
      this.publish({ ...this.snapshot, status: 'error', error: result.code });
      return { ok: false, code: result.code };
    }
    this.resetLazy();
    this.publish({ status: 'ready', value: result.value, plans: [], plansLoading: false, models: [], modelsLoading: false });
    return { ok: true };
  }

  /** 用余额购买套餐。 */
  async recharge(planId: number): Promise<{ readonly ok: boolean; readonly code?: string }> {
    const result = await this.api.recharge(planId);
    if (!result.ok) return { ok: false, code: result.code };
    this.publish({ ...this.snapshot, status: 'ready', value: result.value.status });
    return { ok: true };
  }

  /** 拉套餐清单。 */
  async loadPlans(): Promise<void> {
    if (this.disposed || this.plansInFlight) return;
    const generation = this.generation;
    this.plansInFlight = true;
    this.publish({ ...this.snapshot, plansLoading: true });
    try {
      const result = await this.api.plans();
      if (this.disposed || generation !== this.generation) return;
      this.publish({
        ...this.snapshot,
        plans: result.ok ? result.value.plans : this.snapshot.plans,
        plansLoading: false,
        ...(result.ok ? {} : { error: result.code }),
      });
    } finally {
      if (generation === this.generation) this.plansInFlight = false;
    }
  }

  /** 拉模型清单。 */
  async loadModels(force = false): Promise<void> {
    if (this.disposed || this.modelsInFlight) return;
    const generation = this.generation;
    this.modelsInFlight = true;
    this.publish({ ...this.snapshot, modelsLoading: true });
    try {
      const result = await this.api.models(force);
      if (this.disposed || generation !== this.generation) return;
      this.publish({
        ...this.snapshot,
        models: result.ok ? result.value.models : this.snapshot.models,
        modelsLoading: false,
        ...(result.ok ? {} : { error: result.code }),
      });
    } finally {
      if (generation === this.generation) this.modelsInFlight = false;
    }
  }

  /** 开始 OAuth。 */
  async oauthStart(provider: string): Promise<{ readonly ok: boolean; readonly value?: OAuthStartPayload; readonly code?: string }> {
    const result = await this.api.oauthStart(provider);
    return result.ok ? { ok: true, value: result.value } : { ok: false, code: result.code };
  }

  /** 轮询 OAuth(只用于一次登录,不是状态轮询)。 */
  async oauthPoll(state: string): Promise<OAuthPollPayload | undefined> {
    const result = await this.api.oauthPoll(state);
    return result.ok ? result.value : undefined;
  }

  /** 取消 OAuth。 */
  async oauthCancel(state: string): Promise<void> {
    await this.api.oauthCancel(state);
  }

  private applyLogin(result: Awaited<ReturnType<TokenPlanApi['login']>>): LoginResult {
    const mapped = loginResultOf(result);
    if (mapped.ok && 'status' in mapped) {
      this.resetLazy();
      this.publish({ status: 'ready', value: mapped.status, plans: [], plansLoading: false, models: [], modelsLoading: false });
    }
    return mapped;
  }

  /**
   * 换代并放开懒加载闸门。
   *
   * 退登/登录成功时,上一代的 plans/models 请求可能还在飞:不清掉闸门,新会话的
   * 首次加载会被直接跳过;不清掉代号,旧响应回来还会写进新会话的快照。
   */
  private resetLazy(): void {
    this.generation += 1;
    this.plansInFlight = false;
    this.modelsInFlight = false;
  }

  private publish(next: TokenPlanSnapshot): void {
    if (this.disposed) return;
    this.snapshot = next;
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch {
        /* 订阅者抛错不影响快照 */
      }
    }
  }

  private openEvents(): void {
    if (this.source !== undefined) return;
    if (typeof EventSource === 'undefined') return;
    try {
      const source = new EventSource(`${ROUTE_PREFIX}/events`);
      source.addEventListener('changed', () => { void this.refresh(false); });
      source.onerror = () => {
        source.close();
        if (this.source === source) this.source = undefined;
        if (this.disposed) return;
        if (this.retryTimer !== undefined) return;
        this.retryTimer = setTimeout(() => {
          this.retryTimer = undefined;
          if (!this.disposed) {
            this.openEvents();
            void this.refresh(false);
          }
        }, 5_000);
        (this.retryTimer as { unref?: () => void }).unref?.();
      };
      this.source = source;
    } catch {
      this.source = undefined;
    }
  }
}
