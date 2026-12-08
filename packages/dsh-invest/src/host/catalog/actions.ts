// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `catalog.*` 宿主动作：让 agent 通过唯一的 `invest_action` 查标的目录。
 *
 * 动作**不复制路由校验**：搜索、单标的、事件、状态、刷新与换源都经内存 req/res
 * 适配器调用 `handleCatalogRoute`，与页面/HTTP 共用同一条命令路径 —— 400/404/503
 * 的语义、keyset 游标与刷新目标解析只有一份实现。
 *
 * `catalog.screen` 没有 HTTP 路由（只给自选动态分组内部用），直接走
 * `CatalogService.screen`；只读 SQL 的护栏在 store 的 AST 双层校验 + SQLite
 * authorizer 里，动作本身不另造一套。
 *
 * 刷新动作要把调用方工作区带下去：目录刷新走 `fetchJsonFor`，代理/凭据/退避都按
 * 那次请求的工作区取，与页面发起的刷新一致。
 *
 * @module dsh-invest/host/catalog/actions
 */

import { codedError, type ActionRunContext, type InvestAction } from '../../shared/actions.ts';
import type { ActionRegistry } from '../../shared/actions/registry.ts';
import { ASSET_CLASSES, isAssetClass } from '../../shared/market/ids.ts';
import { callInMemoryRoute, type InMemoryReply } from '../actions/in-memory-route.ts';
import {
  optionalBoolean,
  optionalInteger,
  optionalText,
  recordOf,
  requiredText,
  stringsOf,
} from '../actions/inputs.ts';
import { handleCatalogRoute, type CatalogRouteDeps } from './routes.ts';
import { CatalogScreenError } from './screen.ts';
import { SCREEN_MAX_ROWS } from './sqlsafe.ts';

/** 动作拿目录依赖的方式；工作区来自本次调用的会话 cwd。 */
export type CatalogDepsFor = (context?: ActionRunContext) => CatalogRouteDeps;

/** 搜索一次返回的默认/最大行数。翻页用 `nextCursor`。 */
const SEARCH_LIMIT_DEFAULT = 20;
const SEARCH_LIMIT_MAX = 200;
/** slot 列表默认/最大行数。目录多到几十个 slot 时别一次全塞进上下文。 */
const SLOT_LIMIT_DEFAULT = 50;
const SLOT_LIMIT_MAX = 500;
/** 只读 SQL 默认返回行数。 */
const SCREEN_LIMIT_DEFAULT = 100;
/** SQL 文本上限：正常筛选语句远小于它。 */
const SQL_MAX_LENGTH = 4_000;
/** 一次搜索最多几个 venue 过滤。 */
const VENUES_MAX = 64;
/** ticker 上限；与 HTTP 路由同值。 */
const TICKER_MAX = 128;

type Reply = InMemoryReply;

/** 与页面/HTTP 共用同一条命令路径：把目录的路由处理器接到内存适配器上。 */
function call(
  deps: CatalogRouteDeps,
  method: 'GET' | 'POST',
  path: string,
  body?: Record<string, unknown>,
): Promise<Reply> {
  return callInMemoryRoute(
    (req, res, route) => handleCatalogRoute(req, res, route, deps),
    { method, path, ...(body === undefined ? {} : { body }), owner: '目录' },
  );
}

/** HTTP 状态折成动作失败码；消息原样保留，agent 不需要猜。 */
function failed(reply: Reply): never {
  const message = typeof reply.body['message'] === 'string' ? reply.body['message'] : `HTTP ${reply.status}`;
  if (reply.status === 503) throw codedError('not-implemented', message);
  if (reply.status >= 400 && reply.status < 500) throw codedError('bad-args', message);
  throw codedError('data-unavailable', message);
}

/** 成功响应；4xx/5xx 抛出。 */
function ok(reply: Reply): Record<string, unknown> {
  if (reply.status >= 400) failed(reply);
  return reply.body;
}

