// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * AI 列在客户端的投影:合成列、两行单元格、列状态与 view 条目。
 */

import { describe, expect, it } from 'vitest';
import type { WatchlistAiColumn } from 'dsh-invest/client/service';
import {
  aiCellLines,
  aiColumnStates,
  aiContributions,
  aiHeaders,
  aiSortValueOf,
  isAiSortKey,
  withAiColumnView,
  withoutAiColumnView,
} from '../../src/client/ai-columns.ts';
import { AI_TEXT_MAX, aiDefinitionHash, normalizeAiSnapshot, type AiGroupSnapshot } from '../../src/shared/ai.ts';

const NUMERIC = {
  id: 'met-1',
  label: '评分',
  prompt: '打分',
  mode: 'each' as const,
  kind: 'number' as const,
  decimals: 0 as const,
  suffix: '分',
  direction: 'higher-is-up' as const,
  provider: 'p',
  model: 'm',
};

const TEXT = {
  id: 'met-2',
  label: '风险',
  prompt: '给风险',
  mode: 'group' as const,
  kind: 'text' as const,
  provider: 'p',
  model: 'm',
};

const COLUMN: WatchlistAiColumn = { id: 'col-1', name: '多空', metrics: [NUMERIC, TEXT] };

function snapshotOf(overrides: Partial<AiGroupSnapshot> = {}): AiGroupSnapshot {
  return {
    groupId: 'g',
    savedAt: 100,
    stale: [],
    values: [
      { columnId: 'col-1', metricIndex: 0, membershipId: 'i-1', num: 72, status: 'ok', computedAt: 100, definitionHash: aiDefinitionHash(NUMERIC) },
      { columnId: 'col-1', metricIndex: 1, membershipId: 'i-1', text: '低', status: 'ok', computedAt: 100, definitionHash: aiDefinitionHash(TEXT) },
      { columnId: 'col-1', metricIndex: 0, membershipId: 'i-2', num: -5, status: 'ok', computedAt: 90, definitionHash: aiDefinitionHash(NUMERIC) },
      { columnId: 'col-1', metricIndex: 1, membershipId: 'i-2', status: 'error', error: 'missing', computedAt: 0, definitionHash: aiDefinitionHash(TEXT) },
    ],
    runs: [
      {
        columnId: 'col-1',
        metricIndex: 0,
        startedAt: 90,
        finishedAt: 100,
        calls: 2,
        usage: { inputTokens: 10, outputTokens: 4 },
        status: 'ok',
      },
      {
        columnId: 'col-1',
        metricIndex: 1,
        startedAt: 90,
        finishedAt: 100,
        calls: 1,
        usage: { inputTokens: 10, outputTokens: 4 },
        status: 'partial',
        error: 'missing',
      },
    ],
    ...overrides,
  };
}

