/**
 * 表格的**呈现**偏好(外观 + 工具栏 + 开屏分组):符号/涨跌上色、列宽、工具栏
 * 显隐与顺序、打开时先选中哪个分组。
 *
 * ## 为什么不进宿主设置
 *
 * 与 `rowmode.ts` 同一条理由:宿主设置面是**跨插件契约**(加字段要同时改核心
 * schema、双语文案与逐项比对用例),而这里每一项只改变这张表怎么画,不改变任何
 * 数据或别的插件的读法。所以按「本地面板偏好」处理,落 `localStorage`。
 *
 * `localStorage` 在任何 JS 沙箱里都可能缺席(隐私模式、被禁用的第三方上下文),
 * 也可能读属性就抛(SecurityError)。所有读写都失败开放到默认值:一份坏偏好
 * 不该把整个面板变成打不开。
 *
 * @module dsh-invest-watchlist/client/table-prefs
 */

/** 币种图标的画法。 */
export type IconStyle = 'show' | 'hide' | 'monochrome';

/** 图标的取值(校验与分段按钮共用,列表只写一遍)。 */
export const ICON_STYLES: readonly IconStyle[] = ['show', 'hide', 'monochrome'];

/**
 * 工具栏上可显隐、可排序的控件。
 *
 * 键名同时是根节点的 CSS 类后缀(`hotbar-no-<key>`)与设置面板的行标识,
 * 所以它是运行期契约。
 */
export type HotbarKey = 'group' | 'search' | 'filter' | 'rowmode' | 'columns' | 'more';

/** 工具栏键的**默认顺序**:也是「缺的键补在哪里」的依据。 */
export const HOTBAR_KEYS: readonly HotbarKey[] = [
  'group',
  'search',
  'filter',
  'rowmode',
  'columns',
  'more',
];

/** 每个工具栏控件的显隐。 */
export interface HotbarVisibility {
  group: boolean;
  search: boolean;
  filter: boolean;
  rowmode: boolean;
  columns: boolean;
  more: boolean;
}

/** 一份表格呈现偏好。 */
export interface TablePrefs {
  iconStyle: IconStyle;
  fullNames: boolean;
  symbolPanel: boolean;
  resizable: boolean;
  colorBySign: boolean;
  colorStrength: boolean;
  redNegativeFunding: boolean;
  candleColors: boolean;
  summaryRow: boolean;
  hotbar: HotbarVisibility;
  hotbarOrder: readonly HotbarKey[];
  /** 用户拖过的列宽(键是列 id);没拖过的列不在这里。 */
  columnWidths: Record<string, number>;
  /**
   * 「首先打开」的分组 id;空串 = 全部(没有选过)。
   *
   * 存的是**分组 id 而不是名字**:名字可以改,id 不可复用。分组被删掉之后这里会
   * 留着一个孤儿 id —— 表面在挂载时发现指不到任何分组就回到「全部」,但**不**把
   * 这条过期值写掉:这份偏好的存储键是 origin 级共享的,而分组 id 只属于某一份
   * 文档(工作区文件),在一个窗口里清它就会抹掉另一个窗口的选择。
   */
  openGroupId: string;
}

/**
 * 缺省:配色与引入这一层之前完全一致(符号按涨跌上色,其余四种不上色)。
 *
 * 汇总行是例外:设计稿里是 ON,它只是**多一行**,
 * 不改变已有数字的画法 —— 默认关掉会让面板与设计稿看起来不是同一个东西。
 */
export const DEFAULT_TABLE_PREFS: TablePrefs = {
  iconStyle: 'show',
  // 名称优先:上游只认 ticker 的源(腾讯 A 股)没有名字可显示,只有条目自带的
  // name 能补;默认关掉等于每一行都只剩代码。
  fullNames: true,
  symbolPanel: true,
  resizable: true,
  colorBySign: true,
  colorStrength: false,
  redNegativeFunding: false,
  candleColors: false,
  summaryRow: true,
  hotbar: { group: true, search: true, filter: true, rowmode: true, columns: true, more: true },
  hotbarOrder: HOTBAR_KEYS,
  columnWidths: {},
  openGroupId: '',
};

/** `localStorage` 里的一格;带前缀,不跟宿主或别的插件抢键。 */
export const TABLE_PREFS_STORAGE_KEY = 'dsh-invest-watchlist:table-prefs';

/** 逐字段回退时要遍历的布尔字段(漏一个就是「存了但读不回来」)。 */
const BOOLEAN_FIELDS = [
  'fullNames',
  'symbolPanel',
  'resizable',
  'colorBySign',
  'colorStrength',
  'redNegativeFunding',
  'candleColors',
  'summaryRow',
] as const satisfies readonly (keyof TablePrefs)[];

