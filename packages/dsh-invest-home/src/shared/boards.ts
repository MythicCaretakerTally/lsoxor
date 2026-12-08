/**
 * 首页的卡片面。热榜已改为分类榜单页，客户端只剩发现面；`hotboard` 只保留在布局
 * 存储/旧 API 里，兼容已落库的布局行。
 *
 * @module dsh-invest-home/shared/boards
 */

/** 一个卡片面。 */
export type HomeBoard = 'discover' | 'hotboard';

/** 全部板面。 */
export const HOME_BOARDS: readonly HomeBoard[] = Object.freeze(['discover']);

/** 缺省板面:布局补丁/读取不带 board 时按发现页(旧客户端的语义)。 */
export const DEFAULT_HOME_BOARD: HomeBoard = 'discover';

/**
 * 收窄一个板面。
 * @param value - wire/参数里的值。
 * @returns 合法板面;认不出时 undefined(调用方决定是缺省还是 400)。
 */
export function homeBoardOf(value: unknown): HomeBoard | undefined {
  return value === 'discover' || value === 'hotboard' ? value : undefined;
}
