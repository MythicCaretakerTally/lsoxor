// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { executorName } from './labels.ts';

/**
 * 内置场馆的单字母标记与品牌色。
 *
 * 只用于「执行器是谁」这类低层级识别，不承载状态语义；未知场馆落到中性蓝。
 * 场馆的展示名仍走 `executorName(pluginId)`，不在这里再维护一张名字表。
 */
const VENUE_TONE: Readonly<Record<string, string>> = {
  binance: '#f0b90b',
  longbridge: '#e08a3c',
  eastmoney: '#d95c5c',
  ccxt: '#5b9dff',
};

/** 执行器的字母标记；没有 pluginId 时退回问号。 */
export function venueGlyph(pluginId: string | undefined): string {
  const name = executorName(pluginId ?? '');
  return name === '' ? '?' : name.slice(0, 1).toUpperCase();
}

/** 场馆品牌色；未知场馆用中性蓝。 */
export function venueColor(pluginId: string | undefined): string {
  return VENUE_TONE[pluginId ?? ''] ?? '#5b9dff';
}
