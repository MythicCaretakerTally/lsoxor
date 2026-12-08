// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 组装首次引导要预填进输入框的那段话。
 *
 * 它先是**用户会说的话**，其次才是给 agent 的指令：这段文字会出现在输入框里，
 * 用户按发送前会读到它。所以不放 JSON、不放内部路径、不放用户没填过的字段。
 *
 * 三种模式：`first`（首跑）、`rerun`（重开，带已有画像摘要）、`fallback`
 * （部署没有 onboarding 技能时，退化成一段自包含步骤）。
 *
 * @module dsh-invest/client/onboarding-prompt
 */

import type {
  InvestmentProfile,
  OnboardingGoal,
  OnboardingMarket,
  OnboardingTemplate,
} from '../shared/onboarding.ts';
import type { Translate } from './i18n.ts';

/** 组装入参。 */
export interface OnboardingPromptInput {
  readonly mode: 'first' | 'rerun' | 'fallback';
  readonly t: Translate;
  readonly markets: readonly OnboardingMarket[];
  readonly goal: OnboardingGoal;
  /** 仅 `rerun` 用；只取枚举字段，`notes` 这类自由文本不进 prompt。 */
  readonly profile?: InvestmentProfile;
}

/** 市场显示名的分隔符：中文用顿号，英文用逗号。 */
function separatorOf(t: Translate): string {
  return t.locale === 'en' ? ', ' : '、';
}

/** 市场列表的显示名；空表写「未选择」，不留空占位符。 */
function marketsOf(input: OnboardingPromptInput): string {
  if (input.markets.length === 0) return input.t('onboarding.market.none');
  return input.markets.map((market) => input.t(`onboarding.market.${market}`)).join(separatorOf(input.t));
}

/**
 * 画像摘要。只拼接**用户真的回答过**的字段；缺席的字段不出现，也不填默认值。
 * @param input - 组装入参。
 * @returns 一行摘要。
 */
function summaryOf(input: OnboardingPromptInput): string {
  const parts: string[] = [];
  const push = (label: string, value: string): void => { parts.push(`${label} = ${value}`); };
  push(input.t('onboarding.profile.markets'), marketsOf(input));
  push(input.t('onboarding.profile.goal'), input.t(`onboarding.goal.${input.goal}`));
  const profile = input.profile;
  if (profile?.experience !== undefined) {
    push(input.t('onboarding.profile.experience'), input.t(`onboarding.experience.${profile.experience}`));
  }
  if (profile?.horizon !== undefined) {
    push(input.t('onboarding.profile.horizon'), input.t(`onboarding.horizon.${profile.horizon}`));
  }
  if (profile?.risk !== undefined) {
    push(input.t('onboarding.profile.risk'), input.t(`onboarding.risk.${profile.risk}`));
  }
  return parts.join(input.t.locale === 'en' ? '; ' : '；');
}

/**
 * 组装 prompt。
 * @param input - 模式、翻译函数、弹窗答案与可选画像。
 * @returns 一段三到六行的纯文本。
 */
export function buildOnboardingPrompt(input: OnboardingPromptInput): string {
  const markets = marketsOf(input);
  if (input.mode === 'fallback') return input.t('onboarding.prompt.fallback', { markets });
  if (input.mode === 'rerun') {
    return input.t('onboarding.prompt.rerun', { summary: summaryOf(input) });
  }
  return input.t('onboarding.prompt.first', {
    markets,
    goal: input.t(`onboarding.goal.${input.goal}`),
  });
}

/** 模板卡的 prompt 入参。 */
export interface OnboardingTemplatePromptInput {
  readonly t: Translate;
  readonly template: OnboardingTemplate;
}

/**
 * 组装模板卡要预填的那段话：它就是用户对 agent 说的一句话，产出物写在里面。
 * @param input - 模板 id 与翻译函数。
 * @returns 一段纯文本。
 */
export function buildOnboardingTemplatePrompt(input: OnboardingTemplatePromptInput): string {
  return input.t(`onboarding.template.${input.template}.prompt`);
}
