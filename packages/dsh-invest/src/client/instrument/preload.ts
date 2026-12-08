/**
 * 详情 tab 的预热计划：当前 tab 左右各一个（回绕）。
 *
 * 这里只算 id；延迟、挂载与取数分别在 View / controller。纯函数让「延迟多久、
 * 预热谁」不依赖 React 生命周期就能测。
 *
 * @module dsh-invest/client/instrument/preload
 */

/** 切换 tab 后等多久再挂相邻正文；先让当前 tab 自己把首屏数据取回来。 */
export const DETAIL_TAB_WARM_DELAY_MS = 500;

interface TabIdLike {
  readonly id: string;
}

/**
 * 当前 tab 的相邻 tab（左右各一，回绕）。
 * @param tabs - 按显示顺序排好的 tab。
 * @param currentId - 当前 tab。
 * @returns 相邻 id；单 tab 或找不到当前 tab 时为空。
 */
export function adjacentTabIds(tabs: readonly TabIdLike[], currentId: string): readonly string[] {
  const at = tabs.findIndex((tab) => tab.id === currentId);
  if (at < 0 || tabs.length < 2) return [];
  const out: string[] = [];
  for (const step of [-1, 1]) {
    const id = tabs[(at + step + tabs.length) % tabs.length]?.id;
    if (id !== undefined && id !== currentId && !out.includes(id)) out.push(id);
  }
  return out;
}
