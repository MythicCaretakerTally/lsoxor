// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 席位的读取面与声明。
 *
 * 首页是**自己**画页面的(tablist、发现面、卡片容器),不经过宿主的 Slot 渲染器;
 * 但「谁能往这些位置里加东西」仍然走宿主的席位系统 —— 下游插件注册的是**席位条目**,
 * 首页读的是**席位账本**。三处读取(tab / 发现面 / 卡片)共享同一条优先级规则:
 * 同一个位置取 `options.priority` 最小的一条,相同 priority 取先注册的。
 *
 * ⚠️ 宿主的席位核心要求**先声明后注册**(未声明的席位 `register` 会抛)。首页的
 * 页面不是宿主画的席位,所以声明挂在 `shell.overlay` 的一个空条目上:那个条目
 * 什么都不画,只把子席位写进它的 `children` 表。这样做的好处是不新增宿主席位、
 * 也不需要核心为首页改任何东西。
 *
 * @module dsh-invest-home/client/slots
 */

import { useCallback, useEffect, useState } from 'react';
import type { ComponentType } from 'react';
import type { InvestHomeTabProps } from './tab.ts';

/** 首页渲染一个 tab 需要的最小形状(都从席位条目的 options 里读)。 */
export interface HomeTab {
  readonly id: string;
  readonly title: string;
  readonly order: number;
  readonly component: ComponentType<InvestHomeTabProps>;
}

/**
 * 发现面席位投影:single slot 里当前生效的那一个。
 *
 * props 由使用方给出(`readSurface<DiscoverSurfaceProps>(entries)`):默认容器与
 * 下游替换面各有自己的 props 契约,首页不替它们定义。
 */
export interface HomeSurface<P = unknown> {
  readonly id: string;
  readonly component: ComponentType<P>;
}

/** 席位账本读不出来时用的空数组(同一个引用,避免无意义的重渲染)。 */
const EMPTY: readonly unknown[] = Object.freeze([]);

/** 把未知值收窄成普通对象(数组不算)。 */
function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

