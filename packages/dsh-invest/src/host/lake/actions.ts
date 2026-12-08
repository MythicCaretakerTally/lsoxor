// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 行情湖下载动作：`download.*`。
 *
 * 动作**不复制路由校验**：它通过一个内存 req/res 适配器调用 `handleLakeRoute`，
 * 与页面/HTTP 共用同一条命令路径。这样 400/404/409 的语义、Intent CAS、
 * readOnly 门与 selector 上限只有一份实现。
 *
 * 动作执行在宿主的湖实例上；页面只是展示面。动作不导航、不抢窗口。
 *
 * @module dsh-invest/host/lake/actions
 */

import { codedError, type ActionRunContext, type InvestAction } from '../../shared/actions.ts';
import type { ActionRegistry } from '../../shared/actions/registry.ts';
import { callInMemoryRoute, type InMemoryReply } from '../actions/in-memory-route.ts';
import { handleLakeRoute, type LakeRouteDeps } from './routes.ts';
import type { AttemptRecord } from './attempts.ts';
import type { IntentView } from './projections.ts';
import { completionOf } from './completions.ts';
import { optionalEnum } from '../actions/inputs.ts';
import { seriesIdOf } from './paths.ts';
import { targetEnd, targetStart } from './work.ts';
import { describeError } from '../../shared/errors.ts';

/** 动作拿湖依赖的方式；湖未启动时返回 undefined。 */
export type LakeDepsFor = () => LakeRouteDeps | undefined;

type Reply = InMemoryReply;

/** 与页面/HTTP 共用同一条命令路径：把湖的路由处理器接到内存适配器上。 */
function call(
  deps: LakeRouteDeps,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  body?: Record<string, unknown>,
): Promise<Reply> {
  return callInMemoryRoute(
    (req, res, route) => handleLakeRoute(req, res, route, deps),
    { method, path, ...(body === undefined ? {} : { body }), owner: '湖' },
  );
}

/** HTTP 状态折成动作失败码；消息原样保留，agent 不需要猜。 */
function failed(reply: Reply): never {
  const body = reply.body;
  const code = typeof body['code'] === 'string' ? body['code'] : '';
  const message = typeof body['message'] === 'string' ? body['message'] : `HTTP ${reply.status}`;
  if (reply.status === 409 && code === 'lake-read-only') {
    throw codedError('read-only', message);
  }
  if (reply.status === 409 && code === 'compact-busy') {
    throw codedError('data-unavailable', message);
  }
  if (reply.status === 404) {
    throw codedError('bad-args', message);
  }
  if (reply.status >= 400 && reply.status < 500) {
    throw codedError('bad-args', message);
  }
  throw codedError('data-unavailable', message);
}

function ok(reply: Reply): Record<string, unknown> {
  if (reply.status >= 400) failed(reply);
  return reply.body;
}

function depsOf(depsFor: LakeDepsFor): LakeRouteDeps {
  const deps = depsFor();
  if (deps === undefined) {
    throw codedError('not-implemented', '行情湖还没有就绪（未启动或没有工作区）。');
  }
  return deps;
}

function text(args: unknown, key: string): string | undefined {
  if (typeof args !== 'object' || args === null) return undefined;
  const value = (args as Record<string, unknown>)[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function requiredText(args: unknown, key: string): string {
  const value = text(args, key);
  if (value === undefined) throw codedError('bad-args', `参数 ${key} 必须是非空字符串`);
  return value;
}

function intIn(args: unknown, key: string, min: number, max: number): number | undefined {
  if (typeof args !== 'object' || args === null) return undefined;
  const value = (args as Record<string, unknown>)[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw codedError('bad-args', `参数 ${key} 必须是 ${min}..${max} 的整数`);
  }
  return value;
}

/** epoch 毫秒或 ISO-8601；只留毫秒给命令层。 */
function epochOf(args: unknown, key: string): number | undefined {
  if (typeof args !== 'object' || args === null) return undefined;
  const value = (args as Record<string, unknown>)[key];
  if (value === undefined) return undefined;
  if (typeof value === 'number' && Number.isSafeInteger(value)) return value;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && Number.isSafeInteger(parsed)) return parsed;
  }
  throw codedError('bad-args', `参数 ${key} 必须是整数毫秒或 ISO-8601 时间`);
}