/** 布尔字段名。 */
type BooleanField = (typeof BOOLEAN_FIELDS)[number];

/** 是不是一个可以按 key 读的对象(数组与 null 都不算)。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 是不是一个合法的工具栏键。 */
function isHotbarKey(value: unknown): value is HotbarKey {
  return typeof value === 'string' && (HOTBAR_KEYS as readonly string[]).includes(value);
}

/**
 * 默认偏好的**副本**。
 *
 * 类型上字段可写(与 `rowmode.ts` 的 `RowView` 同款,调用方按不可变用),所以
 * 返回共享常量就等于把导出对象暴露给某个调用方的就地修改 —— 之后所有「默认」
 * 都跟着变了,而这类污染在测试里表现为随机顺序的失败。
 * @returns 新的一份默认偏好。
 */
function defaultPrefs(): TablePrefs {
  return {
    ...DEFAULT_TABLE_PREFS,
    hotbar: { ...DEFAULT_TABLE_PREFS.hotbar },
    hotbarOrder: [...DEFAULT_TABLE_PREFS.hotbarOrder],
  };
}

/** 取 `localStorage`,拿不到就 null(读属性本身也可能抛)。 */
function storageOrNull(): Storage | null {
  try {
    const storage = globalThis.localStorage;
    return typeof storage?.getItem === 'function' ? storage : null;
  } catch {
    return null;
  }
}

/** 工具栏显隐:缺的键补默认,写坏的值退回默认。 */
function normalizeHotbar(value: unknown): HotbarVisibility {
  const record = isRecord(value) ? value : {};
  const hotbar = {} as HotbarVisibility;
  for (const key of HOTBAR_KEYS) {
    const entry = record[key];
    hotbar[key] = typeof entry === 'boolean' ? entry : DEFAULT_TABLE_PREFS.hotbar[key];
  }
  return hotbar;
}

/**
 * 工具栏顺序:去重、丢掉未知键,再把缺的键按默认顺序补在后面。
 *
 * 补键不是锦上添花:顺序是用户唯一能改的东西,而键集合会随版本增加。少了这一步,
 * 旧存储里的一份顺序会让新版本的按钮**永远不出现**;重复键则会把同一个控件画两遍
 * (搜索框出现两个,两个都收同一份 state)。
 * @param value - 解析后的 JSON 或任意输入。
 * @returns 每个键恰好出现一次的完整顺序。
 */
function normalizeHotbarOrder(value: unknown): readonly HotbarKey[] {
  const order: HotbarKey[] = [];
  if (Array.isArray(value)) {
    for (const entry of value) {
      if (!isHotbarKey(entry) || order.includes(entry)) continue;
      order.push(entry);
    }
  }
  for (const key of HOTBAR_KEYS) {
    if (!order.includes(key)) order.push(key);
  }
  return order;
}

/**
 * 把任意输入折成一个合法偏好。
 *
 * 未知取值降级到默认值而不是报错:存储里可能是旧版本或别的分支写下的值。
 * @param value - 解析后的 JSON 或任意输入。
 * @returns 合法偏好(新对象,不与入参共享引用)。
 */
export function normalizeTablePrefs(value: unknown): TablePrefs {
  if (!isRecord(value)) return defaultPrefs();
  const iconStyle = ICON_STYLES.includes(value['iconStyle'] as IconStyle)
    ? value['iconStyle'] as IconStyle
    : DEFAULT_TABLE_PREFS.iconStyle;
  const booleans = {} as Record<BooleanField, boolean>;
  for (const field of BOOLEAN_FIELDS) {
    const entry = value[field];
    booleans[field] = typeof entry === 'boolean' ? entry : DEFAULT_TABLE_PREFS[field];
  }
  return {
    iconStyle,
    ...booleans,
    hotbar: normalizeHotbar(value['hotbar']),
    hotbarOrder: normalizeHotbarOrder(value['hotbarOrder']),
    columnWidths: normalizeColumnWidths(value['columnWidths']),
    // 只认字符串:分组 id 由持久化层分配,数字/null 都只能是别的版本写坏的值。
    openGroupId: typeof value['openGroupId'] === 'string'
      ? value['openGroupId']
      : DEFAULT_TABLE_PREFS.openGroupId,
  };
}

/** 拖动列宽的下限/上限(与表头 resizer 的实际可拖范围一致)。 */
const MIN_COLUMN_WIDTH = 16;
const MAX_COLUMN_WIDTH = 2000;

/**
 * 列宽只收合理区间内的整数;别的版本写坏的值直接丢掉,而不是把表撑坏。
 * @param value - 解析后的 JSON 字段。
 * @returns 列 id → 宽度。
 */
