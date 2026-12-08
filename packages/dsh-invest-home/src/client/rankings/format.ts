// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 榜单列格式化：价格 / 涨跌 / 金额 / 整数 / 增量 / 文本。
 *
 * @module dsh-invest-home/client/rankings/format
 */

import type { LocalizedText } from 'dsh-invest';
import type { RankingColumn } from './types.ts';

/** 双语文案取当前语言。 */
export function localizedText(locale: string | undefined, label: LocalizedText): string {
  return locale?.toLowerCase().startsWith('en') === true ? label.en : label.zh;
}

function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function signed(value: number, text: string): string {
  return value > 0 ? `+${text}` : text;
}

function moneyText(value: number, locale: string | undefined): string {
  const abs = Math.abs(value);
  if (locale?.toLowerCase().startsWith('en')) {
    if (abs >= 1e9) return `${signed(value, `${(value / 1e9).toFixed(2)}B`)}`;
    if (abs >= 1e6) return `${signed(value, `${(value / 1e6).toFixed(2)}M`)}`;
    if (abs >= 1e3) return `${signed(value, `${(value / 1e3).toFixed(2)}K`)}`;
    return signed(value, value.toFixed(2));
  }
  if (abs >= 1e8) return `${signed(value, `${(value / 1e8).toFixed(2)}亿`)}`;
  if (abs >= 1e4) return `${signed(value, `${(value / 1e4).toFixed(2)}万`)}`;
  return signed(value, value.toFixed(2));
}

/**
 * 一列的值 → 文本。
 * @param value - 原始值。
 * @param column - 列定义。
 * @param locale - 当前语言。
 * @returns 展示文本；缺值画破折号。
 */
export function formatRankingValue(
  value: unknown,
  column: RankingColumn,
  locale?: string,
): string {
  if (column.kind === 'text') {
    return typeof value === 'string' && value.trim() !== '' ? value : '—';
  }
  const number = numberOf(value);
  if (number === undefined) return '—';
  switch (column.kind) {
    case 'price':
      return number.toFixed(column.decimals ?? 2);
    case 'percent':
      return `${signed(number, `${number.toFixed(column.decimals ?? 2)}%`)}`;
    case 'money':
      return moneyText(number, locale);
    case 'integer':
      return Math.round(number).toLocaleString(locale?.toLowerCase().startsWith('en') ? 'en-US' : 'zh-CN');
    case 'delta':
      return signed(number, String(Math.round(Math.abs(number))));
    default:
      return String(number);
  }
}

/**
 * 涨跌方向。
 * @param value - 原始值。
 * @param column - 列定义。
 * @returns up / down / flat。
 */
export function toneOf(value: unknown, column: RankingColumn): 'up' | 'down' | 'flat' {
  if (column.kind !== 'percent' && column.kind !== 'delta' && column.tone !== 'change') return 'flat';
  const number = numberOf(value);
  if (number === undefined || number === 0) return 'flat';
  return number > 0 ? 'up' : 'down';
}
