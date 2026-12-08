// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import type { ComponentType } from 'react';
import type { ExecutorUiContribution, ExecutorUiKey, ResolvedExecutorUi } from './types.ts';

type Stored = {
  Ticket?: ExecutorUiContribution['Ticket'];
  PositionCard?: ExecutorUiContribution['PositionCard'];
  OrderCard?: ExecutorUiContribution['OrderCard'];
};

/**
 * provider 的 client bundle 与核心的 client bundle 各自打包本包；模块级 Map
 * 会是两份，注册就永远传不到 session-ui。所以注册表挂在 `globalThis` 上，
 * 按 Symbol 共享同一份。
 */
const STORE_KEY = Symbol.for('dsh-invest.executor-ui/v1');

interface Store {
  readonly entries: Map<string, Stored>;
}

function store(): Store {
  const root = globalThis as unknown as Record<symbol, Store | undefined>;
  const existing = root[STORE_KEY];
  if (existing !== undefined) return existing;
  const created: Store = { entries: new Map() };
  Object.defineProperty(root, STORE_KEY, { value: created, enumerable: false, configurable: false, writable: false });
  return created;
}

function keyOf(pluginId: string, kind: string | undefined): string {
  return `${pluginId}\u0000${kind ?? '*'}`;
}

function assertKey(key: ExecutorUiKey): void {
  if (typeof key.pluginId !== 'string' || key.pluginId === '') throw new Error('executor-ui: pluginId is required');
  if (key.pluginId.includes('*') && key.pluginId !== '*' && !key.pluginId.endsWith('*')) {
    throw new Error('executor-ui: pluginId wildcard must be "*" or end with "*"');
  }
  if (key.kind !== undefined && (typeof key.kind !== 'string' || key.kind === '')) throw new Error('executor-ui: kind must be a non-empty string');
}

/**
 * 注册一个 executor 的 UI 切面。
 *
 * 同一个键可以分多次注册不同切面；同一个切面重复注册会抛错，避免两个插件
 * 静默覆盖。返回的 disposer 只移除这次注册写入的切面。
 * @param contribution - provider 提供的组件。
 * @returns 幂等的注销函数。
 */
export function registerExecutorUi(contribution: ExecutorUiContribution): () => void {
  assertKey(contribution);
  const slots: (keyof Stored)[] = [];
  if (contribution.Ticket !== undefined) slots.push('Ticket');
  if (contribution.PositionCard !== undefined) slots.push('PositionCard');
  if (contribution.OrderCard !== undefined) slots.push('OrderCard');
  if (slots.length === 0) throw new Error('executor-ui: contribution needs at least one component');
  const key = keyOf(contribution.pluginId, contribution.kind);
  const current = store().entries.get(key);
  for (const slot of slots) {
    if (current !== undefined && current[slot] !== undefined) {
      throw new Error(`duplicate-executor-ui: ${contribution.pluginId}/${contribution.kind ?? '*'}/${slot}`);
    }
  }
  const next: Stored = { ...(current ?? {}) };
  if (contribution.Ticket !== undefined) next.Ticket = contribution.Ticket;
  if (contribution.PositionCard !== undefined) next.PositionCard = contribution.PositionCard;
  if (contribution.OrderCard !== undefined) next.OrderCard = contribution.OrderCard;
  store().entries.set(key, next);
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    const now = store().entries.get(key);
    if (now === undefined) return;
    const after: Stored = { ...now };
    if (contribution.Ticket !== undefined && after.Ticket === contribution.Ticket) delete after.Ticket;
    if (contribution.PositionCard !== undefined && after.PositionCard === contribution.PositionCard) delete after.PositionCard;
    if (contribution.OrderCard !== undefined && after.OrderCard === contribution.OrderCard) delete after.OrderCard;
    if (after.Ticket === undefined && after.PositionCard === undefined && after.OrderCard === undefined) store().entries.delete(key);
    else store().entries.set(key, after);
  };
}

/**
 * 解析一个 executor 的 UI：先取 plugin 通配，再用精确 kind 覆盖。
 * @param pluginId - executor 的 provider id。
 * @param kind - 市场种类。
 * @returns 每个切面独立解析后的组件。
 */
export function resolveExecutorUi(pluginId: string, kind: string | undefined): ResolvedExecutorUi {
  const prefixes = [...store().entries.keys()]
    .map((key) => key.slice(0, key.indexOf('\u0000')))
    .filter((pattern) => pattern !== '*' && pattern.endsWith('*') && pluginId.startsWith(pattern.slice(0, -1)))
    .sort((a, b) => b.length - a.length);
  const candidates: Stored[] = [];
  const push = (pattern: string, patternKind: string | undefined): void => {
    const entry = store().entries.get(keyOf(pattern, patternKind));
    if (entry !== undefined) candidates.push(entry);
  };
  push(pluginId, kind);
  push(pluginId, undefined);
  for (const pattern of prefixes) { push(pattern, kind); push(pattern, undefined); }
  push('*', kind);
  push('*', undefined);
  return {
    ...(candidates.find((entry) => entry.Ticket !== undefined) === undefined ? {} : { Ticket: candidates.find((entry) => entry.Ticket !== undefined)!.Ticket }),
    ...(candidates.find((entry) => entry.PositionCard !== undefined) === undefined ? {} : { PositionCard: candidates.find((entry) => entry.PositionCard !== undefined)!.PositionCard }),
    ...(candidates.find((entry) => entry.OrderCard !== undefined) === undefined ? {} : { OrderCard: candidates.find((entry) => entry.OrderCard !== undefined)!.OrderCard }),
  };
}

/** 测试/诊断用：当前已注册的键。 */
export function executorUiKeys(): readonly string[] {
  return [...store().entries.keys()];
}
