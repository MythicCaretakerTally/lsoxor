// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 入口配置：配额档决定令牌闸的每分钟上限。
 *
 * 档位在注册期读取（manifest 与闸都是注册期数据），改档要重新加载插件。
 *
 * @module dsh-invest-provider-finnhub/config
 */

import z from '@deepseek-ai/schemastery';
import { PLAN_BUDGET } from './shared/descriptor.ts';

/** 入口配置 schema；`plan` 只认三个值，`loose` 让过期值降级。 */
export const Config = z.object({
  plan: z.string().default('free').loose(),
});

/** loader 行 `config:` 的形状。 */
export interface ConfigInput {
  readonly plan?: unknown;
}

/** 配额档。 */
export type FinnhubPlan = keyof typeof PLAN_BUDGET;

/**
 * 读配额档。
 * @param input - loader 行配置。
 * @returns `free` / `basic` / `premium`；不认识的值按 `free`。
 */
export function readPlan(input: ConfigInput | undefined): FinnhubPlan {
  const raw = input?.plan;
  return raw === 'basic' || raw === 'premium' ? raw : 'free';
}
