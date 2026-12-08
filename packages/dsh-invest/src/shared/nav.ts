// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 一级导航的**用户偏好**：形状、校验与合并规则（双半共享）。
 *
 * 落盘位置是浏览器 `localStorage`（键 `dsh-invest:nav:v1`），与路径、dataset 快照
 * 这些查看偏好同一层：导航顺序与显隐是「这台机器上的我」，不该跟着工作区/账号/备份走
 * （见 `docs/architecture/13-layout-state.md`）。
 *
 * 这里刻意只有纯函数：`nav-storage.ts` 用 `normalizeNavPreferenceInput` 校验写入、
 * `normalizeNavPreferencesDocument` 读回，`mergeNavPreferences` 把「注册表里有什么」
 * 与「用户存了什么」合起来。三处共用一份规则，免得「界面顺序」和「落盘顺序」各说
 * 各话。
 *
 * @module dsh-invest/shared/nav
 */

/** payload 的形状版本（写进 localStorage 的 `schemaVersion`）。换形状时 +1。 */
export const NAV_PREFERENCE_SCHEMA_VERSION = 1;

/** 一次最多接受多少项：页面数量是插件数量级，不是用户数据量级。 */
export const MAX_NAV_PAGES = 200;

/** 页面 id 的最大长度（`ui.ensure` 的 path 也是它，短而稳定）。 */
export const MAX_NAV_ID_LENGTH = 128;

/** 一行落盘偏好。 */
export interface NavPreferenceRow {
  /** 稳定的页面 id（与 `ctx.invest.nav` 的注册 id、`ui.ensure` 的 path 同值）。 */
  readonly id: string;
  /** 在**完整列表**里的位置（0 起；隐藏项也占位）。 */
  readonly position: number;
  /** 是否出现在导航组里。 */
  readonly visible: boolean;
  /** 最后一次保存的时刻（epoch ms）。 */
  readonly updatedAt: number;
}

/** GET/PUT 的响应信封。 */
export interface NavPreferencesDocument {
  readonly schemaVersion: typeof NAV_PREFERENCE_SCHEMA_VERSION;
  /** 按 position 升序。未知 id（插件暂时缺席）也保留，重装后还能恢复。 */
  readonly pages: readonly NavPreferenceRow[];
  /** 所有行的最大 updatedAt；空表为 0。 */
  readonly updatedAt: number;
}

/** PUT 时客户端提交的一项。 */
export interface NavPreferenceInput {
  readonly id: string;
  readonly visible: boolean;
}

/** 合并时只认识这两个字段：注册表条目与提交项的共同切面。 */
export interface NavEntryLike {
  readonly id: string;
  /** 注册顺序的兜底权重（新页面排在已保存项之后）。 */
  readonly order?: number;
}

/** 合并结果：按最终顺序排列，每项带显隐。 */
export interface OrderedNavPage {
  readonly id: string;
  readonly visible: boolean;
}

/** 非负整数收窄。 */
function countOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : undefined;
}

/**
 * 页面 id 收窄：去空白、限长、拒绝控制字符。
 *
 * 不做「只允许字母数字」这种过窄的规则：插件可能用 `plugin:page`，而路径本来
 * 就允许 `/`。这里只拒绝会破坏日志/传输的字符。
 * @param value - 外来值。
 * @returns 规范 id，或 undefined。
 */
export function normalizeNavId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const id = value.trim();
  if (id === '' || id.length > MAX_NAV_ID_LENGTH) return undefined;
  // eslint-disable-next-line no-control-regex -- 控制字符必须拒绝
  if (/[\u0000-\u001f\u007f\s]/.test(id)) return undefined;
  return id;
}

/**
 * 读一份 GET 响应（或从数据库读出的行）。
 *
 * 坏行逐条丢掉，不因一行坏数据让整个导航回到出厂顺序；重复 id 以**后一条**为准
 * （与 `Map` 的覆盖语义一致），随后按 position 排序。
 * @param value - `{ schemaVersion, pages, updatedAt }` 或任意形状。
 * @returns 规整后的文档；完全认不出时是空表。
 */