describe('合成列与表头', () => {
  it('id / 分类 / 宽度 / 对齐;两个指标时表头有两个标签', () => {
    const [contribution] = aiContributions([COLUMN]);
    expect(contribution).toMatchObject({
      id: 'dsh-invest-watchlist:ai.col-1',
      title: '多空',
      width: 120,
      category: 'ai',
      align: 'left',
    });
    const headers = aiHeaders([COLUMN]);
    expect(headers.get('dsh-invest-watchlist:ai.col-1')?.labels).toEqual(['评分', '风险']);
    expect(headers.get('dsh-invest-watchlist:ai.col-1')?.sortMetric).toBe(0);
    const numericOnly = aiContributions([{ ...COLUMN, metrics: [NUMERIC] }])[0];
    expect(numericOnly?.align).toBe('right');
  });

  it('排序按第一个数值指标;纯文本列没有排序入口', () => {
    const textFirst = { ...COLUMN, metrics: [TEXT, NUMERIC] };
    expect(aiHeaders([textFirst]).get('dsh-invest-watchlist:ai.col-1')?.sortMetric).toBe(1);
    const textOnly = { ...COLUMN, metrics: [TEXT] };
    expect(aiHeaders([textOnly]).get('dsh-invest-watchlist:ai.col-1')?.sortMetric).toBeUndefined();
    expect(isAiSortKey([textOnly], 'dsh-invest-watchlist:ai.col-1')).toBe(false);
    expect(isAiSortKey([COLUMN], 'dsh-invest-watchlist:ai.col-1')).toBe(true);
  });

  it('百分比是数值指标(kind: number + 后缀 %),照样有排序', () => {
    const percent = { ...NUMERIC, id: 'met-p', label: '胜率', suffix: '%', decimals: 1 as const };
    const column = { id: 'col-p', name: '概率', metrics: [percent] };
    expect(aiHeaders([column]).get('dsh-invest-watchlist:ai.col-p')?.sortMetric).toBe(0);
    const snapshot = snapshotOf({
      values: [
        { columnId: 'col-p', metricIndex: 0, membershipId: 'i-1', num: 62.5, status: 'ok', computedAt: 1 },
        { columnId: 'col-p', metricIndex: 0, membershipId: 'i-2', num: 12, status: 'ok', computedAt: 1 },
      ],
    });
    const valueOf = aiSortValueOf([column], snapshot, 'dsh-invest-watchlist:ai.col-p');
    expect(valueOf?.('i-1')).toBe(62.5);
    expect(valueOf?.('missing')).toBeUndefined();
  });
});

describe('单元格两行', () => {
  it('按指标顺序出两行;数值带后缀与涨跌色', () => {
    const cells = aiCellLines([COLUMN], snapshotOf(), { colorBySign: true }, 'zh');
    const lines = cells.get('dsh-invest-watchlist:ai.col-1')?.get('i-1');
    expect(lines).toEqual([
      { text: '72分', tone: 'up' },
      { text: '低', tone: 'none' },
    ]);
    const negative = cells.get('dsh-invest-watchlist:ai.col-1')?.get('i-2');
    expect(negative?.[0]).toEqual({ text: '-5分', tone: 'down' });
    expect(negative?.[1]).toEqual({ text: '—', tone: 'none' });
  });

  it('关掉涨跌上色时数值不上色;文本截断到 AI_TEXT_MAX', () => {
    const longText = '这'.repeat(AI_TEXT_MAX + 3);
    const snapshot = snapshotOf({
      values: [
        { columnId: 'col-1', metricIndex: 0, membershipId: 'i-1', num: 72, status: 'ok', computedAt: 1 },
        { columnId: 'col-1', metricIndex: 1, membershipId: 'i-1', text: longText, status: 'ok', computedAt: 1 },
      ],
    });
    const lines = aiCellLines([COLUMN], snapshot, { colorBySign: false }, 'zh')
      .get('dsh-invest-watchlist:ai.col-1')?.get('i-1');
    expect(lines?.[0]?.tone).toBe('none');
    expect([...(lines?.[1]?.text ?? '')]).toHaveLength(AI_TEXT_MAX);
  });

  it('一个文本值里的换行画成两行,且不拆成两个指标', () => {
    const onlyText: WatchlistAiColumn = { ...COLUMN, metrics: [TEXT] };
    const snapshot = snapshotOf({
      values: [
        {
          columnId: 'col-1',
          metricIndex: 0,
          membershipId: 'i-1',
          text: '世界 · 逆位\n这轮还没走完，别急着收网',
          status: 'ok',
          computedAt: 1,
        },
      ],
    });
    const lines = aiCellLines([onlyText], snapshot, { colorBySign: true }, 'zh')
      .get('dsh-invest-watchlist:ai.col-1')?.get('i-1');
    expect(lines).toEqual([
      { text: '世界 · 逆位', tone: 'none' },
      { text: '这轮还没走完，别急着收网', tone: 'none' },
    ]);
  });
});

