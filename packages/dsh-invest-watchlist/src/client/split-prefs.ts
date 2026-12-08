// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 宽屏主从布局的分栏比例(自选面本地偏好)。
 *
 * 存的是**左侧占比的整数百分比**,不是像素:面板宽度会随侧栏折叠/拖拽变,
 * 像素值在 600px 与 1600px 下含义完全不同。夹取在读取时也做一次 —— 手改
 * localStorage、旧版本写入的越界值都不该让某一侧归零。
 *
 * @module dsh-invest-watchlist/client/split-prefs
 */

/** localStorage 键。 */
export const SPLIT_STORAGE_KEY = 'dsh-invest-watchlist:split:v1';

/** 默认左侧占比。列表比详情略宽,因为表格是主要的扫视面。 */
export const SPLIT_DEFAULT_PCT = 58;

/** 左侧最小占比:再窄就只剩一列数字,不构成「自选列表」。 */
export const SPLIT_MIN_PCT = 34;

/** 左侧最大占比:右侧详情至少要留下盘口的几档。 */
export const SPLIT_MAX_PCT = 78;

/**
 * 把任意数夹到合法区间。
 * @param value - 目标百分比。
 * @returns 区间内的整数百分比;非有限数退回默认值。
 */
export function clampSplitPct(value: number): number {
  if (!Number.isFinite(value)) return SPLIT_DEFAULT_PCT;
  return Math.round(Math.min(SPLIT_MAX_PCT, Math.max(SPLIT_MIN_PCT, value)));
}

/**
 * 读已保存的比例。
 * @returns 整数百分比;存储不可用/内容不认识时是默认值。
 */
export function readSplitPct(): number {
  try {
    const raw = globalThis.localStorage?.getItem(SPLIT_STORAGE_KEY);
    if (raw === null || raw === undefined || raw.trim() === '') return SPLIT_DEFAULT_PCT;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? clampSplitPct(parsed) : SPLIT_DEFAULT_PCT;
  } catch {
    return SPLIT_DEFAULT_PCT;
  }
}

/**
 * 保存比例。失败(隐私模式/配额满)只返回 false,不影响当前会话里的拖动。
 * @param value - 目标百分比。
 * @returns 是否写入成功。
 */
export function writeSplitPct(value: number): boolean {
  try {
    globalThis.localStorage?.setItem(SPLIT_STORAGE_KEY, String(clampSplitPct(value)));
    return true;
  } catch {
    return false;
  }
}
