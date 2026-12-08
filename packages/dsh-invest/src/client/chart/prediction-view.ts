// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 预测市场的纯视图模型：同一 question 下的 outcome 分组。
 *
 * 目录只给 `description: "<question> · <outcome>"`；面板在不出核心的情况下
 * 用它把同一市场的 outcome 行聚起来。没有 question 的行不属于任何组。
 *
 * @module dsh-invest/client/chart/prediction-view
 */

import { tickerOfVelaSymbol } from './vela-symbol.ts';

/** 目录里一条标的的最小形状。 */
export interface PredictionSymbolRow {
  readonly ticker: string;
  readonly description?: string;
  readonly type?: string;
  readonly price?: number;
  readonly eventId?: string;
  readonly eventTitle?: string;
  readonly outcomeIndex?: number;
}

/** 面板/legend/叠加共同的上限：事件可能有 128 个候选，画一屏能读的。 */
export const PREDICTION_MAX_OUTCOMES = 8;

/** 一个 outcome 的展示项。 */
export interface PredictionOutcomeView {
  readonly ticker: string;
  readonly label: string;
  readonly selected: boolean;
  readonly price?: number;
}

/** 一组同 question 的 outcome。 */
export interface PredictionGroup {
  readonly question: string;
  readonly outcomes: readonly PredictionOutcomeView[];
}

/**
 * 去掉 venue 与可选的市场段，留下源侧 ticker。
 *
 * 结构化标的会写成 `VENUE:MARKET:TICKER`（`polymarket:prediction:559652`）；
 * 预测历史/目录只认最后一段。
 */
export function tickerOfChartSymbol(symbol: string, declared: readonly string[] = ['prediction']): string {
  return tickerOfVelaSymbol(symbol, declared);
}

/** 事件里 market 的身份:`<marketId>.<outcomeIndex>` 的前半段。 */
function marketIdOf(ticker: string): string {
  return ticker.replace(/\.\d+$/u, '');
}

/**
 * 多市场事件里每个 market 的候选名。
 *
 * `description` 是市场问题(`Will Gavin Newsom win the …? · Yes`)，不是候选人名；
 * 原型图例/叠加只写候选人名，所以这里把常见问句收成名字。
 */
function candidateNameOf(question: string): string {
  const win = /^Will\s+(.+?)\s+win\b/iu.exec(question);
  if (win !== null) return win[1]!.trim();
  const stripped = question.replace(/^Will\s+/iu, '').replace(/\?+\s*$/u, '').trim();
  return stripped === '' ? question : stripped;
}

/** 把 `question · outcome` 拆开；只认最后一个分隔符。 */
function splitDescription(description: string | undefined): { question: string; outcome: string } | undefined {
  if (description === undefined) return undefined;
  const at = description.lastIndexOf(' · ');
  if (at <= 0) return undefined;
  const question = description.slice(0, at).trim();
  const outcome = description.slice(at + 3).trim();
  if (question === '' || outcome === '') return undefined;
  return { question, outcome };
}

/**
 * 按选中标的的 question 聚合 outcome。
 * @param selectedSymbol - 当前图表标的（可带 provider 前缀）。
 * @param rows - `market.symbols()` 的目录行。
 * @returns 分组；找不到选中行或没有可展示 outcome 时 undefined。
 */
export function predictionGroupOf(
  selectedSymbol: string,
  rows: readonly PredictionSymbolRow[],
): PredictionGroup | undefined {
  const selectedTicker = tickerOfChartSymbol(selectedSymbol);
  if (selectedTicker === '') return undefined;
  const selected = rows.find((row) => row.ticker === selectedTicker);
  if (selected === undefined) return undefined;
  const head = splitDescription(selected.description);
  if (head === undefined) return undefined;

  const seen = new Set<string>();
  const outcomes: PredictionOutcomeView[] = [];
  const eventId = selected.eventId;
  const eventRows = eventId === undefined
    ? []
    : rows.filter((row) => row.eventId === eventId);
  const multiMarket = new Set(eventRows.map((row) => marketIdOf(row.ticker))).size > 1;
  for (const row of rows) {
    const parsed = splitDescription(row.description);
    if (parsed === undefined) continue;
    if (eventId !== undefined) {
      if (row.eventId !== eventId) continue;
      // 事件里每个 market 仍带 Yes/No；只取 Yes，当前选中的 No 额外保留。
      if (row.outcomeIndex !== undefined && row.outcomeIndex !== 0 && row.ticker !== selectedTicker) continue;
    } else if (parsed.question !== head.question) {
      continue;
    }
    if (seen.has(row.ticker)) continue;
    seen.add(row.ticker);
    const label = eventId === undefined || !multiMarket
      ? parsed.outcome
      : (row.ticker === selectedTicker && selected.outcomeIndex !== undefined && selected.outcomeIndex !== 0
        ? `${candidateNameOf(parsed.question)} · ${parsed.outcome}`
        : candidateNameOf(parsed.question));
    outcomes.push({
      ticker: row.ticker,
      label,
      selected: row.ticker === selectedTicker,
      ...(row.price === undefined ? {} : { price: row.price }),
    });
  }
  if (outcomes.length === 0) return undefined;
  outcomes.sort((left, right) => Number(right.selected) - Number(left.selected));
  return {
    question: eventId === undefined ? head.question : selected.eventTitle ?? head.question,
    outcomes,
  };
}

/**
 * 价格的展示文本：原始数值，不乘 100，也不夹进 0–1。
 *
 * 小数位按量级取（0.62 / 0.005 / 0.000116）；缺席或非有限值给 `—`。
 * @param value - 价格；缺席或非有限值给 `—`。
 * @returns 展示串。
 */
export function priceText(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return '—';
  if (value === 0) return '0';
  const absolute = Math.abs(value);
  const digits = absolute >= 1 ? 2 : absolute >= 0.01 ? 4 : absolute >= 0.001 ? 5 : 8;
  return value.toFixed(digits).replace(/\.?0+$/u, '');
}

/**
 * 价格变化的展示文本：带符号，单位是报价币种价格本身。
 * @param value - 价格变化。
 * @returns 展示串。
 */
export function priceDeltaText(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return '—';
  if (value === 0) return '0';
  return `${value > 0 ? '+' : ''}${priceText(value)}`;
}

/**
 * 取最后一根 finite close。
 * @param bars - 按时间升序的 bars。
 * @returns 价格；没有有效 close 时 undefined。
 */
export function lastPriceOf(bars: readonly { close: number }[]): number | undefined {
  for (let index = bars.length - 1; index >= 0; index -= 1) {
    const close = bars[index]?.close;
    if (typeof close === 'number' && Number.isFinite(close)) return close;
  }
  return undefined;
}
