/**
 * 批量操作:解析、顺序应用、变化摘要、原子性与默认落点。
 */

import { describe, expect, it } from 'vitest';
import { applyCanvasOps, canvasOpsOf, CANVAS_MAX_OPS } from '../../src/shared/ops.ts';
import { addCard, emptyCanvasDocument, type CanvasDocument } from '../../src/shared/canvas.ts';

function blank(): CanvasDocument {
  return emptyCanvasDocument({ name: 'Batch', now: 1 });
}

describe('canvasOpsOf', () => {
  it('不是数组 / 未知 type / 超上限都是 bad-args', () => {
    expect(() => canvasOpsOf({})).toThrow(/数组/);
    expect(() => canvasOpsOf([{ type: 'nope' }])).toThrow(/不认识/);
    const tooMany = Array.from({ length: CANVAS_MAX_OPS + 1 }, () => ({ type: 'remove_card', card: 'c-1' }));
    expect(() => canvasOpsOf(tooMany)).toThrow(/最多/);
  });

  it('add_card 的 cardType 必填;update_card 至少要改一个字段', () => {
    expect(() => canvasOpsOf([{ type: 'add_card', x: 0 }])).toThrow(/卡片类型/);
    expect(() => canvasOpsOf([{ type: 'update_card', card: 'c-1' }])).toThrow(/至少要改/);
  });

  it('side / subscription 的形状被收窄', () => {
    expect(() => canvasOpsOf([{ type: 'connect', from: 'c-1', to: 'c-2', fromSide: 'up' }])).toThrow(/left/);
    expect(() => canvasOpsOf([{ type: 'set_subscription', card: 'c-1', subscription: { id: '' } }])).toThrow();
  });
});

describe('applyCanvasOps', () => {
  it('一批 op 顺序生效,摘要只报变化', () => {
    const ops = canvasOpsOf([
      { type: 'add_card', cardType: 'note', id: 'c-1', x: 0, y: 0 },
      { type: 'add_card', cardType: 'quote', id: 'c-2', x: 300, y: 0 },
      { type: 'connect', from: 'c-1', to: 'c-2', label: 'then' },
      { type: 'move_card', card: 'c-1', x: 10, y: 20 },
      { type: 'resize_card', card: 'c-2', w: 320, h: 210 },
      { type: 'update_card', card: 'c-2', title: '行情' },
      { type: 'set_subscription', card: 'c-2', subscription: { id: 'sina:global' } },
    ]);
    const { document, summary } = applyCanvasOps(blank(), ops);
    expect(document.cards).toHaveLength(2);
    expect(document.edges).toHaveLength(1);
    expect(summary.createdCardIds).toEqual(['c-1', 'c-2']);
    expect(summary.changedCardIds).toEqual([]);
    expect(summary.addedEdgeIds).toHaveLength(1);
    expect(document.cards[1]?.title).toBe('行情');
    expect(document.cards[1]?.subscription?.id).toBe('sina:global');
  });

  it('同一批里后面的 op 能引用前面新建的 id', () => {
    const { document } = applyCanvasOps(blank(), canvasOpsOf([
      { type: 'add_card', cardType: 'note', id: 'new-1' },
      { type: 'add_card', cardType: 'note', id: 'new-2' },
      { type: 'connect', from: 'new-1', to: 'new-2' },
    ]));
    expect(document.edges[0]).toMatchObject({ from: 'new-1', to: 'new-2' });
  });

  it('断开与删卡会出现在 removed 摘要里', () => {
    const withCards = addCard(addCard(blank(), { type: 'note' }).document, { type: 'note' }).document;
    const connected = applyCanvasOps(withCards, canvasOpsOf([
      { type: 'connect', from: 'c-1', to: 'c-2' },
    ])).document;
    const edgeId = connected.edges[0]!.id;
    const disconnected = applyCanvasOps(connected, canvasOpsOf([{ type: 'disconnect', edge: edgeId }]));
    expect(disconnected.summary.removedEdgeIds).toEqual([edgeId]);
    const removed = applyCanvasOps(withCards, canvasOpsOf([{ type: 'remove_card', card: 'c-1' }]));
    expect(removed.summary.removedCardIds).toEqual(['c-1']);
  });

  it('任何一条失败都不产生半成品;原文档不被修改', () => {
    const before = addCard(blank(), { type: 'note' }).document;
    const snapshot = JSON.stringify(before);
    expect(() => applyCanvasOps(before, canvasOpsOf([
      { type: 'add_card', cardType: 'note' },
      { type: 'connect', from: 'c-1', to: 'missing' },
    ]))).toThrow(/没有这张卡/);
    expect(JSON.stringify(before)).toBe(snapshot);
  });

  it('省略 x/y 的新卡接在现有内容右侧,不压住旧卡', () => {
    const first = addCard(blank(), { type: 'note', w: 200, h: 120, x: 0, y: 0 }).document;
    const { document } = applyCanvasOps(first, canvasOpsOf([
      { type: 'add_card', cardType: 'note', w: 200, h: 120 },
    ]));
    expect(document.cards[1]!.x).toBeGreaterThanOrEqual(280);
  });
});