function textArray(args: unknown, key: string): string[] | undefined {
  if (typeof args !== 'object' || args === null) return undefined;
  const value = (args as Record<string, unknown>)[key];
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length === 0 || !value.every((one) => typeof one === 'string' && one !== '')) {
    throw codedError('bad-args', `参数 ${key} 必须是非空字符串数组`);
  }
  return [...new Set(value as string[])];
}

function objectOf(args: unknown, key: string): Record<string, unknown> | undefined {
  if (typeof args !== 'object' || args === null) return undefined;
  const value = (args as Record<string, unknown>)[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw codedError('bad-args', `参数 ${key} 必须是对象`);
  }
  return value as Record<string, unknown>;
}

const INTENT_ID = { type: 'string', description: 'Intent id（download.create/list/status 返回）' } as const;
const VENUE = { type: 'string', description: '交易所/数据源 venue，例如 binance' } as const;
const MARKET_TYPE = { type: 'string', description: '市场类型，例如 linear-usdt / stock / etf' } as const;

/**
 * 轻量视图 → 动作回执的窄化。
 *
 * **缺字段就不写这个键**：宿主要求动作结果能无损序列化，显式 `undefined` 会让整次
 * 调用被判成「非法输出」—— 动作其实已经执行了（Intent 建好了），agent 却只收到一个
 * 错误，接着很可能重试一遍。轻量视图本来就不带 `requestId` / 进度 / 结算字段，
 * 这里不能为它们编一个 `null`（那是在说「有这个字段，值是空」）。
 */
function intentSummary(intent: Record<string, unknown>): Record<string, unknown> {
  const select = (key: string): unknown => intent[key];
  const summary: Record<string, unknown> = {
    intentId: select('id'),
    requestId: select('requestId'),
    state: select('state'),
    venue: select('venue'),
    marketType: select('marketType'),
    target: select('target'),
    selector: select('selector'),
    kinds: select('kinds'),
    tfs: select('tfs'),
    seriesTotal: select('seriesTotal'),
    seriesDone: select('seriesDone'),
    coveragePct: select('coveragePct'),
    createdAt: select('createdAt'),
    startedAt: select('startedAt'),
    finishedAt: select('finishedAt'),
    detail: select('detail'),
    lastAttempt: select('lastAttempt'),
    degraded: select('degraded'),
    revision: select('revision'),
  };
  return withoutUndefined(summary);
}

/**
 * 列表行的精简版:够认出「哪个任务、哪个市场、做到哪一步」。
 *
 * 完整行(含 target/selector/lastAttempt)只在 `detail:"full"` 时给;单条详情
 * 走 `download.status`。
 * @param intent - 完整摘要行。
 * @returns 精简行。
 */
function compactIntentOf(intent: Record<string, unknown>): Record<string, unknown> {
  const summary: Record<string, unknown> = {
    intentId: intent['intentId'],
    state: intent['state'],
    venue: intent['venue'],
    marketType: intent['marketType'],
    kinds: intent['kinds'],
    tfs: intent['tfs'],
    seriesTotal: intent['seriesTotal'],
    seriesDone: intent['seriesDone'],
    coveragePct: intent['coveragePct'],
    createdAt: intent['createdAt'],
    ...(intent['finishedAt'] === undefined ? {} : { finishedAt: intent['finishedAt'] }),
  };
  return withoutUndefined(summary);
}

function intentViews(reply: Reply): Record<string, unknown>[] {
  const body = ok(reply);
  const intents = body['intents'];
  return Array.isArray(intents) ? intents as Record<string, unknown>[] : [];
}

function oneIntent(reply: Reply): Record<string, unknown> {
  const body = ok(reply);
  const intent = body['intent'];
  if (typeof intent !== 'object' || intent === null) {
    throw codedError('script-error', '湖返回的 Intent 形状不对');
  }
  return intent as Record<string, unknown>;
}

/**
 * 动作回执只能是无损 JSON：去掉显式 `undefined` 的键。
 *
 * 这层窄化是从宿主工具桥的要求倒推出来的 —— 回执里留一个 `undefined`，整次调用会
 * 被判成非法输出，而动作其实已经执行了。缺字段就省略；不要改写成 `null`，那是在说
 * 「有这个字段、值是空」，两件事不一样。
 */
