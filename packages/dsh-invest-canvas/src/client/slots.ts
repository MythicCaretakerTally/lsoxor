/**
 * 席位的读取与声明:卡片类型注册表 + agent 渲染器注册表。
 *
 * 与首页同一条纪律 —— 画布页面不是宿主画的席位,所以两段子席位声明挂在
 * `shell.overlay` 的一个空条目上(它什么都不画,只把子席位写进 `children` 表)。
 * 页面读**账本**而不是走 Slot 渲染器,因为卡片的坐标/尺寸/连线由画布自己排版。
 *
 * 优先级规则只有一条:**同一个 id 取 `priority` 最小的一条**,相同 priority 取先注册的。
 *
 * @module dsh-invest-canvas/client/slots
 */

import { useCallback, useEffect, useState } from 'react';
import type {
  CanvasAgentRendererComponent,
  CanvasAgentRendererEntry,
  CanvasCardTypeComponent,
  CanvasCardTypeDescriptor,
  CanvasCardTypeEntry,
} from './card-contract.ts';
import {
  CANVAS_AGENTS_SLOT,
  CANVAS_SLOT_OWNER_ID,
  CANVAS_TYPES_SLOT,
  OVERLAY_SLOT,
} from './constants.ts';
import type { ClientCtx, SlotEntryLike, SlotsLike } from './types.ts';

