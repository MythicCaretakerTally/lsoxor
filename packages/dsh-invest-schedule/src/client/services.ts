// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主服务的读取与形状再证。
 *
 * 只认真正会调的方法;证不过就返回 undefined,让调用点走降级。
 *
 * @module dsh-invest-schedule/client/services
 */

import type { ClientCtx, LocaleFace, PagesFace, SessionsFace, SlotsLike } from './types.ts';

/** 把未知值收窄成普通对象(数组不算)。 */
export function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

/** 取出席位系统并再证形状。 */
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

/** `ctx.sessions`。 */
export function sessionsFaceOf(value: unknown): SessionsFace | undefined {
  const face = asRecord(value);
  if (face === null) return undefined;
  const list = asRecord(face['list']);
  if (list === null) return undefined;
  if (typeof list['getSnapshot'] !== 'function' || typeof list['subscribe'] !== 'function') return undefined;
  return value as SessionsFace;
}

/** `ctx.invest.pages`。 */
export function pagesOf(value: unknown): PagesFace | undefined {
  const invest = asRecord(value);
  const pages = asRecord(invest?.['pages']);
  if (pages === null) return undefined;
  if (typeof pages['register'] !== 'function') return undefined;
  if (typeof pages['open'] !== 'function') return undefined;
  return pages as unknown as PagesFace;
}
