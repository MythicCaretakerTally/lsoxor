// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * AI 列在客户端的投影:定义 → 合成列/表头,值 → 单元格两行与列状态。
 *
 * 合成列不注册进核心的列注册表:它由当前分组的定义现算,跟着分组切换出现/消失。
 * 表格只认 `ResolvedColumn`,所以这里产出的形状与内建列完全一样。
 *
 * @module dsh-invest-watchlist/client/ai-columns
 */

import type {
  WatchlistAiColumn,
  WatchlistAiDirection,
  WatchlistColumnContribution,
  WatchlistGroup,
  WatchlistView,
} from 'dsh-invest/client/service';
import {
  aiCellText,
  aiContributionId,
  aiHeaderOf,
  normalizeAiColumns,
  type AiGroupSnapshot,
  type AiValueCell,
} from '../shared/ai.ts';
import type { GridPresentation } from './grid.ts';
import type { Translate } from './i18n.ts';

/** 单元格的一行。 */
export interface AiCellLine {
  readonly text: string;
  readonly tone: 'up' | 'down' | 'none';
}

/** 一列的刷新状态。 */
export interface AiColumnState {
  readonly columnId: string;
  readonly status: 'idle' | 'refreshing' | 'ok' | 'partial' | 'error';
  readonly stale: boolean;
  readonly failed: number;
  readonly computedAt?: number;
  readonly calls?: number;
  readonly usage?: { readonly inputTokens: number; readonly outputTokens: number };
  readonly error?: string;
  /** 本次运行的数据降级原因(行情没取到 / 超过行数上限)。 */
  readonly degraded?: string;
}

/** 表头信息(标签行、刷新按钮与排序按钮都用它)。 */
export interface AiHeaderInfo {
  readonly columnId: string;
  readonly name: string;
  readonly labels: readonly string[];
  /**
   * 排序按的指标下标(该列第一个数值指标)。
   *
   * 没有数值指标时不出现:文本指标没有可比较的值,画一个按钮只会把顺序退回
   * `order`。百分比仍是数值指标(`kind: number` + 后缀 `%`)。
   */
  readonly sortMetric?: number;
}

/** 当前分组的 AI 列定义。 */
export function aiColumnsOf(group: WatchlistGroup | undefined): WatchlistAiColumn[] {
  return group === undefined ? [] : normalizeAiColumns(group.aiColumns);
}

/** 定义 → 列贡献。 */
export function aiContributions(columns: readonly WatchlistAiColumn[]): WatchlistColumnContribution[] {
  return columns.map((column) => ({
    id: aiContributionId(column.id),
    title: column.name,
    width: 120,
    align: column.metrics.every((metric) => metric.kind === 'number') ? 'right' : 'left',
    category: 'ai',
    cell: () => '',
  }));
}

/** 一列里第一个数值指标的下标;没有数值指标时 undefined。 */
export function aiSortMetricOf(column: WatchlistAiColumn): number | undefined {
  const index = column.metrics.findIndex((metric) => metric.kind === 'number');
  return index < 0 ? undefined : index;
}

/** 这个排序键是不是当前分组里可排序的 AI 列。 */
export function isAiSortKey(columns: readonly WatchlistAiColumn[], key: string): boolean {
  return columns.some((column) => aiContributionId(column.id) === key && aiSortMetricOf(column) !== undefined);
}

/**
 * 按 AI 列排序时的取值。
 *
 * 只认该列第一个数值指标:一个列可以有两个指标,表头只有一个排序入口。
 * @param columns - 当前分组的 AI 列定义。
 * @param snapshot - 值快照。
 * @param key - `view.sort.key`。
 * @returns membership id → 数值;键不是可排序的 AI 列时 undefined。
 */
export function aiSortValueOf(
  columns: readonly WatchlistAiColumn[],
  snapshot: AiGroupSnapshot | undefined,
  key: string,
): ((membershipId: string) => number | undefined) | undefined {
  const column = columns.find((one) => aiContributionId(one.id) === key);
  if (column === undefined) return undefined;
  const metricIndex = aiSortMetricOf(column);
  if (metricIndex === undefined) return undefined;
  const values = new Map<string, number>();
  for (const value of snapshot?.values ?? []) {
    if (value.columnId !== column.id || value.metricIndex !== metricIndex) continue;
    if (value.num === undefined) continue;
    values.set(value.membershipId, value.num);
  }
  // 就算快照还没到也返回取值函数:没有值的行交给 sortItems 排在最后。
  return (membershipId) => values.get(membershipId);
}

