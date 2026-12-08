// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主服务的读取与形状再证。
 *
 * 每个函数都只做一件事:把未知值收窄成我们声明过的面,证不过就返回 undefined。
 * 失败开放 —— 一次探测失误只该让某个能力缺席,不该让投资 tab 消失。
 *
 * @module dsh-invest-asset/client/services
 */

import type {
  ClientCtx,
  CommandUiLike,
  CommandsLike,
  ConfigFormsFace,
  LayoutLike,
  LocaleFace,
  NotificationsLike,
  ShortcutsLike,
  SlotsLike,
} from './types.ts';
import type { InvestWorkbenchServiceLike } from 'dsh-invest/client/service';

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
  if (typeof face.register !== 'function') return undefined;
  if (typeof face.bind !== 'function') return undefined;
  if (typeof face.getSnapshot !== 'function') return undefined;
  if (typeof face.subscribe !== 'function') return undefined;
  return value as LocaleFace;
}

/** `configForms`。 */
export function configFormsFaceOf(value: unknown): ConfigFormsFace | undefined {
  const face = asRecord(value);
  if (face === null) return undefined;
  if (typeof face.get !== 'function' || typeof face.whileServed !== 'function') return undefined;
  return value as ConfigFormsFace;
}

/** `layout`(面板导航)。 */
export function layoutOf(value: unknown): LayoutLike | undefined {
  const face = asRecord(value);
  if (face === null) return undefined;
  if (typeof face.openRightbar !== 'function') return undefined;
  return value as LayoutLike;
}

/** `commands`(host 的人类命令注册表;旧版本可能存在)。 */
export function commandsOf(value: unknown): CommandsLike | undefined {
  const face = asRecord(value);
  return face !== null && typeof face.register === 'function' ? value as CommandsLike : undefined;
}

/** `commandUi`(输入框 `/` 命令)。 */
export function commandUiOf(value: unknown): CommandUiLike | undefined {
  const face = asRecord(value);
  return face !== null && typeof face.register === 'function' ? value as CommandUiLike : undefined;
}

/** `shortcuts`。 */
export function shortcutsOf(value: unknown): ShortcutsLike | undefined {
  const face = asRecord(value);
  return face !== null && typeof face.register === 'function' ? value as ShortcutsLike : undefined;
}

/** `notifications`。 */
export function notificationsOf(value: unknown): NotificationsLike | undefined {
  const face = asRecord(value);
  return face !== null && typeof face.notify === 'function' ? value as NotificationsLike : undefined;
}

/**
 * `ctx.invest`(核心的工作台服务面)。
 *
 * 按 `features` 逐能力探测：宣告了 `windowType`/`nav` 就得真的有那两把方法，
 * 没宣告的能力不要求。一次要求全部能力会让「少一个入口」升级成「整页不注册」。
 * @param value - 服务面。
 * @returns 服务面；不是工作台时 undefined。
 */
export function investOf(value: unknown): InvestWorkbenchServiceLike | undefined {
  const face = asRecord(value);
  if (face === null || !Array.isArray(face['features'])) return undefined;
  const features = face['features'] as readonly unknown[];
  if (features.includes('windowType')) {
    if (typeof face['registerWindowType'] !== 'function' || typeof face['openWindow'] !== 'function') {
      return undefined;
    }
  }
  if (features.includes('nav')) {
    const nav = asRecord(face['nav']);
    if (nav === null || typeof nav['register'] !== 'function' || typeof nav['show'] !== 'function') {
      return undefined;
    }
  }
  return value as InvestWorkbenchServiceLike;
}

/** 席位账本里是否已有同一 id 的注册（跨两次挂载的重复注册守卫）。 */
export function entrySeated(slots: SlotsLike, name: string, id: string): boolean {
  try {
    const entries = slots.entries?.(name);
    if (!Array.isArray(entries)) return false;
    for (const entry of entries) {
      const options = entry !== null && typeof entry === 'object' ? (entry as { options?: unknown }).options : undefined;
      if (options === null || typeof options !== 'object') continue;
      const spec = options as { id?: unknown; key?: unknown };
      if (spec.id === id || spec.key === id) return true;
    }
    return false;
  } catch {
    return false;
  }
}
