// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 「我的」的条目契约与账本读取。
 *
 * 这里只有纯数据与纯函数:下游插件可以 `import { ME_ITEMS_SLOT, meEntry } from
 * 'dsh-invest-me/entries'`,不经过 React 运行期。
 *
 * 描述符为什么挂在**组件**上而不是注册 options 里:宿主的 list 席位只保留
 * `key/id/order/label/priority`,其余字段注册时会被丢掉(与首页榜单同一处境)。
 *
 * @module dsh-invest-me/entries
 */

import type { ComponentType, ReactNode } from 'react';

/** 条目席位名。由「我的」在 `shell.overlay` 的空条目里声明。 */
export const ME_ITEMS_SLOT = 'dsh-invest-me.items';

/** 描述符在组件上的键。用字符串而不是 Symbol:跨两次模块实例仍读得到。 */
export const ME_ENTRY_TAG = 'dshInvestMeEntry';

/** 标题/说明可以是字符串,也可以是跟随语言的 thunk。 */
export type MeText = string | (() => string);

/**
 * 条目分区。
 *
 * `plugin` 是插件注入的功能条目,排在上方;`builtin` 是「我的」自带的系统条目,
 * 排在下方 —— 它们不随其它插件卸载消失,列表里也不与功能条目混排。
 */
export type MeEntrySection = 'plugin' | 'builtin';

/** 状态的语气。只影响颜色,不影响排序或可点性。 */
export type MeStatusTone = 'default' | 'accent' | 'warn' | 'alert';

/** 一句话状态。 */
export interface MeEntryStatus {
  /** 必须是一行,页面不会为它换行排版。 */
  readonly text: string;
  readonly tone?: MeStatusTone;
}

/** 状态读取可以返回裸字符串(等价于 `{ text }`)。 */
export type MeEntryStatusValue = string | MeEntryStatus | null | undefined;

/**
 * 状态源:页面在挂载时 `subscribe`,状态变化后重新 `read`。
 *
 * 没有 `subscribe` 的静态状态是允许的;有订阅时页面会跟随刷新。
 */
export interface MeEntryStatusSource {
  read(): MeEntryStatusValue;
  subscribe?(listener: () => void): () => void;
}

/** 注册时能给的状态:静态值、thunk 或可订阅源。 */
export type MeEntryStatusInput =
  | MeEntryStatusValue
  | (() => MeEntryStatusValue)
  | MeEntryStatusSource;

/** 打开二级页时能拿到的环境(参数可以按它现算)。 */
export interface MeRouteContext {
  readonly sessionId?: string;
  readonly workspace?: string;
  readonly locale?: string;
}

/** 二级页参数:静态对象,或按环境现算。 */
export type MeEntryParams =
  | Readonly<Record<string, unknown>>
  | ((context: MeRouteContext) => Readonly<Record<string, unknown>>);

/** 去处:核心页面栈里的一页。 */
export interface MePageTarget {
  readonly kind: 'page';
  /** 页面 kind,由页面所属插件用 `ctx.invest.pages.register` 注册。 */
  readonly pageKind: string;
  readonly params?: MeEntryParams;
  /** 压栈标题;缺省用条目标题。 */
  readonly title?: MeText;
}

/** 去处:宿主已有的一级页面(图表/自选/资产……)。 */
export interface MeNavTarget {
  readonly kind: 'nav';
  /** `ctx.invest.nav` 的页面 id,例如 `assets`。 */
  readonly navId: string;
}

/** 去处:DSH 插件详情页(由 `pluginNavigation.openBundle` 打开)。 */
export interface MePluginTarget {
  readonly kind: 'plugin';
  /** 要打开的 bundle / 包名。 */
  readonly packageName: string;
}

/** 一个条目的去处。 */
export type MeEntryTarget = MePageTarget | MeNavTarget | MePluginTarget;

/** 条目描述符。 */
export interface MeEntryDescriptor {
  /** 行标题。 */
  readonly title: MeText;
  /** 行图标工厂;尺寸由页面给(通常是 20)。 */
  readonly icon?: (size: number) => ReactNode;
  /** 一句话状态。 */
  readonly status?: MeEntryStatusInput;
  /** 去处。 */
  readonly target: MeEntryTarget;
  /** 排序的兜底;注册 options 里的 `order` 优先。 */
  readonly order?: number;
  /** 分区;缺省 `plugin`(顶部)。`builtin` 只给「我的」自带的系统条目。 */
  readonly section?: MeEntrySection;
}

