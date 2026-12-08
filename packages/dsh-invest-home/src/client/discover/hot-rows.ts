// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 热榜 dataset 的解析与排版小工具。
 *
 * 卡片与整页共用这一份:同一份数据在两处画,行形状与解析规则不能各自长一个。
 * 这里不订阅、不碰 DOM —— 订阅归容器的 `useCardData`,排版归卡片与整页。
 *
 * @module dsh-invest-home/client/discover/hot-rows
 */

import { aShareInstrumentOf } from '../instrument-link.ts';
import type { HomeOpenTarget } from '../../shared/cards.ts';

/** 整页榜单的默认行数(dataset 上限之内)。 */
export const RANK_PAGE_LIMIT = 50;

/** 人气榜的一行。 */
export interface HotRow {
  readonly ticker: string;
  readonly name: string;
  readonly rank: number;
  readonly changePct?: number;
  /** 排名变化(正数=上升;上游 `hot_rank_chg`)。 */
  readonly rankChange?: number;
  /** 题材归因(上游 `analyse_title`)。 */
  readonly reason?: string;
  /** 概念标签,归因缺席时用来补一行「为什么在榜上」。 */
  readonly concepts?: readonly string[];
  /** 连板/人气标签(如「2天1板」「持续上榜」)。 */
  readonly tag?: string;
  /** 交易所;有它时标的详情不必按代码段猜。 */
  readonly market?: 'sh' | 'sz';
  /** 行创建时算好的结构化目标;点行时不再从 ticker 恢复。 */
  readonly target?: HomeOpenTarget;
}

/** 一个涨跌幅的文本与方向。 */
export interface Pct {
  readonly text: string;
  readonly tone: 'up' | 'down' | 'flat';
}

/**
 * 涨跌幅的文本与方向。
 *
 * 缺值画破折号并归到中性 —— 把「没有这一格」画成 0% 或上涨色都是在编数据。
 * @param value - 百分数。
 * @returns 文本与方向。
 */
export function pctOf(value: number | undefined): Pct {
  if (value === undefined || Number.isNaN(value)) return { text: '—', tone: 'flat' };
  const text = `${value > 0 ? '+' : ''}${value.toFixed(2)}%`;
  return { text, tone: value > 0 ? 'up' : value < 0 ? 'down' : 'flat' };
}

/**
 * 解析人气榜。
 *
 * 缺代码/名称的行跳过 —— 榜单里缺一格不该让整表失败。其余字段按上游有没有原样
 * 带上;不用 0 或空串顶替缺失值,否则「没有这一格」会被画成一个像值的数。
 * @param value - dataset 载荷。
 * @returns 按名次排好的行。
 */
export function parseHot(value: unknown): HotRow[] {
  if (typeof value !== 'object' || value === null) return [];
  const items = (value as { items?: unknown }).items;
  if (!Array.isArray(items)) return [];
  const rows: HotRow[] = [];
  for (const item of items) {
    if (typeof item !== 'object' || item === null) continue;
    const record = item as Record<string, unknown>;
    if (typeof record['ticker'] !== 'string' || record['ticker'] === '') continue;
    /* 东财人气榜的名称是二次补全的、可以缺席；缺了用代码顶上，整行不该消失。 */
    const name = typeof record['name'] === 'string' && record['name'] !== ''
      ? record['name']
      : record['ticker'];
    const rank = typeof record['rank'] === 'number' ? record['rank'] : rows.length + 1;
    const concepts = Array.isArray(record['concepts'])
      ? record['concepts'].filter((one): one is string => typeof one === 'string' && one !== '')
      : [];
    const market = record['market'] === 'sh' || record['market'] === 'sz' ? record['market'] : undefined;
    const target = aShareInstrumentOf(record['ticker'], market);
    rows.push({
      ticker: record['ticker'],
      name,
      rank,
      ...(target === undefined ? {} : { target }),
      ...(typeof record['changePct'] === 'number' ? { changePct: record['changePct'] } : {}),
      ...(typeof record['rankChange'] === 'number' ? { rankChange: record['rankChange'] } : {}),
      ...(typeof record['reason'] === 'string' && record['reason'] !== '' ? { reason: record['reason'] } : {}),
      ...(concepts.length === 0 ? {} : { concepts }),
      ...(typeof record['tag'] === 'string' && record['tag'] !== '' ? { tag: record['tag'] } : {}),
      ...(market === undefined ? {} : { market }),
    });
  }
  return rows.sort((a, b) => a.rank - b.rank);
}
