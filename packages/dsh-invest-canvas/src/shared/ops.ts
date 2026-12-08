// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 画布批量操作:一次读取、一次 CAS 保存、要么全成要么全不成。
 *
 * 这张表的形状来自 infinite-canvas v1.0.0 的 `canvas_apply_ops`:agent 用一条事务改多张卡,
 * 减少来回读写,也避免「加了卡但没连上线」这种半成品状态。
 *
 * 每个 op 只调用 `./canvas.ts` 的纯编辑函数;校验与失败语义完全复用那一份,
 * 这里不重写一遍规则。
 *
 * @module dsh-invest-canvas/shared/ops
 */

import {
  addCard,
  CanvasShapeError,
  cardIdOf,
  cardTypeIdOf,
  connectCards,
  disconnectCards,
  edgeIdOf,
  isPlainObject,
  moveCard,
  normalizeSubscription,
  patchCard,
  removeCard,
  resizeCard,
  setSubscription,
  type AddCardInput,
  type CanvasCard,
  type CanvasDocument,
  type CanvasEdge,
  type CanvasSide,
  type CanvasSubscription,
} from './canvas.ts';

/** 一次批量操作的上限。超过它只可能是脚本失控。 */
export const CANVAS_MAX_OPS = 200;

/** 一条文档操作。 */
export type CanvasOp =
  | {
    readonly type: 'add_card';
    readonly cardType: string;
    readonly id?: string;
    readonly title?: string;
    readonly x?: number;
    readonly y?: number;
    readonly w?: number;
    readonly h?: number;
    readonly z?: number;
    readonly enabled?: boolean;
    readonly subscription?: CanvasSubscription;
    readonly config?: Readonly<Record<string, unknown>>;
  }
  | { readonly type: 'remove_card'; readonly card: string }
  | { readonly type: 'move_card'; readonly card: string; readonly x: number; readonly y: number }
  | { readonly type: 'resize_card'; readonly card: string; readonly w: number; readonly h: number }
  | {
    readonly type: 'update_card';
    readonly card: string;
    readonly title?: string | null;
    readonly enabled?: boolean;
    readonly z?: number;
    readonly config?: Readonly<Record<string, unknown>>;
  }
  | {
    readonly type: 'connect';
    readonly from: string;
    readonly to: string;
    readonly fromSide?: CanvasSide;
    readonly toSide?: CanvasSide;
    readonly label?: string;
  }
  | { readonly type: 'disconnect'; readonly edge: string }
  | { readonly type: 'set_subscription'; readonly card: string; readonly subscription: CanvasSubscription | null };

/** 一次批量编辑实际改了什么。 */
export interface CanvasOpsSummary {
  readonly createdCardIds: readonly string[];
  readonly removedCardIds: readonly string[];
  readonly changedCardIds: readonly string[];
  readonly addedEdgeIds: readonly string[];
  readonly removedEdgeIds: readonly string[];
}

function finiteOf(value: unknown, key: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new CanvasShapeError('bad-args', `ops 参数 ${key} 必须是有限数字`);
  }
  return value;
}

function optionalNumber(value: unknown, key: string): number | undefined {
  if (value === undefined || value === null) return undefined;
  return finiteOf(value, key);
}

function optionalInteger(value: unknown, key: string): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
    throw new CanvasShapeError('bad-args', `ops 参数 ${key} 必须是正整数`);
  }
  return value;
}

function optionalText(value: unknown, key: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new CanvasShapeError('bad-args', `ops 参数 ${key} 必须是字符串`);
  return value;
}

function optionalBoolean(value: unknown, key: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'boolean') throw new CanvasShapeError('bad-args', `ops 参数 ${key} 必须是布尔`);
  return value;
}

function optionalObject(value: unknown, key: string): Record<string, unknown> | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isPlainObject(value)) throw new CanvasShapeError('bad-args', `ops 参数 ${key} 必须是对象`);
  return value;
}

function sideOf(value: unknown, key: string): CanvasSide | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (value === 'left' || value === 'right' || value === 'top' || value === 'bottom') return value;
  throw new CanvasShapeError('bad-args', `ops 参数 ${key} 只允许 left / right / top / bottom`);
}

function objectOf(value: unknown, index: number): Record<string, unknown> {
  if (!isPlainObject(value)) throw new CanvasShapeError('bad-args', `ops[${index}] 必须是对象`);
  return value;
}