/** 读一个有限的数字,否则用缺省值。 */
function numberOf(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** 非空字符串,否则空串(账本里的 id/key 可能是任意值)。 */
function stringOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** 账本里的 `options.label` 可能是 thunk(跟随语言);两种都要能读。 */
export function readLabel(value: unknown, fallback: string): string {
  if (typeof value === 'string' && value.trim() !== '') return value;
  if (typeof value === 'function') {
    try {
      const text = (value as () => unknown)();
      if (typeof text === 'string' && text.trim() !== '') return text;
    } catch {
      /* 标签 thunk 抛错只让标题退回 id */
    }
  }
  return fallback;
}

/**
 * 一条读得出来的席位条目。
 *
 * `key` 是「同一个位置」的身份:list 席位用 id,single 席位所有条目共享一个 key
 * (它们互相遮蔽,与 id 无关)。读不出来的条目(缺组件;list 还要求非空 id)在入口
 * 就丢掉,不让一条坏条目挡住其余条目。
 *
 * single 席位不要求 id:宿主的 `single` 席位 options 只有 priority,默认发现面这类
 * 注册可以完全不带 id。它的 id 只用于诊断:取 `options.id`,没有就退回 `options.key`。
 */
interface SlotCandidate {
  readonly key: string;
  readonly id: string;
  readonly priority: number;
  readonly options: Record<string, unknown>;
  readonly component: unknown;
}

/** 按账本顺序挑出读得出来的条目。 */
function candidatesOf(entries: readonly unknown[], single: boolean): SlotCandidate[] {
  const candidates: SlotCandidate[] = [];
  for (const entry of entries) {
    const record = asRecord(entry);
    const options = asRecord(record?.['options']) ?? {};
    const component = record?.['component'];
    // React.lazy 是对象,函数组件/类组件是函数 —— 两种都能渲染。
    if (typeof component !== 'function' && (typeof component !== 'object' || component === null)) continue;
    const id = stringOf(options['id']);
    if (!single && id === '') continue;
    candidates.push({
      key: single ? '' : id,
      id: single && id === '' ? stringOf(options['key']) : id,
      priority: numberOf(options['priority'], 0),
      options,
      component,
    });
  }
  return candidates;
}

/**
 * 同一个 key 取 priority 最小的那条;priority 相同取先注册的(即严格更小才替换)。
 * Map 保留首次插入的位置,所以被遮蔽的同 id tab 不会因为替换而换位置。
 */
function lowestByKey(candidates: readonly SlotCandidate[]): Map<string, SlotCandidate> {
  const best = new Map<string, SlotCandidate>();
  for (const candidate of candidates) {
    const existing = best.get(candidate.key);
    if (existing !== undefined && existing.priority <= candidate.priority) continue;
    best.set(candidate.key, candidate);
  }
  return best;
}

/**
 * 读一个席位的账本。失败开放:宿主没有 `entries` / 抛错时返回空数组。
 * @param slots - 席位面。
 * @param name - 席位名。
 * @returns 原始条目。
 */
export function readEntries(slots: { entries?(name: string): unknown } | undefined, name: string): readonly unknown[] {
  try {
    const entries = slots?.entries?.(name);
    return Array.isArray(entries) ? entries : EMPTY;
  } catch {
    return EMPTY;
  }
}

/**
 * 把席位条目投影成 tab。
 *
 * 同 id 取 priority 最小的一条(缺省/非法按 0;相同 priority 取先注册),再按
 * `order` 稳定排序 —— order 相同的两项保留该 id 首次注册的位置。
 * @param entries - 席位账本。
 * @returns tab 列表。
 */
export function readTabs(entries: readonly unknown[]): readonly HomeTab[] {
  const tabs: HomeTab[] = [];
  for (const candidate of lowestByKey(candidatesOf(entries, false)).values()) {
    tabs.push({
      id: candidate.id,
      title: readLabel(candidate.options['label'], candidate.id),
      order: numberOf(candidate.options['order'], 0),
      component: candidate.component as ComponentType<InvestHomeTabProps>,
    });
  }
  // JS 的 sort 稳定:order 相同的两项保留上面的顺序。
  return tabs.sort((a, b) => a.order - b.order);
}

/**
 * 读 single slot 席位(发现面):所有条目互相遮蔽,priority 最低的那条生效。
 * @param entries - 席位账本。
 * @returns 生效的条目;账本为空(或全读不出来)时 `undefined`。
 */
export function readSurface<P = unknown>(entries: readonly unknown[]): HomeSurface<P> | undefined {
  const winner = lowestByKey(candidatesOf(entries, true)).values().next();
  if (winner.done === true) return undefined;
  return {
    id: winner.value.id,
    component: winner.value.component as ComponentType<P>,
  };
}

/**
 * 读 list slot 席位(卡片 / 卡片详情):每个 id 取 priority 最低的组件。
 * @param entries - 席位账本。
 * @returns id → 组件;账本为空时是空 Map。
 */
export function readComponents(entries: readonly unknown[]): ReadonlyMap<string, ComponentType> {
  const components = new Map<string, ComponentType>();
  for (const candidate of lowestByKey(candidatesOf(entries, false)).values()) {
    components.set(candidate.id, candidate.component as ComponentType);
  }
  return components;
}

/**
 * 一条 list 席位条目:赢家(id → priority 最小的那一条)的 options 与组件。
 *
 * 与 {@link readComponents} 同一套遮蔽规则,但把 options 一起交出去 —— 热榜卡片
 * 的元数据(标题/来源/dataset/整页目标)写在 options 里,只拿组件不够。
 */
export interface HomeListItem {
  readonly id: string;
  readonly priority: number;
  readonly options: Record<string, unknown>;
  readonly component: unknown;
}

/**
 * 读 list slot 的条目(按注册顺序;同 id 只留 priority 最小的那一条)。
 * @param entries - 席位账本。
 * @returns 条目;账本为空时是空数组。
 */
export function readListItemEntries(entries: readonly unknown[]): readonly HomeListItem[] {
  const items: HomeListItem[] = [];
  for (const candidate of lowestByKey(candidatesOf(entries, false)).values()) {
    items.push({
      id: candidate.id,
      priority: candidate.priority,
      options: candidate.options,
      component: candidate.component,
    });
  }
  return items;
}

/**
 * 订阅某个席位的账本。插件可能在首页挂载**之后**才注册 tab,所以必须跟随变化;
 * 旧宿主没有 `subscribe` 时退化为「读一次」而不是不显示。
 * @param slots - 席位面。
 * @param name - 席位名。
 * @returns 当前条目。
 */
export function useSlotEntries(
  slots: { entries?(name: string): unknown; subscribe?(name: string, listener: () => void): () => void } | undefined,
  name: string,
): readonly unknown[] {
  const read = useCallback(() => readEntries(slots, name), [slots, name]);
  const [entries, setEntries] = useState<readonly unknown[]>(() => read());
  useEffect(() => {
    setEntries(read());
    if (slots?.subscribe === undefined) return undefined;
    try {
      return slots.subscribe(name, () => { setEntries(read()); });
    } catch {
      return undefined;
    }
  }, [slots, name, read]);
  return entries;
}

/**
 * 账本里已经坐着这个 id 吗(二次挂载守卫)。
 *
 * 与核心同一条理由:client-plugin runner 会为每一次注册强制分配新的 shadowing
 * priority,席位自带的同 id 去重跨两次挂载不触发。失败开放 —— 探测失误最多让
 * 条目重复注册,不该让本该注册的不注册。
 * @param slots - 席位面。
 * @param name - 席位名。
 * @param id - 条目的 id。
 * @returns 已经在账本里时为 true。
 */
export function entrySeated(
  slots: { entries?(name: string): unknown } | undefined,
  name: string,
  id: string,
): boolean {
  for (const entry of readEntries(slots, name)) {
    const options = asRecord(asRecord(entry)?.['options']);
    if (options?.['id'] === id || options?.['key'] === id) return true;
  }
  return false;
}
