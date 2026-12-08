// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 引导与投资画像的纯模型（双半共享）。
 *
 * 这里只有枚举、形状与归一化：没有 IO、没有宿主依赖。host 用它校验落盘，
 * 浏览器半用它约束问卷与 prompt；两边读同一份枚举，避免「界面能选、落盘不认」。
 *
 * 归一化一律**丢弃**认不出的值而不是抛错：这些文件是用户可见的本地状态，
 * 手改坏一格不该让整个面板打不开。调用方只用 `undefined` 判断「没有/不可用」。
 *
 * @module dsh-invest/shared/onboarding
 */

/** 问卷里可选的市场。id 稳定，显示名在客户端字典里。 */
export const ONBOARDING_MARKETS = ['cn', 'us', 'crypto', 'hk', 'prediction'] as const;

/** 市场 id。 */
export type OnboardingMarket = (typeof ONBOARDING_MARKETS)[number];

/** 弹窗里可选的目标。 */
export const ONBOARDING_GOALS = ['watch', 'research', 'paper-trade', 'browse'] as const;

/** 目标 id。 */
export type OnboardingGoal = (typeof ONBOARDING_GOALS)[number];

/** 问卷之后可一键执行的模板卡 id。 */
export const ONBOARDING_TEMPLATES = ['watch', 'paper', 'chart'] as const;

/** 模板卡 id。 */
export type OnboardingTemplate = (typeof ONBOARDING_TEMPLATES)[number];

/** 引导状态。只有 `new` 会自动弹窗。 */
export type OnboardingStatus = 'new' | 'started' | 'dismissed';

/** 弹窗带回的两个答案。 */
export interface OnboardingAnswers {
  readonly markets: OnboardingMarket[];
  readonly goal: OnboardingGoal;
}

/** `$DSH_HOME/invest/onboarding.json` 的形状。 */
export interface OnboardingState {
  readonly version: 1;
  readonly status: OnboardingStatus;
  /** 最后一次状态变更时刻（ISO-8601）。 */
  readonly at?: string;
  /** 用户从弹窗里选的内容；跳过/没走完时缺席。 */
  readonly answers?: OnboardingAnswers;
  /** 用户点过的模板卡（去重、按首次点击顺序）；重开问卷时用来标「已跑过」。 */
  readonly templates?: OnboardingTemplate[];
}

/** 画像里的经验档。 */
export const PROFILE_EXPERIENCES = ['new', 'some', 'pro'] as const;
/** 画像里的持有周期。 */
export const PROFILE_HORIZONS = ['intraday', 'swing', 'long'] as const;
/** 画像里的风险承受。 */
export const PROFILE_RISKS = ['conservative', 'balanced', 'aggressive'] as const;
/** 画像里的信息偏好。 */
export const PROFILE_STYLES = ['technical', 'fundamental', 'news', 'social'] as const;

/** 经验档 id。 */
export type ProfileExperience = (typeof PROFILE_EXPERIENCES)[number];
/** 周期 id。 */
export type ProfileHorizon = (typeof PROFILE_HORIZONS)[number];
/** 风险档 id。 */
export type ProfileRisk = (typeof PROFILE_RISKS)[number];
/** 信息偏好 id。 */
export type ProfileStyle = (typeof PROFILE_STYLES)[number];

/**
 * 初步投资画像。只有 `markets` 与 `updatedAt` 是必填：其余字段允许缺席，
 * 表示「没问」而不是「默认值」——跳过的问题不能被编造。
 */
export interface InvestmentProfile {
  readonly version: 1;
  readonly updatedAt: string;
  readonly markets: OnboardingMarket[];
  readonly experience?: ProfileExperience;
  readonly horizon?: ProfileHorizon;
  readonly risk?: ProfileRisk;
  readonly goal?: OnboardingGoal;
  readonly style?: ProfileStyle[];
  readonly paperCapital?: { readonly currency: string; readonly amount: number };
  readonly notes?: string;
}

const MARKET_SET = new Set<string>(ONBOARDING_MARKETS);
const TEMPLATE_SET = new Set<string>(ONBOARDING_TEMPLATES);
const GOAL_SET = new Set<string>(ONBOARDING_GOALS);
const EXPERIENCE_SET = new Set<string>(PROFILE_EXPERIENCES);
const HORIZON_SET = new Set<string>(PROFILE_HORIZONS);
const RISK_SET = new Set<string>(PROFILE_RISKS);
const STYLE_SET = new Set<string>(PROFILE_STYLES);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const nonEmptyText = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value : undefined;

/** 把任意输入收窄成市场列表；空表或全不认识时 undefined。 */
function marketsOf(value: unknown): OnboardingMarket[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: OnboardingMarket[] = [];
  for (const one of value) {
    if (typeof one !== 'string' || !MARKET_SET.has(one)) continue;
    if (!out.includes(one as OnboardingMarket)) out.push(one as OnboardingMarket);
  }
  return out.length === 0 ? undefined : out;
}

