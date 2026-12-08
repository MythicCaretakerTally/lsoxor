/**
 * 宿主动作:让模型能读/改自选,但**不把整份 10,000 行文档塞进上下文**。
 *
 * 八条动作(`watchlist.list` / `.add` / `.remove` / `.move` / `.pin` /
 * `watchlist.group.add` / `.rename` / `.remove`)注册进核心的
 * `investActions` 注册表,而不是各注册一个工具:agent 侧只该看到唯一的
 * `invest_action`,能力靠 `list_actions` 在运行期发现。一串独立工具会让工具清单
 * 多出同域条目,而模型每加一条能力就要重新学一遍工具。
 *
 * ## 读默认摘要,按需放大
 *
 * `watchlist.list` 默认只回分组摘要与计数:文档里的 `views`(按天累计的 map)、
 * 动态分组的问句与 SQL、AI 列的 prompt 都不进上下文;条目要显式
 * `include:["items"]`,备注/标签、分组配置各自再放大一层。
 *
 * ## 失败分两种
 *
 * · **调用不成立**(参数不合法、revision 撞车):抛带码的错误,由核心代理翻成
 *   `bad-args` / `stale-revision`;
 * · **调用成立、文件不认**(invalid / unreadable / too-large / io-error):返回业务
 *   拒绝 `{ ok:false, code, message }`,工具层渲染成「未完成(code)」。这些码不在
 *   `ActionErrorCode` 的封闭集合里,硬塞进去只会被折成一句「脚本执行失败」。
 *
 * ## 作用域由服务端从动作上下文解析
 *
 * 只用 `context.cwd`(宿主从 `exec.agent.session.header.cwd` 拿到的绝对路径);
 * 拿不到就落到全局自选。模型**不能**指定路径 —— 否则一次提示词注入就能读写
 * 任意工作区的文件。
 *
 * ## 写操作带 baseRevision
 *
 * 与 HTTP/UI 同一条锁:冲突返回 `stale-revision`,由模型重读后再做,
 * 而不是把别人的改动覆盖掉。
 *
 * @module dsh-invest-watchlist/host/actions
 */

import type { ActionRegistry, ActionRunContext, InvestAction } from 'dsh-invest';
import type {
  WatchlistAddition,
  WatchlistDocument,
  WatchlistGroup,
  WatchlistHostService,
  WatchlistItem,
  WatchlistOp,
  WatchlistScope,
} from 'dsh-invest/client/service';

/** 一页的默认/最大条数。 */
export const LIST_LIMIT_DEFAULT = 100;
export const LIST_LIMIT_MAX = 500;

/**
 * 默认分组的稳定 id(核心 `DEFAULT_GROUP_ID`)。
 *
 * 界面把它当「全部/默认组」的回落;删掉它会让没有选中分组的视图失去锚点,
 * 所以 `watchlist.group.remove` 拒绝删它。
 */
const DEFAULT_GROUP_ID = 'g-default';

/**
 * 写入口的 venue 市场键查询。
 *
 * `market` 是加入时记下的规范市场键(`stock` / `spot` / `linear-usdt`)。取数端
 * 把它拼成 `venue:market:ticker` 的身份;写错一个段,这条自选会在**取行情时**
 * 才炸成一句「没有覆盖 ... 的 venue」。所以能查到时在写入口就拒绝。
 *
 * 查不到 venue(插件没装/旧注册项没有市场轴)一律放行:校验不能把合法的写入
 * 变成装不上 provider 时的假失败。
 */
export interface WatchlistActionOptions {
  readonly marketsOf?: (venue: string) => readonly string[] | undefined;
}

/** 本模块会主动抛的失败码(封闭集合里的子集)。 */
type CodedFailure = 'bad-args' | 'not-implemented' | 'stale-revision';

/**
 * 造一个带失败码的错误。
 * @param code - 封闭集合里的码。
 * @param message - 给人看的一句话。
 * @param revision - `stale-revision` 时撞见的当前 revision。
 * @returns 带 `code` 的错误。
 */
function codedError(
  code: CodedFailure,
  message: string,
  revision?: number,
): Error & { code: CodedFailure; revision?: number } {
  const error = new Error(message) as Error & { code: CodedFailure; revision?: number };
  error.code = code;
  if (revision !== undefined) error.revision = revision;
  return error;
}

/** 业务拒绝:工具调用成功、事情没成。 */
interface BusinessFailure {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
}

/**
 * 造一个业务拒绝。
 * @param code - 文件/文档层自己的码(不进 `ActionErrorCode`)。
 * @param message - 给人看的一句话。
 * @returns 拒绝结果。
 */
function rejected(code: string, message: string): BusinessFailure {
  return { ok: false, code, message };
}