function normalizeColumnWidths(value: unknown): Record<string, number> {
  if (!isRecord(value)) return {};
  const out: Record<string, number> = {};
  for (const [key, raw] of Object.entries(value)) {
    if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
    const width = Math.round(raw);
    if (width < MIN_COLUMN_WIDTH || width > MAX_COLUMN_WIDTH) continue;
    out[key] = width;
  }
  return out;
}

/**
 * 读呈现偏好。没有存储、没有值、值坏掉都返回默认值。
 * @param storage - 存储(缺省取 `localStorage`)。
 * @returns 合法偏好。
 */
export function readTablePrefs(storage: Storage | null = storageOrNull()): TablePrefs {
  if (storage === null) return defaultPrefs();
  try {
    const raw = storage.getItem(TABLE_PREFS_STORAGE_KEY);
    if (raw === null || raw === '') return defaultPrefs();
    return normalizeTablePrefs(JSON.parse(raw));
  } catch {
    return defaultPrefs();
  }
}

/**
 * 写呈现偏好。写失败(配额满/隐私模式)不影响内存里的当前状态。
 * @param prefs - 偏好。
 * @param storage - 存储(缺省取 `localStorage`)。
 */
export function writeTablePrefs(prefs: TablePrefs, storage: Storage | null = storageOrNull()): void {
  if (storage === null) return;
  try {
    storage.setItem(TABLE_PREFS_STORAGE_KEY, JSON.stringify(normalizeTablePrefs(prefs)));
  } catch {
    /* 隐私模式/配额满:本次会话仍按内存里的值画,下次打开回到默认。 */
  }
}

/**
 * 当前快照(延迟读到存储)。
 *
 * `null` = 还没读过。读到之后一直复用同一份对象 —— `useSyncExternalStore` 要求
 * 两次通知之间 `getSnapshot()` 返回同一个引用,每次现读 `localStorage` 会让 React
 * 认为状态一直在变,最终撞上「getSnapshot should be cached」并无限重渲染。
 */
let snapshot: TablePrefs | null = null;

/**
 * 同一页面里每个挂载的表面都在这里订阅。
 *
 * 一份 tab + 一个工作台窗口会同时挂两个表面(US-4)。之前每个表面各持一份
 * `useState`,写盘时整份覆盖:后写的那个把先写的改动静默抹掉,刷新后又「退回」
 * 到某一方的旧值。共享这一个 store 之后,写入与重画都只有一条路径。
 */
const listeners = new Set<() => void>();

/** 字段逐个比较(够用且不用序列化);顺序表逐项比。 */
function sameTablePrefs(a: TablePrefs, b: TablePrefs): boolean {
  return a.iconStyle === b.iconStyle
    && BOOLEAN_FIELDS.every((field) => a[field] === b[field])
    && a.openGroupId === b.openGroupId
    && HOTBAR_KEYS.every((key) => a.hotbar[key] === b.hotbar[key])
    && a.hotbarOrder.length === b.hotbarOrder.length
    && a.hotbarOrder.every((key, index) => key === b.hotbarOrder[index]);
}

/**
 * 读当前呈现偏好。第一次调用读存储,之后返回同一份快照。
 * @returns 合法偏好(不要就地改它)。
 */
export function getTablePrefsSnapshot(): TablePrefs {
  snapshot ??= readTablePrefs();
  return snapshot;
}

/**
 * 订阅呈现偏好的变化。
 * @param listener - 变更回调。
 * @returns 取消订阅。
 */
export function subscribeTablePrefs(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/**
 * 改呈现偏好:与**最新的**当前值合并、归一化、只写一次盘、通知所有表面。
 *
 * 合并必须发生在 store 里而不是调用方手里:两个表面各自拿着渲染时的那一份
 * 去 `{ ...prefs, ...patch }`,就会把对方刚写下的字段整份盖回旧值。
 * @param patch - 要改的字段(其余字段保持当前值)。
 * @returns 归一化后的新快照。
 */
export function setTablePrefs(patch: Partial<TablePrefs>): TablePrefs {
  const current = getTablePrefsSnapshot();
  const next = normalizeTablePrefs({ ...current, ...patch });
  // 没变就不写、不通知:一次空拖动/重复选中不该产生一次写盘与一轮重渲染。
  if (sameTablePrefs(current, next)) return current;
  snapshot = next;
  writeTablePrefs(next);
  for (const listener of [...listeners]) listener();
  return next;
}

/**
 * 丢掉内存里的快照,下次读重新取存储。
 *
 * 只给测试用:存储键是 origin 级共享的,生产代码没有「清空偏好」这个动作
 * (清掉会连带抹掉另一个窗口的选择)。
 */
export function resetTablePrefsStoreForTests(): void {
  snapshot = null;
}
