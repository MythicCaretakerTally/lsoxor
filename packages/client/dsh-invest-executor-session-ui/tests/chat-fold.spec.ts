// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { ChatRow } from '../src/ChatView.tsx';
import { buildTurnFolds, foldCategoryOfKind, isGroupOpen, reduceFoldState, shouldDeferAutoFold, stableGroupKeys } from '../src/chat-fold.ts';

const row = (id: string, kind: ChatRow['kind'] = 'system', turnKey?: string, priority: ChatRow['priority'] = 'low'): ChatRow => ({
  id, kind, priority, time: 1, title: id, ...(turnKey === undefined ? {} : { turnKey }),
});
const turn = (id: string, turnKey: string): ChatRow => ({ id, kind: 'turn', priority: 'high', time: 9, title: `turn ${turnKey}`, turnKey, turnClosed: true });

describe('chat fold model', () => {
  it('keeps one stable group key when an older page extends its front', () => {
    const before = buildTurnFolds([row('b', 'system', '1'), row('c', 'system', '1'), turn('t1', '1')], 'balanced');
    const after = buildTurnFolds([row('a', 'system', '1'), row('b', 'system', '1'), row('c', 'system', '1'), turn('t1', '1')], 'balanced');
    const keys = stableGroupKeys(before, after);
    expect([...keys.values()]).toEqual([before[0]!.groups[0]!.key]);
  });

  it('collects process rows that follow the turn control', () => {
    const folds = buildTurnFolds([
      turn('t1', '1'), row('a', 'system', '1'), row('b', 'system', '1'),
    ], 'balanced');
    expect(folds).toHaveLength(1);
    expect(folds[0]!.groups.flatMap((group) => group.rows).map((entry) => entry.id)).toEqual(['a', 'b']);
  });

  it('folds a closed turn and keeps an approval outside it', () => {
    const folds = buildTurnFolds([
      row('a', 'system', '1'), row('approval', 'approval', '1', 'high'), row('b', 'system', '1'), turn('t1', '1'),
    ], 'balanced');
    expect(folds).toHaveLength(1);
    expect(folds[0]!.closed).toBe(true);
    expect(folds[0]!.groups).toHaveLength(2);
    expect(folds[0]!.groups.flatMap((group) => group.rows).map((entry) => entry.id)).not.toContain('approval');
  });

  it('keeps failed and interrupted turns open', () => {
    const failed = { ...turn('t1', '1'), turnReason: 'error' };
    const folds = buildTurnFolds([row('a', 'system', '1'), failed], 'balanced');
    expect(folds).toHaveLength(0);
  });

  it('defers automatic closing while keyboard focus is inside the fold', () => {
    const root = document.createElement('div');
    const member = document.createElement('button');
    root.append(member);
    expect(shouldDeferAutoFold(member, root)).toBe(true);
    expect(shouldDeferAutoFold(document.body, root)).toBe(false);
  });

  it('opens a running turn group by default and closes it once the turn closed', () => {
    const empty = { turns: {}, groups: {} };
    expect(isGroupOpen(empty, 'g', false)).toBe(true);
    expect(isGroupOpen(empty, 'g', true)).toBe(false);
    expect(isGroupOpen({ turns: {}, groups: { g: true } }, 'g', true)).toBe(true);
    expect(isGroupOpen({ turns: {}, groups: { g: false } }, 'g', false)).toBe(false);
    // 默认展开的组，第一次点击必须真的收起（不能先写一个 true 再等第二次）。
    const closed = reduceFoldState(empty, { type: 'set-group', key: 'g', open: false });
    expect(isGroupOpen(closed, 'g', false)).toBe(false);
  });

  it('maps node kinds to non-duplicated UI categories', () => {
    expect(foldCategoryOfKind('action')).toBe('agent');
    expect(foldCategoryOfKind('order')).toBe('order');
    expect(foldCategoryOfKind('fill')).toBe('fill');
    expect(foldCategoryOfKind('account')).toBe('account');
    expect(foldCategoryOfKind('error')).toBe('error');
    expect(foldCategoryOfKind('reconcile')).toBe('system');
  });

  it('resets inner groups when a turn is reset', () => {
    let state = reduceFoldState({ turns: {}, groups: {} }, { type: 'toggle-turn', key: 't1' });
    state = reduceFoldState(state, { type: 'set-group', key: 'g1', open: true });
    expect(state.groups['g1']).toBe(true);
    state = reduceFoldState(state, { type: 'reset-turn', key: 't1', groups: ['g1'] });
    expect(state.groups['g1']).toBeUndefined();
  });
});
