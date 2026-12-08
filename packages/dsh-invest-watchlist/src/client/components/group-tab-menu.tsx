// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 分组页签右键菜单的条目。
 *
 * 只产宿主 `MenuEntry`；动作由表面按 id 分派。菜单首行写组名与成员数，因为页签
 * 上的名字会被截断，而菜单打开时不切换当前分组。
 *
 * @module dsh-invest-watchlist/client/components/group-tab-menu
 */

import { createElement, type ReactElement } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  FileJson,
  FolderCog,
  Image as ImageIcon,
  Palette,
  Pencil,
  Plus,
  RefreshCw,
  Share2,
  Trash2,
  WandSparkles,
  Settings2,
} from 'lucide-react';
import type { MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives';
import type { WatchlistGroup, WatchlistItem } from 'dsh-invest/client/service';
import type { Translate } from '../i18n.ts';
import { GROUP_COLORS, GROUP_COLOR_HEX } from '../group-colors.ts';
import { groupMemberCount, groupSiblings } from '../group-ops.ts';

/** 动作 id。 */
export const GROUP_TAB_ACTION = {
  rename: 'rename',
  color: 'color',
  moveUp: 'move-up',
  moveDown: 'move-down',
  share: 'share',
  shareMarkdown: 'share-markdown',
  shareImage: 'share-image',
  dynamicRefresh: 'dynamic-refresh',
  dynamicEdit: 'dynamic-edit',
  delete: 'delete',
  manage: 'manage',
  createGroup: 'create-group',
  createDynamic: 'create-dynamic',
  importJson: 'import',
} as const;

/** 颜色子项的 id 前缀。 */
export const GROUP_COLOR_ACTION_PREFIX = 'color:';

/** 菜单指向的页签。 */
export type GroupTabMenuTarget =
  | { readonly kind: 'all' }
  | { readonly kind: 'positions' }
  | { readonly kind: 'group'; readonly groupId: string };

/** 构造入参。 */
export interface GroupTabMenuInput {
  readonly target: GroupTabMenuTarget;
  readonly groups: readonly WatchlistGroup[];
  readonly items: readonly WatchlistItem[];
  /** 任一动态分组正在刷新。 */
  readonly dynamicBusy: boolean;
  readonly locale: string;
  readonly t: Translate;
}

/** 一个图标。 */
function icon(node: typeof ArrowUp, size = 14): ReactElement {
  return createElement(node, { size, strokeWidth: 1.75, 'aria-hidden': true });
}

/** 颜色子项：色点；当前颜色在点里画勾。 */
function colorIcon(id: (typeof GROUP_COLORS)[number]['id'], current: boolean): ReactElement {
  return createElement(
    'span',
    {
      className: 'dsh-invest-watchlist-colordot',
      style: { background: GROUP_COLOR_HEX[id] },
      'aria-hidden': true,
    },
    current ? createElement(Check, { size: 9, strokeWidth: 3, 'aria-hidden': true }) : null,
  );
}

/**
 * 菜单条目。
 * @param input - 目标页签、当前文档与语言。
 * @returns 菜单条目；目标分组已不存在时为空数组。
 */
export function groupTabMenuEntries(input: GroupTabMenuInput): MenuEntry[] {
  const { target, groups, items, dynamicBusy, locale, t } = input;
  if (target.kind === 'all') {
    return [
      { id: GROUP_TAB_ACTION.createGroup, label: t('group.new'), icon: icon(Plus) },
      { id: GROUP_TAB_ACTION.createDynamic, label: t('group.createDynamic'), icon: icon(WandSparkles) },
      { id: GROUP_TAB_ACTION.importJson, label: t('group.import'), icon: icon(FileJson) },
      { type: 'separator', id: 'all-separator' },
      { id: GROUP_TAB_ACTION.manage, label: t('group.manage'), icon: icon(Settings2) },
    ];
  }
  if (target.kind === 'positions') {
    return [{ id: GROUP_TAB_ACTION.manage, label: t('group.manage'), icon: icon(Settings2) }];
  }

  const group = groups.find((one) => one.id === target.groupId);
  if (group === undefined) return [];
  const siblings = groupSiblings(groups, group);
  const at = siblings.findIndex((one) => one.id === group.id);
  const dynamic = group.dynamic !== undefined;
  const colorName = (id: (typeof GROUP_COLORS)[number]['id']): string => {
    const color = GROUP_COLORS.find((one) => one.id === id)!;
    return locale === 'en' ? color.en : color.zh;
  };

  return [
    {
      type: 'label',
      id: 'group-target',
      text: t('group.menuTarget', { name: group.name, n: groupMemberCount(groups, items, group.id) }),
    },
    ...(dynamic
      ? [
        {
          id: GROUP_TAB_ACTION.dynamicRefresh,
          label: dynamicBusy ? t('dynamic.refreshing') : t('dynamic.refresh'),
          icon: icon(RefreshCw),
          disabled: dynamicBusy,
        },
        {
          id: GROUP_TAB_ACTION.dynamicEdit,
          label: t('group.dynamicEdit'),
          icon: icon(WandSparkles),
          disabled: dynamicBusy,
        },
        { type: 'separator' as const, id: 'dynamic-separator' },
      ]
      : []),
    { id: GROUP_TAB_ACTION.rename, label: t('group.rename'), icon: icon(Pencil) },
    {
      id: GROUP_TAB_ACTION.color,
      label: t('group.color'),
      icon: icon(Palette),
      submenu: GROUP_COLORS.map((color) => ({
        id: `${GROUP_COLOR_ACTION_PREFIX}${color.id}`,
        label: colorName(color.id),
        icon: colorIcon(color.id, (group.color ?? 'accent') === color.id),
      })),
    },
    { type: 'separator', id: 'structure-separator' },
    {
      id: GROUP_TAB_ACTION.moveUp,
      label: t('group.moveUp'),
      icon: icon(ArrowUp),
      disabled: at <= 0,
    },
    {
      id: GROUP_TAB_ACTION.moveDown,
      label: t('group.moveDown'),
      icon: icon(ArrowDown),
      disabled: at < 0 || at >= siblings.length - 1,
    },
    {
      id: GROUP_TAB_ACTION.share,
      label: t('group.share'),
      icon: icon(Share2),
      submenu: [
        { id: GROUP_TAB_ACTION.shareMarkdown, label: t('group.copyMarkdown'), icon: icon(Copy) },
        { id: GROUP_TAB_ACTION.shareImage, label: t('group.shareImage'), icon: icon(ImageIcon) },
      ],
    },
    { type: 'separator', id: 'delete-separator' },
    {
      id: GROUP_TAB_ACTION.delete,
      label: t('group.delete'),
      icon: icon(Trash2),
      danger: true,
    },
    { id: GROUP_TAB_ACTION.manage, label: t('group.manage'), icon: icon(FolderCog) },
  ];
}