/** 定义 → 表头 map(键是合成列 id)。 */
export function aiHeaders(columns: readonly WatchlistAiColumn[]): Map<string, AiHeaderInfo> {
  return new Map(columns.map((column) => {
    const header = aiHeaderOf(column);
    const sortMetric = aiSortMetricOf(column);
    return [aiContributionId(column.id), {
      columnId: column.id,
      name: header.name,
      labels: header.labels,
      ...(sortMetric === undefined ? {} : { sortMetric }),
    }];
  }));
}

function toneOf(value: number | undefined, direction: WatchlistAiDirection | undefined): AiCellLine['tone'] {
  if (value === undefined || value === 0 || direction === undefined || direction === 'none') return 'none';
  const up = direction === 'lower-is-up' ? value < 0 : value > 0;
  return up ? 'up' : 'down';
}

function valuesOf(snapshot: AiGroupSnapshot | undefined): Map<string, Map<string, AiValueCell[]>> {
  const byColumn = new Map<string, Map<string, AiValueCell[]>>();
  for (const value of snapshot?.values ?? []) {
    let members = byColumn.get(value.columnId);
    if (members === undefined) {
      members = new Map();
      byColumn.set(value.columnId, members);
    }
    const list = members.get(value.membershipId) ?? [];
    list.push(value);
    members.set(value.membershipId, list);
  }
  return byColumn;
}

/**
 * 一个文本值里的两行。
 *
 * 模型返回的字符串可以带换行(JSON 里的 `\n`),也容忍全角竖线 —— 两行来自
 * 同一次调用,所以牌面与解读、方向与分布不会互相错位。空行丢掉;仍只保留
 * 前两行,因为单元格行高只放得下两行。
 * @param text - 一个文本指标的值。
 * @returns 1–2 行文本。
 */
function textLinesOf(text: string): readonly string[] {
  const parts = text.split(/\r?\n|｜/).map((part) => part.trim()).filter((part) => part !== '');
  return parts.length > 1 ? parts.slice(0, 2) : [text];
}

/**
 * 值 → 每个合成列的单元格行。
 * @param columns - 当前分组的定义。
 * @param snapshot - 值快照。
 * @param presentation - 涨跌上色开关。
 * @param locale - 数字区域。
 * @returns 合成列 id → membership id → 行。
 */
export function aiCellLines(
  columns: readonly WatchlistAiColumn[],
  snapshot: AiGroupSnapshot | undefined,
  presentation: Pick<GridPresentation, 'colorBySign'>,
  locale: string | undefined,
): Map<string, Map<string, readonly AiCellLine[]>> {
  const byColumn = valuesOf(snapshot);
  const out = new Map<string, Map<string, readonly AiCellLine[]>>();
  for (const column of columns) {
    const members = byColumn.get(column.id) ?? new Map<string, AiValueCell[]>();
    const lines = new Map<string, readonly AiCellLine[]>();
    for (const [membershipId, cells] of members) {
      const byMetric = new Map(cells.map((cell) => [cell.metricIndex, cell]));
      // 行高只放两行:带换行的文本指标可以占满两行,同一列后面的指标就没位置了。
      const cellLines: AiCellLine[] = [];
      for (const [index, metric] of column.metrics.entries()) {
        if (cellLines.length >= 2) break;
        const cell = byMetric.get(index);
        const number = metric.kind === 'number' ? cell?.num : undefined;
        const text = aiCellText(cell, metric, locale);
        if (metric.kind === 'text') {
          for (const part of textLinesOf(text)) {
            if (cellLines.length >= 2) break;
            cellLines.push({ text: part, tone: 'none' });
          }
          continue;
        }
        cellLines.push({
          text,
          tone: presentation.colorBySign ? toneOf(number, metric.direction) : 'none',
        });
      }
      lines.set(membershipId, cellLines);
    }
    out.set(aiContributionId(column.id), lines);
  }
  return out;
}

/**
 * 值/运行状态 → 每个合成列的状态。
 * @param columns - 定义。
 * @param snapshot - 快照。
 * @param refreshing - 正在刷新的列定义 id。
 * @returns 合成列 id → 状态。
 */
