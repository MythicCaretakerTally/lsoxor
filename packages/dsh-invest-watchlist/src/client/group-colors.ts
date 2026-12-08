// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 分组颜色：管理页与页签右键菜单共用。
 *
 * @module dsh-invest-watchlist/client/group-colors
 */

import type { WatchlistGroup } from 'dsh-invest/client/service';

/** 分组颜色 token（与核心类型一致）。 */
export type GroupColor = NonNullable<WatchlistGroup['color']>;

/** 可选颜色与两种语言的名字。 */
export const GROUP_COLORS: ReadonlyArray<{ readonly id: GroupColor; readonly zh: string; readonly en: string }> = [
  { id: 'accent', zh: '强调', en: 'Accent' },
  { id: 'blue', zh: '蓝', en: 'Blue' },
  { id: 'green', zh: '绿', en: 'Green' },
  { id: 'red', zh: '红', en: 'Red' },
  { id: 'muted', zh: '灰', en: 'Muted' },
];

/** token → 色点。 */
export const GROUP_COLOR_HEX: Readonly<Record<GroupColor, string>> = {
  accent: '#4d8dff',
  blue: '#3b82f6',
  green: '#0ecb81',
  red: '#f6465d',
  muted: '#8a8f98',
};
