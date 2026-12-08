// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `watchlist.json` 的解析、校验与版本迁移。
 *
 * 这个文件只做**纯函数**:拿到 `JSON.parse` 出来的未知值,要么给出一份规整的
 * `WatchlistDocument`,要么给出一句能定位问题的错误。文件 IO 在 `store.ts`。
 *
 * ## 三条不变量
 *
 * 1. **未知字段保留**。用户/未来版本写在文档里的字段,我们读不懂也不该丢掉 ——
 *    丢掉之后下一次写入就把它们永久删了。
 * 2. **价格字段一律 `invalid`**。不「清洗后保留」:清洗意味着我们承认文档里
 *    可以出现价格,而它会在下一次有人把它当数字读时变成一个可信的假数字。
 * 3. **版本不猜**。只读当前版本(3);更老的版本返回 `invalid` 并**不写**,
 *    更新的版本返回 `not-implemented`。
 *
 * @module dsh-invest/host/watchlist/shape
 */

import { MARKET_FAMILIES, instrumentRefKey, marketOfKey } from '../../shared/invest/identity.ts';
import {
  WATCHLIST_LIMITS,
  WATCHLIST_SCHEMA_VERSION,
  findPriceField,
  type WatchlistColumnView,
  type WatchlistDocument,
  type WatchlistDynamicGroup,
  type WatchlistDynamicRefresh,
  type WatchlistDynamicStatus,
  type WatchlistGroup,
  type WatchlistGroupColor,
  type WatchlistItem,
  type WatchlistView,
} from '../../shared/watchlist.ts';

/** 分组合法颜色。 */
const GROUP_COLORS: readonly WatchlistGroupColor[] = ['accent', 'blue', 'green', 'red', 'muted'];

/** 默认分组 id。稳定 id:界面按它做「全部/默认组」的回落。 */
export const DEFAULT_GROUP_ID = 'g-default';

/** 列宽的允许区间;越界时**夹住**而不是拒绝(旧文档里的怪值不该让整份文档打不开)。 */
export const COLUMN_WIDTH_MIN = 40;
export const COLUMN_WIDTH_MAX = 600;

/** 解析结论。 */
export type WatchlistParseResult =
  | { readonly ok: true; readonly doc: WatchlistDocument }
  | {
      readonly ok: false;
      readonly code: 'invalid' | 'not-implemented' | 'too-large';
      readonly message: string;
    };

/** 普通对象(数组与 null 不算)。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 非空字符串。 */
function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

