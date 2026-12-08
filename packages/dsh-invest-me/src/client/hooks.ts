// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器半共用的几个订阅 hook。
 *
 * 服务与账本都可能在页面挂载**之后**才变化,所以一律订阅而不是只读一次;
 * 旧宿主没有订阅面时退化为「读一次」,而不是不显示。
 *
 * @module dsh-invest-me/client/hooks
 */

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { readEntries } from '../entries.ts';
import type { LocaleSource } from './i18n.ts';
import type { LocaleFace } from './types.ts';
import type { ValueStore } from './store.ts';
import type { SlotsLike } from './types.ts';

/**
 * 订阅一个晚到服务的单值。
 * @param store - 值持有者。
 * @returns 当前值。
 */
export function useValue<T>(store: ValueStore<T>): T {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

/**
 * 订阅语言面。
 * @param source - 语言面持有者。
 * @returns 当前语言面。
 */
export function useLocaleFace(source: LocaleSource): ReturnType<LocaleSource['getSnapshot']> {
  return useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot);
}

/**
 * 订阅语言服务自身的变更(语言面到没到只是其中一项)。
 *
 * 语言面对象在切换语言时通常还是同一个引用,只有它自己的 `subscribe` 会通知;
 * 只订阅外层持有者会让标题/状态停在旧语言上。
 * @param face - 语言面。
 * @returns 语言每次变化时自增的版本号。
 */
export function useLocaleRevision(face: LocaleFace | undefined): number {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (face === undefined) return undefined;
    try {
      return face.subscribe(() => { setRevision((value) => value + 1); });
    } catch {
      return undefined;
    }
  }, [face]);
  return revision;
}

/**
 * 订阅一个席位的账本。
 * @param slots - 席位面。
 * @param name - 席位名。
 * @returns 当前条目。
 */
export function useSlotEntries(slots: SlotsLike, name: string): readonly unknown[] {
  const read = useCallback(() => readEntries(slots, name), [slots, name]);
  const [entries, setEntries] = useState<readonly unknown[]>(() => read());
  useEffect(() => {
    setEntries(read());
    const subscribe = slots.subscribe;
    if (subscribe === undefined) return undefined;
    try {
      return subscribe.call(slots, name, () => { setEntries(read()); });
    } catch {
      return undefined;
    }
  }, [slots, name, read]);
  return entries;
}

/**
 * 订阅一个条目的状态源。
 *
 * 状态源在账本重读后可能换新,但条目对象本身由 `readMeEntries` 每次重读生成 ——
 * 这里按源对象订阅,并在源缺席时返回 0。
 * @param source - 状态源。
 * @returns 每次源通知时自增的版本号;没有源时恒为 0。
 */
export function useStatusRevision(
  source: { subscribe?(listener: () => void): () => void } | undefined,
): number {
  const [revision, setRevision] = useState(0);
  const subscribe = source?.subscribe;
  useEffect(() => {
    if (subscribe === undefined) return undefined;
    try {
      return subscribe.call(source, () => { setRevision((value) => value + 1); });
    } catch {
      return undefined;
    }
  }, [source, subscribe]);
  return revision;
}
