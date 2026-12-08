// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 页面栈与浏览器历史的桥。
 *
 * 浏览器返回键不经过 React：历史里没有可回退的条目时，浏览器直接离开页面，
 * JS 没有机会插手。所以每打开一页往 history 里压一条带深度标记的条目；UI
 * 自己退栈时用 `history.go(-n)` 把游标带回去，真正来自浏览器的 `popstate`
 * 按目标深度退栈。两条路径都收敛到同一份栈，不会各退一次。
 *
 * 不在 `popstate` 里 `pushState`：在用户返回途中追加新条目会破坏后退键。
 *
 * @module dsh-invest/client/pages/back-history
 */

import { describeError } from '../../shared/errors.ts';
import type { InvestPagesApi } from '../invest/pages.ts';

/** 写进 `history.state` 的深度键（带插件前缀，避免与宿主状态撞）。 */
const DEPTH_KEY = 'dshInvestPageDepth';

/** 本模块用到的最小 History 面（测试注入替身）。 */
export interface PageHistoryLike {
  readonly state: unknown;
  pushState(state: unknown, unused: string): void;
  go(delta: number): void;
}

/** 本模块用到的最小 window 面。 */
export interface PageHistoryWindow {
  addEventListener(type: 'popstate', listener: (event: PopStateEvent) => void): void;
  removeEventListener(type: 'popstate', listener: (event: PopStateEvent) => void): void;
}

/** {@link attachPageHistory} 的入参。 */
export interface PageHistoryOptions {
  readonly pages: Pick<InvestPagesApi, 'stack' | 'subscribe' | 'back'>;
  /** 缺省用 `window.history`；没有 `window` 的环境（verify/Node）直接跳过。 */
  readonly history?: PageHistoryLike;
  /** 缺省用 `window`。 */
  readonly target?: PageHistoryWindow;
  /** 诊断出口。 */
  readonly warn?: (message: string) => void;
}

/**
 * 压入条目时保留已有 state，只加一层深度标记。
 * @param state - 当前条目的 state。
 * @param depth - 新的栈深度。
 * @returns 新 state。
 */
function withDepth(state: unknown, depth: number): Record<string, unknown> {
  const base = typeof state === 'object' && state !== null ? state as Record<string, unknown> : {};
  return { ...base, [DEPTH_KEY]: depth };
}

/**
 * 读取条目深度；不是本模块写的条目一律算 0（底页）。
 * @param state - `popstate` 的目标 state。
 * @returns 深度。
 */
function depthOf(state: unknown): number {
  if (typeof state !== 'object' || state === null) return 0;
  const value = (state as Record<string, unknown>)[DEPTH_KEY];
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : 0;
}

/**
 * 把页面栈接到浏览器历史上。
 * @param options - 见 {@link PageHistoryOptions}。
 * @returns disposer；卸载时把本模块压入的条目一并退回。
 */
export function attachPageHistory(options: PageHistoryOptions): () => void {
  const history: PageHistoryLike | undefined = options.history
    ?? (typeof window === 'undefined' ? undefined : window.history);
  const target: PageHistoryWindow | undefined = options.target
    ?? (typeof window === 'undefined' ? undefined : window);
  const warn = options.warn ?? (() => { /* 没有诊断出口时静默 */ });
  if (history === undefined || target === undefined) return () => { /* 无浏览器环境 */ };

  /** 历史游标当前所在深度（0 = 底页）。 */
  let depth = 0;
  /** 自己发起的 `go(-n)` 数量；对应的 popstate 不再退栈。 */
  let selfGo = 0;
  /** 正在由 popstate 驱动退栈：期间的栈变化不再回调历史。 */
  let fromPop = false;
  /** pushState 被拒后不再尝试，返回键退回浏览器自己的行为。 */
  let disabled = false;

  const pushTo = (next: number): void => {
    while (depth < next && !disabled) {
      try {
        history.pushState(withDepth(history.state, depth + 1), '');
        depth += 1;
      } catch (error) {
        disabled = true;
        warn(`页面历史: 无法写入浏览器历史,返回键不参与退栈(${describeError(error)})`);
      }
    }
  };

  const goTo = (next: number): void => {
    const delta = depth - next;
    if (delta <= 0) return;
    depth = next;
    selfGo += 1;
    try {
      history.go(-delta);
    } catch {
      selfGo -= 1;
    }
  };

  const sync = (): void => {
    if (fromPop) return;
    const current = options.pages.stack().length;
    if (current > depth) pushTo(current);
    else if (current < depth) goTo(current);
  };

  const onPopState = (event: PopStateEvent): void => {
    if (selfGo > 0) {
      selfGo -= 1;
      return;
    }
    const next = depthOf(event.state);
    const current = options.pages.stack().length;
    if (next >= current) {
      /*
       * 前进或伪造的条目：页面栈不保留已弹出的页面，无法重建。把游标深度
       * 认下来即可 —— 下一次后退会从当前栈顶继续退。
       */
      depth = next;
      return;
    }
    depth = next;
    fromPop = true;
    try {
      while (options.pages.stack().length > next) {
        if (!options.pages.back()) break;
      }
    } finally {
      fromPop = false;
    }
  };

  target.addEventListener('popstate', onPopState);
  const unsubscribe = options.pages.subscribe(sync);
  sync();
  return () => {
    unsubscribe();
    target.removeEventListener('popstate', onPopState);
    if (depth > 0) {
      const delta = depth;
      depth = 0;
      try {
        history.go(-delta);
      } catch {
        /* 卸载时历史不可用就算了 */
      }
    }
  };
}
