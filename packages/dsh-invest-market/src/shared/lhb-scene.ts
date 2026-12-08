// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * A 股「龙虎榜」场景：同一张卡，三家同义源。
 *
 * 三家形状差异很大：东财是结构化 JSON（净买入/买卖额/换手率），上交所是「每日交易
 * 信息」文本（指标/成交额/营业部席位），TuShare 是原始行（`ts_code`/`net_amount`）。
 * 归一放在**绑定**的 `adapt` 里（场景没有 transform，`adapt` 只做形状映射），
 * 场景契约只要求每行 `ticker` 与 `name`，其余可缺 —— 缺的那列界面留空，不编 0。
 *
 * @module dsh-invest-market/shared/lhb-scene
 */

import type { SceneDeclaration } from 'dsh-invest';
import { scenePath } from './scene-title.ts';

/** A 股龙虎榜。 */
export const SCENE_LHB = 'market:a-share-lhb';

/** 场景版本；载荷形状变化时 +1。 */
export const LHB_SCENE_VERSION = 1;

/** 上榜的一行。 */
export interface LhbRow {
  /** 6 位代码。 */
  readonly ticker: string;
  readonly name: string;
  /** 上榜原因（交易所口径，可能是长句）。 */
  readonly reason?: string;
  /** 净买入（元，净卖出为负）。 */
  readonly netBuy?: number;
  /** 买入额（元）。 */
  readonly buy?: number;
  /** 卖出额（元）。 */
  readonly sell?: number;
  /** 成交额（元）。上交所「每日交易信息」没有净买额，只有成交金额。 */
  readonly amount?: number;
  /** 当日涨跌幅（百分数）。 */
  readonly changePct?: number;
}

/** `market:a-share-lhb` 的载荷。 */
export interface LhbPayload {
  /** 交易日；上游没给时不出现（TuShare 的原始行里没有顶层日期）。 */
  readonly date?: string;
  readonly rows: readonly LhbRow[];
}

/** 校验：`rows` 每行有 ticker/name，可选数值字段有值必须是有限数。 */
export function validateLhb(data: unknown): true | string {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return '载荷不是对象';
  const payload = data as Record<string, unknown>;
  if (payload['date'] !== undefined && typeof payload['date'] !== 'string') return 'date 不是字符串';
  if (!Array.isArray(payload['rows'])) return 'rows 不是数组';
  for (const row of payload['rows']) {
    if (typeof row !== 'object' || row === null || Array.isArray(row)) return 'rows 的元素不是对象';
    const one = row as Record<string, unknown>;
    if (typeof one['ticker'] !== 'string' || one['ticker'].trim() === '') return 'row.ticker 不是字符串';
    if (typeof one['name'] !== 'string' || one['name'].trim() === '') return 'row.name 不是字符串';
    if (one['reason'] !== undefined && typeof one['reason'] !== 'string') return 'row.reason 不是字符串';
    for (const field of ['netBuy', 'buy', 'sell', 'amount', 'changePct'] as const) {
      const value = one[field];
      if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value))) {
        return `row.${field} 不是有限数`;
      }
    }
  }
  return true;
}

/** 东财结构化口径在前，交易所一手文本次之，TuShare 兜底。 */
export const LHB_SCENES: readonly SceneDeclaration[] = [
  {
    id: SCENE_LHB,
    version: LHB_SCENE_VERSION,
    title: scenePath('a-share', { zh: '龙虎榜', en: 'Billboard' }),
    validate: validateLhb,
    order: ['eastmoney:lhb', 'sse:dragon-tiger', 'tushare:top-list'],
  },
];