function depsOf(depsFor: CatalogDepsFor, context: ActionRunContext | undefined): CatalogRouteDeps {
  return depsFor(context);
}

/** 业务拒绝：工具调用成功、目录里没有这个答案。 */
interface BusinessFailure {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
}

/** 「目录里没有这只标的」：这是确定答案；同时指路搜索。 */
function missingInCatalog(venue: string, ticker: string, market: string | undefined): BusinessFailure {
  return {
    ok: false,
    code: 'not-found',
    message: `目录里没有 ${venue}:${ticker}${market === undefined ? '' : ` (${market})`}；先用 catalog.search 找代码。`,
  };
}

/** 可选品种类别。 */
function optionalAssetClass(args: unknown, key = 'assetClass'): string | undefined {
  const value = recordOf(args)?.[key];
  if (value === undefined) return undefined;
  if (!isAssetClass(value)) throw codedError('bad-args', `${key} 必须是 ${ASSET_CLASSES.join(' / ')} 之一`);
  return value;
}

/** 查询串；空值不写进去。 */
function searchOf(pairs: readonly (readonly [string, string | undefined])[]): string {
  const query = new URLSearchParams();
  for (const [key, value] of pairs) {
    if (value !== undefined && value !== '') query.set(key, value);
  }
  const text = query.toString();
  return text === '' ? '' : `?${text}`;
}

/** 一个标的的查询串。 */
function instrumentQuery(venue: string, ticker: string, market: string | undefined): string {
  return searchOf([['venue', venue], ['ticker', ticker], ['market', market]]);
}

/** slot 摘要里只保留 agent 决策要用的字段。 */
function compactSlot(slot: Record<string, unknown>): Record<string, unknown> {
  const lastError = recordOf(slot['lastError']);
  const missing = Array.isArray(slot['missing']) ? slot['missing'] : [];
  return {
    id: slot['id'],
    venue: slot['venue'],
    market: slot['market'],
    ...(slot['assetClass'] === undefined ? {} : { assetClass: slot['assetClass'] }),
    rows: slot['rows'],
    state: slot['state'],
    stale: slot['stale'],
    ...(missing.length === 0 ? {} : { missing }),
    ...(typeof slot['asOf'] !== 'number' || slot['asOf'] === 0 ? {} : { asOf: slot['asOf'] }),
    ...(typeof slot['source'] !== 'string' || slot['source'] === '' ? {} : { source: slot['source'] }),
    ...(slot['blocked'] === true ? { blocked: true } : {}),
    ...(typeof slot['nextRefreshAt'] !== 'number' ? {} : { nextRefreshAt: slot['nextRefreshAt'] }),
    ...(lastError === undefined ? {} : {
      lastError: {
        code: lastError['code'],
        message: lastError['message'],
      },
    }),
  };
}

/** 一页搜索结果投影成动作回执；缺字段不写键。 */
function searchResultOf(body: Record<string, unknown>): Record<string, unknown> {
  return {
    q: body['q'],
    rows: body['rows'],
    total: body['total'],
    limit: body['limit'],
    revision: body['revision'],
    staleSlots: body['staleSlots'],
    ...(body['nextCursor'] === undefined ? {} : { nextCursor: body['nextCursor'] }),
    ...(body['asOf'] === undefined ? {} : { asOf: body['asOf'] }),
  };
}

const VENUE = {
  type: 'string',
  description: '数据源 / 交易所的 venue id（如 tencent / eastmoney / binance / ccxt.okx）',
} as const;
const TICKER = {
  type: 'string',
  maxLength: TICKER_MAX,
  description: '源侧代码原文（如 600519 / BTCUSDT / 700.HK）',
} as const;
const MARKET = {
  type: 'string',
  description: '规范市场键（如 stock / etf / spot / linear-usdt）；省略时按 ticker 选主市场',
} as const;