/**
 * 绝对路径判断(不引 `node:path`:本包 src 的 tsconfig 不加载 node 全局类型,
 * 而这里只需要区分「动作上下文给的 cwd 是不是绝对路径」)。
 * @param value - 候选路径。
 * @returns 绝对路径时为 true。
 */
function isAbsolutePath(value: string): boolean {
  return value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value);
}

/** 参数是普通对象。 */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** 非负整数。 */
function integerOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined;
}

/** 非空字符串(trim 后);否则空串。 */
function nonEmptyText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** 字符串数组。 */
function stringsOf(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.some((one) => typeof one !== 'string')) return undefined;
  return value as string[];
}

/**
 * 按 venue 声明的市场键校验条目。返回第一条不合法的说明,全部合法返回 undefined。
 *
 * 只在能查到 venue 且它声明了市场时才判。
 * @param additions - 待写入的条目。
 * @param marketsOf - venue → 已声明的市场键。
 * @returns 错误说明或 undefined。
 */
function marketProblemOf(
  additions: readonly WatchlistAddition[],
  marketsOf: (venue: string) => readonly string[] | undefined,
): string | undefined {
  for (const addition of additions) {
    const market = addition.market?.trim();
    if (market === undefined || market === '') continue;
    const venue = addition.venue.trim().toLowerCase();
    const markets = marketsOf(venue);
    if (markets === undefined || markets.length === 0) continue;
    if (!markets.some((key) => key.toLowerCase() === market.toLowerCase())) {
      return `条目 '${addition.venue}:${addition.ticker}' 的 market '${market}' 不是 ${venue} 的市场键(可用:${markets.join(' / ')})`;
    }
  }
  return undefined;
}

