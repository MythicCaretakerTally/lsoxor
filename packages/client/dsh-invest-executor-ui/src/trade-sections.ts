/**
 * 内置「交易详情」页里的扩展区块注册表。
 *
 * 插件不该为了往交易详情里加一张卡就多开一个页签；这张表让它们把内容挂进
 * 内置页的滚动容器。与页签表一样挂在 `globalThis` 的 Symbol 上，供两个 bundle
 * 共享；快照引用在两次变更之间保持稳定。
 *
 * @module dsh-invest-executor-ui/trade-sections
 */

import type { ComponentType } from 'react';
import type { ExecutorSessionTabProps } from './types.ts';

/** 一个交易详情扩展区块。 */
export interface ExecutorTradeSectionContribution {
  readonly id: string;
  readonly order?: number;
  readonly component: ComponentType<ExecutorSessionTabProps>;
}

const CONTRIBUTION_ID = /^[a-z][a-z0-9-]*:[a-z][a-z0-9-]*$/;
const DEFAULT_ORDER = 100;

interface StoredSection {
  readonly contribution: ExecutorTradeSectionContribution;
  readonly seq: number;
}

interface SectionStore {
  readonly entries: Map<string, StoredSection>;
  readonly listeners: Set<() => void>;
  nextSeq: number;
  snapshot: readonly ExecutorTradeSectionContribution[] | undefined;
}

const STORE_KEY = Symbol.for('dsh-invest.executor-trade-sections/v1');

function store(): SectionStore {
  const root = globalThis as unknown as Record<symbol, SectionStore | undefined>;
  const existing = root[STORE_KEY];
  if (existing !== undefined) return existing;
  const created: SectionStore = { entries: new Map(), listeners: new Set(), nextSeq: 0, snapshot: undefined };
  Object.defineProperty(root, STORE_KEY, { value: created, enumerable: false, configurable: false, writable: false });
  return created;
}

function notify(current: SectionStore): void {
  for (const listener of [...current.listeners]) {
    try {
      listener();
    } catch (error) {
      console.warn(`[dsh-invest-executor-ui] 交易详情扩展订阅者抛错，已隔离：${String(error)}`);
    }
  }
}

/**
 * 注册一个交易详情扩展区块。
 * @param contribution - id / 排序 / 组件。
 * @returns 幂等注销。
 */
export function registerExecutorTradeSection(contribution: ExecutorTradeSectionContribution): () => void {
  if (!CONTRIBUTION_ID.test(contribution.id)) {
    throw new Error(`executor-trade-section: id '${contribution.id}' 没有命名空间（应为 <plugin>:<local>）`);
  }
  if (typeof contribution.component !== 'function') {
    throw new Error(`executor-trade-section: '${contribution.id}' 需要 component`);
  }
  const current = store();
  if (current.entries.has(contribution.id)) {
    throw new Error(`duplicate-executor-trade-section: ${contribution.id}`);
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
 * 当前扩展区块，按 order 与注册序排序。
 * @returns 引用稳定的快照。
 */
export function executorTradeSections(): readonly ExecutorTradeSectionContribution[] {
  const current = store();
  if (current.snapshot !== undefined) return current.snapshot;
  current.snapshot = [...current.entries.values()]
    .sort((one, other) => (one.contribution.order ?? DEFAULT_ORDER) - (other.contribution.order ?? DEFAULT_ORDER) || one.seq - other.seq)
    .map((entry) => entry.contribution);
  return current.snapshot;
}

/**
 * 订阅扩展区块。
 * @param listener - 变更回调。
 * @returns 取消订阅。
 */
export function subscribeExecutorTradeSections(listener: () => void): () => void {
  const current = store();
  current.listeners.add(listener);
  return () => {
    current.listeners.delete(listener);
  };
}
