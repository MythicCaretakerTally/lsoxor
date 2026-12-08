/**
 * 标的写法归一：A 股 6 位、港股 5 位（接受不补零）、美股大写代码。
 *
 * 港股必须补零是上游的硬要求：长桥写 `700.HK`、理杏仁要 `00700`；不补零上游回
 * 「没有这只股票」，而这会被误当成 `not-covered`。补零只在**港股**做，A 股与美股
 * 保持原样 —— `700` 在 A 股不是合法代码，不该被悄悄改成别的。
 *
 * @module dsh-invest-provider-lixinger/host/ticker
 */

import type { LixingerArea } from '../shared/descriptor.ts';

/** 参数里认得的市场。 */
const AREAS: readonly LixingerArea[] = ['cn', 'hk', 'us'];

/**
 * 参数里的市场；缺省（或空串）按 A 股，与这个 dataset 的历史行为一致。
 * @param value - `ctx.params.market`。
 * @returns 市场；不认识时 undefined。
 */
export function areaOf(value: unknown): LixingerArea | undefined {
  if (value === undefined || value === null || value === '') return 'cn';
  if (typeof value !== 'string') return undefined;
  const text = value.trim().toLowerCase();
  return (AREAS as readonly string[]).includes(text) ? text as LixingerArea : undefined;
}

/**
 * 归一一支标的的写法。
 * @param area - 市场。
 * @param raw - 用户/调用方给的代码。
 * @returns 归一后的代码；形状不合法时 undefined。
 */
export function tickerOf(area: LixingerArea, raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const text = raw.trim();
  if (text === '') return undefined;
  if (area === 'cn') return /^\d{6}$/.test(text) ? text : undefined;
  if (area === 'hk') return /^\d{1,5}$/.test(text) ? text.padStart(5, '0') : undefined;
  const upper = text.toUpperCase();
  return /^[A-Z][A-Z0-9.-]{0,9}$/.test(upper) ? upper : undefined;
}

/**
 * 归一一支**指数**的写法。
 *
 * 与个股不同：A 股指数是 6 位数字；港股指数是大写字母（`HSI` / `HSCEI`）；
 * 美股指数允许前导点（理杏仁的标普 500 就是 `.INX`）。
 * @param area - 市场。
 * @param raw - 代码。
 * @returns 归一后的代码；形状不合法时 undefined。
 */
export function indexTickerOf(area: LixingerArea, raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const text = raw.trim();
  if (text === '') return undefined;
  if (area === 'cn') return /^\d{6}$/.test(text) ? text : undefined;
  const upper = text.toUpperCase();
  if (area === 'hk') return /^[A-Z][A-Z0-9]{1,9}$/.test(upper) ? upper : undefined;
  return /^\.?[A-Z][A-Z0-9.]{0,9}$/.test(upper) ? upper : undefined;
}

/**
 * 指数代码参数错误的可读说明。
 * @param area - 市场。
 * @returns 一句话。
 */
export function indexHintOf(area: LixingerArea): string {
  if (area === 'hk') return 'ticker 必须是港股指数代码（如 HSI / HSCEI）。';
  if (area === 'us') return 'ticker 必须是美股指数代码（如 .INX）。';
  return 'ticker 必须是 6 位 A 股指数代码（如 000300）。';
}

/**
 * 参数错误的可读说明。
 * @param area - 市场。
 * @returns 一句话。
 */
export function tickerHintOf(area: LixingerArea): string {
  if (area === 'hk') return 'ticker 必须是港股代码（5 位，如 00700；也接受 700）。';
  if (area === 'us') return 'ticker 必须是美股代码（如 AAPL）。';
  return 'ticker 必须是 6 位 A 股代码（如 600519）。';
}