/** 注册进席位的组件形状:它不画东西,只携带描述符。 */
export type MeEntryComponent = ComponentType<Record<string, never>> & {
  readonly [ME_ENTRY_TAG]?: MeEntryDescriptor;
};

/**
 * 造一个携带描述符的空组件。
 * @param descriptor - 条目描述符。
 * @returns 可以直接交给 `slots.register` 的组件。
 */
export function meEntry(descriptor: MeEntryDescriptor): MeEntryComponent {
  const component = (() => null) as MeEntryComponent & { [ME_ENTRY_TAG]?: MeEntryDescriptor };
  component[ME_ENTRY_TAG] = descriptor;
  return component;
}

/**
 * 从组件上读回描述符。
 * @param component - 席位账本里的组件。
 * @returns 描述符;不是本契约造出来的组件时 undefined。
 */
export function meEntryOf(component: unknown): MeEntryDescriptor | undefined {
  if (typeof component !== 'function' && (typeof component !== 'object' || component === null)) {
    return undefined;
  }
  const descriptor = (component as { [ME_ENTRY_TAG]?: unknown })[ME_ENTRY_TAG];
  return isDescriptor(descriptor) ? descriptor : undefined;
}

/** 把未知值收窄成普通对象。 */
function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

/** 有限的数字,否则 fallback。 */
function numberOf(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** 非空字符串,否则空串。 */
function stringOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** 一个去处是不是读得出来。 */
export function isMeTarget(value: unknown): value is MeEntryTarget {
  const record = asRecord(value);
  if (record === null) return false;
  if (record['kind'] === 'page') return stringOf(record['pageKind']).trim() !== '';
  if (record['kind'] === 'nav') return stringOf(record['navId']).trim() !== '';
  if (record['kind'] === 'plugin') return stringOf(record['packageName']).trim() !== '';
  return false;
}

/** 描述符的最小形状。 */
function isDescriptor(value: unknown): value is MeEntryDescriptor {
  const record = asRecord(value);
  if (record === null) return false;
  if (record['title'] === undefined) return false;
  return isMeTarget(record['target']);
}

/**
 * 读一条文本(支持 thunk)。thunk 抛错只退回 fallback。
 * @param value - 文本或 thunk。
 * @param fallback - 读不出来时的值。
 * @returns 当前语言下的文本。
 */
export function meTextOf(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'function') {
    try {
      const text = (value as () => unknown)();
      if (typeof text === 'string') return text;
    } catch {
      /* 文本 thunk 抛错不该让整行消失 */
    }
  }
  return fallback;
}

/**
 * 读 options.label(宿主允许 thunk)。
 * @param value - 账本里的 label。
 * @param fallback - 读不出来时的值。
 * @returns 标签文本。
 */
export function readLabel(value: unknown, fallback: string): string {
  const text = meTextOf(value, '');
  return text.trim() === '' ? fallback : text;
}

/** 账本里读得出来的一个候选。 */
interface EntryCandidate {
  readonly id: string;
  readonly priority: number;
  readonly order: number;
  readonly section: MeEntrySection;
  readonly options: Record<string, unknown>;
  readonly descriptor: MeEntryDescriptor;
}

/** 一个可见条目。 */
export interface MeEntryView {
  readonly id: string;
  /** 排序值(升序;平手保持注册顺序)。 */
  readonly order: number;
  /** 分区:顶部是插件功能,底部是「我的」自带。 */
  readonly section: MeEntrySection;
  readonly priority: number;
  readonly descriptor: MeEntryDescriptor;
  /** 注册时的原始 options(诊断/动作用)。 */
  readonly options: Readonly<Record<string, unknown>>;
  /** 标题(已按当前语言求值)。 */
  readonly title: string;
}

/** 分区在列表里的先后。 */
const SECTION_RANK: Record<MeEntrySection, number> = { plugin: 0, builtin: 1 };

/**
 * 把账本投影成条目。
 *
 * 同 id 取 `priority` 最小的一条(平手取先注册的);再按分区(`plugin` 在前、
 * `builtin` 在后)与 `order` 稳定排序。
 * 缺描述符/缺 id/去处读不出来的条目在入口丢掉,否则一条坏条目会挡住整页。
 * @param entries - `slots.entries(ME_ITEMS_SLOT)` 的原始值。
 * @returns 条目列表。
 */
