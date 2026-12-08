// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `/onboarding` 的浏览器侧客户端。
 *
 * 与 `settings-api.ts` 同一条纪律：请求头里的会话 id 在**调用时**读，响应先做
 * 形状再证，失败折成一句可读的 Error。这里只做读写，不缓存 —— 状态是别的窗口
 * 也可能改的全局数据。
 *
 * @module dsh-invest/client/onboarding-api
 */

import {
  ONBOARDING_GOALS,
  ONBOARDING_MARKETS,
  ONBOARDING_TEMPLATES,
  normalizeProfile,
  type InvestmentProfile,
  type OnboardingAnswers,
  type OnboardingStatus,
  type OnboardingTemplate,
} from '../shared/onboarding.ts';
import { withSessionHeader } from './session.ts';
import type { FetchLike, FetchResponseLike } from './shell.ts';

/** `GET /onboarding` 的响应。 */
export interface OnboardingSnapshot {
  readonly status: OnboardingStatus;
  readonly answers?: OnboardingAnswers;
  /** 点过的模板卡；重开问卷时用来标「已跑过」。 */
  readonly templates?: readonly OnboardingTemplate[];
  readonly skill: 'registered' | 'unavailable';
  /** 已经落盘的画像（重新引导时用它跳过问卷）。 */
  readonly profile?: InvestmentProfile;
}

/** 客户端面。 */
export interface OnboardingApi {
  read(): Promise<OnboardingSnapshot>;
  update(input: {
    status: 'started' | 'dismissed';
    answers?: OnboardingAnswers;
    templates?: readonly OnboardingTemplate[];
  }): Promise<void>;
  /** 整份替换画像（设置页的「编辑画像」）。 */
  writeProfile(profile: InvestmentProfile): Promise<InvestmentProfile>;
}

/** 默认超时；本地路由不应更久。 */
const DEFAULT_TIMEOUT_MS = 10_000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** 把响应体收窄成快照；认不出时当 `new`，宁可多弹一次。 */
export function snapshotOf(body: unknown): OnboardingSnapshot {
  if (!isRecord(body)) return { status: 'new', skill: 'unavailable' };
  const status = body['status'];
  const answersRaw = body['answers'];
  const markets = isRecord(answersRaw) && Array.isArray(answersRaw['markets'])
    ? answersRaw['markets'].filter((one): one is typeof ONBOARDING_MARKETS[number] =>
      typeof one === 'string' && (ONBOARDING_MARKETS as readonly string[]).includes(one))
    : undefined;
  const goal = isRecord(answersRaw) && typeof answersRaw['goal'] === 'string'
    && (ONBOARDING_GOALS as readonly string[]).includes(answersRaw['goal'])
    ? answersRaw['goal'] as typeof ONBOARDING_GOALS[number]
    : undefined;
  const templates = Array.isArray(body['templates'])
    ? body['templates'].filter((one): one is OnboardingTemplate =>
      typeof one === 'string' && (ONBOARDING_TEMPLATES as readonly string[]).includes(one))
    : undefined;
  return {
    status: status === 'started' || status === 'dismissed' ? status : 'new',
    ...(markets === undefined || markets.length === 0 || goal === undefined
      ? {}
      : { answers: { markets, goal } }),
    ...(templates === undefined || templates.length === 0 ? {} : { templates }),
    skill: body['skill'] === 'registered' ? 'registered' : 'unavailable',
    ...(normalizeProfile(body['profile']) === undefined ? {} : { profile: normalizeProfile(body['profile']) }),
  };
}

/** 取一句可显示的失败原因。 */
function messageOf(body: unknown, fallback: string): string {
  if (isRecord(body) && typeof body['message'] === 'string' && body['message'].trim() !== '') return body['message'];
  return fallback;
}

/**
 * 造客户端。
 * @param options - fetch 注入与超时（测试用）。
 * @returns 客户端面。
 */
export function createOnboardingApi(options: { fetchImpl?: FetchLike; timeoutMs?: number } = {}): OnboardingApi {
  const doFetch = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init) as never);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  /*
   * 首屏/首次写入可能撞上 host 路由还没挂好（404）或存储面还没接上（503）。
   * 只在这两种「现在没有、马上可能有」的状态下重试一次；真的没实现时第二次
   * 仍会失败，错误照常上抛。
   */
  const send = async (
    path: string,
    init: { method: string; headers: Record<string, string>; body?: string },
  ): Promise<FetchResponseLike> => {
    const once = (): Promise<FetchResponseLike> => doFetch(path, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    const first = await once();
    if (first.status !== 404 && first.status !== 503) return first;
    await new Promise((resolve) => { setTimeout(resolve, 400); });
    return once();
  };

  return {
    async read() {
      const response = await send('/dsh-invest/onboarding', {
        method: 'GET',
        headers: withSessionHeader(),
      });
      if (!response.ok) throw new Error(`读取引导状态失败(HTTP ${response.status})`);
      return snapshotOf(await response.json());
    },

    async writeProfile(profile) {
      const response = await doFetch('/dsh-invest/profile', {
        method: 'PUT',
        headers: withSessionHeader({ 'content-type': 'application/json' }),
        body: JSON.stringify({ profile }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const body: unknown = await response.json().catch(() => undefined);
      if (!response.ok) throw new Error(messageOf(body, `保存画像失败(HTTP ${response.status})`));
      const saved = isRecord(body) ? normalizeProfile(body['profile']) : undefined;
      if (saved === undefined) throw new Error('保存画像失败：宿主返回的形状不认识');
      return saved;
    },

    async update(input) {
      const response = await send('/dsh-invest/onboarding', {
        method: 'PUT',
        headers: withSessionHeader({ 'content-type': 'application/json' }),
        body: JSON.stringify(input),
      });
      const body: unknown = await response.json().catch(() => undefined);
      if (!response.ok) throw new Error(messageOf(body, `保存引导状态失败(HTTP ${response.status})`));
    },
  };
}
