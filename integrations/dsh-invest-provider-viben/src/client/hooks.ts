// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 订阅语言面的小钩子:provider 的文案要跟着 `ctx.locale` 走,而服务可能晚到。
 *
 * @module dsh-invest-provider-viben/client/hooks
 */

import { useSyncExternalStore } from 'react';
import type { LocaleFace } from 'dsh-invest-home/client/service';
import type { LocaleSource } from './i18n.ts';

/**
 * 读当前语言面并订阅它的变化。
 * @param source - 语言面持有者。
 * @returns 当前语言面(可能还没有)。
 */
export function useLocaleFace(source: LocaleSource): LocaleFace | undefined {
  return useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot);
}
