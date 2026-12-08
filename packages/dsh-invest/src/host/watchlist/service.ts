/**
 * 自选 host 服务:CRUD、分组约束、订阅与 quote source 注册。
 *
 * 所有写操作走**同一把 revision 锁**(`store.commit`),所以两个窗口/两个 agent
 * 同时编辑时只有一个成功,另一个拿到 `stale-revision`。这里不做「合并重放」:
 * 操作是基于旧文档算出来的,套到新文档上会把别人刚写进去的字段改回旧值。
 *
 * 业务校验(分组存在、membership 唯一、移到已存在的同组票)在 **mutator 里抛错**,
 * store 把它折成 `invalid` 并**不落盘** —— 这样「校验」与「写入」在同一次串行
 * 事务里,不存在「先检查再写」的竞态。
 *
 * @module dsh-invest/host/watchlist/service
 */

import { instrumentRefKey } from '../../shared/invest/identity.ts';
import {
  WATCHLIST_HOST_FEATURES,
  WATCHLIST_LIMITS,
  isWatchlistContributionId,
  type WatchlistAddition,
  type WatchlistCommit,
  type WatchlistDocument,
  type WatchlistHostService,
  type WatchlistItem,
  type WatchlistInstrumentRef,
  type WatchlistOp,
  type WatchlistQuote,
  type WatchlistQuoteResult,
  type WatchlistQuoteSource,
  type WatchlistQuoteTarget,
  type WatchlistReadResult,
  type WatchlistScope,
} from '../../shared/watchlist.ts';
import type { WatchlistStore } from './store.ts';

/** 构造参数。 */
export interface WatchlistServiceOptions {
  /** 按作用域取存储(工作区 / 全局各一个文件)。 */
  storeFor(scope: WatchlistScope): WatchlistStore;
  /** 时钟(测试注入)。 */
  now?: () => number;
  /** membership id 生成器(测试注入)。 */
  newId?: () => string;
  /** 诊断出口。 */
  warn?: (message: string) => void;
  /** 通用报价服务；缺省时 getQuotes 返回 quote-source-missing。 */
  quoteReader?: (
    scope: WatchlistScope,
    targets: readonly WatchlistQuoteTarget[],
    fields?: readonly string[],
  ) => Promise<WatchlistQuoteResult>;
}

/** 服务面(在冻结接口之外多一个 `scopeKey`,给路由做订阅键)。 */
export interface WatchlistService extends WatchlistHostService {
  /** 作用域的稳定键(测试/诊断用)。 */
  scopeKey(scope: WatchlistScope): string;
}

/** 作用域键。 */
export function watchlistScopeKey(scope: WatchlistScope): string {
  return scope.kind === 'global' ? 'global' : `workspace:${scope.workspace}`;
}

/** 默认的 membership id 生成器。 */
function defaultIdGenerator(): () => string {
  let sequence = 0;
  return () => {
    sequence += 1;
    return `m-${Date.now().toString(36)}-${sequence.toString(36)}`;
  };
}

/** 抛一个会被 store 折成 `invalid` 的业务错误。 */
function reject(message: string): never {
  throw new Error(message);
}

/** 可选身份字段:空白按缺席处理(不把 `' '` 写成第二个真相)。 */
function nonEmpty(value: string | undefined): string | undefined {
  const text = value?.trim() ?? '';
  return text === '' ? undefined : text;
}

/** 分组的 order 上界。 */
function nextOrder(doc: WatchlistDocument, groupId: string): number {
  let max = -1;
  for (const item of doc.items) {
    if (item.groupId === groupId && item.order > max) max = item.order;
  }
  return max + 1;
}

/** `(groupId, 标的身份)` 唯一性探测。 */
function pairKey(groupId: string, instrument: WatchlistInstrumentRef): string {
  return `${groupId}\u0000${instrumentRefKey(instrument)}`;
}

/**
 * 在内存文档上应用一组操作(纯函数,失败抛错)。
 * @param doc - 当前文档。
 * @param ops - 要应用的操作。
 * @param now - 当前时间。
 * @param newId - membership id 生成器。
 * @returns 下一份内容(store 再补 revision/updatedAt)。
 */