function withoutUndefined(record: Record<string, unknown>): Record<string, unknown> {
  for (const key of Object.keys(record)) {
    if (record[key] === undefined) delete record[key];
  }
  return record;
}

/** 一页序列：只保留 agent 需要的行。 */
function seriesPage(reply: Reply): Record<string, unknown> {
  const body = ok(reply);
  const rows = Array.isArray(body['series']) ? body['series'] as Record<string, unknown>[] : [];
  const items = rows.map((row) => withoutUndefined({
    symbol: row['symbol'], kind: row['kind'], tf: row['tf'],
    firstTs: row['firstTs'], lastTs: row['lastTs'],
    parts: row['parts'], tailRows: row['tailRows'], bytes: row['bytes'],
    segments: row['segments'], wantedBy: row['wantedBy'], blockedBy: row['blockedBy'],
  }));
  return { items, nextCursor: body['nextCursor'] ?? null, truncated: body['nextCursor'] !== null };
}

/** 单 Intent 状态，不带 attempts（由 status 动作补最近一条）。 */
async function statusOf(deps: LakeRouteDeps, intentId: string, seriesLimit = 20): Promise<Record<string, unknown>> {
  /*
   * 只取**轻量视图**：完整视图会把该 Intent 的每条序列都补索引、解析覆盖，一个
   * 5224 标的的任务就是几分钟；状态由暂停/完成/结算/尝试推得，逐序列覆盖由下面
   * 的 `/lake/series` 分页给。
   */
  const intentReply = await call(deps, 'GET', `/lake/intents/${encodeURIComponent(intentId)}?view=brief`);
  const intent = oneIntent(intentReply);
  const seriesReply = await call(
    deps, 'GET',
    `/lake/series?intentId=${encodeURIComponent(intentId)}&limit=${seriesLimit}`,
  );
  return { intent: intentSummary(intent), series: seriesPage(seriesReply) };
}

const MODES = ['static', 'latest', 'follow'] as const;
type Mode = typeof MODES[number];

function modeOf(args: unknown): Mode {
  const value = text(args, 'mode');
  if (value === undefined || !(MODES as readonly string[]).includes(value)) {
    throw codedError('bad-args', 'mode 必须是 static / latest / follow');
  }
  return value as Mode;
}

/** 取 create 的 selector；顶层 symbols 是 list 的糖。 */
function selectorOf(args: unknown): Record<string, unknown> | undefined {
  const selector = objectOf(args, 'selector');
  const symbols = textArray(args, 'symbols');
  if (selector !== undefined && symbols !== undefined) {
    throw codedError('bad-args', 'selector 与 symbols 只能给一个');
  }
  if (selector !== undefined) return selector;
  return symbols === undefined ? undefined : { kind: 'list', symbols };
}

/** 把 create 参数折成湖的 body（命令层会再校验一遍）。 */
function createBody(args: unknown): { mode: Mode; body: Record<string, unknown> } {
  const mode = modeOf(args);
  const body: Record<string, unknown> = {
    venue: requiredText(args, 'venue'),
    marketType: requiredText(args, 'marketType'),
    from: epochOf(args, 'from'),
    kinds: textArray(args, 'kinds') ?? ['trade'],
    tfs: textArray(args, 'tfs') ?? ['1d'],
    selector: selectorOf(args),
  };
  const to = epochOf(args, 'to');
  if (to !== undefined) body['to'] = to;
  const requestId = text(args, 'requestId');
  if (requestId !== undefined) body['requestId'] = requestId;
  if (body['from'] === undefined) throw codedError('bad-args', 'from 必须给');
  if (body['selector'] === undefined) throw codedError('bad-args', 'symbols 或 selector 必须给一个');
  return { mode, body };
}

/**
 * 注册 `download.*`。返回注销器；与其它宿主动作同一条纪律。
 * @param registry - 宿主动作注册表。
 * @param depsFor - 当前湖依赖；湖未启动返回 undefined。
 */
