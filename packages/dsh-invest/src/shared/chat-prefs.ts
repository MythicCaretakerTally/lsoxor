/**
 * 执行会话对话页的显示偏好（纯模型）。
 *
 * 与导航偏好同一层：它描述「我这次怎么看」，丢了不致命，也不属于某个工作区。
 * 归一化永不抛错：坏值、旧版本一律降级成默认值，由下一次保存覆盖。
 *
 * @module dsh-invest/shared/chat-prefs
 */

/** 对话密度。 */
export type ChatDisplayMode = 'detailed' | 'balanced' | 'compact';

/** 完成轮次何时收起。 */
export type ChatCollapseTiming = 'completion' | 'next-input';

/** 一次保存的显示偏好。 */
export interface ChatDisplayPrefs {
  readonly mode: ChatDisplayMode;
  readonly collapseTiming: ChatCollapseTiming;
}

/** 默认：平衡密度、结束即收（与插件的历史行为一致）。 */
export const DEFAULT_CHAT_DISPLAY_PREFS: ChatDisplayPrefs = { mode: 'balanced', collapseTiming: 'completion' };

const MODES: readonly ChatDisplayMode[] = ['detailed', 'balanced', 'compact'];
const TIMINGS: readonly ChatCollapseTiming[] = ['completion', 'next-input'];

/**
 * 把任意读到的值归一成一份完整偏好。
 * @param value - JSON 解析后的值。
 * @returns 完整偏好；缺项与非法项用默认值。
 */
export function normalizeChatDisplayPrefs(value: unknown): ChatDisplayPrefs {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return DEFAULT_CHAT_DISPLAY_PREFS;
  const record = value as Record<string, unknown>;
  const mode = MODES.find((entry) => entry === record['mode']) ?? DEFAULT_CHAT_DISPLAY_PREFS.mode;
  const collapseTiming = TIMINGS.find((entry) => entry === record['collapseTiming']) ?? DEFAULT_CHAT_DISPLAY_PREFS.collapseTiming;
  return { mode, collapseTiming };
}