const SEARCH_RETURNS = {
  type: 'object',
  description: '一页目录命中；`nextCursor` 翻下一页，`staleSlots` 是这次结果里过期的 slot',
  properties: {
    q: { type: 'string' },
    rows: { type: 'array', items: { type: 'object' } },
    total: { type: 'integer' },
    limit: { type: 'integer' },
    revision: { type: 'integer' },
    nextCursor: { type: 'string' },
    staleSlots: { type: 'array', items: { type: 'string' } },
    asOf: { type: 'integer', description: '这批行的上游时刻（epoch ms）' },
  },
} as const;

const SCREEN_RETURNS = {
  type: 'object',
  description: '只读 SQL 的结果行（含 venue + 目录列）',
  properties: {
    rows: { type: 'array', items: { type: 'object' } },
    truncated: { type: 'boolean', description: '结果超过本次 limit 时为 true' },
  },
} as const;

/**
 * 造七条目录动作。
 * @param depsFor - 本次调用的目录依赖（工作区用于刷新时的出站面）。
 * @returns 动作定义。
 */
export function createCatalogActions(depsFor: CatalogDepsFor): InvestAction[] {
  const search: InvestAction = {
    name: 'catalog.search',
    side: 'host',
    title: '跨源搜索标的目录（名称/代码/事件；可按 venue / 品种 / 市场过滤，keyset 翻页）',
    args: {
      type: 'object',
      properties: {
        q: {
          type: 'string',
          description: '关键词（代码 / 名称 / 事件标题）；留空 = 按市值→成交额→价格浏览，用来列一个市场的标的',
        },
        venues: {
          type: 'array', items: { type: 'string' }, maxItems: VENUES_MAX,
          description: '只搜这些 venue；省略 = 全部已注册目录',
        },
        classes: {
          type: 'array', items: { type: 'string', enum: [...ASSET_CLASSES] }, maxItems: ASSET_CLASSES.length,
          description: '只搜这些品种类别（equity / etf / crypto / prediction …）',
        },
        market: MARKET,
        limit: {
          type: 'integer', minimum: 1, maximum: SEARCH_LIMIT_MAX,
          description: `本次最多几行，缺省 ${SEARCH_LIMIT_DEFAULT}`,
        },
        cursor: { type: 'string', description: '翻页游标：上一次返回的 nextCursor' },
      },
    },
    returns: SEARCH_RETURNS,
    idempotency: 'pure',
    timeoutMs: 10_000,
    examples: [
      { q: '茅台', limit: 10 },
      { q: 'BTC', venues: ['binance'], classes: ['crypto'], limit: 20 },
      { q: '', venues: ['tencent'], classes: ['etf'], market: 'etf', limit: 20 },
    ],
    errors: ['bad-args', 'not-implemented'],
    links: ['catalog.instrument', 'catalog.alternatives', 'watchlist.add'],
    async run(args, context) {
      const venues = stringsOf(args, 'venues', VENUES_MAX);
      const classes = stringsOf(args, 'classes', ASSET_CLASSES.length);
      const limit = optionalInteger(args, 'limit', 1, SEARCH_LIMIT_MAX) ?? SEARCH_LIMIT_DEFAULT;
      const path = `/catalog/search${searchOf([
        ['q', optionalText(args, 'q', 200) ?? ''],
        ['venues', venues?.join(',')],
        ['classes', classes?.join(',')],
        ['market', optionalText(args, 'market')],
        ['limit', String(limit)],
        ['cursor', optionalText(args, 'cursor')],
      ])}`;
      const body = ok(await call(depsOf(depsFor, context), 'GET', path));
      return searchResultOf(body);
    },
  };

  const instrument: InvestAction = {
    name: 'catalog.instrument',
    side: 'host',
    title: '读一个标的的目录行（名称 / 品种 / 状态 / 价格字段 + asOf / stale）',
    args: {
      type: 'object',
      required: ['venue', 'ticker'],
      properties: { venue: VENUE, ticker: TICKER, market: MARKET },
    },
    returns: {
      type: 'object',
      description: '命中时回 row（含 venue）与这次读取的时间语义',
      properties: {
        row: { type: 'object' },
        asOf: { type: 'integer', description: '上游数据的时刻（epoch ms）' },
        stale: { type: 'boolean', description: '超过硬过期时间；仍可用但要说明' },
        generation: { type: 'integer' },
      },
    },
    idempotency: 'pure',
    timeoutMs: 5_000,
    examples: [{ venue: 'tencent', ticker: '600519' }, { venue: 'binance', ticker: 'BTCUSDT', market: 'spot' }],
    errors: ['bad-args', 'not-implemented'],
    links: ['catalog.event', 'catalog.alternatives', 'detail.read'],
    async run(args, context) {
      const venue = requiredText(args, 'venue', 32);
      const ticker = requiredText(args, 'ticker', TICKER_MAX);
      const market = optionalText(args, 'market');
      const reply = await call(
        depsOf(depsFor, context),
        'GET',
        `/catalog/instrument${instrumentQuery(venue, ticker, market)}`,
      );
      if (reply.status === 404) return missingInCatalog(venue, ticker, market);
      const body = ok(reply);
      const { ok: _ok, asOf, stale, generation, ...row } = body;
      return { row, asOf, stale, generation };
    },
  };

  const event: InvestAction = {
    name: 'catalog.event',
    side: 'host',
    title: '读同一事件（或同一问句）的其它 outcome；预测市场画 Yes/No 时用',
    args: {
      type: 'object',
      required: ['venue', 'ticker'],
      properties: { venue: VENUE, ticker: TICKER, market: MARKET },
    },
    returns: {
      type: 'object',
      description: '同事件的目录行；找不到事件时只回这一行',
      properties: { rows: { type: 'array', items: { type: 'object' } } },
    },
    idempotency: 'pure',
    timeoutMs: 5_000,
    examples: [{ venue: 'polymarket', ticker: 'will-it-rain-2026', market: 'prediction' }],
    errors: ['bad-args', 'not-implemented'],
    links: ['catalog.instrument', 'chart.set_symbol'],
    async run(args, context) {
      const venue = requiredText(args, 'venue', 32);
      const ticker = requiredText(args, 'ticker', TICKER_MAX);
      const market = optionalText(args, 'market');
      const reply = await call(
        depsOf(depsFor, context),
        'GET',
        `/catalog/event${instrumentQuery(venue, ticker, market)}`,
      );
      if (reply.status === 404) return missingInCatalog(venue, ticker, market);
      return { rows: ok(reply)['rows'] };
    },
  };

  const slots: InvestAction = {
    name: 'catalog.slots',
    side: 'host',
    title: '列出目录 slot 的覆盖与状态（行数 / active / stale / 最近错误 / 下次刷新），回答「哪个市场有标的」',
    args: {
      type: 'object',
      properties: {
        venue: VENUE,
        market: MARKET,
        assetClass: { type: 'string', enum: [...ASSET_CLASSES] },
        limit: {
          type: 'integer', minimum: 1, maximum: SLOT_LIMIT_MAX,
          description: `本次最多几个 slot，缺省 ${SLOT_LIMIT_DEFAULT}`,
        },
      },
    },
    returns: {
      type: 'object',
      description: '目录版本、可用性与按过滤截断后的 slot 摘要',
      properties: {
        available: { type: 'boolean', description: 'SQLite 索引是否已打开' },
        revision: { type: 'integer' },
        total: { type: 'integer', description: '过滤后的 slot 数（截断前）' },
        truncated: { type: 'boolean' },
        slots: { type: 'array', items: { type: 'object' } },
        scheduler: { type: 'object', description: '刷新队列：pending / active / 下次到期' },
      },
    },
    idempotency: 'pure',
    timeoutMs: 5_000,
    examples: [{ venue: 'tencent' }, { assetClass: 'etf', limit: 20 }],
    errors: ['bad-args', 'not-implemented'],
    links: ['catalog.refresh', 'catalog.search'],
    async run(args, context) {
      const venue = optionalText(args, 'venue', 32);
      const market = optionalText(args, 'market');
      const assetClass = optionalAssetClass(args);
      const limit = optionalInteger(args, 'limit', 1, SLOT_LIMIT_MAX) ?? SLOT_LIMIT_DEFAULT;
      const body = ok(await call(depsOf(depsFor, context), 'GET', '/catalog/slots'));
      const index = recordOf(body['index']);
      const all = Array.isArray(body['slots']) ? body['slots'] as Record<string, unknown>[] : [];
      const matching = all.filter((slot) =>
        (venue === undefined || slot['venue'] === venue)
        && (market === undefined || slot['market'] === market)
        && (assetClass === undefined || slot['assetClass'] === assetClass));
      return {
        available: index?.['available'] === true,
        revision: body['revision'],
        total: matching.length,
        truncated: matching.length > limit,
        slots: matching.slice(0, limit).map(compactSlot),
        scheduler: body['scheduler'],
      };
    },
  };

  const refresh: InvestAction = {
    name: 'catalog.refresh',
    side: 'host',
    title: '显式刷新一个目录 slot（venue + 可选市场/品种；force 忽略冷却）',
    args: {
      type: 'object',
      required: ['venue'],
      properties: {
        venue: VENUE,
        market: MARKET,
        assetClass: { type: 'string', enum: [...ASSET_CLASSES] },
        force: { type: 'boolean', description: '忽略到期时间与冷却，立刻排一次（缺省 false）' },
      },
    },
    returns: {
      type: 'object',
      description: '受理与被跳过的 slot；刷新在后台跑，进度用 catalog.slots 看',
      properties: {
        accepted: { type: 'array', items: { type: 'object' }, description: '每项含 slot / venue / marketType' },
        skipped: { type: 'array', items: { type: 'object' }, description: '每项含 reason（unknown-slot / cooling-down …）' },
      },
    },
    idempotency: 'mutable',
    timeoutMs: 15_000,
    examples: [{ venue: 'tencent', market: 'etf' }, { venue: 'binance', market: 'spot', force: true }],
    errors: ['bad-args', 'not-implemented'],
    links: ['catalog.slots', 'catalog.search'],
    async run(args, context) {
      const venue = requiredText(args, 'venue', 32);
      const market = optionalText(args, 'market');
      const assetClass = optionalAssetClass(args);
      const force = optionalBoolean(args, 'force') ?? false;
      const body = ok(await call(depsOf(depsFor, context), 'POST', '/catalog/refresh', {
        targets: [{
          venue,
          ...(market === undefined ? {} : { market }),
          ...(assetClass === undefined ? {} : { assetClass }),
        }],
        force,
      }));
      const accepted = Array.isArray(body['accepted']) ? body['accepted'] : [];
      const skipped = Array.isArray(body['skipped']) ? body['skipped'] : [];
      if (accepted.length === 0) {
        const reasons = skipped
          .map((one) => recordOf(one)?.['reason'])
          .filter((one): one is string => typeof one === 'string');
        throw codedError(
          'bad-args',
          `没有可刷新的目录 slot（${reasons.length === 0 ? '没有匹配' : [...new Set(reasons)].join(' / ')}）；`
          + '用 catalog.slots 看这个 venue 有哪些 market。',
        );
      }
      return { accepted, skipped };
    },
  };

  const alternatives: InvestAction = {
    name: 'catalog.alternatives',
    side: 'host',
    title: '查同一个标的在其它 venue 的等价代码（换源、跨源对照时用）',
    args: {
      type: 'object',
      required: ['venue', 'ticker'],
      properties: { venue: VENUE, ticker: TICKER, market: MARKET },
    },
    returns: {
      type: 'object',
      description: '按名称完全匹配、类型一致挑出的其它 venue 候选；最多 8 个',
      properties: {
        name: { type: 'string', description: '目录里的展示名；查不到时缺席' },
        candidates: { type: 'array', items: { type: 'object' } },
      },
    },
    idempotency: 'pure',
    timeoutMs: 10_000,
    examples: [{ venue: 'tencent', ticker: '600519' }],
    errors: ['bad-args', 'not-implemented'],
    links: ['catalog.search', 'catalog.instrument', 'source.configure'],
    async run(args, context) {
      const venue = requiredText(args, 'venue', 32);
      const ticker = requiredText(args, 'ticker', TICKER_MAX);
      const market = optionalText(args, 'market');
      const body = ok(await call(
        depsOf(depsFor, context),
        'GET',
        `/catalog/alternatives${instrumentQuery(venue, ticker, market)}`,
      ));
      return {
        ...(body['name'] === undefined ? {} : { name: body['name'] }),
        candidates: body['candidates'],
      };
    },
  };

  const screen: InvestAction = {
    name: 'catalog.screen',
    side: 'host',
    title: '对当前目录快照跑一条只读 SQL（筛选/排序/取前 N；表只有 screen_instrument）',
    args: {
      type: 'object',
      required: ['sql'],
      properties: {
        sql: {
          type: 'string',
          maxLength: SQL_MAX_LENGTH,
          description: '单条 SELECT，只能引用 screen_instrument。列：venue, market, ticker, name, base, quote, '
            + 'asset_class, type, status, price, change_pct(百分数), turnover, volume, market_cap, '
            + 'float_market_cap, as_of(epoch ms)。结果必须含 venue 与 ticker；宿主强制 LIMIT。',
        },
        limit: {
          type: 'integer', minimum: 1, maximum: SCREEN_MAX_ROWS,
          description: `最多返回几行，缺省 ${SCREEN_LIMIT_DEFAULT}`,
        },
      },
    },
    returns: SCREEN_RETURNS,
    idempotency: 'pure',
    timeoutMs: 20_000,
    examples: [
      { sql: "SELECT * FROM screen_instrument WHERE venue = 'tencent' AND asset_class = 'equity' AND (status IS NULL OR status <> 'delisted') ORDER BY turnover DESC LIMIT 20" },
      { sql: "SELECT * FROM screen_instrument WHERE asset_class = 'etf' AND market_cap > 0 ORDER BY market_cap DESC", limit: 50 },
    ],
    errors: ['bad-args', 'not-implemented'],
    links: ['catalog.slots', 'watchlist.dynamic.create', 'catalog.instrument'],
    async run(args, context) {
      const sql = requiredText(args, 'sql', SQL_MAX_LENGTH);
      const limit = optionalInteger(args, 'limit', 1, SCREEN_MAX_ROWS) ?? SCREEN_LIMIT_DEFAULT;
      const deps = depsOf(depsFor, context);
      if (!deps.service.available()) {
        throw codedError('not-implemented', '标的目录还没就绪（SQLite 索引未打开），catalog.screen 现在跑不了。');
      }
      try {
        return deps.service.screen(sql, limit);
      } catch (error) {
        if (error instanceof CatalogScreenError) throw codedError('bad-args', error.message);
        throw error;
      }
    },
  };

  return [search, instrument, event, slots, refresh, alternatives, screen];
}

/**
 * 把 `catalog.*` 注册进宿主动作注册表。
 * @param registry - 宿主动作注册表。
 * @param depsFor - 本次调用的目录依赖（工作区用于刷新时的出站面）。
 * @returns 幂等 disposer。
 */
export function registerCatalogActions(registry: ActionRegistry, depsFor: CatalogDepsFor): () => void {
  const disposers = [
    registry.describe(
      'catalog',
      '标的目录:catalog.*;先 catalog.slots 看 venue/market 覆盖,再 search / instrument / screen;refresh 是写操作。',
    ),
    ...createCatalogActions(depsFor).map((action) => registry.register(action)),
  ];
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
