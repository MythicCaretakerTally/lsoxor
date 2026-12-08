// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 首批条目:只收**已经有页面 kind 的**三条。
 *
 * 它们走同一条公开路径注册(席位 + 描述符),没有内部特权:所属插件将来用同
 * 一个 id、更低的 priority 注册,就能接手标题、状态与去处,而「我的」列表页
 * 一行都不用改。
 *
 * @module dsh-invest-me/client/seed/entries
 */

import { createElement } from 'react';
import { Activity, Info, Settings } from 'lucide-react';
import { meEntry, type MeEntryDescriptor, type MeEntryStatusSource } from '../../entries.ts';
import type { Translate } from '../i18n.ts';

/** 一条种子条目的注册形状。 */
export interface SeedEntry {
  readonly id: string;
  readonly order: number;
  readonly component: ReturnType<typeof meEntry>;
}

/** 一个图标工厂。 */
function icon(glyph: typeof Info): (size: number) => ReturnType<typeof createElement> {
  return (size) => createElement(glyph, { size, strokeWidth: 1.75, 'aria-hidden': 'true' });
}

/**
 * 造首批条目。
 * @param t - 当前语言的翻译函数(内部每次求值)。
 * @param aboutStatus - 「更新与关于」的状态源。
 * @param bundlePackage - 「设置」打开的 bundle 包名。
 * @returns 按 order 排好的条目。
 */
export function seedEntries(
  t: Translate,
  aboutStatus: MeEntryStatusSource,
  bundlePackage: string,
): readonly SeedEntry[] {
  const entries: Array<{ id: string; order: number; descriptor: MeEntryDescriptor }> = [
    {
      id: 'settings',
      order: 0,
      descriptor: {
        title: () => t('entry.settings.title'),
        icon: icon(Settings),
        section: 'builtin',
        target: { kind: 'plugin', packageName: bundlePackage },
      },
    },
    {
      id: 'about',
      order: 10,
      descriptor: {
        title: () => t('entry.about.title'),
        icon: icon(Info),
        section: 'builtin',
        status: aboutStatus,
        target: { kind: 'page', pageKind: 'me:about' },
      },
    },
    {
      id: 'diagnostics',
      order: 20,
      descriptor: {
        title: () => t('entry.diagnostics.title'),
        icon: icon(Activity),
        section: 'builtin',
        status: () => ({ text: t('entry.diagnostics.status') }),
        target: {
          kind: 'page',
          pageKind: 'me:diagnostics',
          params: (context) => ({
            ...(context.workspace === undefined ? {} : { workspace: context.workspace }),
          }),
        },
      },
    },
  ];
  return entries.map(({ id, order, descriptor }) => ({
    id,
    order,
    component: meEntry(descriptor),
  }));
}