export function aiColumnStates(
  columns: readonly WatchlistAiColumn[],
  snapshot: AiGroupSnapshot | undefined,
  refreshing: ReadonlySet<string>,
): Map<string, AiColumnState> {
  const out = new Map<string, AiColumnState>();
  for (const column of columns) {
    const contributionId = aiContributionId(column.id);
    if (refreshing.has(column.id)) {
      out.set(contributionId, {
        columnId: column.id,
        status: 'refreshing',
        stale: snapshot?.stale.includes(column.id) === true,
        failed: 0,
      });
      continue;
    }
    const runs = (snapshot?.runs ?? []).filter((run) => run.columnId === column.id);
    const values = (snapshot?.values ?? []).filter((value) => value.columnId === column.id);
    const failed = values.filter((value) => value.status === 'error').length;
    const status = runs.length === 0
      ? 'idle'
      : runs.some((run) => run.status === 'error')
        ? 'error'
        : runs.some((run) => run.status === 'partial') || failed > 0
          ? 'partial'
          : 'ok';
    const computedAt = Math.max(0, ...values.map((value) => value.computedAt), ...runs.map((run) => run.finishedAt));
    const usage = runs.reduce(
      (sum, run) => ({
        inputTokens: sum.inputTokens + (run.usage?.inputTokens ?? 0),
        outputTokens: sum.outputTokens + (run.usage?.outputTokens ?? 0),
      }),
      { inputTokens: 0, outputTokens: 0 },
    );
    const error = runs.find((run) => run.error !== undefined)?.error;
    const degraded = runs.find((run) => run.degraded !== undefined)?.degraded;
    out.set(contributionId, {
      columnId: column.id,
      status,
      stale: snapshot?.stale.includes(column.id) === true,
      failed,
      ...(computedAt === 0 ? {} : { computedAt }),
      calls: runs.reduce((sum, run) => sum + run.calls, 0),
      ...(usage.inputTokens === 0 && usage.outputTokens === 0 ? {} : { usage }),
      ...(error === undefined ? {} : { error }),
      ...(degraded === undefined ? {} : { degraded }),
    });
  }
  return out;
}

/** 给 view 追加一列(已有条目时原样返回)。 */
export function withAiColumnView(view: WatchlistView | undefined, columnId: string): WatchlistView {
  const id = aiContributionId(columnId);
  if (view !== undefined && view.columns.some((entry) => entry.id === id)) return view;
  const order = view === undefined || view.columns.length === 0
    ? 5_000
    : Math.max(...view.columns.map((entry) => entry.order)) + 1;
  return {
    sort: view?.sort ?? { key: 'order', dir: 'asc' },
    columns: [...(view?.columns ?? []), { id, order, width: 120, visible: true }],
  };
}

/** 从 view 删一列(排序正指着它时退回默认顺序,别留一个指向不存在列的键)。 */
export function withoutAiColumnView(view: WatchlistView | undefined, columnId: string): WatchlistView | undefined {
  if (view === undefined) return undefined;
  const id = aiContributionId(columnId);
  if (!view.columns.some((entry) => entry.id === id)) return undefined;
  return {
    sort: view.sort.key === id ? { key: 'order', dir: 'asc' } : view.sort,
    columns: view.columns.filter((entry) => entry.id !== id),
  };
}

/** 一列的状态文案(设置行用;可断言)。 */
export function aiStateText(
  state: AiColumnState | undefined,
  t: Translate,
  time: (at: number) => string,
): string {
  if (state === undefined) return t('aiColumn.state.idle');
  if (state.status === 'refreshing') return t('aiColumn.state.refreshing');
  if (state.status === 'idle') return t('aiColumn.state.idle');
  const at = state.computedAt === undefined ? '' : time(state.computedAt);
  const calls = state.calls ?? 0;
  const tokens = (state.usage?.inputTokens ?? 0) + (state.usage?.outputTokens ?? 0);
  if (state.status === 'error') return t('aiColumn.state.error', { time: at });
  if (state.status === 'partial') {
    return t('aiColumn.state.partial', { time: at, calls, tokens, failed: state.failed });
  }
  return t('aiColumn.state.ok', { time: at, calls, tokens });
}
