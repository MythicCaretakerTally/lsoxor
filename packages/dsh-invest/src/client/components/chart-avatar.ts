/**
 * 图标签条/菜单里的头像：优先用标的类别标记（A / HK / US / C…），
 * 没有结构化类别时退回 ticker 首字母 + 稳定色位。
 *
 * 类别判据与搜索面板共用 `categoryMarkOf`，两处不会再出现两套标记。
 *
 * @module dsh-invest/client/components/chart-avatar
 */

import type { ChartSummary } from '../../shared/charts.ts';
import { peekSources } from '../sources-store.ts';
import {
  categoryMarkOf,
  markGlyphSize,
  type CategoryMark,
  type SymbolSourceInfo,
} from './symbol-search-panel.tsx';

export { markGlyphSize };

/** 摘要里的 ticker：只读结构化身份，不再从 `symbol` 拆。 */
export function tickerOfChart(chart: ChartSummary): string {
  return chart.instrument?.ticker ?? '';
}

/** 头像里的那个字母：ticker 首字母；没有标的时退回名字首字母。 */
export function avatarInitialOf(chart: ChartSummary): string {
  const source = tickerOfChart(chart) || chart.name;
  return (source.trim()[0] ?? '?').toUpperCase();
}

/**
 * 稳定色位：同一个 symbol 永远同一个底色。
 *
 * 用简单累加而不是随机/索引：数组顺序一变，颜色跟着变会让人以为认错了图。
 * @param seed - 通常是 symbol。
 * @returns 0–5。
 */
export function avatarToneOf(seed: string): number {
  let sum = 0;
  for (const char of seed) sum = (sum + char.codePointAt(0)!) % 6;
  return sum;
}

/**
 * 图表标的的类别标记。
 *
 * 资产类别只读 `chart.instrument.type`；`/sources` 只用来补股票的地区。
 * 没有类别时退回调用方的首字母头像。
 * @param chart - 图表摘要。
 * @returns 可渲染的类别标记；判不出类别时不返回。
 */
export function markOfChart(chart: ChartSummary): CategoryMark | undefined {
  const instrument = chart.instrument;
  if (instrument === undefined) return undefined;
  const type = instrument.type ?? instrument.assetClass;
  const source = venueSourceOf(instrument.venue);
  const mark = categoryMarkOf({
    venue: instrument.venue,
    ticker: instrument.ticker,
    ...(instrument.market === undefined ? {} : { market: instrument.market }),
    ...(type === undefined ? {} : { type }),
    ...(instrument.assetClass === undefined ? {} : { sourceAssetClass: instrument.assetClass }),
    ...(instrument.region === undefined ? {} : { region: instrument.region }),
  }, source);
  return mark.key === 'other' ? undefined : mark;
}

/**
 * 按 venue 找 `/sources` 的投影。
 *
 * 图表文档只存 venue id；派生源（`binance_spot_*`）要按最长 `_` 前缀落到
 * 基础源上。缓存没到或源已消失时，用 venue id 自己当标签 —— 地区判据读
 * 得出 `tencent` / `yahoo.us` 这类 id 里的信息。
 */
function venueSourceOf(venue: string): SymbolSourceInfo {
  const id = venue.trim();
  const sources = peekSources();
  if (sources !== undefined) {
    const lower = id.toLowerCase();
    const exact = sources.find((source) => source.id.toLowerCase() === lower);
    if (exact !== undefined) return exact;
    let best: SymbolSourceInfo | undefined;
    for (const source of sources) {
      if (!lower.startsWith(`${source.id.toLowerCase()}_`)) continue;
      if (best === undefined || source.id.length > best.id.length) best = source;
    }
    if (best !== undefined) return best;
  }
  return { id, label: { zh: id, en: id } };
}
