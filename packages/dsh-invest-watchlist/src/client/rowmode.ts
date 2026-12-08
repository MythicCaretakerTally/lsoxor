// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 行模式 / 分组的本地状态(与用户选中的「行怎么画」)。
 *
 * ## 为什么不进宿主设置
 *
 * 宿主设置面(`src/shared/prefs.ts` 的 `PREF_FIELDS` + 核心的 Config schema)是
 * **跨插件契约**:加一个字段要同时改核心 schema、双语文案与逐项比对用例。行模式
 * 只影响这张表的画法,不会改变任何数据或其它插件的读法,所以按「本地面板偏好」
 * 处理 —— 与 `showIcons`/`hotbar` 同类,不进那条契约。
 *
 * 持久化选 `localStorage` 而不是会话内存:换一个 tab/刷新页面之后,用户刚选好的
 * 「按交易场所分组」不该自己变回平表。`localStorage` 在任何 JS 沙箱里都可能缺席
 * (隐私模式、被禁用的第三方上下文),所有读写都失败开放到默认值。
 *
 * @module dsh-invest-watchlist/client/rowmode
 */

/** 行的画法。 */
export type RowMode = 'normal' | 'aggregated';

/**
 * 分组方式。
 *
 * `section` / `sector` 是既有产品里的两个分组项,但当前 provider 没有任何板块/
 * 行业元数据 —— 它们只会落到同一个诚实的「未分类」桶,不伪造分类。
 */
export type GroupMode = 'none' | 'section' | 'asset' | 'venue' | 'market' | 'sector' | 'manual';

/** 一份行视图偏好。 */
export interface RowView {
  readonly mode: RowMode;
  readonly group: GroupMode;
}

/** 两个枚举的取值(校验与菜单渲染共用,避免列表写两遍)。 */
export const ROW_MODES: readonly RowMode[] = ['normal', 'aggregated'];

/** 分组方式的取值(菜单里的顺序也在这里)。 */
export const GROUP_MODES: readonly GroupMode[] = [
  'none',
  'section',
  'asset',
  'venue',
  'market',
  'sector',
  'manual',
];

/** 缺省:平表、不分组 —— 与引入这一层之前的行为完全一致。 */
export const DEFAULT_ROW_VIEW: RowView = { mode: 'normal', group: 'none' };

/** `localStorage` 里的一格;带前缀,不跟宿主或别的插件抢键。 */
export const ROW_VIEW_STORAGE_KEY = 'dsh-invest-watchlist:row-view';

/**
 * 取 `localStorage`,拿不到就 null。
 *
 * `globalThis.localStorage` 的**读取本身**在部分环境里会抛(SecurityError),所以
 * 连读属性都要包在 try 里。
 * @returns 可用的存储,或 null。
 */
function storageOrNull(): Storage | null {
  try {
    const storage = globalThis.localStorage;
    return typeof storage?.getItem === 'function' ? storage : null;
  } catch {
    return null;
  }
}

/**
 * 把任意输入折成一个合法偏好。
 *
 * 未知取值降级到默认值而不是报错:localStorage 里可能是旧版本或别的分支写下的
 * 值,一份坏偏好不该让面板打不开。
 * @param value - 解析后的 JSON 或任意输入。
 * @returns 合法偏好。
 */
export function normalizeRowView(value: unknown): RowView {
  if (value === null || typeof value !== 'object') return DEFAULT_ROW_VIEW;
  const record = value as Record<string, unknown>;
  const mode = ROW_MODES.includes(record['mode'] as RowMode)
    ? record['mode'] as RowMode
    : DEFAULT_ROW_VIEW.mode;
  const group = GROUP_MODES.includes(record['group'] as GroupMode)
    ? record['group'] as GroupMode
    : DEFAULT_ROW_VIEW.group;
  return { mode, group };
}

/**
 * 读本地面板偏好。没有存储、没有值、值坏掉都返回默认值。
 * @param storage - 存储(缺省取 `localStorage`)。
 * @returns 合法偏好。
 */
export function readRowView(storage: Storage | null = storageOrNull()): RowView {
  if (storage === null) return DEFAULT_ROW_VIEW;
  try {
    const raw = storage.getItem(ROW_VIEW_STORAGE_KEY);
    if (raw === null || raw === '') return DEFAULT_ROW_VIEW;
    return normalizeRowView(JSON.parse(raw));
  } catch {
    return DEFAULT_ROW_VIEW;
  }
}

/**
 * 写本地面板偏好。写失败(配额满/隐私模式)不影响内存里的当前状态。
 * @param view - 偏好。
 * @param storage - 存储(缺省取 `localStorage`)。
 */
export function writeRowView(view: RowView, storage: Storage | null = storageOrNull()): void {
  if (storage === null) return;
  try {
    storage.setItem(ROW_VIEW_STORAGE_KEY, JSON.stringify(normalizeRowView(view)));
  } catch {
    /* 隐私模式/配额满:本次会话仍按内存里的值画,下次打开回到默认。 */
  }
}
