/**
 * 宿主服务的读取与形状再证。
 *
 * 每个函数只做一件事:把未知值收窄成声明过的面,证不过就返回 undefined。
 * 失败开放 —— 一次探测失误只该让某个能力缺席,不该让画布整页消失。
 *
 * @module dsh-invest-canvas/client/services
 */

import type { CanvasOpenTarget } from './card-contract.ts';
import type {
  ClientCtx,
  InvestDataFace,
  InvestNavRegistryLike,
  InvestOpenFace,
  InvestQuotesFace,
  LocaleFace,
  SlotsLike,
} from './types.ts';

/** 把未知值收窄成普通对象(数组不算)。 */
export function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

/** 取出席位系统并再证形状(走静态 inject 的 `slots`,所以是合法属性访问)。 */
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

/** 导航面。 */
export function navOf(value: unknown): InvestNavRegistryLike | undefined {
  const nav = asRecord(asRecord(value)?.['nav']);
  if (nav === null) return undefined;
  if (typeof nav['register'] !== 'function' || typeof nav['show'] !== 'function') return undefined;
  return nav as unknown as InvestNavRegistryLike;
}

/** dataset 订阅面。 */
export function dataFaceOf(value: unknown): InvestDataFace | undefined {
  const data = asRecord(value);
  if (data === null) return undefined;
  if (typeof data['subscribe'] !== 'function') return undefined;
  if (typeof data['refresh'] !== 'function') return undefined;
  return value as InvestDataFace;
}

/** 报价面。 */
export function quotesFaceOf(value: unknown): InvestQuotesFace | undefined {
  const quotes = asRecord(value);
  if (quotes === null || typeof quotes['subscribeRows'] !== 'function') return undefined;
  return value as InvestQuotesFace;
}

/** 打开标的的动作(核心的 `invest.openInstrument`)。 */
export function openFaceOf(value: unknown): InvestOpenFace {
  const face = asRecord(value);
  const open = face?.['openInstrument'];
  return {
    ...(typeof open === 'function'
      ? { openInstrument: (target: CanvasOpenTarget, template?: string, name?: string) => {
        try {
          return (open as (a: CanvasOpenTarget, b?: string, c?: string) => boolean).call(value, target, template, name) === true;
        } catch {
          return false;
        }
      } }
      : {}),
    ...(navOf(value) === undefined ? {} : { nav: navOf(value) }),
  };
}