export function normalizeNavPreferencesDocument(value: unknown): NavPreferencesDocument {
  const record = typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  const rows = Array.isArray(record['pages']) ? record['pages'] : [];
  const byId = new Map<string, NavPreferenceRow>();
  for (const raw of rows) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;
    const item = raw as Record<string, unknown>;
    const id = normalizeNavId(item['id']);
    const position = countOf(item['position']);
    if (id === undefined || position === undefined) continue;
    if (typeof item['visible'] !== 'boolean') continue;
    byId.set(id, {
      id,
      position,
      visible: item['visible'],
      updatedAt: countOf(item['updatedAt']) ?? 0,
    });
  }
  const pages = [...byId.values()].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
  const updatedAt = pages.reduce((max, row) => Math.max(max, row.updatedAt), 0);
  return { schemaVersion: NAV_PREFERENCE_SCHEMA_VERSION, pages, updatedAt };
}

/** PUT 的校验结果。 */
export type NavPreferenceInputResult =
  | { readonly ok: true; readonly pages: readonly NavPreferenceInput[] }
  | { readonly ok: false; readonly message: string };

/**
 * 校验 PUT 请求体。
 *
 * 与 GET 的「坏行丢掉」不同：写请求必须**整体拒绝**。静默丢掉用户刚点的某一项
 * 会表现成「确认了但没保存」，而用户没有办法知道是哪一项。
 * @param value - 请求体（任意形状）。
 * @returns 通过时是页面数组（数组顺序即保存顺序），否则是一句可显示的原因。
 */
export function normalizeNavPreferenceInput(value: unknown): NavPreferenceInputResult {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ok: false, message: '请求体必须是 JSON 对象。' };
  }
  const rows = (value as Record<string, unknown>)['pages'];
  if (!Array.isArray(rows)) return { ok: false, message: '缺 pages 数组。' };
  if (rows.length > MAX_NAV_PAGES) {
    return { ok: false, message: `页面太多（最多 ${MAX_NAV_PAGES} 项）。` };
  }
  const seen = new Set<string>();
  const pages: NavPreferenceInput[] = [];
  for (const raw of rows) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      return { ok: false, message: 'pages 里每一项都必须是对象。' };
    }
    const item = raw as Record<string, unknown>;
    const id = normalizeNavId(item['id']);
    if (id === undefined) return { ok: false, message: '页面 id 非法。' };
    if (typeof item['visible'] !== 'boolean') {
      return { ok: false, message: `页面 ${id} 的 visible 必须是布尔值。` };
    }
    if (seen.has(id)) return { ok: false, message: `页面 ${id} 重复。` };
    seen.add(id);
    pages.push({ id, visible: item['visible'] });
  }
  return { ok: true, pages };
}

/**
 * 把「注册了哪些页面」与「用户存了什么」合起来。
 *
 * 规则：
 *  · 已保存的项按 `position` 排序，显隐照用户的选择；
 *  · 新页面（没有保存过）排在所有已保存项之后，按注册顺序，默认显示；
 *  · 两条同 position 时按注册顺序（坏库/旧版本手改过的库）；
 *  · **全部隐藏时 fail open**：显示全部。否则导航组会变成一条空 rail，连长按
 *    打开设置的入口都没有了。
 * @param entries - 导航注册表的条目（顺序即注册顺序）。
 * @param pages - 落盘偏好（可空）。
 * @returns 最终顺序与显隐。
 */
export function mergeNavPreferences(
  entries: readonly NavEntryLike[],
  pages: readonly NavPreferenceRow[],
): readonly OrderedNavPage[] {
  if (entries.length === 0) return [];
  const saved = new Map(pages.map((row) => [row.id, row]));
  const maxPosition = pages.reduce((max, row) => Math.max(max, row.position), -1);

  const ordered: Array<OrderedNavPage & { readonly fallback: number }> = [];
  entries.forEach((entry, index) => {
    const row = saved.get(entry.id);
    ordered.push({
      id: entry.id,
      visible: row?.visible ?? true,
      fallback: index,
    });
  });

  // 排序键：已保存项用 position；新项用「注册顺序的尾部」。
  const keyOf = (item: OrderedNavPage & { readonly fallback: number }): number => {
    const row = saved.get(item.id);
    return row === undefined ? maxPosition + 1 + item.fallback : row.position;
  };
  ordered.sort((a, b) => keyOf(a) - keyOf(b) || a.fallback - b.fallback);

  const visible = ordered.filter((item) => item.visible);
  if (visible.length === 0) {
    return ordered.map((item) => ({ id: item.id, visible: true }));
  }
  return ordered.map((item) => ({ id: item.id, visible: item.visible }));
}