/** 非负有限数。 */
function nonNegative(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** 有限数。 */
function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** 造一个解析失败。 */
function invalid(message: string): WatchlistParseResult {
  return { ok: false, code: 'invalid', message };
}

/** 默认视图:只有排序,列交给界面(内建默认)。 */
export function defaultWatchlistView(): WatchlistView {
  return { sort: { key: 'order', dir: 'asc' }, columns: [] };
}

/**
 * 造一份空文档。
 *
 * `now` 由调用方注入(测试与「文件不存在」的首次写入都要求可重复)。
 * @param now - 当前时间(epoch ms)。
 * @returns 一份只含默认分组的空文档。
 */
export function createEmptyWatchlist(now: number): WatchlistDocument {
  return {
    schemaVersion: WATCHLIST_SCHEMA_VERSION,
    revision: 0,
    createdAt: now,
    updatedAt: now,
    groups: [{
      id: DEFAULT_GROUP_ID,
      name: '自选',
      parentId: null,
      order: 0,
      color: 'accent',
    }],
    items: [],
    view: defaultWatchlistView(),
  };
}

/** 动态分组允许的状态。 */
const DYNAMIC_STATUSES: readonly WatchlistDynamicStatus[] = ['idle', 'running', 'ok', 'error'];

/** 动态分组允许的刷新路径。 */
const DYNAMIC_REFRESHES: readonly WatchlistDynamicRefresh[] = ['sql', 'prompt'];

/** 动态分组 prompt/失败原因的字符上限。 */
const DYNAMIC_TEXT_MAX = 4_000;

/**
 * 校验动态分组元数据。
 * @param raw - `group.dynamic` 的原始值。
 * @returns 规整后的动态定义,或错误字符串。
 */
function parseDynamic(raw: unknown): { dynamic: WatchlistDynamicGroup } | { error: string } {
  if (!isRecord(raw)) return { error: 'dynamic 必须是对象' };
  const prompt = typeof raw.prompt === 'string' ? raw.prompt.trim() : '';
  if (prompt === '') return { error: 'dynamic.prompt 不能为空' };
  if (prompt.length > DYNAMIC_TEXT_MAX) return { error: `dynamic.prompt 超过 ${DYNAMIC_TEXT_MAX} 字符` };
  const provider = nonEmptyString(raw.provider);
  if (provider === undefined) return { error: 'dynamic.provider 必须是非空字符串' };
  const model = nonEmptyString(raw.model);
  if (model === undefined) return { error: 'dynamic.model 必须是非空字符串' };
  const sql = raw.sql === undefined
    ? undefined
    : typeof raw.sql === 'string' ? raw.sql.trim().slice(0, DYNAMIC_TEXT_MAX) : undefined;
  if (raw.sql !== undefined && sql === undefined) return { error: 'dynamic.sql 必须是字符串' };
  const refreshMode = raw.refreshMode === undefined
    ? undefined
    : DYNAMIC_REFRESHES.includes(raw.refreshMode as WatchlistDynamicRefresh)
      ? raw.refreshMode as WatchlistDynamicRefresh
      : undefined;
  if (raw.refreshMode !== undefined && refreshMode === undefined) {
    return { error: 'dynamic.refreshMode 不在允许集合里' };
  }
  const lastRunAt = raw.lastRunAt === undefined ? undefined : nonNegative(raw.lastRunAt);
  if (raw.lastRunAt !== undefined && lastRunAt === undefined) {
    return { error: 'dynamic.lastRunAt 必须是非负数' };
  }
  const lastStatus = raw.lastStatus === undefined
    ? undefined
    : DYNAMIC_STATUSES.includes(raw.lastStatus as WatchlistDynamicStatus)
      ? raw.lastStatus as WatchlistDynamicStatus
      : undefined;
  if (raw.lastStatus !== undefined && lastStatus === undefined) {
    return { error: 'dynamic.lastStatus 不在允许集合里' };
  }
  const lastError = raw.lastError === undefined ? undefined : typeof raw.lastError === 'string' ? raw.lastError.slice(0, DYNAMIC_TEXT_MAX) : undefined;
  if (raw.lastError !== undefined && lastError === undefined) return { error: 'dynamic.lastError 必须是字符串' };
  const rationale = raw.rationale === undefined ? undefined : typeof raw.rationale === 'string' ? raw.rationale.slice(0, DYNAMIC_TEXT_MAX) : undefined;
  if (raw.rationale !== undefined && rationale === undefined) return { error: 'dynamic.rationale 必须是字符串' };
  return {
    dynamic: {
      prompt,
      provider,
      model,
      ...(sql === undefined || sql === '' ? {} : { sql }),
      ...(refreshMode === undefined ? {} : { refreshMode }),
      ...(lastRunAt === undefined ? {} : { lastRunAt }),
      ...(lastStatus === undefined ? {} : { lastStatus }),
      ...(lastError === undefined ? {} : { lastError }),
      ...(rationale === undefined ? {} : { rationale }),
    },
  };
}

/**
 * 校验分组:结构、父引用、最多两级、id 唯一、环。
 * @param raw - `groups` 数组。
 * @returns 规整后的分组,或错误字符串。
 */
function parseGroups(raw: readonly unknown[]): { groups: WatchlistGroup[] } | { error: string } {
  if (raw.length > WATCHLIST_LIMITS.groups) {
    return { error: `groups 超过安全上限 ${WATCHLIST_LIMITS.groups}` };
  }
  const groups: WatchlistGroup[] = [];
  const byId = new Map<string, WatchlistGroup>();
  for (let index = 0; index < raw.length; index += 1) {
    const entry = raw[index];
    if (!isRecord(entry)) return { error: `groups[${index}] 不是对象` };
    const id = nonEmptyString(entry.id);
    if (id === undefined) return { error: `groups[${index}].id 必须是非空字符串` };
    if (byId.has(id)) return { error: `groups[${index}].id '${id}' 重复` };
    const name = typeof entry.name === 'string' ? entry.name : undefined;
    if (name === undefined) return { error: `groups[${index}].name 必须是字符串` };
    const parentIdRaw = entry.parentId;
    if (parentIdRaw !== null && parentIdRaw !== undefined && nonEmptyString(parentIdRaw) === undefined) {
      return { error: `groups[${index}].parentId 必须是字符串或 null` };
    }
    const parentId = typeof parentIdRaw === 'string' ? parentIdRaw : null;
    const order = nonNegative(entry.order);
    if (order === undefined) return { error: `groups[${index}].order 必须是非负数` };
    const color = entry.color;
    if (color !== undefined && !GROUP_COLORS.includes(color as WatchlistGroupColor)) {
      return { error: `groups[${index}].color 不在允许集合里` };
    }
    let dynamic: WatchlistDynamicGroup | undefined;
    if (entry.dynamic !== undefined) {
      const parsed = parseDynamic(entry.dynamic);
      if ('error' in parsed) return { error: `groups[${index}].${parsed.error}` };
      dynamic = parsed.dynamic;
      if (parentId !== null) return { error: `groups[${index}] 动态分组必须是顶层分组` };
    }
    const group: WatchlistGroup = {
      ...(entry as unknown as WatchlistGroup),
      id,
      name,
      parentId,
      order,
      ...(color === undefined ? {} : { color: color as WatchlistGroupColor }),
      ...(dynamic === undefined ? {} : { dynamic }),
    };
    groups.push(group);
    byId.set(id, group);
  }
  for (const group of groups) {
    if (group.parentId === null) continue;
    const parent = byId.get(group.parentId);
    if (parent === undefined) return { error: `分组 '${group.id}' 的父分组 '${group.parentId}' 不存在` };
    if (parent.id === group.id) return { error: `分组 '${group.id}' 不能以自己为父分组` };
    // 最多两级:父分组自己必须是顶层,不允许把三级结构悄悄压平。
    if (parent.parentId !== null) {
      return { error: `分组 '${group.id}' 超过两级(父分组 '${parent.id}' 自己还有父分组)` };
    }
  }
  return { groups };
}

/**
 * 校验 membership 条目。
 * @param raw - `items` 数组。
 * @param groupIds - 已校验的分组 id 集合。
 * @returns 规整后的条目,或错误字符串。
 */
function parseItems(
  raw: readonly unknown[],
  groupIds: ReadonlySet<string>,
): { items: WatchlistItem[] } | { error: string } {
  if (raw.length > WATCHLIST_LIMITS.items) {
    return { error: `items 超过安全上限 ${WATCHLIST_LIMITS.items}(文件没有被修改)` };
  }
  const items: WatchlistItem[] = [];
  const membershipIds = new Set<string>();
  const pairs = new Set<string>();
  for (let index = 0; index < raw.length; index += 1) {
    const entry = raw[index];
    if (!isRecord(entry)) return { error: `items[${index}] 不是对象` };
    const id = nonEmptyString(entry.id);
    if (id === undefined) return { error: `items[${index}].id 必须是非空字符串` };
    if (membershipIds.has(id)) return { error: `items[${index}].id '${id}' 重复` };
    const venue = nonEmptyString(entry.venue);
    if (venue === undefined) return { error: `items[${index}].venue 必须是非空字符串` };
    const ticker = nonEmptyString(entry.ticker);
    if (ticker === undefined) return { error: `items[${index}].ticker 必须是非空字符串` };
    const groupId = nonEmptyString(entry.groupId);
    if (groupId === undefined) return { error: `items[${index}].groupId 必须是非空字符串` };
    if (!groupIds.has(groupId)) return { error: `items[${index}].groupId '${groupId}' 不存在` };
    const order = nonNegative(entry.order);
    if (order === undefined) return { error: `items[${index}].order 必须是非负数` };
    const addedAt = finite(entry.addedAt);
    if (addedAt === undefined) return { error: `items[${index}].addedAt 必须是时间戳` };
    if (entry.pinned !== undefined && typeof entry.pinned !== 'boolean') {
      return { error: `items[${index}].pinned 必须是布尔值` };
    }
    if (entry.note !== undefined && typeof entry.note !== 'string') {
      return { error: `items[${index}].note 必须是字符串` };
    }
    if (entry.tags !== undefined) {
      if (!Array.isArray(entry.tags) || entry.tags.some((tag) => typeof tag !== 'string')) {
        return { error: `items[${index}].tags 必须是字符串数组` };
      }
    }
    const market = entry.market === undefined ? undefined : nonEmptyString(entry.market);
    if (entry.market !== undefined && market === undefined) {
      return { error: `items[${index}].market 必须是非空字符串` };
    }
    const name = entry.name === undefined ? undefined : nonEmptyString(entry.name);
    if (entry.name !== undefined && name === undefined) {
      return { error: `items[${index}].name 必须是非空字符串` };
    }
    if (entry.family !== undefined
      && (typeof entry.family !== 'string' || !(MARKET_FAMILIES as readonly string[]).includes(entry.family))) {
      return { error: `items[${index}].family 必须是已知市场家族` };
    }
    if (entry.origin !== undefined && entry.origin !== 'manual' && entry.origin !== 'dynamic') {
      return { error: `items[${index}].origin 必须是 manual 或 dynamic` };
    }
    const pair = `${groupId}\u0000${instrumentRefKey({ venue, ticker, ...(market === undefined ? {} : { market }) })}`;
    if (pairs.has(pair)) {
      return { error: `items[${index}] 与同组另一条重复('${groupId}' + '${venue}:${ticker}')` };
    }
    pairs.add(pair);
    membershipIds.add(id);
    const family = entry.family === undefined
      ? (market === undefined ? undefined : marketOfKey(market)?.family)
      : entry.family as WatchlistItem['family'];
    items.push({
      ...(entry as unknown as WatchlistItem),
      id,
      venue,
      ticker,
      groupId,
      order,
      ...(entry.pinned === undefined ? {} : { pinned: entry.pinned }),
      ...(entry.note === undefined ? {} : { note: entry.note }),
      ...(entry.tags === undefined ? {} : { tags: entry.tags as readonly string[] }),
      ...(market === undefined ? {} : { market }),
      ...(family === undefined ? {} : { family }),
      ...(name === undefined ? {} : { name }),
      ...(entry.origin === undefined ? {} : { origin: entry.origin as 'manual' | 'dynamic' }),
      addedAt,
    });
  }
  return { items };
}

/**
 * 校验 view(列 + 排序)。
 *
 * 重复列 id **只保留第一条**;宽度夹到 40–600;未知列 id **保留**。
 * @param raw - `view` 对象。
 * @returns 规整后的 view,或错误字符串。
 */
function parseView(raw: Record<string, unknown>): { view: WatchlistView } | { error: string } {
  const sortRaw = raw.sort;
  if (sortRaw !== undefined) {
    if (!isRecord(sortRaw)) return { error: 'view.sort 必须是对象' };
    if (typeof sortRaw.key !== 'string') return { error: 'view.sort.key 必须是字符串' };
    if (sortRaw.dir !== 'asc' && sortRaw.dir !== 'desc') {
      return { error: "view.sort.dir 必须是 'asc' 或 'desc'" };
    }
  }
  const columnsRaw = raw.columns;
  if (columnsRaw !== undefined && !Array.isArray(columnsRaw)) {
    return { error: 'view.columns 必须是数组' };
  }
  const columns: WatchlistColumnView[] = [];
  const seen = new Set<string>();
  for (const [index, entry] of (columnsRaw ?? []).entries()) {
    if (!isRecord(entry)) return { error: `view.columns[${index}] 不是对象` };
    const id = nonEmptyString(entry.id);
    if (id === undefined) return { error: `view.columns[${index}].id 必须是非空字符串` };
    if (seen.has(id)) continue;
    seen.add(id);
    const order = nonNegative(entry.order);
    if (order === undefined) return { error: `view.columns[${index}].order 必须是非负数` };
    const width = finite(entry.width);
    if (width === undefined) return { error: `view.columns[${index}].width 必须是数字` };
    if (typeof entry.visible !== 'boolean') {
      return { error: `view.columns[${index}].visible 必须是布尔值` };
    }
    columns.push({
      ...(entry as unknown as WatchlistColumnView),
      id,
      order,
      width: Math.min(COLUMN_WIDTH_MAX, Math.max(COLUMN_WIDTH_MIN, width)),
      visible: entry.visible,
    });
  }
  return {
    view: {
      sort: sortRaw === undefined
        ? defaultWatchlistView().sort
        : { key: (sortRaw as Record<string, unknown>).key as string, dir: (sortRaw as { dir: 'asc' | 'desc' }).dir },
      columns,
    },
  };
}

/**
 * 解析一份 `watchlist.json` 的内容。
 *
 * 入参是 `JSON.parse` 之后的未知值;语法错误由调用方(store)折成 `unreadable`。
 * @param raw - 未知值。
 * @returns 解析结论。
 */
export function parseWatchlist(raw: unknown): WatchlistParseResult {
  if (!isRecord(raw)) return invalid('watchlist.json 顶层必须是对象');
  const priceHit = findPriceField(raw);
  if (priceHit !== undefined) {
    return invalid(`自选文档不允许包含行情字段(${priceHit});价格属于 quote source,不属于文件`);
  }
  const version = raw.schemaVersion;
  if (version !== WATCHLIST_SCHEMA_VERSION) {
    if (typeof version === 'number' && Number.isFinite(version) && version > WATCHLIST_SCHEMA_VERSION) {
      return {
        ok: false,
        code: 'not-implemented',
        message: `watchlist.json 的 schemaVersion=${version} 比本版本新(支持到 ${WATCHLIST_SCHEMA_VERSION});不覆盖、不猜测`,
      };
    }
    return invalid(
      `watchlist.json 的 schemaVersion 已废弃(${String(version)});本版本只读 ${WATCHLIST_SCHEMA_VERSION}。`
      + '旧文件不自动改写,请按 docs 的 WATCHLIST-SCHEMA.md 手工迁移到结构化标的(venue/ticker/market/name)。',
    );
  }
  const normalized = raw;

  const revision = nonNegative(normalized.revision);
  if (revision === undefined) return invalid('revision 必须是非负数');
  const createdAt = finite(normalized.createdAt);
  if (createdAt === undefined) return invalid('createdAt 必须是时间戳');
  const updatedAt = finite(normalized.updatedAt);
  if (updatedAt === undefined) return invalid('updatedAt 必须是时间戳');
  if (!Array.isArray(normalized.groups)) return invalid('groups 必须是数组');
  if (!Array.isArray(normalized.items)) return invalid('items 必须是数组');

  const groups = parseGroups(normalized.groups);
  if ('error' in groups) return invalid(groups.error);
  const groupIds = new Set(groups.groups.map((group) => group.id));
  const items = parseItems(normalized.items, groupIds);
  if ('error' in items) return invalid(items.error);

  let view: WatchlistView | undefined;
  if (normalized.view !== undefined) {
    if (!isRecord(normalized.view)) return invalid('view 必须是对象');
    const parsed = parseView(normalized.view);
    if ('error' in parsed) return invalid(parsed.error);
    view = parsed.view;
  }

  /*
   * 未知顶层字段原样带上:它们可能是更新版本写的,丢掉就等于下一次写入把它们删了。
   * 已知字段放在展开之后,保证类型与校验结果一致(而不是被 raw 里的怪值盖掉)。
   */
  const doc: WatchlistDocument = {
    ...(normalized as unknown as WatchlistDocument),
    schemaVersion: WATCHLIST_SCHEMA_VERSION,
    revision,
    createdAt,
    updatedAt,
    groups: groups.groups,
    items: items.items,
    ...(view === undefined ? {} : { view }),
  };
  return { ok: true, doc };
}

/**
 * 按 schema 规则夹一次列宽(界面与解析共用同一个区间)。
 * @param width - 原始宽度。
 * @returns 夹到 40–600 的值。
 */
export function clampColumnWidth(width: number): number {
  if (!Number.isFinite(width)) return COLUMN_WIDTH_MIN;
  return Math.min(COLUMN_WIDTH_MAX, Math.max(COLUMN_WIDTH_MIN, width));
}
