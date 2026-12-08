// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主服务的读取与形状再证。
 *
 * 每个函数只做一件事:把未知值收窄成我们声明过的面,证不过就返回 undefined。
 * 失败开放 —— 一次探测失误只该让某个能力缺席,不该让首页整页消失。
 *
 * @module dsh-invest-home/client/services
 */

import type { ClientCtx, InvestNavFace, InvestUpdateFace, LocaleFace, SlotsLike } from './types.ts';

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
  if (typeof face.register !== 'function') return undefined;
  if (typeof face.bind !== 'function') return undefined;
  if (typeof face.getSnapshot !== 'function') return undefined;
  if (typeof face.subscribe !== 'function') return undefined;
  return value as LocaleFace;
}

/** `ctx.invest` 的导航面。 */
export function navFaceOf(value: unknown): InvestNavFace | undefined {
  const face = asRecord(value);
  if (face === null) return undefined;
  if (!Array.isArray(face['features'])) return undefined;
  const nav = asRecord(face['nav']);
  if (nav === null) return undefined;
  if (typeof nav['register'] !== 'function' || typeof nav['show'] !== 'function') return undefined;
  return value as InvestNavFace;
}

/**
 * 插件更新面(`ctx.invest.update`)。
 *
 * 首页只用到五个方法;`setAllowed` 是装配侧写的,这里不依赖它 —— 只要求读得到
 * `allowed` 字段(在快照里)。证不过就当没有这一面,按钮不画。
 * @param value - `ctx.invest` 原始值。
 * @returns 合法的更新面,或 undefined。
 */
export function updateFaceOf(value: unknown): InvestUpdateFace | undefined {
  const update = asRecord(asRecord(value)?.['update']);
  if (update === null) return undefined;
  for (const name of ['subscribe', 'getSnapshot', 'check', 'start', 'dismiss'] as const) {
    if (typeof update[name] !== 'function') return undefined;
  }
  return update as unknown as InvestUpdateFace;
}

/**
 * 浏览器侧行为上报口(`ctx.invest.report`)。
 *
 * 首页不 value-import 核心,所以上报必须经这个窄口;核心缺席时返回 undefined,
 * 页面照常,只是不报。
 * @param value - `ctx.invest` 原始值。
 * @returns 上报函数,或 undefined。
 */
export function reportFaceOf(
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