export function readMeEntries(entries: readonly unknown[]): readonly MeEntryView[] {
  const candidates: EntryCandidate[] = [];
  for (const entry of entries) {
    const record = asRecord(entry);
    const options = asRecord(record?.['options']) ?? {};
    const id = stringOf(options['id']).trim();
    if (id === '') continue;
    const descriptor = meEntryOf(record?.['component']);
    if (descriptor === undefined) continue;
    candidates.push({
      id,
      priority: numberOf(options['priority'], 0),
      order: numberOf(options['order'], numberOf(descriptor.order, 0)),
      section: descriptor.section === 'builtin' ? 'builtin' : 'plugin',
      options,
      descriptor,
    });
  }

  const best = new Map<string, EntryCandidate>();
  for (const candidate of candidates) {
    const current = best.get(candidate.id);
    if (current !== undefined && current.priority <= candidate.priority) continue;
    best.set(candidate.id, candidate);
  }

  const views: MeEntryView[] = [];
  for (const candidate of best.values()) {
    const fromTitle = meTextOf(candidate.descriptor.title, '').trim();
    const title = fromTitle === '' ? readLabel(candidate.options['label'], candidate.id) : fromTitle;
    views.push({
      id: candidate.id,
      order: candidate.order,
      section: candidate.section,
      priority: candidate.priority,
      descriptor: candidate.descriptor,
      options: candidate.options,
      title,
    });
  }
  // JS 的 sort 稳定:分区与 order 都相同的两项保留账本里的先后。
  return views.sort((a, b) => SECTION_RANK[a.section] - SECTION_RANK[b.section] || a.order - b.order);
}

/**
 * 把一个状态输入包成可订阅源。静态值也会得到一个每次都读同一值的源。
 * @param input - 注册时给的状态。
 * @returns 状态源;没有状态时 undefined。
 */
export function meStatusSourceOf(input: MeEntryStatusInput | undefined): MeEntryStatusSource | undefined {
  if (input === undefined || input === null) return undefined;
  if (typeof input === 'function') return { read: input as () => MeEntryStatusValue };
  const record = asRecord(input);
  if (record !== null && typeof record['read'] === 'function') {
    return input as MeEntryStatusSource;
  }
  return { read: () => input as MeEntryStatusValue };
}

/**
 * 读一次状态;抛错与形状不符都当成「没有状态」。
 * @param input - 注册时给的状态。
 * @returns 归一化后的状态,或 undefined。
 */
export function readMeStatus(input: MeEntryStatusInput | undefined): MeEntryStatus | undefined {
  const source = meStatusSourceOf(input);
  if (source === undefined) return undefined;
  let value: MeEntryStatusValue;
  try {
    value = source.read();
  } catch {
    return undefined;
  }
  return normalizeStatus(value);
}

/**
 * 把字符串/对象收窄成状态。
 * @param value - 状态值。
 * @returns 状态;空串/形状不符时 undefined。
 */
export function normalizeStatus(value: MeEntryStatusValue): MeEntryStatus | undefined {
  if (typeof value === 'string') {
    return value.trim() === '' ? undefined : { text: value };
  }
  const record = asRecord(value);
  if (record === null) return undefined;
  const text = stringOf(record['text']).trim();
  if (text === '') return undefined;
  const tone = record['tone'];
  return {
    text: stringOf(record['text']),
    ...(tone === 'accent' || tone === 'warn' || tone === 'alert' || tone === 'default' ? { tone } : {}),
  };
}

/**
 * 读一个席位的账本。失败开放:宿主没有 `entries` / 抛错时返回空数组。
 * @param slots - 席位面。
 * @param name - 席位名。
 * @returns 原始条目。
 */
export function readEntries(
  slots: { entries?(name: string): unknown } | undefined,
  name: string = ME_ITEMS_SLOT,
): readonly unknown[] {
  try {
    const entries = slots?.entries?.(name);
    return Array.isArray(entries) ? entries : EMPTY;
  } catch {
    return EMPTY;
  }
}

/** 空账本(同一个引用,避免无意义的重渲染)。 */
const EMPTY: readonly unknown[] = Object.freeze([]);