/** 一个新的分组 id;与客户端 `createGroup` 同一种形状,并保证文档内不重。 */
function newGroupId(groups: readonly WatchlistGroup[]): string {
  let id = '';
  do {
    id = `g-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  } while (groups.some((group) => group.id === id));
  return id;
}

/** 读一次文档并把失败折成动作结果(与 `watchlist.list` 同一套分档)。 */
async function readForWrite(
  service: WatchlistHostService,
  scope: WatchlistScope,
): Promise<
  | { readonly ok: true; readonly document: WatchlistDocument }
  | { readonly ok: false; readonly value: BusinessFailure }
> {
  const read = await service.get(scope);
  if (read.ok) return { ok: true, document: read.document };
  if (read.code === 'not-implemented') throw codedError('not-implemented', read.message);
  return { ok: false, value: rejected(read.code, read.message) };
}

/**
 * 从动作上下文解析作用域。
 * @param context - 宿主给的运行上下文。
 * @returns 工作区(绝对 cwd)或全局。
 */
export function scopeOfContext(context: ActionRunContext | undefined): WatchlistScope {
  const cwd = context?.cwd;
  if (typeof cwd === 'string' && cwd.trim() !== '' && isAbsolutePath(cwd)) {
    return { kind: 'workspace', workspace: cwd };
  }
  return { kind: 'global' };
}

/**
 * `watchlist.list` 的放大开关;默认一个都不带。
 *
 * - `items`:条目行(`notes` / `tags` 自动带上它);
 * - `notes` / `tags`:条目上的备注与标签;
 * - `groupConfig`:分组的动态定义与 AI 列(带 prompt,可能很长);
 * - `groupView`:分组的按天浏览计数 map。
 */
export const LIST_INCLUDE_VALUES = ['items', 'notes', 'tags', 'groupConfig', 'groupView'] as const;

/** `include` 的一个取值。 */
export type ListInclude = (typeof LIST_INCLUDE_VALUES)[number];

/**
 * 解析 `include`。
 *
 * `notes` / `tags` 离开条目没有意义,所以自动带上 `items` —— 让模型少记一条组合规则。
 * @param value - 参数里的原始值(缺省 = 空集)。
 * @returns 规范化后的集合。
 */
function includeOf(value: unknown): Set<ListInclude> {
  const out = new Set<ListInclude>();
  if (value === undefined) return out;
  if (!Array.isArray(value)) {
    throw codedError('bad-args', `include 必须是数组,取值 ${LIST_INCLUDE_VALUES.join(' / ')}`);
  }
  for (const entry of value) {
    const match = typeof entry === 'string'
      ? LIST_INCLUDE_VALUES.find((one) => one === entry)
      : undefined;
    if (match === undefined) {
      throw codedError('bad-args', `include 只接受 ${LIST_INCLUDE_VALUES.join(' / ')}`);
    }
    out.add(match);
  }
  if (out.has('notes') || out.has('tags')) out.add('items');
  return out;
}

/** 每个分组里的条目数;一遍分桶,不按组各扫一遍。 */
function itemCountsByGroup(items: readonly WatchlistItem[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(item.groupId, (counts.get(item.groupId) ?? 0) + 1);
  return counts;
}

/**
 * 分组行。
 *
 * 默认只给定位与规模:文档里的 `views`(按天累计的 map)、动态分组的问句与 SQL、
 * AI 列的 prompt 都不进上下文 —— 一个用久了的分组光 `views` 就有几百个键。
 * @param group - 文档里的分组。
 * @param itemCount - 组内条目数。
 * @param include - 放大开关。
 * @returns 可序列化的一行。
 */
function groupRowOf(
  group: WatchlistGroup,
  itemCount: number,
  include: ReadonlySet<ListInclude>,
): Record<string, unknown> {
  return {
    id: group.id,
    name: group.name,
    parentId: group.parentId,
    order: group.order,
    ...(group.color === undefined ? {} : { color: group.color }),
    itemCount,
    ...(group.dynamic === undefined
      ? {}
      : { dynamic: include.has('groupConfig') ? group.dynamic : true }),
    ...(include.has('groupConfig') && group.description !== undefined
      ? { description: group.description }
      : {}),
    ...(include.has('groupConfig') && group.aiColumns !== undefined
      ? { aiColumns: group.aiColumns }
      : {}),
    ...(include.has('groupView') && group.views !== undefined ? { views: group.views } : {}),
  };
}

/**
 * 条目行。
 *
 * 默认是身份 + 位置 + 源 + 显示名:够模型认人、认位置,也能直接喂 `chart.bars` 与
 * 写操作(要 membership id)。备注、标签、加入时间不默认给。
 * @param item - 一条 membership。
 * @param include - 放大开关。
 * @param full - `detail:"full"`;补上 order / addedAt / origin。
 * @returns 可序列化的一行。
 */
function itemRowOf(
  item: WatchlistItem,
  include: ReadonlySet<ListInclude>,
  full: boolean,
): Record<string, unknown> {
  return {
    id: item.id,
    venue: item.venue,
    ticker: item.ticker,
    ...(item.market === undefined ? {} : { market: item.market }),
    ...(item.family === undefined ? {} : { family: item.family }),
    ...(item.name === undefined ? {} : { name: item.name }),
    groupId: item.groupId,
    pinned: item.pinned === true,
    ...(include.has('notes') && item.note !== undefined ? { note: item.note } : {}),
    ...(include.has('tags') && item.tags !== undefined ? { tags: item.tags } : {}),
    ...(full ? {
      order: item.order,
      addedAt: item.addedAt,
      ...(item.origin === undefined ? {} : { origin: item.origin }),
    } : {}),
  };
}

/**
 * 把文档折成默认摘要;要条目再显式放大。
 * @param document - 整份自选文档。
 * @param include - 放大开关。
 * @param full - `detail:"full"`;条目补上 order / addedAt / origin。
 * @param groupId - 只列这个分组的条目(不影响分组摘要与全局计数)。
 * @param limit - 本页条数。
 * @param offset - 起始位置。
 * @returns 动作结果。
 */
function listViewOf(
  document: WatchlistDocument,
  include: ReadonlySet<ListInclude>,
  full: boolean,
  groupId: string | undefined,
  limit: number,
  offset: number,
): Record<string, unknown> {
  const perGroup = itemCountsByGroup(document.items);
  const out: Record<string, unknown> = {
    revision: document.revision,
    updatedAt: document.updatedAt,
    counts: {
      groups: document.groups.length,
      items: document.items.length,
      pinned: document.items.filter((item) => item.pinned === true).length,
      dynamic: document.groups.filter((group) => group.dynamic !== undefined).length,
    },
    groups: document.groups.map((group) => groupRowOf(group, perGroup.get(group.id) ?? 0, include)),
  };
  if (!include.has('items')) return out;
  const scoped = groupId === undefined
    ? document.items
    : document.items.filter((item) => item.groupId === groupId);
  const page = scoped.slice(offset, offset + limit);
  const next = offset + page.length;
  out['items'] = page.map((item) => itemRowOf(item, include, full));
  out['total'] = scoped.length;
  out['offset'] = offset;
  out['limit'] = limit;
  out['hasMore'] = next < scoped.length;
  if (next < scoped.length) out['nextOffset'] = next;
  return out;
}

/** 写结果 → 动作结果(冲突抛错,其余折成业务拒绝)。 */
function commitResult(result: Awaited<ReturnType<WatchlistHostService['commit']>>): unknown {
  if (result.ok) return { revision: result.document.revision };
  if (result.code === 'stale-revision') {
    throw codedError(
      'stale-revision',
      result.revision === undefined ? result.message : `${result.message}(当前 revision ${result.revision})`,
      result.revision,
    );
  }
  return rejected(result.code, result.message);
}

/** `items` 参数 → additions。 */
function additionsOf(value: unknown): WatchlistAddition[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const additions: WatchlistAddition[] = [];
  for (const entry of value) {
    const record = recordOf(entry);
    if (record === undefined) return undefined;
    if (typeof record['venue'] !== 'string' || record['venue'].trim() === '') return undefined;
    if (typeof record['ticker'] !== 'string' || record['ticker'].trim() === '') return undefined;
    if (typeof record['groupId'] !== 'string' || record['groupId'] === '') return undefined;
    additions.push({
      venue: record['venue'].trim(),
      ticker: record['ticker'].trim(),
      ...(typeof record['market'] === 'string' && record['market'].trim() !== ''
        ? { market: record['market'].trim() }
        : {}),
      ...(typeof record['family'] === 'string' && record['family'].trim() !== ''
        ? { family: record['family'].trim() as never }
        : {}),
      ...(typeof record['name'] === 'string' && record['name'].trim() !== ''
        ? { name: record['name'].trim() }
        : {}),
      groupId: record['groupId'],
      ...(typeof record['note'] === 'string' ? { note: record['note'] } : {}),
      ...(stringsOf(record['tags']) === undefined ? {} : { tags: stringsOf(record['tags']) as string[] }),
    });
  }
  return additions;
}

/**
 * 造宿主动作。
 * @param service - host 自选服务。
 * @param options - 写入口的市场键校验(查不到 venue 时放行)。
 * @returns 动作定义。
 */
export function createWatchlistActions(
  service: WatchlistHostService,
  options: WatchlistActionOptions = {},
): InvestAction[] {
  const list: InvestAction = {
    name: 'watchlist.list',
    side: 'host',
    title: '列自选:默认只给分组摘要与计数;条目用 include:["items"] 放大',
    args: {
      type: 'object',
      properties: {
        groupId: { type: 'string', description: '只看这个分组的条目;不给就是全部' },
        limit: { type: 'integer', minimum: 1, description: `条目每页条数,默认 ${LIST_LIMIT_DEFAULT},最大 ${LIST_LIMIT_MAX}` },
        offset: { type: 'integer', minimum: 0, description: '条目从第几条开始,默认 0' },
        include: {
          type: 'array',
          items: { type: 'string', enum: [...LIST_INCLUDE_VALUES] },
          description: '逐层放大:items(条目)/notes/tags(自动带 items)/groupConfig(动态定义、描述与 AI 列)/groupView(浏览计数)',
        },
        detail: { type: 'string', enum: ['compact', 'full'], description: 'full = 上面全部;默认 compact' },
      },
    },
    returns: {
      type: 'object',
      required: ['revision', 'updatedAt', 'counts', 'groups'],
      properties: {
        revision: { type: 'integer', description: '写操作要的 baseRevision' },
        updatedAt: { type: 'integer', description: '最后一次写入的 epoch 毫秒' },
        counts: {
          type: 'object',
          properties: {
            groups: { type: 'integer', description: '分组数' },
            items: { type: 'integer', description: '条目总数(所有分组,不是当前页)' },
            pinned: { type: 'integer', description: '置顶条目数' },
            dynamic: { type: 'integer', description: '动态分组数' },
          },
        },
        groups: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              name: { type: 'string' },
              parentId: { description: '顶层分组为 null' },
              order: { type: 'integer' },
              color: { type: 'string' },
              itemCount: { type: 'integer' },
              dynamic: { description: '动态分组;默认 true 标记,include:["groupConfig"] 时换成完整定义' },
            },
          },
        },
        items: {
          type: 'array',
          description: '只在 include 带 items(或 detail:"full")时出现',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', description: 'membership id,remove/move/pin 用它' },
              venue: { type: 'string' },
              ticker: { type: 'string' },
              market: { type: 'string' },
              family: { type: 'string' },
              name: { type: 'string' },
              groupId: { type: 'string' },
              pinned: { type: 'boolean' },
            },
          },
        },
        total: { type: 'integer', description: '按 groupId 过滤后的条目总数;带 items 时才有' },
        offset: { type: 'integer' },
        limit: { type: 'integer' },
        hasMore: { type: 'boolean' },
        nextOffset: { type: 'integer', description: '还有下一页时给下一次的 offset' },
      },
    },
    examples: [
      {},
      { include: ['items'] },
      { groupId: 'g-…', include: ['items', 'tags'], limit: 50 },
    ],
    idempotency: 'pure',
    timeoutMs: 10_000,
    async run(args, context) {
      const input = recordOf(args) ?? {};
      const include = includeOf(input['include']);
      const rawDetail = input['detail'];
      if (rawDetail !== undefined && rawDetail !== 'compact' && rawDetail !== 'full') {
        throw codedError('bad-args', 'detail 只能是 compact 或 full');
      }
      if (rawDetail === 'full') {
        for (const key of LIST_INCLUDE_VALUES) include.add(key);
      }
      const rawGroupId = input['groupId'];
      if (rawGroupId !== undefined && (typeof rawGroupId !== 'string' || rawGroupId.trim() === '')) {
        throw codedError('bad-args', 'groupId 必须是非空字符串');
      }
      const groupId = typeof rawGroupId === 'string' ? rawGroupId.trim() : undefined;
      const rawLimit = input['limit'];
      const rawOffset = input['offset'];
      const limit = rawLimit === undefined
        ? LIST_LIMIT_DEFAULT
        : Math.min(LIST_LIMIT_MAX, Math.max(1, integerOf(rawLimit) ?? LIST_LIMIT_DEFAULT));
      const offset = rawOffset === undefined ? 0 : (integerOf(rawOffset) ?? 0);
      if (rawLimit !== undefined && integerOf(rawLimit) === undefined) {
        throw codedError('bad-args', 'limit 必须是非负整数');
      }
      if (rawOffset !== undefined && integerOf(rawOffset) === undefined) {
        throw codedError('bad-args', 'offset 必须是非负整数');
      }
      const read = await service.get(scopeOfContext(context));
      if (!read.ok) {
        if (read.code === 'not-implemented') throw codedError('not-implemented', read.message);
        return rejected(read.code, read.message);
      }
      if (groupId !== undefined && !read.document.groups.some((group) => group.id === groupId)) {
        return rejected('missing-group', `分组 '${groupId}' 不存在`);
      }
      return listViewOf(read.document, include, rawDetail === 'full', groupId, limit, offset);
    },
  };

  const add: InvestAction = {
    name: 'watchlist.add',
    side: 'host',
    title: '加自选 membership(baseRevision 必填;同组重复被拒)',
    args: {
      type: 'object',
      required: ['items', 'baseRevision'],
      properties: {
        baseRevision: { type: 'integer', minimum: 0, description: '读到的文档 revision' },
        items: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            required: ['venue', 'ticker', 'groupId'],
            properties: {
              venue: { type: 'string', description: '行情来源 id,例如 binance / tencent' },
              ticker: { type: 'string', description: '源侧 ticker,例如 BTC/USDT / 600519' },
              market: { type: 'string', description: '规范市场键,例如 spot / linear-usdt;单市场 venue 可省' },
              family: { type: 'string', description: '市场家族,例如 spot / perp / stock;缺省按 market 投影' },
              name: { type: 'string', description: '显示名,例如 比特币 / 贵州茅台' },
              groupId: { type: 'string', description: '目标分组 id(从 watchlist.list 的分组里选)' },
              note: { type: 'string' },
              tags: { type: 'array', items: { type: 'string' } },
            },
          },
        },
      },
    },
    idempotency: 'mutable',
    timeoutMs: 15_000,
    async run(args, context) {
      const input = recordOf(args);
      if (input === undefined) throw codedError('bad-args', '参数必须是对象');
      const baseRevision = integerOf(input['baseRevision']);
      if (baseRevision === undefined) throw codedError('bad-args', 'baseRevision 必须是非负整数');
      const additions = additionsOf(input['items']);
      if (additions === undefined || additions.length === 0) {
        throw codedError('bad-args', 'items 必须是非空数组,每项含 venue、ticker 与 groupId');
      }
      const marketsOf = options.marketsOf;
      if (marketsOf !== undefined) {
        const problem = marketProblemOf(additions, marketsOf);
        if (problem !== undefined) throw codedError('bad-args', problem);
      }
      const ops: WatchlistOp[] = [{ kind: 'add', items: additions }];
      return commitResult(await service.commit(scopeOfContext(context), ops, baseRevision));
    },
  };

  const remove: InvestAction = {
    name: 'watchlist.remove',
    side: 'host',
    title: '按 membership id 删;给 instrument 时删它所有 membership',
    args: {
      type: 'object',
      required: ['baseRevision'],
      properties: {
        baseRevision: { type: 'integer', minimum: 0 },
        itemIds: { type: 'array', items: { type: 'string' }, description: 'membership id 列表' },
        instrument: {
          type: 'object',
          description: '要删掉全部分组记录的标的',
          required: ['venue', 'ticker'],
          properties: {
            venue: { type: 'string' },
            ticker: { type: 'string' },
            market: { type: 'string' },
          },
        },
      },
    },
    idempotency: 'mutable',
    timeoutMs: 15_000,
    async run(args, context) {
      const input = recordOf(args);
      if (input === undefined) throw codedError('bad-args', '参数必须是对象');
      const baseRevision = integerOf(input['baseRevision']);
      if (baseRevision === undefined) throw codedError('bad-args', 'baseRevision 必须是非负整数');
      const itemIds = stringsOf(input['itemIds']);
      if (itemIds !== undefined && itemIds.length > 0) {
        return commitResult(await service.commit(
          scopeOfContext(context),
          [{ kind: 'remove', itemIds }],
          baseRevision,
        ));
      }
      const instrument = recordOf(input['instrument']);
      const venue = instrument === undefined ? '' : nonEmptyText(instrument['venue']);
      const ticker = instrument === undefined ? '' : nonEmptyText(instrument['ticker']);
      if (venue !== '' && ticker !== '') {
        const market = instrument === undefined ? '' : nonEmptyText(instrument['market']);
        return commitResult(await service.commit(
          scopeOfContext(context),
          [{
            kind: 'remove-instrument',
            instrument: { venue, ticker, ...(market === '' ? {} : { market }) },
          }],
          baseRevision,
        ));
      }
      throw codedError('bad-args', '需要 itemIds(非空)或 instrument(venue+ticker)之一');
    },
  };

  const move: InvestAction = {
    name: 'watchlist.move',
    side: 'host',
    title: '改 membership 的 groupId(不复制)',
    args: {
      type: 'object',
      required: ['itemIds', 'groupId', 'baseRevision'],
      properties: {
        baseRevision: { type: 'integer', minimum: 0 },
        itemIds: { type: 'array', minItems: 1, items: { type: 'string' } },
        groupId: { type: 'string' },
      },
    },
    idempotency: 'mutable',
    timeoutMs: 15_000,
    async run(args, context) {
      const input = recordOf(args);
      if (input === undefined) throw codedError('bad-args', '参数必须是对象');
      const baseRevision = integerOf(input['baseRevision']);
      if (baseRevision === undefined) throw codedError('bad-args', 'baseRevision 必须是非负整数');
      const itemIds = stringsOf(input['itemIds']);
      const groupId = input['groupId'];
      if (itemIds === undefined || itemIds.length === 0) throw codedError('bad-args', 'itemIds 必须是非空字符串数组');
      if (typeof groupId !== 'string' || groupId === '') throw codedError('bad-args', 'groupId 必须是非空字符串');
      return commitResult(await service.commit(
        scopeOfContext(context),
        [{ kind: 'move', itemIds, groupId }],
        baseRevision,
      ));
    },
  };


  const pin: InvestAction = {
    name: 'watchlist.pin',
    side: 'host',
    title: '置顶/取消置顶 membership',
    args: {
      type: 'object',
      required: ['itemIds', 'pinned', 'baseRevision'],
      properties: {
        baseRevision: { type: 'integer', minimum: 0 },
        itemIds: { type: 'array', minItems: 1, items: { type: 'string' } },
        pinned: { type: 'boolean', description: 'true 置顶 / false 取消' },
      },
    },
    idempotency: 'mutable',
    timeoutMs: 15_000,
    async run(args, context) {
      const input = recordOf(args);
      if (input === undefined) throw codedError('bad-args', '参数必须是对象');
      const baseRevision = integerOf(input['baseRevision']);
      if (baseRevision === undefined) throw codedError('bad-args', 'baseRevision 必须是非负整数');
      const itemIds = stringsOf(input['itemIds']);
      if (itemIds === undefined || itemIds.length === 0) throw codedError('bad-args', 'itemIds 必须是非空字符串数组');
      const pinned = input['pinned'];
      if (typeof pinned !== 'boolean') throw codedError('bad-args', 'pinned 必须是布尔值');
      return commitResult(await service.commit(
        scopeOfContext(context),
        [{ kind: 'pin', itemIds, pinned }],
        baseRevision,
      ));
    },
  };

  const groupAdd: InvestAction = {
    name: 'watchlist.group.add',
    side: 'host',
    title: '新建自选分组(同名被拒;返回 group id)',
    args: {
      type: 'object',
      required: ['name', 'baseRevision'],
      properties: {
        name: { type: 'string', description: '分组名(去首尾空白后非空)' },
        baseRevision: { type: 'integer', minimum: 0, description: 'watchlist.list 读到的 revision' },
      },
    },
    idempotency: 'mutable',
    timeoutMs: 15_000,
    async run(args, context) {
      const input = recordOf(args);
      if (input === undefined) throw codedError('bad-args', '参数必须是对象');
      const rawName = input['name'];
      const name = typeof rawName === 'string' ? rawName.trim() : '';
      if (name === '') throw codedError('bad-args', 'name 必须是非空字符串');
      const baseRevision = integerOf(input['baseRevision']);
      if (baseRevision === undefined) throw codedError('bad-args', 'baseRevision 必须是非负整数');
      const scope = scopeOfContext(context);
      const read = await readForWrite(service, scope);
      if (!read.ok) return read.value;
      const duplicate = read.document.groups.find((group) => group.name.trim() === name);
      if (duplicate !== undefined) {
        return rejected('duplicate-group', `分组 '${name}' 已经存在(id:${duplicate.id})`);
      }
      const group: WatchlistGroup = {
        id: newGroupId(read.document.groups),
        name,
        parentId: null,
        order: read.document.groups.length,
      };
      const result = await service.commit(
        scope,
        [{ kind: 'patch', patch: { groups: [...read.document.groups, group] } }],
        baseRevision,
      );
      if (!result.ok) return commitResult(result);
      return {
        revision: result.document.revision,
        group: { id: group.id, name: group.name, order: group.order },
      };
    },
  };

  const groupRename: InvestAction = {
    name: 'watchlist.group.rename',
    side: 'host',
    title: '给自选分组改名(同名被拒)',
    args: {
      type: 'object',
      required: ['groupId', 'name', 'baseRevision'],
      properties: {
        groupId: { type: 'string', description: '分组 id(从 watchlist.list 的分组里选)' },
        name: { type: 'string', description: '新分组名(去首尾空白后非空)' },
        baseRevision: { type: 'integer', minimum: 0 },
      },
    },
    idempotency: 'mutable',
    timeoutMs: 15_000,
    async run(args, context) {
      const input = recordOf(args);
      if (input === undefined) throw codedError('bad-args', '参数必须是对象');
      const groupId = input['groupId'];
      if (typeof groupId !== 'string' || groupId.trim() === '') throw codedError('bad-args', 'groupId 必须是非空字符串');
      const rawName = input['name'];
      const name = typeof rawName === 'string' ? rawName.trim() : '';
      if (name === '') throw codedError('bad-args', 'name 必须是非空字符串');
      const baseRevision = integerOf(input['baseRevision']);
      if (baseRevision === undefined) throw codedError('bad-args', 'baseRevision 必须是非负整数');
      const scope = scopeOfContext(context);
      const read = await readForWrite(service, scope);
      if (!read.ok) return read.value;
      const target = read.document.groups.find((group) => group.id === groupId);
      if (target === undefined) return rejected('missing-group', `分组 '${groupId}' 不存在`);
      const clash = read.document.groups.find((group) => group.id !== groupId && group.name.trim() === name);
      if (clash !== undefined) return rejected('duplicate-group', `分组 '${name}' 已经存在(id:${clash.id})`);
      if (target.name === name) {
        return { revision: read.document.revision, group: { id: groupId, name } };
      }
      const groups = read.document.groups.map((group) => (
        group.id === groupId ? { ...group, name } : group
      ));
      const result = await service.commit(
        scope,
        [{ kind: 'patch', patch: { groups } }],
        baseRevision,
      );
      if (!result.ok) return commitResult(result);
      return { revision: result.document.revision, group: { id: groupId, name } };
    },
  };

  const groupRemove: InvestAction = {
    name: 'watchlist.group.remove',
    side: 'host',
    title: '删自选分组(有成员时必须先移走或显式删成员;默认分组不能删)',
    args: {
      type: 'object',
      required: ['groupId', 'baseRevision'],
      properties: {
        baseRevision: { type: 'integer', minimum: 0 },
        groupId: { type: 'string' },
        moveItemsTo: { type: 'string', description: '把组内成员移到这个分组(与 deleteItems 二选一)' },
        deleteItems: { type: 'boolean', description: '连组内成员一起删(与 moveItemsTo 二选一)' },
      },
    },
    idempotency: 'mutable',
    timeoutMs: 15_000,
    async run(args, context) {
      const input = recordOf(args);
      if (input === undefined) throw codedError('bad-args', '参数必须是对象');
      const groupId = input['groupId'];
      if (typeof groupId !== 'string' || groupId.trim() === '') throw codedError('bad-args', 'groupId 必须是非空字符串');
      const baseRevision = integerOf(input['baseRevision']);
      if (baseRevision === undefined) throw codedError('bad-args', 'baseRevision 必须是非负整数');
      const rawMove = input['moveItemsTo'];
      if (rawMove !== undefined && (typeof rawMove !== 'string' || rawMove.trim() === '')) {
        throw codedError('bad-args', 'moveItemsTo 必须是非空字符串');
      }
      const rawDelete = input['deleteItems'];
      if (rawDelete !== undefined && typeof rawDelete !== 'boolean') {
        throw codedError('bad-args', 'deleteItems 必须是布尔值');
      }
      const moveItemsTo = typeof rawMove === 'string' ? rawMove.trim() : undefined;
      const deleteItems = rawDelete === true;
      if (moveItemsTo !== undefined && deleteItems) {
        throw codedError('bad-args', 'moveItemsTo 与 deleteItems 只能给一个');
      }
      const scope = scopeOfContext(context);
      const read = await readForWrite(service, scope);
      if (!read.ok) return read.value;
      const target = read.document.groups.find((group) => group.id === groupId);
      if (target === undefined) return rejected('missing-group', `分组 '${groupId}' 不存在`);
      if (groupId === DEFAULT_GROUP_ID) {
        return rejected('default-group', '默认分组不能删;可以改名,或把成员移走后保留它');
      }
      const child = read.document.groups.find((group) => group.parentId === groupId);
      if (child !== undefined) {
        return rejected('group-has-children', `分组 '${groupId}' 下还有子分组 '${child.id}',先处理子分组`);
      }
      const members = read.document.items.filter((item) => item.groupId === groupId);
      if (members.length > 0 && moveItemsTo === undefined && !deleteItems) {
        return rejected(
          'group-not-empty',
          `分组 '${groupId}' 里还有 ${members.length} 条;用 moveItemsTo 移到别的分组,或 deleteItems:true 一起删`,
        );
      }
      if (moveItemsTo !== undefined) {
        if (moveItemsTo === groupId) throw codedError('bad-args', 'moveItemsTo 不能是分组自己');
        if (!read.document.groups.some((group) => group.id === moveItemsTo)) {
          return rejected('missing-group', `目标分组 '${moveItemsTo}' 不存在`);
        }
      }
      const ops: WatchlistOp[] = [];
      if (moveItemsTo !== undefined) {
        ops.push({ kind: 'move', itemIds: members.map((item) => item.id), groupId: moveItemsTo });
      } else if (deleteItems && members.length > 0) {
        ops.push({ kind: 'remove', itemIds: members.map((item) => item.id) });
      }
      ops.push({
        kind: 'patch',
        patch: { groups: read.document.groups.filter((group) => group.id !== groupId) },
      });
      return commitResult(await service.commit(scope, ops, baseRevision));
    },
  };

  return [list, add, remove, move, pin, groupAdd, groupRename, groupRemove];
}

/** 收窄成 host 自选服务(形状再证)。 */
export function watchlistServiceOf(value: unknown): WatchlistHostService | undefined {
  const record = recordOf(value);
  if (record === undefined) return undefined;
  if (typeof record['get'] !== 'function') return undefined;
  if (typeof record['commit'] !== 'function') return undefined;
  return value as WatchlistHostService;
}


/** 旧核心没有 describe 时跳过工具描述说明。 */
function describeGroup(registry: ActionRegistry, id: string, text: string): (() => void) | undefined {
  const face = registry as { describe?: (id: string, text: string) => () => void };
  return typeof face.describe === 'function' ? face.describe(id, text) : undefined;
}

/** 收窄成宿主动作注册表(只认本模块真正会用的那一个方法)。 */
export function actionRegistryOf(value: unknown): ActionRegistry | undefined {
  const record = recordOf(value);
  return record !== undefined && typeof record['register'] === 'function'
    ? value as ActionRegistry
    : undefined;
}

/**
 * 把宿主动作注册进核心的 `investActions`。
 *
 * **全有或全无**:注册表对同名动作抛错(重挂载/装了两份),这时不能留下前几条
 * 已注册、后面没有的半截状态 —— 先把已注册的撤掉再把错抛给调用方。
 * @param registry - 宿主动作注册表。
 * @param service - host 自选服务。
 * @param options - 写入口的市场键校验(查不到 venue 时放行)。
 * @returns 幂等 disposer。
 */
export function registerWatchlistActions(
  registry: ActionRegistry,
  service: WatchlistHostService,
  options: WatchlistActionOptions = {},
): () => void {
  const disposers: Array<() => void> = [];
  try {
    const hint = describeGroup(registry, 'watchlist', '自选:watchlist.*;分组用 watchlist.group.*,列表顺序与分组一起改。');
    if (hint !== undefined) disposers.push(hint);
    for (const action of createWatchlistActions(service, options)) {
      disposers.push(registry.register(action));
    }
  } catch (error) {
    for (const dispose of disposers.reverse()) {
      try {
        dispose();
      } catch {
        /* 已清理 */
      }
    }
    throw error;
  }
  return () => {
    for (const dispose of disposers.reverse()) {
      try {
        dispose();
      } catch {
        /* 已清理 */
      }
    }
  };
}
