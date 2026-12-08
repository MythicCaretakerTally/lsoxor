// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主服务的读取与形状再证。失败开放：证不过只让能力缺席，不抛。
 *
 * @module dsh-invest-market/client/services
 */

import type { MarketInvestService, LocaleFace } from './types.ts';

/** 结构探测核心的标的详情面；缺 `open` 或 `slots.registerTab` 就当没有。 */
export function instrumentDetailOf(value: unknown): MarketInvestService['instrumentDetail'] {
  const face = asRecord(asRecord(value)?.['instrumentDetail']);
  if (face === null || typeof face['open'] !== 'function') return undefined;
  const slots = asRecord(face['slots']);
  if (slots === null || typeof slots['registerTab'] !== 'function') return undefined;
  return face as unknown as MarketInvestService['instrumentDetail'];
}

/** 把未知值收窄成普通对象（数组不算）。 */
export function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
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

/**
 * `ctx.invest`：本页需要 `data`（dataset 推送）与 `nav`（一级页面）两个面。
 * 缺任意一个就不注册页面——半个界面比没有更糟。
 */
export function investOf(value: unknown): MarketInvestService | undefined {
  const face = asRecord(value);
  if (face === null || !Array.isArray(face['features'])) return undefined;
  const nav = asRecord(face['nav']);
  if (nav === null || typeof nav['register'] !== 'function') return undefined;
  const data = asRecord(face['data']);
  if (data === null || typeof data['subscribe'] !== 'function') return undefined;
  return value as MarketInvestService;
}

/**
 * `ctx.invest.pages`：核心的页面栈（D-18）。缺 `register`/`open` 就当旧宿主 ——
 * 详情退回窗口级浮层，页面照常可用。
 */
export function pagesOf(value: unknown): MarketInvestService['pages'] {
  const face = asRecord(asRecord(value)?.['pages']);
  if (face === null) return undefined;
  if (typeof face['register'] !== 'function' || typeof face['open'] !== 'function') return undefined;
  return face as unknown as MarketInvestService['pages'];
}

/** 诊断出口（只用到 warn；没有 logger 时静默）。 */
export interface LoggerLike {
  warn?(message: string): void;
}

/** 从 `ctx.logger` 的结构里取 warn（不假定它是函数还是对象）。 */
export function loggerOf(ctx: { logger?: unknown }): LoggerLike {
  const source = ctx.logger;
  if (typeof source === 'function') {
    try {
      const named = (source as (namespace?: string) => unknown)('dsh-invest-market');
      if (typeof named === 'object' && named !== null) return named as LoggerLike;
    } catch {
      /* 老宿主形状不同：按「没有日志」处理 */
    }
  }
  if (typeof source === 'object' && source !== null) return source as LoggerLike;
  return {};
}