/** 把外部传入的任意值收窄成一串 op;不合法直接抛,不静默跳过。 */
export function canvasOpsOf(value: unknown): readonly CanvasOp[] {
  if (!Array.isArray(value)) throw new CanvasShapeError('bad-args', 'ops 必须是数组');
  if (value.length > CANVAS_MAX_OPS) {
    throw new CanvasShapeError('too-large', `ops 一次最多 ${CANVAS_MAX_OPS} 条`);
  }
  return value.map((raw, index) => opOf(objectOf(raw, index), index));
}

function opOf(value: Record<string, unknown>, index: number): CanvasOp {
  const type = value['type'];
  const at = `ops[${index}]`;
  switch (type) {
    case 'add_card': {
      const cardType = cardTypeIdOf(value['cardType']);
      const id = value['id'] === undefined ? undefined : cardIdOf(value['id']);
      return {
        type: 'add_card',
        cardType,
        ...(id === undefined ? {} : { id }),
        ...(optionalText(value['title'], `${at}.title`) === undefined ? {} : { title: optionalText(value['title'], `${at}.title`) }),
        ...(optionalNumber(value['x'], `${at}.x`) === undefined ? {} : { x: optionalNumber(value['x'], `${at}.x`) }),
        ...(optionalNumber(value['y'], `${at}.y`) === undefined ? {} : { y: optionalNumber(value['y'], `${at}.y`) }),
        ...(optionalNumber(value['w'], `${at}.w`) === undefined ? {} : { w: optionalNumber(value['w'], `${at}.w`) }),
        ...(optionalNumber(value['h'], `${at}.h`) === undefined ? {} : { h: optionalNumber(value['h'], `${at}.h`) }),
        ...(optionalInteger(value['z'], `${at}.z`) === undefined ? {} : { z: optionalInteger(value['z'], `${at}.z`) }),
        ...(optionalBoolean(value['enabled'], `${at}.enabled`) === undefined ? {} : { enabled: optionalBoolean(value['enabled'], `${at}.enabled`) }),
        ...(value['subscription'] === undefined || value['subscription'] === null
          ? {}
          : { subscription: normalizeSubscription(value['subscription'], `${at}.subscription`) }),
        ...(optionalObject(value['config'], `${at}.config`) === undefined
          ? {}
          : { config: optionalObject(value['config'], `${at}.config`) }),
      };
    }
    case 'remove_card':
      return { type: 'remove_card', card: cardIdOf(value['card']) };
    case 'move_card':
      return {
        type: 'move_card',
        card: cardIdOf(value['card']),
        x: finiteOf(value['x'], `${at}.x`),
        y: finiteOf(value['y'], `${at}.y`),
      };
    case 'resize_card':
      return {
        type: 'resize_card',
        card: cardIdOf(value['card']),
        w: finiteOf(value['w'], `${at}.w`),
        h: finiteOf(value['h'], `${at}.h`),
      };
    case 'update_card': {
      const title = value['title'] === null
        ? null
        : optionalText(value['title'], `${at}.title`);
      const enabled = optionalBoolean(value['enabled'], `${at}.enabled`);
      const z = optionalInteger(value['z'], `${at}.z`);
      const config = optionalObject(value['config'], `${at}.config`);
      if (title === undefined && enabled === undefined && z === undefined && config === undefined) {
        throw new CanvasShapeError('bad-args', `${at} 至少要改一个字段(title / enabled / z / config)`);
      }
      return {
        type: 'update_card',
        card: cardIdOf(value['card']),
        ...(title === undefined ? {} : { title }),
        ...(enabled === undefined ? {} : { enabled }),
        ...(z === undefined ? {} : { z }),
        ...(config === undefined ? {} : { config }),
      };
    }
    case 'connect': {
      const fromSide = sideOf(value['fromSide'], `${at}.fromSide`);
      const toSide = sideOf(value['toSide'], `${at}.toSide`);
      return {
        type: 'connect',
        from: cardIdOf(value['from']),
        to: cardIdOf(value['to']),
        ...(fromSide === undefined ? {} : { fromSide }),
        ...(toSide === undefined ? {} : { toSide }),
        ...(optionalText(value['label'], `${at}.label`) === undefined
          ? {}
          : { label: optionalText(value['label'], `${at}.label`) }),
      };
    }
    case 'disconnect':
      return { type: 'disconnect', edge: edgeIdOf(value['edge']) };
    case 'set_subscription': {
      if (!('subscription' in value)) {
        throw new CanvasShapeError('bad-args', `${at}.subscription 必须给出(null 表示取消)`);
      }
      return {
        type: 'set_subscription',
        card: cardIdOf(value['card']),
        subscription: value['subscription'] === null
          ? null
          : normalizeSubscription(value['subscription'], `${at}.subscription`) ?? null,
      };
    }
    default:
      throw new CanvasShapeError('bad-args', `${at}.type 不认识:${String(type)}`);
  }
}

