// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 执行会话页签的注册表。
 *
 * 存在的理由与 ticket/持仓卡那张表相同：provider 的 client 半与核心的 client 半
 * 各自打包本包，模块级 Map 会是两份，所以表挂在 `globalThis` 上按 Symbol 共享。
 *
 * 与 `registry.ts` 分开的理由不是美观：两张表的键语义不同。UI 切面按
 * `(pluginId, kind)` 解析（同一 plugin 可以给不同市场不同组件，后注册的精确
 * kind 覆盖通配）；页签是**会话级**的、按稳定 id 注册，没有 kind 解析，也不该
 * 因为某个 provider 注册了某个市场的卡片就多出一个页签。共用一张 Map 会让
 * 「撤销卡片」和「撤销页签」的账混在一起。
 *
 * 快照在两次变更之间返回同一个数组，`useSyncExternalStore` 才敢直接拿它当值。
 *
 * @module dsh-invest-executor-ui/session-tabs
 */

import type { ExecutorSessionTabContribution } from './types.ts';

/** 命名空间 id：`<plugin>:<local>`，两段都非空。 */
const CONTRIBUTION_ID = /^[a-z][a-z0-9-]*:[a-z][a-z0-9-]*$/;

/** 插件页签的缺省排序：排在内建五页之后。 */
const DEFAULT_ORDER = 100;

interface StoredTab {
  readonly contribution: ExecutorSessionTabContribution;
  /** 注册序号：`order` 平手时保持注册顺序。 */
  readonly seq: number;
}

interface TabStore {
  readonly entries: Map<string, StoredTab>;
  readonly listeners: Set<() => void>;
  nextSeq: number;
  snapshot: readonly ExecutorSessionTabContribution[] | undefined;
}

const STORE_KEY = Symbol.for('dsh-invest.executor-session-tabs/v1');

function store(): TabStore {
  const root = globalThis as unknown as Record<symbol, TabStore | undefined>;
  const existing = root[STORE_KEY];
  if (existing !== undefined) return existing;
  const created: TabStore = { entries: new Map(), listeners: new Set(), nextSeq: 0, snapshot: undefined };
  Object.defineProperty(root, STORE_KEY, { value: created, enumerable: false, configurable: false, writable: false });
  return created;
}

/**
 * 通知订阅者；一个坏订阅不能带走别人的重渲染（同 `shared/registry.ts` 的理由）。
 * @param current - 页签表。
 */
function notify(current: TabStore): void {
  for (const listener of [...current.listeners]) {
    try {
      listener();
    } catch (error) {
      console.warn(`[dsh-invest-executor-ui] 页签订阅者抛错，已隔离：${String(error)}`);
    }
  }
}

/**
 * 注册一个执行会话页签。
 *
 * 同 id 重复注册会抛错（两个插件都以为自己成功、只有先注册的会收到通知，是更糟
 * 的失败）。返回的 disposer 幂等，且只在「现在挂着的还是这一份贡献」时才真的删。
 * @param contribution - 页签的 id / 文案 / 排序 / 正文组件。
 * @returns 幂等的注销函数。
 */
export function registerExecutorSessionTab(contribution: ExecutorSessionTabContribution): () => void {
  if (!CONTRIBUTION_ID.test(contribution.id)) {
    throw new Error(`executor-session-tab: id '${contribution.id}' 没有命名空间（应为 <plugin>:<local>）`);
  }
  if (typeof contribution.label !== 'string' || contribution.label === '') {
    throw new Error(`executor-session-tab: '${contribution.id}' 需要非空 label`);
  }
  if (typeof contribution.component !== 'function') {
    throw new Error(`executor-session-tab: '${contribution.id}' 需要 component`);
  }
  const current = store();
  if (current.entries.has(contribution.id)) {
    throw new Error(`duplicate-executor-session-tab: ${contribution.id}`);
  }
  current.entries.set(contribution.id, { contribution, seq: current.nextSeq });
  current.nextSeq += 1;
  current.snapshot = undefined;
  notify(current);
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    if (current.entries.get(contribution.id)?.contribution !== contribution) return;
    current.entries.delete(contribution.id);
    current.snapshot = undefined;
    notify(current);
  };
}

/**
 * 当前已注册的页签，按 `order` 升序、平手按注册顺序。
 * @returns 两次变更之间引用稳定的快照。
 */
export function executorSessionTabs(): readonly ExecutorSessionTabContribution[] {
  const current = store();
  if (current.snapshot !== undefined) return current.snapshot;
  current.snapshot = [...current.entries.values()]
    .sort((one, other) => (one.contribution.order ?? DEFAULT_ORDER) - (other.contribution.order ?? DEFAULT_ORDER) || one.seq - other.seq)
    .map((entry) => entry.contribution);
  return current.snapshot;
}

/**
 * 订阅页签注册表（注册与撤销都会通知）。
 * @param listener - 变更回调。
 * @returns 取消订阅。
 */
export function subscribeExecutorSessionTabs(listener: () => void): () => void {
  const current = store();
  current.listeners.add(listener);
  return () => {
    current.listeners.delete(listener);
  };
}
