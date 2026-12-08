/**
 * 画布文档模型:校验、加删卡、连线、尺寸下限、slug。
 */

import { describe, expect, it } from 'vitest';
import {
  addCard,
  CANVAS_DOC_VERSION,
  CanvasShapeError,
  connectCards,
  disconnectCards,
  emptyCanvasDocument,
  isCanvasSlug,
  moveCard,
  normalizeDocument,
  patchCard,
  removeCard,
  setSubscription,
  slugifyCanvas,
  uniqueCanvasSlug,
  type CanvasDocument,
} from '../../src/shared/canvas.ts';

function blank(): CanvasDocument {
  return emptyCanvasDocument({ name: '逻辑图', now: 1000 });
}

describe('normalizeDocument', () => {
  it('缺省块补默认值,未知字段丢掉', () => {
    const { document } = normalizeDocument({
      version: CANVAS_DOC_VERSION,
      name: '  一张图  ',
      cards: [{ id: 'c-1', type: 'note', x: 10, y: 20, config: { text: 'hi' } }],
      unknown: true,
    }, { now: 5000 });
    expect(document.name).toBe('一张图');
    expect(document.snap).toEqual({ enabled: true, size: 16 });
    expect(document.view).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(document.createdAt).toBe(5000);
    expect(document.cards[0]?.enabled).toBe(true);
    expect(document.cards[0]?.z).toBe(1);
    expect(document.cards[0]?.w).toBeGreaterThanOrEqual(160);
  });

  it('版本不认 / 卡片 id 重复 / 线指向不存在的卡都是坏文档', () => {
    expect(() => normalizeDocument({ version: 99, name: 'x' })).toThrow(CanvasShapeError);
    expect(() => normalizeDocument({
      version: 1,
      name: 'x',
      cards: [{ id: 'c-1', type: 'note' }, { id: 'c-1', type: 'note' }],
    })).toThrow(/重复/);
    expect(() => normalizeDocument({
      version: 1,
      name: 'x',
      cards: [{ id: 'c-1', type: 'note' }],
      edges: [{ id: 'e-1', from: 'c-1', to: 'c-2' }],
    })).toThrow(/不存在的卡片/);
  });

  it('自环与重复连线:前者抛,后者丢弃并记修补', () => {
    expect(() => normalizeDocument({
      version: 1,
      name: 'x',
      cards: [{ id: 'c-1', type: 'note' }],
      edges: [{ id: 'e-1', from: 'c-1', to: 'c-1' }],
    })).toThrow(/自己/);

    const { document, repaired } = normalizeDocument({
      version: 1,
      name: 'x',
      cards: [{ id: 'c-1', type: 'note' }, { id: 'c-2', type: 'note' }],
      edges: [
        { id: 'e-1', from: 'c-1', to: 'c-2' },
        { id: 'e-2', from: 'c-1', to: 'c-2' },
      ],
    });
    expect(document.edges).toHaveLength(1);
    expect(repaired.join(' ')).toMatch(/重复/);
  });

  it('小于类型最小尺寸时放大到下限', () => {
    const { document, repaired } = normalizeDocument({
      version: 1,
      name: 'x',
      cards: [{ id: 'c-1', type: 'kline', w: 100, h: 90 }],
    });
    const card = document.cards[0]!;
    expect(card.w).toBeGreaterThanOrEqual(280);
    expect(card.h).toBeGreaterThanOrEqual(200);
    expect(repaired.length).toBeGreaterThan(0);
  });
});

describe('卡片与连线编辑', () => {
  it('加卡自动给 c-N 与层叠', () => {
    const doc = blank();
    const first = addCard(doc, { type: 'note', x: 0, y: 0 });
    expect(first.card.id).toBe('c-1');
    expect(first.card.z).toBe(1);
    const second = addCard(first.document, { type: 'note', x: 10, y: 10 });
    expect(second.card.id).toBe('c-2');
    expect(second.card.z).toBe(2);
  });

  it('未知类型用通用下限,不是错误', () => {
    const { card } = addCard(blank(), { type: 'my-plugin:widget' });
    expect(card.type).toBe('my-plugin:widget');
    expect(card.w).toBeGreaterThanOrEqual(160);
  });

  it('删卡连带删线', () => {
    const one = addCard(blank(), { type: 'note' }).document;
    const two = addCard(one, { type: 'note' }).document;
    const connected = connectCards(two, { from: 'c-1', to: 'c-2' });
    expect(connected.document.edges).toHaveLength(1);
    const removed = removeCard(connected.document, 'c-1');
    expect(removed.document.cards).toHaveLength(1);
    expect(removed.document.edges).toHaveLength(0);
    expect(removed.removedEdges).toEqual([connected.edge.id]);
  });

  it('连线拒绝自环与同向重复', () => {
    const one = addCard(blank(), { type: 'note' }).document;
    const two = addCard(one, { type: 'note' }).document;
    expect(() => connectCards(two, { from: 'c-1', to: 'c-1' })).toThrow(/自己/);
    const connected = connectCards(two, { from: 'c-1', to: 'c-2' });
    expect(() => connectCards(connected.document, { from: 'c-1', to: 'c-2' })).toThrow(/已经/);
    expect(disconnectCards(connected.document, connected.edge.id).edges).toHaveLength(0);
  });

  it('move / resize 夹在允许范围里', () => {
    const one = addCard(blank(), { type: 'quote', w: 300, h: 200 }).document;
    const moved = moveCard(one, 'c-1', 40.6, -12.2);
    expect(moved.cards[0]?.x).toBe(40.6);
    const resized = patchCard(moved, 'c-1', { w: 80, h: 60 });
    expect(resized.cards[0]?.w).toBeGreaterThanOrEqual(240);
    expect(resized.cards[0]?.h).toBeGreaterThanOrEqual(140);
  });

  it('订阅可设可清', () => {
    const one = addCard(blank(), { type: 'quote' }).document;
    const withSub = setSubscription(one, 'c-1', { id: 'sina:global', scene: 'market:global', params: { limit: 3 } });
    expect(withSub.cards[0]?.subscription?.scene).toBe('market:global');
    const cleared = setSubscription(withSub, 'c-1', null);
    expect(cleared.cards[0]?.subscription).toBeUndefined();
  });
});

describe('slug', () => {
  it('中文名归一成空,靠唯一化兜底', () => {
    expect(slugifyCanvas('我的图')).toBe('');
    expect(uniqueCanvasSlug('', ['canvas'])).toBe('canvas-2');
  });

  it('只认单段小写 slug,保留名不可用', () => {
    expect(isCanvasSlug('my-map')).toBe(true);
    expect(isCanvasSlug('my/map')).toBe(false);
    expect(isCanvasSlug('index')).toBe(false);
    expect(isCanvasSlug('canvas-2')).toBe(true);
  });
});