/**
 * 归一化弹窗答案。
 * @param raw - 任意输入（JSON、手改值、旧版本）。
 * @returns 合法答案；缺市场或缺目标时 undefined。
 */
export function normalizeOnboardingAnswers(raw: unknown): OnboardingAnswers | undefined {
  if (!isRecord(raw)) return undefined;
  const markets = marketsOf(raw['markets']);
  const goal = typeof raw['goal'] === 'string' && GOAL_SET.has(raw['goal'])
    ? raw['goal'] as OnboardingGoal
    : undefined;
  if (markets === undefined || goal === undefined) return undefined;
  return { markets, goal };
}

/**
 * 归一化引导状态。整份文件坏掉、状态不认识、版本不认识一律回到 `new`：
 * 「没引导过」是最安全的默认，最坏结果只是多弹一次。
 * @param raw - JSON.parse 的结果。
 * @returns 一定合法的状态。
 */
export function normalizeOnboardingState(raw: unknown): OnboardingState {
  if (!isRecord(raw) || raw['version'] !== 1) return { version: 1, status: 'new' };
  const status = raw['status'];
  if (status !== 'started' && status !== 'dismissed') return { version: 1, status: 'new' };
  const at = nonEmptyText(raw['at']);
  const answers = normalizeOnboardingAnswers(raw['answers']);
  const templates = templatesOf(raw['templates']);
  return {
    version: 1,
    status,
    ...(at === undefined ? {} : { at }),
    ...(answers === undefined ? {} : { answers }),
    ...(templates === undefined ? {} : { templates }),
  };
}

/** 把任意输入收窄成模板卡列表：认不出的丢掉、去重；空表 undefined。 */
function templatesOf(value: unknown): OnboardingTemplate[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: OnboardingTemplate[] = [];
  for (const one of value) {
    if (typeof one !== 'string' || !TEMPLATE_SET.has(one)) continue;
    if (!out.includes(one as OnboardingTemplate)) out.push(one as OnboardingTemplate);
  }
  return out.length === 0 ? undefined : out;
}

/**
 * 归一化画像。缺时间戳或市场全丢时返回 undefined —— 一份没有市场的画像是
 * 「什么都没答」，不该被当成一份可用的画像。
 * @param raw - 任意输入。
 * @returns 合法画像，或 undefined。
 */
export function normalizeProfile(raw: unknown): InvestmentProfile | undefined {
  if (!isRecord(raw) || raw['version'] !== 1) return undefined;
  const updatedAt = nonEmptyText(raw['updatedAt']);
  const markets = marketsOf(raw['markets']);
  if (updatedAt === undefined || markets === undefined) return undefined;
  const experience = typeof raw['experience'] === 'string' && EXPERIENCE_SET.has(raw['experience'])
    ? raw['experience'] as ProfileExperience
    : undefined;
  const horizon = typeof raw['horizon'] === 'string' && HORIZON_SET.has(raw['horizon'])
    ? raw['horizon'] as ProfileHorizon
    : undefined;
  const risk = typeof raw['risk'] === 'string' && RISK_SET.has(raw['risk'])
    ? raw['risk'] as ProfileRisk
    : undefined;
  const goal = typeof raw['goal'] === 'string' && GOAL_SET.has(raw['goal'])
    ? raw['goal'] as OnboardingGoal
    : undefined;
  const style = Array.isArray(raw['style'])
    ? raw['style'].filter((one): one is ProfileStyle => typeof one === 'string' && STYLE_SET.has(one))
    : undefined;
  const capitalRaw = raw['paperCapital'];
  const capital = isRecord(capitalRaw)
    && typeof capitalRaw['amount'] === 'number'
    && Number.isFinite(capitalRaw['amount'])
    && capitalRaw['amount'] > 0
    && typeof capitalRaw['currency'] === 'string'
    && capitalRaw['currency'].trim() !== ''
    ? { currency: capitalRaw['currency'], amount: capitalRaw['amount'] }
    : undefined;
  const notes = typeof raw['notes'] === 'string' && raw['notes'].trim() !== '' ? raw['notes'] : undefined;
  return {
    version: 1,
    updatedAt,
    markets,
    ...(experience === undefined ? {} : { experience }),
    ...(horizon === undefined ? {} : { horizon }),
    ...(risk === undefined ? {} : { risk }),
    ...(goal === undefined ? {} : { goal }),
    ...(style === undefined || style.length === 0 ? {} : { style }),
    ...(capital === undefined ? {} : { paperCapital: capital }),
    ...(notes === undefined ? {} : { notes }),
  };
}