describe('排序取值', () => {
  it('只取第一个数值指标的值;文本指标不参与', () => {
    const valueOf = aiSortValueOf([COLUMN], snapshotOf(), 'dsh-invest-watchlist:ai.col-1');
    expect(valueOf?.('i-1')).toBe(72);
    expect(valueOf?.('i-2')).toBe(-5);
    expect(valueOf?.('没有值')).toBeUndefined();
    // 键不是 AI 列,或列里没有数值指标:没有取值函数。
    expect(aiSortValueOf([COLUMN], snapshotOf(), 'dsh-invest-watchlist:pct')).toBeUndefined();
    expect(aiSortValueOf([{ ...COLUMN, metrics: [TEXT] }], snapshotOf(), 'dsh-invest-watchlist:ai.col-1'))
      .toBeUndefined();
  });
});

describe('列状态', () => {
  it('refreshing 优先;partial/error/stale 从 runs 与 stale 推导', () => {
    const snapshot = snapshotOf({ stale: ['col-1'] });
    const idle = aiColumnStates([COLUMN], snapshot, new Set());
    expect(idle.get('dsh-invest-watchlist:ai.col-1')).toMatchObject({
      status: 'partial',
      failed: 1,
      stale: true,
      calls: 3,
    });
    const running = aiColumnStates([COLUMN], snapshot, new Set(['col-1']));
    expect(running.get('dsh-invest-watchlist:ai.col-1')).toMatchObject({ status: 'refreshing', failed: 0 });
    const error = aiColumnStates([COLUMN], {
      ...snapshot,
      runs: snapshot.runs.map((run) => ({ ...run, status: 'error' as const })),
    }, new Set());
    expect(error.get('dsh-invest-watchlist:ai.col-1')?.status).toBe('error');
    const none = aiColumnStates([COLUMN], undefined, new Set());
    expect(none.get('dsh-invest-watchlist:ai.col-1')?.status).toBe('idle');
  });
});

describe('view 条目', () => {
  it('追加在已有列之后;删除只删 AI 条目', () => {
    const base = { sort: { key: 'order', dir: 'asc' as const }, columns: [{ id: 'name', order: 0, width: 100, visible: true }] };
    const added = withAiColumnView(base, 'col-1');
    expect(added.columns.at(-1)).toMatchObject({ id: 'dsh-invest-watchlist:ai.col-1', visible: true, width: 120 });
    expect(added.columns.at(-1)?.order).toBe(1);
    expect(withAiColumnView(added, 'col-1')).toBe(added);
    expect(withoutAiColumnView(added, 'col-1')?.columns).toHaveLength(1);
  });

  it('删除正在排序的 AI 列:排序退回默认顺序', () => {
    const sorted = {
      sort: { key: 'dsh-invest-watchlist:ai.col-1', dir: 'desc' as const },
      columns: [{ id: 'dsh-invest-watchlist:ai.col-1', order: 0, width: 120, visible: true }],
    };
    expect(withoutAiColumnView(sorted, 'col-1')?.sort).toEqual({ key: 'order', dir: 'asc' });
  });
});

describe('快照归一化', () => {
  it('坏行丢弃;stale 只收字符串', () => {
    const snapshot = normalizeAiSnapshot({
      groupId: 'g',
      values: [
        { columnId: 'c', metricIndex: 0, membershipId: 'i', num: 1, status: 'ok', computedAt: 1 },
        { columnId: 'c', metricIndex: 1, membershipId: 'i', text: 'x', status: 'ok', computedAt: 1 },
        { columnId: 'c', membershipId: 'x' },
      ],
      runs: [{ columnId: 'c', metricIndex: 0, startedAt: 1, finishedAt: 2, calls: 1, status: 'ok' }],
      stale: ['c', 3],
    }, 'g');
    expect(snapshot?.values).toHaveLength(2);
    expect(snapshot?.stale).toEqual(['c']);
    expect(normalizeAiSnapshot(null, 'g')).toBeUndefined();
  });
});