export function applyWatchlistOps(
  doc: WatchlistDocument,
  ops: readonly WatchlistOp[],
  now: number,
  newId: () => string,
): WatchlistDocument {
  let next = doc;
  for (const op of ops) {
    switch (op.kind) {
      case 'patch': {
        next = { ...next, ...op.patch };
        break;
      }
      case 'add': {
        const groupIds = new Set(next.groups.map((group) => group.id));
        const pairs = new Set(next.items.map((item) => pairKey(item.groupId, item)));
        const ids = new Set(next.items.map((item) => item.id));
        const added: WatchlistItem[] = [];
        for (const addition of op.items) {
          const venue = nonEmpty(addition.venue);
          const ticker = nonEmpty(addition.ticker);
          if (venue === undefined) reject('venue 不能为空');
          if (ticker === undefined) reject('ticker 不能为空');
          const market = nonEmpty(addition.market);
          const instrument: WatchlistInstrumentRef = { venue, ticker, ...(market === undefined ? {} : { market }) };
          const groupId = addition.groupId;
          if (!groupIds.has(groupId)) reject(`分组 '${groupId}' 不存在`);
          if (pairs.has(pairKey(groupId, instrument))) {
            reject(`这只票已经在分组 '${groupId}' 里了`);
          }
          pairs.add(pairKey(groupId, instrument));
          let id = newId();
          while (ids.has(id)) id = newId();
          ids.add(id);
          const name = nonEmpty(addition.name);
          const item: WatchlistItem = {
            id,
            ...instrument,
            ...(addition.family === undefined ? {} : { family: addition.family }),
            ...(name === undefined ? {} : { name }),
            groupId,
            order: nextOrder(next, groupId) + added.length,
            addedAt: now,
            ...(addition.pinned === undefined ? {} : { pinned: addition.pinned }),
            ...(addition.note === undefined ? {} : { note: addition.note }),
            ...(addition.tags === undefined ? {} : { tags: addition.tags }),
          };
          added.push(item);
        }
        next = { ...next, items: [...next.items, ...added] };
        break;
      }
      case 'remove': {
        const ids = new Set(op.itemIds);
        if (ids.size === 0) break;
        for (const id of ids) {
          if (!next.items.some((item) => item.id === id)) reject(`membership '${id}' 不存在`);
        }
        next = { ...next, items: next.items.filter((item) => !ids.has(item.id)) };
        break;
      }
      case 'remove-instrument': {
        const key = instrumentRefKey(op.instrument);
        next = { ...next, items: next.items.filter((item) => instrumentRefKey(item) !== key) };
        break;
      }
      case 'move': {
        if (!next.groups.some((group) => group.id === op.groupId)) {
          reject(`分组 '${op.groupId}' 不存在`);
        }
        const ids = new Set(op.itemIds);
        if (ids.size === 0) break;
        const moving = next.items.filter((item) => ids.has(item.id));
        for (const id of ids) {
          if (!moving.some((item) => item.id === id)) reject(`membership '${id}' 不存在`);
        }
        const occupied = new Set(
          next.items
            .filter((item) => !ids.has(item.id))
            .map((item) => pairKey(op.groupId, item)),
        );
        for (const item of moving) {
          const key = pairKey(op.groupId, item);
          if (occupied.has(key)) reject(`目标分组 '${op.groupId}' 里已经有这只票了`);
          occupied.add(key);
        }
        let order = nextOrder(next, op.groupId);
        next = {
          ...next,
          items: next.items.map((item) => {
            if (!ids.has(item.id)) return item;
            const moved: WatchlistItem = { ...item, groupId: op.groupId, order };
            order += 1;
            return moved;
          }),
        };
        break;
      }
      case 'pin': {
        const ids = new Set(op.itemIds);
        if (ids.size === 0) break;
        for (const id of ids) {
          if (!next.items.some((item) => item.id === id)) reject(`membership '${id}' 不存在`);
        }
        next = {
          ...next,
          items: next.items.map((item) => (ids.has(item.id) ? { ...item, pinned: op.pinned } : item)),
        };
        break;
      }
      case 'view': {
        next = { ...next, view: op.view };
        break;
      }
      default: {
        // 运行时兜底:未知 op 不许被悄悄忽略(那会让一次导入看起来成功但什么都没改)。
        reject(`不认识的自选操作:${String((op as { kind?: unknown }).kind)}`);
      }
    }
  }
  return next;
}

/**
 * 造一个自选 host 服务。
 * @param options - 存储、时钟与 id 生成器。
 * @returns 服务面。
 */