export function registerDownloadActions(registry: ActionRegistry, depsFor: LakeDepsFor): () => void {
  const disposers: Array<() => void> = [];
  disposers.push(registry.describe(
    'download',
    '行情湖:download.*;create 后用 status / wait 跟进度,delete / compact 是写操作。',
  ));
  const add = (action: InvestAction): void => { disposers.push(registry.register(action)); };
  const withDeps = <T>(fn: (deps: LakeRouteDeps) => Promise<T>): Promise<T> => fn(depsOf(depsFor));

  add({
    name: 'download.markets', side: 'host', title: '列出可下载的市场、能力、标的数与健康',
    args: { type: 'object', properties: { venue: VENUE, marketType: MARKET_TYPE } },
    idempotency: 'pure', timeoutMs: 5_000,
    run: (args) => withDeps(async (deps) => {
      const body = ok(await call(deps, 'GET', '/lake/markets'));
      const markets = (Array.isArray(body['markets']) ? body['markets'] as Record<string, unknown>[] : [])
        .filter((one) => (text(args, 'venue') === undefined || one['venue'] === text(args, 'venue'))
          && (text(args, 'marketType') === undefined || one['marketType'] === text(args, 'marketType')));
      return { markets };
    }),
  });

  add({
    name: 'download.symbols', side: 'host', title: '搜索/翻页一个市场的标的',
    args: {
      type: 'object', required: ['venue', 'marketType'],
      properties: {
        venue: VENUE, marketType: MARKET_TYPE,
        query: { type: 'string', description: '子串搜索，大小写不敏感' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
        cursor: { type: 'string' },
      },
    },
    idempotency: 'pure', timeoutMs: 15_000,
    run: (args) => withDeps(async (deps) => {
      const venue = encodeURIComponent(requiredText(args, 'venue'));
      const marketType = encodeURIComponent(requiredText(args, 'marketType'));
      const query = new URLSearchParams();
      const q = text(args, 'query');
      if (q !== undefined) query.set('q', q);
      const limit = intIn(args, 'limit', 1, 200) ?? 50;
      query.set('limit', String(limit));
      const cursor = text(args, 'cursor');
      if (cursor !== undefined) query.set('cursor', cursor);
      return ok(await call(deps, 'GET', `/lake/markets/${venue}/${marketType}/symbols?${query.toString()}`));
    }),
  });

  add({
    name: 'download.create', side: 'host', class: 'display', displayAt: 'downloads',
    title: '创建静态/最新/订阅下载（requestId 幂等）',
    args: {
      type: 'object', required: ['venue', 'marketType', 'mode', 'from'],
      properties: {
        venue: VENUE, marketType: MARKET_TYPE,
        mode: { type: 'string', enum: [...MODES] },
        symbols: { type: 'array', minItems: 1, items: { type: 'string' } },
        selector: { type: 'object', description: '{kind:"list"|"all"|"rank", ...}' },
        kinds: { type: 'array', minItems: 1, items: { type: 'string' } },
        tfs: { type: 'array', minItems: 1, items: { type: 'string' } },
        from: { type: ['integer', 'string'], description: 'epoch ms 或 ISO-8601' },
        to: { type: ['integer', 'string'], description: 'static 必填；latest/follow 禁止' },
        requestId: { type: 'string' },
      },
    },
    idempotency: 'mutable', timeoutMs: 30_000,
    run: (args) => withDeps(async (deps) => {
      const { mode, body } = createBody(args);
      const requestId = typeof body['requestId'] === 'string' ? body['requestId'] : undefined;
      let existed = false;
      if (requestId !== undefined) {
        // IntentView 不投影 requestId；幂等判定直接读命令层，别从视图猜。
        const file = await deps.intents.read();
        existed = file.intents.some((one) => one.requestId === requestId);
      }
      const path = mode === 'follow' ? '/lake/subscriptions' : `/lake/downloads/${mode}`;
      // 轻量回执只保证 id；摘要再按 id 读一次轻量视图（完整投影对全市场任务是分钟级）。
      const reply = ok(await call(deps, 'POST', `${path}?view=brief`, body));
      const created = oneIntent({ status: 200, body: reply });
      const id = typeof created['id'] === 'string' ? created['id'] : undefined;
      const intent = id === undefined
        ? created
        : oneIntent(await call(deps, 'GET', `/lake/intents/${encodeURIComponent(id)}?view=brief`));
      return {
        created: !existed,
        intent: { ...intentSummary(intent), ...(requestId === undefined ? {} : { requestId }) },
        truncated: false,
      };
    }),
  });

  add({
    name: 'download.list', side: 'host', title: '列出下载 Intent(默认摘要行、游标分页;detail:"full" 才展开 target/selector)',
    idempotency: 'pure', timeoutMs: 10_000,
    args: {
      type: 'object',
      properties: {
        state: { type: 'string', description: 'queued / running / done / failed / paused 等' },
        venue: VENUE,
        marketType: MARKET_TYPE,
        limit: { type: 'integer', minimum: 1, maximum: 100, description: '每页条数,默认 20' },
        cursor: { type: 'string', description: '上一次返回的 nextCursor' },
        detail: { type: 'string', enum: ['compact', 'full'], description: 'full = 带 target/selector/lastAttempt 的完整行' },
      },
    },
    run: (args) => withDeps(async (deps) => {
      /*
       * 轻量列表：只回 Intent 与轻量状态，不展开序列。默认路径是全量投影，214 条
       * Intent（含 5224 标的全市场任务）要几分钟；列表只是「看有哪些任务」，
       * 逐序列进度按 id 走 `download.status` / `download.series`。
       */
      const all = intentViews(await call(deps, 'GET', '/lake/intents?view=brief'));
      const state = text(args, 'state');
      const venue = text(args, 'venue');
      const marketType = text(args, 'marketType');
      const filtered = all.filter((one) =>
        (state === undefined || one['state'] === state)
        && (venue === undefined || one['venue'] === venue)
        && (marketType === undefined || one['marketType'] === marketType));
      filtered.sort((left, right) => Number(right['createdAt'] ?? 0) - Number(left['createdAt'] ?? 0)
        || String(left['id']).localeCompare(String(right['id'])));
      const cursor = text(args, 'cursor');
      const start = cursor === undefined ? 0 : filtered.findIndex((one) => String(one['id']) === cursor) + 1;
      const limit = intIn(args, 'limit', 1, 100) ?? 20;
      const page = filtered.slice(start, start + limit);
      const detail = optionalEnum(args, 'detail', ['compact', 'full'] as const);
      const stateCounts: Record<string, number> = {};
      for (const one of filtered) {
        const key = String(one['state'] ?? 'unknown');
        stateCounts[key] = (stateCounts[key] ?? 0) + 1;
      }
      const rows = page.map(intentSummary);
      return {
        total: filtered.length,
        stateCounts,
        intents: detail === 'full' ? rows : rows.map(compactIntentOf),
        nextCursor: start + limit < filtered.length ? (page.at(-1)?.['id'] ?? null) : null,
      };
    }),
  });

  add({
    name: 'download.status', side: 'host', title: '单条下载的状态、序列覆盖分页与最近一次失败',
    args: {
      type: 'object', required: ['intentId'],
      properties: { intentId: INTENT_ID, seriesLimit: { type: 'integer', minimum: 1, maximum: 200 } },
    },
    idempotency: 'pure', timeoutMs: 10_000,
    run: (args) => withDeps(async (deps) => {
      const intentId = requiredText(args, 'intentId');
      const base = await statusOf(deps, intentId, intIn(args, 'seriesLimit', 1, 200) ?? 20);
      const attempts = await deps.attempts.read();
      const own = attempts.filter((one): one is AttemptRecord => one.type === 'attempt' && one.intentId === intentId);
      const last = own.at(-1);
      return {
        ...base,
        lastAttempt: last === undefined
          ? null
          : {
            at: last.at,
            outcome: last.outcome,
            ...(last.code === undefined ? {} : { code: last.code }),
            ...(last.message === undefined ? {} : { message: last.message }),
          },
      };
    }),
  });

  add({
    name: 'download.progress', side: 'host', title: '单条下载的进度估算（按序列水位，不解析覆盖段）',
    args: {
      type: 'object', required: ['intentId'],
      properties: { intentId: INTENT_ID },
    },
    idempotency: 'pure', timeoutMs: 5_000,
    run: (args) => withDeps(async (deps) => {
      const intentId = requiredText(args, 'intentId');
      const file = await deps.intents.read();
      const intent = file.intents.find((one) => one.id === intentId);
      if (intent === undefined) throw codedError('bad-args', `Intent 不存在：${intentId}`);
      const market = deps.market(intent.venue, intent.marketType);
      if (market === undefined) throw codedError('not-implemented', `市场未注册：${intent.venue}:${intent.marketType}`);
      const completion = completionOf(await deps.completions.read(), intent.id);
      const now = deps.now();
      const attempts = await deps.attempts.read();
      const attemptsPerMinute = attempts.filter((one) =>
        one.type === 'attempt' && one.intentId === intentId
        && one.at > now - 60_000 && one.at <= now).length;
      let seriesTotal = 0;
      let seriesDone = 0;
      for (const symbol of intent.selector.symbols) {
        for (const kind of intent.kinds) {
          if (!market.kinds.includes(kind)) continue;
          for (const tf of intent.tfs) {
            if (!market.timeframes.includes(tf)) continue;
            const key = { venue: intent.venue, marketType: intent.marketType, symbol, kind, tf };
            let from: number;
            let to: number;
            try {
              from = targetStart(intent, market, tf);
              to = targetEnd(intent, market, completion, now, tf);
            } catch {
              continue;
            }
            seriesTotal += 1;
            if (to < from) { seriesDone += 1; continue; }
            const state = deps.cache.seriesState(seriesIdOf(key));
            if (state !== undefined && state.lastTs >= to) seriesDone += 1;
          }
        }
      }
      const view = oneIntent(await call(deps, 'GET', `/lake/intents/${encodeURIComponent(intentId)}?view=brief`));
      return {
        intentId,
        state: view['state'],
        seriesTotal,
        seriesDone,
        coveragePct: seriesTotal === 0 ? 0 : Math.floor((seriesDone / seriesTotal) * 100),
        attemptsPerMinute,
        note: '按序列最近水位估算；段级完成度以 Intent 状态与 /lake/series 为准',
      };
    }),
  });

  add({
    name: 'download.series', side: 'host', title: '单条下载的序列行（覆盖段分页）',
    args: {
      type: 'object', required: ['intentId'],
      properties: {
        intentId: INTENT_ID,
        limit: { type: 'integer', minimum: 1, maximum: 200 },
        cursor: { type: 'string' },
      },
    },
    idempotency: 'pure', timeoutMs: 10_000,
    run: (args) => withDeps(async (deps) => {
      const query = new URLSearchParams({
        intentId: requiredText(args, 'intentId'),
        limit: String(intIn(args, 'limit', 1, 200) ?? 50),
      });
      const cursor = text(args, 'cursor');
      if (cursor !== undefined) query.set('cursor', cursor);
      return seriesPage(await call(deps, 'GET', `/lake/series?${query.toString()}`));
    }),
  });

  const control = (name: 'pause' | 'resume' | 'retry'): InvestAction => ({
    name: `download.${name}`, side: 'host', class: 'display', displayAt: 'downloads',
    title: `${name} 一条下载 Intent`,
    args: { type: 'object', required: ['intentId'], properties: { intentId: INTENT_ID } },
    idempotency: 'mutable', timeoutMs: 10_000,
    run: (args) => withDeps(async (deps) => {
      const intent = oneIntent(await call(
        deps, 'POST',
        `/lake/intents/${encodeURIComponent(requiredText(args, 'intentId'))}/${name}?view=brief`,
      ));
      return { intent: intentSummary(intent) };
    }),
  });
  add(control('pause'));
  add(control('resume'));
  add(control('retry'));

  add({
    name: 'download.delete', side: 'host', class: 'display', displayAt: 'downloads',
    title: '删下载 Intent（保留已下载文件）',
    args: { type: 'object', required: ['intentId'], properties: { intentId: INTENT_ID } },
    idempotency: 'mutable', timeoutMs: 10_000,
    run: (args) => withDeps(async (deps) => {
      const intentId = requiredText(args, 'intentId');
      try {
        ok(await call(deps, 'DELETE', `/lake/intents/${encodeURIComponent(intentId)}`));
        return { deleted: true, intentId };
      } catch (error) {
        // 已经不存在是幂等成功；不要因为重放把 agent 卡在 404。
        if (error instanceof Error && error.message.includes('Intent 不存在')) {
          return { deleted: false, intentId };
        }
        throw error;
      }
    }),
  });

  add({
    name: 'download.extend', side: 'host', class: 'display', displayAt: 'downloads',
    title: '延长静态下载，或改 latest/follow 的 kinds/tfs',
    args: {
      type: 'object', required: ['intentId'],
      properties: {
        intentId: INTENT_ID,
        to: { type: ['integer', 'string'] },
        kinds: { type: 'array', minItems: 1, items: { type: 'string' } },
        tfs: { type: 'array', minItems: 1, items: { type: 'string' } },
        requestId: { type: 'string' },
      },
    },
    idempotency: 'mutable', timeoutMs: 30_000,
    run: (args) => withDeps(async (deps) => {
      const intentId = requiredText(args, 'intentId');
      const body: Record<string, unknown> = {};
      const to = epochOf(args, 'to');
      if (to !== undefined) body['to'] = to;
      const kinds = textArray(args, 'kinds');
      if (kinds !== undefined) body['kinds'] = kinds;
      const tfs = textArray(args, 'tfs');
      if (tfs !== undefined) body['tfs'] = tfs;
      const requestId = text(args, 'requestId');
      if (requestId !== undefined) body['requestId'] = requestId;
      const intent = oneIntent(await call(
        deps, 'POST', `/lake/intents/${encodeURIComponent(intentId)}/extend?view=brief`, body,
      ));
      return { intent: intentSummary(intent), previousIntentId: intentId };
    }),
  });

  add({
    name: 'download.storage', side: 'host', title: '行情湖存储占用、按市场与压实候选',
    args: { type: 'object' }, idempotency: 'pure', timeoutMs: 5_000,
    run: () => withDeps(async (deps) => ok(await call(deps, 'GET', '/lake/storage'))),
  });

  add({
    name: 'download.reindex', side: 'host', class: 'display', displayAt: 'downloads',
    title: '补覆盖索引（有界批次）',
    args: { type: 'object', properties: { seriesId: { type: 'string' } } },
    idempotency: 'mutable', timeoutMs: 30_000,
    run: (args) => withDeps(async (deps) => {
      const seriesId = text(args, 'seriesId');
      const path = seriesId === undefined
        ? '/lake/reindex'
        : `/lake/reindex?seriesId=${encodeURIComponent(seriesId)}`;
      return ok(await call(deps, 'POST', path));
    }),
  });

  add({
    name: 'download.compact', side: 'host', class: 'display', displayAt: 'downloads',
    title: '压实 tail/合并 part（一轮）',
    args: { type: 'object' }, idempotency: 'mutable', timeoutMs: 60_000,
    run: () => withDeps(async (deps) => ok(await call(deps, 'POST', '/lake/compact'))),
  });

  add({
    name: 'download.wait', side: 'host', title: '短轮询直到 Intent 达到目标状态（超时返回 reached:false）',
    args: {
      type: 'object', required: ['intentId'],
      properties: {
        intentId: INTENT_ID,
        until: { type: 'string', enum: ['terminal', 'done', 'live', 'idle'] },
        timeoutMs: { type: 'integer', minimum: 1000, maximum: 30000 },
      },
    },
    idempotency: 'pure', timeoutMs: 30_000,
    run: (args) => withDeps(async (deps) => {
      const intentId = requiredText(args, 'intentId');
      const until = text(args, 'until') ?? 'terminal';
      const timeoutMs = intIn(args, 'timeoutMs', 1_000, 30_000) ?? 15_000;
      const started = Date.now();
      let status = await statusOf(deps, intentId, 1);
      while (!reached(status['intent'] as Record<string, unknown>, until)) {
        if (Date.now() - started >= timeoutMs) break;
        await new Promise((resolve) => { setTimeout(resolve, 1_000); });
        status = await statusOf(deps, intentId, 1);
      }
      return { reached: reached(status['intent'] as Record<string, unknown>, until), ...status };
    }),
  });

  return () => { for (const dispose of disposers) dispose(); };
}

/** `until` 的判定；`idle` 表示不再 queued/running。 */
function reached(intent: Record<string, unknown>, until: string): boolean {
  const state = String(intent['state'] ?? '');
  if (until === 'done') return state === 'done';
  if (until === 'live') return state === 'live';
  if (until === 'idle') return state !== 'queued' && state !== 'running';
  return state === 'done' || state === 'live' || state === 'failed' || state === 'blocked' || state === 'paused';
}
