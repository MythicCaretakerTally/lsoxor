// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 从 Vela 当前图读涨/跌颜色。
 *
 * 面板不写死「红涨绿跌」:用户可能换主题,也可能在设置里把涨跌配色对调。读不到时
 * 退回**当前偏好**的那一对语义色,绝不让读色失败把面板打挂。
 *
 * @module dsh-invest/client/detail-vela-colors
 */

import { upDownColorsOf } from './color-scheme.ts';

/** 只取用到的 Vela 面（结构类型，不 import Vela）。 */
export interface DetailColorChart {
  readonly renderer?: {
    get(feature: string): unknown;
    getConfig?(): unknown;
    onConfigChanged?(cb: () => void): (() => void) | void;
  };
  on?(event: 'theme:changed', handler: () => void): (() => void) | void;
}

/** Vela 的默认配色(绿涨红跌) —— 只在读不到偏好源时作为常量兜底。 */
export const DETAIL_DEFAULT_UP = upDownColorsOf('intl').up;
export const DETAIL_DEFAULT_DOWN = upDownColorsOf('intl').down;

/** 一个字符串颜色。 */
function colorOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/** 从 renderer 或配置里取一个颜色。 */
function readColor(chart: DetailColorChart, feature: 'upColor' | 'downColor'): string | undefined {
  try {
    const direct = colorOf(chart.renderer?.get(feature));
    if (direct !== undefined) return direct;
  } catch {
    // 渲染器不支持/抛错 → 继续看 config。
  }
  try {
    const config = chart.renderer?.getConfig?.();
    if (typeof config === 'object' && config !== null) {
      const candles = (config as Record<string, unknown>)['candles'];
      if (typeof candles === 'object' && candles !== null) {
        const value = colorOf((candles as Record<string, unknown>)[feature]);
        if (value !== undefined) return value;
      }
      const bars = (config as Record<string, unknown>)['bars'];
      if (typeof bars === 'object' && bars !== null) {
        const value = colorOf((bars as Record<string, unknown>)[feature]);
        if (value !== undefined) return value;
      }
    }
  } catch {
    // 没有 rich config → 默认。
  }
  return undefined;
}

/** 读当前 up/down。 */
export function resolveDetailColors(chart: DetailColorChart | undefined): { up: string; down: string } {
  /*
   * 图读不到时跟随用户偏好(默认红涨),而不是钉回 Vela 的绿涨 —— 详情页的
   * 涨跌数字与主图必须同色,主图已经按偏好上过色了。
   */
  const fallback = upDownColorsOf();
  if (chart === undefined) return { up: fallback.up, down: fallback.down };
  return {
    up: readColor(chart, 'upColor') ?? fallback.up,
    down: readColor(chart, 'downColor') ?? fallback.down,
  };
}

/** 订阅设置/主题变化；返回退订。 */
export function subscribeDetailColors(chart: DetailColorChart | undefined, cb: () => void): () => void {
  if (chart === undefined) return () => { /* 没有图就没有订阅 */ };
  const offs: Array<() => void> = [];
  try {
    const off = chart.renderer?.onConfigChanged?.(cb);
    if (typeof off === 'function') offs.push(off);
  } catch {
    // 订阅失败只影响实时跟随，不影响首帧颜色。
  }
  try {
    const off = chart.on?.('theme:changed', cb);
    if (typeof off === 'function') offs.push(off);
  } catch {
    // 同上。
  }
  return () => { for (const off of offs) off(); };
}
