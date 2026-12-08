// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 导航「自选」悬停浮层与自选页共享的分组选择面。
 *
 * 浮层与页面不在同一棵树上（浮层由核心导航条渲染），而自选页的分组状态在页面
 * 内部。这里只做一件事：浮层请求切到某个分组，页面取走并执行。
 *
 * 请求**不设作用域键**：浮层按当前页面的会话/工作区读分组，同一份请求只该被
 * 自选一级页消费；窗口与 Vela 侧栏不传这里，也就不会跟着跳组。
 *
 * 页面已挂载时顺带把**分组、成员与当前行情**交给浮层：悬停一次就发一次整份
 * 自选文档的读取，在万行自选上是一笔没必要的账；页面没挂载过（第一次就从浮层
 * 进来）才由浮层自己读。分组涨幅只在**页面没有的行情**上取数，取回来的整份
 * 结果在这里按一条短 TTL 复用 —— 反复悬停不该反复打行情。
 *
 * @module dsh-invest-watchlist/client/nav-groups
 */

import type { WatchlistGroup, WatchlistItem, WatchlistQuote } from 'dsh-invest/client/service';

/** 浮层要画的分组、成员与页面此刻已知的行情。 */
export interface WatchlistNavGroupList {
  readonly groups: readonly WatchlistGroup[];
  readonly items: readonly WatchlistItem[];
  /** 文档 revision；浮层读不到页面那份文档时用它判断是否同一份。 */
  readonly revision: number;
  /** 页面可见窗口里的行情；分组涨幅可直接用这些，不必再请求。 */
  readonly quotes: ReadonlyMap<string, WatchlistQuote>;
}

/** 分组涨幅的行情寿命：超过它，悬停时重新取一次。 */
export const NAV_GROUPS_QUOTES_TTL_MS = 30_000;

/** 分组选择面的构造参数。 */
export interface WatchlistNavGroupsOptions {
  /** 时钟（测试注入）。 */
  readonly now?: () => number;
}

/** 分组选择面。 */
export interface WatchlistNavGroups {
  /** 订阅浮层发来的切组请求。 */
  subscribe(listener: () => void): () => void;
  /** 当前选中的分组；页面还没回报过时为 `undefined`。 */
  activeGroup(): string | undefined;
  /** 页面回报它此刻选中的分组。 */
  publishActive(groupId: string): void;
  /** 页面（或浮层自己读完）交来分组、成员与已知行情。 */
  publishGroups(next: WatchlistNavGroupList): void;
  /** 已知的分组、成员与行情；没有时为 `undefined`。 */
  list(): WatchlistNavGroupList | undefined;
  /** 仍在寿命内的整份行情；过期或没取过时为 `undefined`。 */
  cachedQuotes(): ReadonlyMap<string, WatchlistQuote> | undefined;
  /** 记下浮层刚算分组涨幅用过的整份行情。 */
  rememberQuotes(quotes: ReadonlyMap<string, WatchlistQuote>): void;
  /** 浮层请求切到某个分组，然后切页。 */
  select(groupId: string): void;
  /** 页面取走最近一次切组请求（取走即清空）。 */
  consume(): string | undefined;
}

/**
 * 造一个分组选择面。
 * @param options - 时钟。
 * @returns 选择面。
 */
export function createWatchlistNavGroups(options: WatchlistNavGroupsOptions = {}): WatchlistNavGroups {
  const now = options.now ?? Date.now;
  const listeners = new Set<() => void>();
  let active: string | undefined;
  let pending: string | undefined;
  let known: WatchlistNavGroupList | undefined;
  let quotes: { readonly at: number; readonly map: ReadonlyMap<string, WatchlistQuote> } | undefined;

  const notify = (): void => {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        /* 一个订阅者抛错不该拦住页面取走请求 */
      }
    }
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    activeGroup: () => active,
    publishActive(groupId) {
      // 请求还没被页面取走时别用旧的选中态盖掉它。
      if (pending !== undefined) return;
      active = groupId;
    },
    publishGroups(next) {
      known = next;
    },
    list: () => known,
    cachedQuotes() {
      if (quotes === undefined) return undefined;
      return now() - quotes.at <= NAV_GROUPS_QUOTES_TTL_MS ? quotes.map : undefined;
    },
    rememberQuotes(map) {
      quotes = { at: now(), map };
    },
    select(groupId) {
      active = groupId;
      pending = groupId;
      notify();
    },
    consume() {
      const next = pending;
      pending = undefined;
      return next;
    },
  };
}
