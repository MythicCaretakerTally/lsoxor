/**
 * 宿主服务的读取与形状再证。
 *
 * 每个函数只做一件事:把未知值收窄成我们声明过的面,证不过就返回 undefined。
 * 失败开放 —— 一次探测失误只该让某个能力缺席,不该让「我的」整页消失。
 *
 * @module dsh-invest-me/client/services
 */

import type { InvestNavRegistry, InvestPagesApi, InvestUpdateFace } from 'dsh-invest/client/service';
import type { ClientCtx, LocaleFace, PluginNavigationFace, SlotsLike } from './types.ts';

/** 把未知值收窄成普通对象(数组不算)。 */
export function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

/** 取出席位系统并再证形状(走静态 inject 里的 `slots`,所以是合法属性访问)。 */
export function slotsOf(ctx: ClientCtx): SlotsLike | undefined {
  const slots = ctx.slots;
  if (slots === undefined) return undefined;
  if (typeof slots.inject !== 'function' || typeof slots.register !== 'function') return undefined;
  return slots;
}

/** 语言面。 */
export function localeFaceOf(value: unknown): LocaleFace | undefined {
  const face = asRecord(value);
  if (face === null) return undefined;
  if (typeof face['register'] !== 'function') return undefined;
  if (typeof face['bind'] !== 'function') return undefined;
  if (typeof face['getSnapshot'] !== 'function') return undefined;
  if (typeof face['subscribe'] !== 'function') return undefined;
  return value as LocaleFace;
}

/** `ctx.invest` 的导航面。 */
export function navOf(value: unknown): InvestNavRegistry | undefined {
  const face = asRecord(value);
  if (face === null) return undefined;
  const nav = asRecord(face['nav']);
  if (nav === null) return undefined;
  if (typeof nav['register'] !== 'function' || typeof nav['show'] !== 'function') return undefined;
  if (typeof nav['has'] !== 'function' || typeof nav['subscribe'] !== 'function') return undefined;
  return nav as unknown as InvestNavRegistry;
}

/** `ctx.invest.pages` 的页面栈。 */
export function pagesOf(value: unknown): InvestPagesApi | undefined {
  const pages = asRecord(asRecord(value)?.['pages']);
  if (pages === null) return undefined;
  for (const name of ['register', 'open', 'back', 'subscribe', 'registration'] as const) {
    if (typeof pages[name] !== 'function') return undefined;
  }
  return pages as unknown as InvestPagesApi;
}

/** DSH 插件详情页导航(`pluginNavigation`)。 */
export function pluginNavigationOf(value: unknown): PluginNavigationFace | undefined {
  const face = asRecord(value);
  if (face === null) return undefined;
  if (typeof face['openBundle'] !== 'function') return undefined;
  return value as PluginNavigationFace;
}

/** 插件更新面(`ctx.invest.update`)。 */
export function updateOf(value: unknown): InvestUpdateFace | undefined {
  const update = asRecord(asRecord(value)?.['update']);
  if (update === null) return undefined;
  for (const name of ['subscribe', 'getSnapshot', 'check'] as const) {
    if (typeof update[name] !== 'function') return undefined;
  }
  return update as unknown as InvestUpdateFace;
}

/**
 * 浏览器侧行为上报口(`ctx.invest.report`)。
 *
 * 「我的」不 value-import 核心,所以上报必须经这个窄口;核心缺席时返回 undefined,
 * 页面照常,只是不报。
 */
export function reportOf(
  value: unknown,
): ((event: string, fields: Record<string, string | number | boolean>) => void) | undefined {
  const face = asRecord(value);
  if (face === null) return undefined;
  const report = face['report'];
  if (typeof report !== 'function') return undefined;
  return (event, fields) => {
    try {
      (report as (event: string, fields: Record<string, string | number | boolean>) => void).call(value, event, fields);
    } catch {
      /* 上报失败不影响页面 */
    }
  };
}