/** 空账本(同一引用,避免无意义的重渲染)。 */
const EMPTY: readonly unknown[] = Object.freeze([]);

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function numberOf(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function stringOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** 一条可渲染的席位候选。 */
interface Candidate {
  readonly id: string;
  readonly priority: number;
  readonly order: number;
  readonly sequence: number;
  readonly options: Record<string, unknown>;
  readonly component: unknown;
}

function candidatesOf(entries: readonly unknown[]): Candidate[] {
  const candidates: Candidate[] = [];
  entries.forEach((entry, sequence) => {
    const record = asRecord(entry);
    const options = asRecord(record?.['options']) ?? {};
    const component = record?.['component'];
    if (typeof component !== 'function' && (typeof component !== 'object' || component === null)) return;
    const id = stringOf(options['id']) || stringOf(options['key']);
    if (id === '') return;
    const descriptor = descriptorPropertyOf(component, 'cardType');
    candidates.push({
      id,
      priority: numberOf(descriptor?.['priority'], numberOf(options['priority'], 0)),
      order: numberOf(options['order'], Number.MAX_SAFE_INTEGER),
      sequence,
      options,
      component,
    });
  });
  return candidates;
}

/** 同一个 id 取 priority 最小的一条。 */
function lowestById(candidates: readonly Candidate[]): Map<string, Candidate> {
  const best = new Map<string, Candidate>();
  for (const candidate of candidates) {
    const existing = best.get(candidate.id);
    if (existing !== undefined && existing.priority <= candidate.priority) continue;
    best.set(candidate.id, candidate);
  }
  return best;
}

function localizedOf(value: unknown, fallback: string): { zh: string; en: string } {
  const record = asRecord(value);
  const zh = stringOf(record?.['zh']);
  const en = stringOf(record?.['en']);
  return { zh: zh === '' ? fallback : zh, en: en === '' ? (zh === '' ? fallback : zh) : en };
}

/** 读组件上的描述符(组件是函数,不能按对象判)。 */
function descriptorPropertyOf(component: unknown, key: 'cardType' | 'agentCard'): Record<string, unknown> | undefined {
  if (typeof component !== 'function' && (typeof component !== 'object' || component === null)) return undefined;
  return asRecord((component as Record<string, unknown>)[key]) ?? undefined;
}

/** 组件上的描述符。 */
function descriptorOf(component: unknown): CanvasCardTypeDescriptor | undefined {
  const descriptor = descriptorPropertyOf(component, 'cardType');
  if (descriptor === undefined) return undefined;
  const label = descriptor['label'];
  const record = asRecord(label);
  if (record === null) return undefined;
  const order = descriptor['order'];
  const priority = descriptor['priority'];
  const minWidth = descriptor['minWidth'];
  const minHeight = descriptor['minHeight'];
  const defaultWidth = descriptor['defaultWidth'];
  const defaultHeight = descriptor['defaultHeight'];
  const description = descriptor['description'];
  const create = descriptor['create'];
  return {
    label: localizedOf(label, ''),
    ...(asRecord(description) === null ? {} : { description: localizedOf(description, '') }),
    ...(typeof order === 'number' && Number.isFinite(order) ? { order } : {}),
    ...(typeof priority === 'number' && Number.isFinite(priority) ? { priority } : {}),
    ...(typeof minWidth === 'number' && Number.isFinite(minWidth) ? { minWidth } : {}),
    ...(typeof minHeight === 'number' && Number.isFinite(minHeight) ? { minHeight } : {}),
    ...(typeof defaultWidth === 'number' && Number.isFinite(defaultWidth) ? { defaultWidth } : {}),
    ...(typeof defaultHeight === 'number' && Number.isFinite(defaultHeight) ? { defaultHeight } : {}),
    ...(typeof create === 'function' ? { create: create as CanvasCardTypeDescriptor['create'] } : {}),
  };
}

/** 一个 id 对应一条类型定义。 */
function entryOf(candidate: Candidate): CanvasCardTypeEntry {
  const descriptor = descriptorOf(candidate.component);
  return {
    id: candidate.id,
    component: candidate.component as CanvasCardTypeComponent,
    descriptor: {
      label: localizedOf(descriptor?.label, candidate.id),
      ...(descriptor?.description === undefined ? {} : { description: descriptor.description }),
      ...(descriptor?.minWidth === undefined ? {} : { minWidth: descriptor.minWidth }),
      ...(descriptor?.minHeight === undefined ? {} : { minHeight: descriptor.minHeight }),
      ...(descriptor?.defaultWidth === undefined ? {} : { defaultWidth: descriptor.defaultWidth }),
      ...(descriptor?.defaultHeight === undefined ? {} : { defaultHeight: descriptor.defaultHeight }),
      ...(descriptor?.create === undefined ? {} : { create: descriptor.create }),
    },
    priority: descriptor?.priority ?? candidate.priority,
    order: descriptor?.order ?? candidate.order,
    sequence: candidate.sequence,
  };
}

/**
 * 把类型席位账本投影成类型表。
 * @param entries - 账本。
 * @returns 按 order 排序、同 id 只留 priority 最小者的类型表。
 */
export function readCardTypes(entries: readonly unknown[]): readonly CanvasCardTypeEntry[] {
  const list = [...lowestById(candidatesOf(entries)).values()].map(entryOf);
  return list.sort((left, right) => (left.order - right.order) || (left.sequence - right.sequence));
}

/** 把 agent 渲染器席位投影成渲染器表。 */
export function readAgentRenderers(entries: readonly unknown[]): readonly CanvasAgentRendererEntry[] {
  const list: CanvasAgentRendererEntry[] = [];
  for (const candidate of lowestById(candidatesOf(entries)).values()) {
    const descriptor = descriptorPropertyOf(candidate.component, 'agentCard');
    list.push({
      id: candidate.id,
      component: candidate.component as CanvasAgentRendererComponent,
      descriptor: {
        label: localizedOf(descriptor?.['label'], candidate.id),
        ...(typeof descriptor?.['priority'] === 'number' ? { priority: descriptor['priority'] } : {}),
      },
      priority: numberOf(descriptor?.['priority'], candidate.priority),
      sequence: candidate.sequence,
    });
  }
  return list.sort((left, right) => (left.priority - right.priority) || (left.sequence - right.sequence));
}

/**
 * 读一个席位的账本。失败开放:没有 `entries` / 抛错时返回空数组。
 * @param slots - 席位面。
 * @param name - 席位名。
 * @returns 原始条目。
 */
export function readEntries(
  slots: { entries?(name: string): readonly SlotEntryLike[] } | undefined,
  name: string,
): readonly unknown[] {
  try {
    const entries = slots?.entries?.(name);
    return Array.isArray(entries) ? entries : EMPTY;
  } catch {
    return EMPTY;
  }
}

/**
 * 订阅某个席位的账本。下游插件可能在画布挂载之后才注册类型,所以必须跟随变化;
 * 旧宿主没有 `subscribe` 时退化为「读一次」。
 * @param slots - 席位面。
 * @param name - 席位名。
 * @returns 当前条目。
 */
export function useSlotEntries(
  slots: SlotsLike | undefined,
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

/** 账本里已经坐着这个 id 吗(二次挂载守卫)。 */
export function entrySeated(
  slots: { entries?(name: string): readonly SlotEntryLike[] } | undefined,
  name: string,
  id: string,
): boolean {
  for (const entry of readEntries(slots, name)) {
    const options = asRecord(asRecord(entry)?.['options']);
    if (options?.['id'] === id || options?.['key'] === id) return true;
  }
  return false;
}

/** 一条类型/渲染器注册需要的最小参数。 */
export interface CanvasSlotRegistration {
  readonly name: typeof CANVAS_TYPES_SLOT | typeof CANVAS_AGENTS_SLOT;
  readonly id: string;
  readonly order?: number;
  readonly priority?: number;
  readonly component: unknown;
}

/**
 * 注册一个类型或渲染器条目;返回撤销函数。
 * @param slots - 席位面。
 * @param registration - 条目。
 * @returns 幂等撤销。
 */
export function registerCanvasSlot(slots: SlotsLike, registration: CanvasSlotRegistration): () => void {
  return slots.register({
    name: registration.name,
    id: registration.id,
    ...(registration.order === undefined ? {} : { order: registration.order }),
    ...(registration.priority === undefined ? {} : { priority: registration.priority }),
  }, registration.component);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 声明两张子席位(卡片类型 + agent 渲染器)。
 *
 * 先声明后注册是宿主席位核心的硬要求;画布页面又不是宿主画的席位,所以把声明挂到
 * `shell.overlay` 的空条目上。失败只告警:画布仍能用内置类型,只是下游注入不进来。
 * @param ctx - 插件 context。
 * @param slots - 席位面。
 * @param warn - 诊断出口。
 */
export function declareCanvasSlots(ctx: ClientCtx, slots: SlotsLike, warn: (message: string) => void): void {
  try {
    ctx.effect(() => slots.inject(OVERLAY_SLOT, () => {
      if (entrySeated(slots, OVERLAY_SLOT, CANVAS_SLOT_OWNER_ID)) return undefined;
      try {
        return slots.register({
          name: OVERLAY_SLOT,
          id: CANVAS_SLOT_OWNER_ID,
          children: {
            [CANVAS_TYPES_SLOT]: { kind: 'list', scope: 'root' },
            [CANVAS_AGENTS_SLOT]: { kind: 'list', scope: 'root' },
          },
        }, () => null);
      } catch (error) {
        warn(`画布席位声明被拒(下游类型/渲染器注入不可用):${messageOf(error)}`);
        return undefined;
      }
    }), 'dsh-invest-canvas: canvas slots');
  } catch (error) {
    warn(`画布席位注入失败(下游注入不可用):${messageOf(error)}`);
  }
}
