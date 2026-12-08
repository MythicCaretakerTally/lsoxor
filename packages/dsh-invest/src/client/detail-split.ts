// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 标的详情宽屏分栏：左侧图表占比的夹取与浏览器落盘。
 *
 * 存的是**左侧占比的整数百分比**而不是像素：详情页宽度会随侧栏折叠、窗口拖动
 * 变，同一个像素值在 900 与 1600 下含义完全不同。静态区间之外还要按当前宽度
 * 再夹一次（见 `detailSplitBounds`），否则拖到 65% 后把窗口缩窄，右侧 tab
 * 会被压成一条缝。
 *
 * 键名带 `v1`：换形状时换键，不猜旧 JSON。
 *
 * @module dsh-invest/client/detail-split
 */

/** localStorage 键。 */
export const DETAIL_SPLIT_STORAGE_KEY = 'dsh-invest:detail-split:v1';

/** 默认左侧占比：图表是主面，tab 是辅面。 */
export const DETAIL_SPLIT_DEFAULT_PCT = 60;

/** 静态区间；真正的上下限还要看当前宽度。 */
export const DETAIL_SPLIT_MIN_PCT = 34;
export const DETAIL_SPLIT_MAX_PCT = 72;

/** 宽屏分栏的容器宽度阈值（与样式表里的 @container 同值）。 */
export const DETAIL_SPLIT_WIDE_MIN_PX = 900;

/** 中间分隔条占的宽度。 */
export const DETAIL_SPLIT_HANDLE_PX = 12;

/** 左侧图表的最小像素宽度。 */
export const DETAIL_CHART_MIN_PX = 320;

/** 右侧 tab 区的最小像素宽度。 */
export const DETAIL_SIDE_MIN_PX = 300;

/** 一次夹取允许的百分比区间。 */
export interface DetailSplitBounds {
  readonly min: number;
  readonly max: number;
}

/**
 * 按容器宽度算这次允许的百分比区间。
 * @param width - 分栏容器的内容宽度（px）；未知时传 0。
 * @returns 闭区间；宽度不够宽屏阈值时退回静态区间。
 */
export function detailSplitBounds(width: number): DetailSplitBounds {
  if (!Number.isFinite(width) || width < DETAIL_SPLIT_WIDE_MIN_PX) {
    return { min: DETAIL_SPLIT_MIN_PCT, max: DETAIL_SPLIT_MAX_PCT };
  }
  const dynamicMin = Math.ceil((DETAIL_CHART_MIN_PX / width) * 100);
  const dynamicMax = Math.floor(((width - DETAIL_SPLIT_HANDLE_PX - DETAIL_SIDE_MIN_PX) / width) * 100);
  const min = Math.max(DETAIL_SPLIT_MIN_PCT, dynamicMin);
  const max = Math.min(DETAIL_SPLIT_MAX_PCT, dynamicMax);
  // 阈值附近两个下界可能交叠；交叠时宁可退回静态区间，也不给出 min > max。
  return min <= max ? { min, max } : { min: DETAIL_SPLIT_MIN_PCT, max: DETAIL_SPLIT_MAX_PCT };
}

/**
 * 把任意数夹到合法区间。
 * @param value - 目标百分比。
 * @param width - 分栏容器宽度；未知时传 0。
 * @returns 区间内的整数百分比；非有限数退回默认值。
 */
export function clampDetailSplit(value: number, width = 0): number {
  if (!Number.isFinite(value)) return DETAIL_SPLIT_DEFAULT_PCT;
  const { min, max } = detailSplitBounds(width);
  return Math.round(Math.min(max, Math.max(min, value)));
}

/**
 * 读已保存的占比。
 * @returns 整数百分比；存储不可用或内容不认识时是默认值。
 */
export function readDetailSplitPct(): number {
  try {
    const raw = globalThis.localStorage?.getItem(DETAIL_SPLIT_STORAGE_KEY);
    if (raw === null || raw === undefined || raw.trim() === '') return DETAIL_SPLIT_DEFAULT_PCT;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? clampDetailSplit(parsed) : DETAIL_SPLIT_DEFAULT_PCT;
  } catch {
    return DETAIL_SPLIT_DEFAULT_PCT;
  }
}

/**
 * 保存占比。失败（隐私模式 / 配额满）只返回 false，不影响当前会话里的拖动。
 * @param value - 目标百分比。
 * @returns 是否写入成功。
 */
export function writeDetailSplitPct(value: number): boolean {
  try {
    globalThis.localStorage?.setItem(DETAIL_SPLIT_STORAGE_KEY, String(clampDetailSplit(value)));
    return true;
  } catch {
    return false;
  }
}