export function createWatchlistService(options: WatchlistServiceOptions): WatchlistService {
  const now = options.now ?? (() => Date.now());
  const newId = options.newId ?? defaultIdGenerator();
  const warn = options.warn ?? (() => { /* 没有诊断出口时静默 */ });
  const listeners = new Map<string, Set<() => void>>();
  const notify = (scope: WatchlistScope): void => {
    const set = listeners.get(watchlistScopeKey(scope));
    if (set === undefined) return;
    for (const listener of [...set]) {
      try {
        listener();
      } catch (error) {
        warn(`自选订阅者抛错,已隔离(${String(error)})`);
      }
    }
  };

  /** 把 store 的写入结论折成服务结论。 */
  const mapCommit = (result: Awaited<ReturnType<WatchlistStore['commit']>>): WatchlistCommit => {
    if (result.ok) return { ok: true, document: result.doc };
    return {
      ok: false,
      code: result.code,
      message: result.message,
      ...(result.revision === undefined ? {} : { revision: result.revision }),
    };
  };

  const commit = async (
    scope: WatchlistScope,
    ops: readonly WatchlistOp[],
    baseRevision: number,
  ): Promise<WatchlistCommit> => {
    const result = await options.storeFor(scope).commit(
      (doc) => applyWatchlistOps(doc, ops, now(), newId),
      baseRevision,
    );
    if (result.ok) notify(scope);
    return mapCommit(result);
  };

  return {
    features: WATCHLIST_HOST_FEATURES,
    scopeKey: watchlistScopeKey,
    async get(scope) {
      try {
        const loaded = await options.storeFor(scope).load();
        if (loaded.status === 'ok') {
          return { ok: true, document: loaded.doc, source: loaded.source } satisfies WatchlistReadResult;
        }
        return {
          ok: false,
          code: loaded.status,
          message: loaded.message,
          retryable: loaded.status !== 'not-implemented',
        } satisfies WatchlistReadResult;
      } catch (error) {
        return {
          ok: false,
          code: 'unreadable',
          message: `读取自选失败:${String(error)}`,
          retryable: true,
        } satisfies WatchlistReadResult;
      }
    },
    replace(scope, document, baseRevision) {
      return commit(scope, [{ kind: 'patch', patch: {
        groups: document.groups,
        items: document.items,
        ...(document.view === undefined ? {} : { view: document.view }),
      } }], baseRevision);
    },
    add(scope, items: readonly WatchlistAddition[], baseRevision) {
      return commit(scope, [{ kind: 'add', items }], baseRevision);
    },
    remove(scope, itemIds, baseRevision) {
      return commit(scope, [{ kind: 'remove', itemIds }], baseRevision);
    },
    removeInstrument(scope, instrument, baseRevision) {
      return commit(scope, [{ kind: 'remove-instrument', instrument }], baseRevision);
    },
    move(scope, itemIds, groupId, baseRevision) {
      return commit(scope, [{ kind: 'move', itemIds, groupId }], baseRevision);
    },
    commit(scope, ops, baseRevision) {
      return commit(scope, ops, baseRevision);
    },
    subscribe(scope, listener) {
      const key = watchlistScopeKey(scope);
      let set = listeners.get(key);
      if (set === undefined) {
        set = new Set();
        listeners.set(key, set);
      }
      set.add(listener);
      return () => {
        const current = listeners.get(key);
        if (current === undefined) return;
        current.delete(listener);
        if (current.size === 0) listeners.delete(key);
      };
    },
    async getQuotes(scope, targets, fields): Promise<WatchlistQuoteResult> {
      if (targets.length === 0) return { ok: true, quotes: [] };
      if (targets.length > WATCHLIST_LIMITS.quoteBatch) {
        return {
          ok: false,
          code: 'quote-failed',
          message: `一次最多查 ${String(WATCHLIST_LIMITS.quoteBatch)} 只标的(收到 ${targets.length})`,
        };
      }
      if (options.quoteReader === undefined) {
        return { ok: false, code: 'quote-source-missing', message: '这个部署没有报价服务' };
      }
      try {
        const result = await options.quoteReader(scope, targets, fields);
        if (!result.ok) return result;
        const wanted = new Set(targets.map((target) => instrumentRefKey(target)));
        const byId = new Map<string, WatchlistQuote>();
        for (const quote of result.quotes) {
          if (typeof quote !== 'object' || quote === null) continue;
          if (typeof quote.key !== 'string' || !wanted.has(quote.key)) continue;
          if (typeof quote.price !== 'number' || !Number.isFinite(quote.price)) continue;
          byId.set(quote.key, quote);
        }
        return { ok: true, quotes: [...byId.values()] };
      } catch (error) {
        return { ok: false, code: 'quote-failed', message: `报价服务失败:${String(error)}` };
      }
    },
  };
}