function addInputOf(op: Extract<CanvasOp, { type: 'add_card' }>): AddCardInput {
  return {
    type: op.cardType,
    ...(op.id === undefined ? {} : { id: op.id }),
    ...(op.title === undefined ? {} : { title: op.title }),
    ...(op.x === undefined ? {} : { x: op.x }),
    ...(op.y === undefined ? {} : { y: op.y }),
    ...(op.w === undefined ? {} : { w: op.w }),
    ...(op.h === undefined ? {} : { h: op.h }),
    ...(op.z === undefined ? {} : { z: op.z }),
    ...(op.enabled === undefined ? {} : { enabled: op.enabled }),
    ...(op.subscription === undefined ? {} : { subscription: op.subscription }),
    ...(op.config === undefined ? {} : { config: op.config }),
  };
}

function summarize(before: CanvasDocument, after: CanvasDocument): CanvasOpsSummary {
  const beforeCards = new Map(before.cards.map((card) => [card.id, card]));
  const afterCards = new Map(after.cards.map((card) => [card.id, card]));
  const beforeEdges = new Map(before.edges.map((edge) => [edge.id, edge]));
  const afterEdges = new Map(after.edges.map((edge) => [edge.id, edge]));
  const changes = <T extends { readonly id: string }>(old: Map<string, T>, next: Map<string, T>) => ({
    created: [...next.keys()].filter((id) => !old.has(id)),
    removed: [...old.keys()].filter((id) => !next.has(id)),
    changed: [...next.values()].filter((item) => old.has(item.id) && old.get(item.id) !== item).map((item) => item.id),
  });
  const cards = changes<CanvasCard>(beforeCards, afterCards);
  const edges = changes<CanvasEdge>(beforeEdges, afterEdges);
  return {
    createdCardIds: cards.created,
    removedCardIds: cards.removed,
    changedCardIds: cards.changed,
    addedEdgeIds: edges.created,
    removedEdgeIds: edges.removed,
  };
}

/**
 * 顺序应用一批 op。任何一条失败都抛出,调用方拿不到半成品文档。
 * @param document - 起始文档(不被修改)。
 * @param ops - 已收窄的操作。
 * @returns 新文档与本次变化摘要。
 */
export function applyCanvasOps(
  document: CanvasDocument,
  ops: readonly CanvasOp[],
): { readonly document: CanvasDocument; readonly summary: CanvasOpsSummary } {
  let next = document;
  for (const op of ops) {
    switch (op.type) {
      case 'add_card':
        next = addCard(next, addInputOf(op)).document;
        break;
      case 'remove_card':
        next = removeCard(next, op.card).document;
        break;
      case 'move_card':
        next = moveCard(next, op.card, op.x, op.y);
        break;
      case 'resize_card':
        next = resizeCard(next, op.card, op.w, op.h);
        break;
      case 'update_card':
        next = patchCard(next, op.card, {
          ...(op.title === undefined ? {} : { title: op.title }),
          ...(op.enabled === undefined ? {} : { enabled: op.enabled }),
          ...(op.z === undefined ? {} : { z: op.z }),
          ...(op.config === undefined ? {} : { config: op.config }),
        });
        break;
      case 'connect':
        next = connectCards(next, {
          from: op.from,
          to: op.to,
          ...(op.fromSide === undefined ? {} : { fromSide: op.fromSide }),
          ...(op.toSide === undefined ? {} : { toSide: op.toSide }),
          ...(op.label === undefined ? {} : { label: op.label }),
        }).document;
        break;
      case 'disconnect':
        next = disconnectCards(next, op.edge);
        break;
      case 'set_subscription':
        next = setSubscription(next, op.card, op.subscription);
        break;
    }
  }
  return { document: next, summary: summarize(document, next) };
}
