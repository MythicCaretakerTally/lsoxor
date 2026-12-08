// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `/dsh-invest-schedule/*` 的 HTTP 面。
 *
 * 读/写全部走服务;这里只做四件事:方法/路径分派、请求体上限、错误码映射、
 * 以及一条 **SSE** 把宿主的 `domain/changed` 转给浏览器。存储未就绪时
 * `/tasks` 仍返回内置投影，写路由回 503。
 *
 * ## 为什么是 SSE
 *
 * 任务界面要的是“写落地后重读”,不是双向通道。SSE 比再开一条 WS 便宜:
 * 浏览器原生 `EventSource` 自带重连,服务端只需在 domain 变更时写一行。
 * 界面收到事件后重读快照,**不做乐观更新**,所以写被拒时界面保持原值。
 *
 * ## 门
 *
 * 与核心其它写路由同一条:只允许 loopback;读不到地址时拒绝。
 *
 * @module dsh-invest-schedule/host/routes
 */

import type { ScheduleDetail, ScheduleView } from 'dsh-invest';
import type { ScheduleService, ScheduleErrorCode } from './service.ts';
import type { DeclaredScheduleChild, DeclaredScheduleDetail, DeclaredScheduleSummary } from '../shared/declared.ts';
import type { EventHit, EventSourceInfo } from '../shared/event-alert.ts';
import type { PriceAlertErrorCode, PriceAlertService } from './price-alerts/service.ts';
import type { CreatePriceAlertInput, PriceAlertFilter, PriceAlertRule, UpdatePriceAlertPatch } from '../shared/price-alert.ts';
import type { AgentSessionInfo } from '../shared/session-targets.ts';
import { ruleInputOf } from './rule-input.ts';
import { SCHEDULE_ROUTE_PREFIX } from '../shared/schedule.ts';
import type { CreateScheduleInput, ScheduleFilter, ScheduleRuleInput, UpdateSchedulePatch } from '../shared/schedule.ts';

export { SCHEDULE_ROUTE_PREFIX };

/** 请求体上限。任务只有标题与一小段 JSON,64 KiB 足够。 */
export const SCHEDULE_BODY_LIMIT = 64 * 1024;

/** 请求的最小面。 */
export interface ScheduleRouteRequest {
  readonly method?: string;
  readonly url?: string;
  readonly headers?: Readonly<Record<string, string | readonly string[] | undefined>>;
  readonly socket?: { readonly remoteAddress?: string };
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
  destroy?(): void;
}

/** 响应的最小面。SSE 需要 `write` / `flushHeaders`。 */
export interface ScheduleRouteResponse {
  statusCode: number;
  setHeader(name: string, value: string): void;
  write?(chunk: string): boolean;
  flushHeaders?(): void;
  end(body?: string): void;
  readonly writableEnded?: boolean;
}

function declaredSummaryOf(view: ScheduleView): DeclaredScheduleSummary {
  return {
    id: view.id,
    owner: view.owner,
    title: view.title,
    cadence: view.cadence,
    status: view.status,
    ...(view.nextAt === undefined ? {} : { nextAt: view.nextAt }),
    ...(view.lastRun === undefined ? {} : { lastRun: view.lastRun }),
    ...(view.childrenCount === undefined ? {} : { childrenCount: view.childrenCount }),
  };
}

function declaredDetailOf(detail: ScheduleDetail): DeclaredScheduleDetail {
  return {
    declaration: declaredSummaryOf(detail.view),
    children: detail.children satisfies readonly DeclaredScheduleChild[],
    ...(detail.error === undefined ? {} : { error: detail.error }),
  };
}

/** 与 GET /tasks 同一份投影；SSE 的 changed 直接带它，客户端不再重读。 */
function tasksValueOf(deps: ScheduleRouteDeps, filter: ScheduleFilter = 'all', search = ''): {
  tasks: ReturnType<ScheduleService['list']>;
  handlers: ReturnType<ScheduleService['handlersList']>;
  sources: readonly EventSourceInfo[];
  declared: readonly DeclaredScheduleSummary[];
  storage: boolean;
} {
  const service = deps.service();
  const declared = deps.declared?.() ?? [];
  return {
    tasks: service?.list({ status: filter, search }) ?? [],
    handlers: service?.handlersList() ?? [],
    sources: deps.sources?.() ?? [],
    declared: declared.filter((one) => one.origin !== 'task').map(declaredSummaryOf),
    storage: service !== undefined,
  };
}

/** 路由依赖。 */
export interface ScheduleRouteDeps {
  /** 服务可能晚于路由就绪;每次请求现取,未就绪时回 503。 */
  readonly service: () => ScheduleService | undefined;
  /** 应用内置与 provider 的只读投影;缺席时按空表。 */
  readonly declared?: () => readonly ScheduleView[];
  /** 聚合投影的子项;缺席时 404。 */
  readonly declaredDetail?: (id: string) => ScheduleDetail | undefined;
  /** 事件提醒的命中记录;缺席时详情页的命中段为空。 */
  readonly hits?: (id: string, limit?: number) => readonly EventHit[];
  /** 事件源清单;缺席时表单没有来源可多选。 */
  readonly sources?: () => readonly EventSourceInfo[];
  /** 价格预警服务;缺席时 /alerts 回 503。 */
  readonly priceAlerts?: () => PriceAlertService | undefined;
  /** 可绑定会话清单（只读，不激活）。 */
  readonly agentSessions?: () => Promise<readonly AgentSessionInfo[]>;
  /** 订阅宿主的 `domain/changed`(已按 domain 名过滤)。 */
  readonly subscribeChanged: (listener: () => void) => () => void;
  readonly warn?: (message: string) => void;
}

type JsonBody =
  | { readonly status: 'ok'; readonly value: Record<string, unknown> }
  | { readonly status: 'empty' }
  | { readonly status: 'invalid' }
  | { readonly status: 'too-large' };

function isLoopback(req: ScheduleRouteRequest): boolean {
  const address = req.socket?.remoteAddress ?? '';
  return address === '127.0.0.1'
    || address === '::1'
    || address === '::ffff:127.0.0.1'
    || address === '::ffff:7f00:1';
}

function isJsonRequest(req: ScheduleRouteRequest): boolean {
  const raw = req.headers?.['content-type'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined || value.trim() === '') return true;
  return /^application\/json(?:\s*;|$)/iu.test(value.trim());
}

function pathOf(raw: string | undefined): string {
  const path = (raw ?? '/').split('?')[0] ?? '';
  return path === '' ? '/' : path;
}

function isUnderPrefix(raw: string | undefined): boolean {
  const path = pathOf(raw);
  return path === SCHEDULE_ROUTE_PREFIX || path.startsWith(`${SCHEDULE_ROUTE_PREFIX}/`);
}

/** 前缀之后的相对路径;空串归一成 `/`。 */
function routeOf(raw: string | undefined): string {
  const path = pathOf(raw);
  const relative = path === SCHEDULE_ROUTE_PREFIX
    ? ''
    : path.startsWith(`${SCHEDULE_ROUTE_PREFIX}/`)
      ? path.slice(SCHEDULE_ROUTE_PREFIX.length)
      : path;
  return relative === '' ? '/' : relative;
}

function queryOf(raw: string | undefined): URLSearchParams {
  const index = (raw ?? '').indexOf('?');
  return new URLSearchParams(index < 0 ? '' : (raw ?? '').slice(index + 1));
}

function write(
  req: ScheduleRouteRequest,
  res: ScheduleRouteResponse,
  status: number,
  payload: unknown,
): void {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  if ((req.method ?? 'GET').toUpperCase() === 'HEAD') {
    res.end();
    return;
  }
  res.end(JSON.stringify(payload));
}

function fail(
  req: ScheduleRouteRequest,
  res: ScheduleRouteResponse,
  status: number,
  code: string,
  message: string,
): void {
  write(req, res, status, { ok: false, code, message });
}

/** 未命中的 404(包装器兜底也用它)。 */
export function writeScheduleNotFound(req: ScheduleRouteRequest, res: ScheduleRouteResponse): void {
  write(req, res, 404, { ok: false, code: 'not-found', message: '没有这条 dsh-invest-schedule 路由。' });
}

/** 错误码 → HTTP 状态。 */
function statusOf(code: ScheduleErrorCode): number {
  switch (code) {
    case 'not-found': return 404;
    case 'invalid-input':
    case 'no-future-occurrence': return 400;
    case 'schedule_conflict':
    case 'busy':
    case 'workspace-missing': return 409;
    case 'storage-unavailable': return 503;
    case 'handler-missing':
    case 'handler-failed':
    case 'timeout': return 500;
    default: return 500;
  }
}

function readBody(req: ScheduleRouteRequest): Promise<JsonBody> {
  if (typeof req.on !== 'function') return Promise.resolve({ status: 'empty' });
  const on = req.on.bind(req);
  return new Promise((resolve) => {
    const chunks: Uint8Array[] = [];
    let size = 0;
    let settled = false;
    const settle = (result: JsonBody): void => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    on('data', (chunk: unknown) => {
      if (settled) return;
      const bytes = chunk instanceof Uint8Array
        ? chunk
        : new TextEncoder().encode(typeof chunk === 'string' ? chunk : String(chunk));
      size += bytes.byteLength;
      if (size > SCHEDULE_BODY_LIMIT) {
        settle({ status: 'too-large' });
        return;
      }
      chunks.push(bytes);
    });
    on('end', () => {
      const merged = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      const text = new TextDecoder().decode(merged).trim();
      if (text === '') {
        settle({ status: 'empty' });
        return;
      }
      try {
        const value: unknown = JSON.parse(text);
        if (typeof value !== 'object' || value === null || Array.isArray(value)) {
          settle({ status: 'invalid' });
          return;
        }
        settle({ status: 'ok', value: value as Record<string, unknown> });
      } catch {
        settle({ status: 'invalid' });
      }
    });
    on('error', () => { settle({ status: 'invalid' }); });
    on('aborted', () => { settle({ status: 'invalid' }); });
  });
}

function stringField(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function targetsField(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value
    .filter((one): one is string => typeof one === 'string' && one.trim() !== '')
    .map((one) => one.trim());
}

function recordField(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

/** 把请求体收窄成创建输入。 */
function createInputOf(body: Record<string, unknown>): CreateScheduleInput | undefined {
  const title = stringField(body['title']);
  const handler = stringField(body['handler']);
  const timing = ruleInputOf(body['timing']);
  if (title === undefined || handler === undefined || timing === undefined) return undefined;
  const workspace = stringField(body['workspace']);
  const sessionId = stringField(body['sessionId']);
  return {
    title,
    handler,
    ...(workspace === undefined ? {} : { workspace }),
    ...(sessionId === undefined ? {} : { sessionId }),
    payload: recordField(body['payload']) ?? {},
    timing,
  };
}

/** 编辑 patch;允许平铺字段,也允许 `{ patch: {...} }`。 */
function patchOf(body: Record<string, unknown>): UpdateSchedulePatch {
  const nested = recordField(body['patch']);
  const source = nested ?? body;
  const workspace = source['workspace'];
  return {
    ...(stringField(source['title']) === undefined ? {} : { title: stringField(source['title']) }),
    ...(stringField(source['handler']) === undefined ? {} : { handler: stringField(source['handler']) }),
    ...(recordField(source['payload']) === undefined ? {} : { payload: recordField(source['payload']) }),
    ...(ruleInputOf(source['timing']) === undefined ? {} : { timing: ruleInputOf(source['timing']) }),
    ...(workspace === null ? { workspace: null } : typeof workspace === 'string' ? { workspace } : {}),
  };
}

function filterOf(value: string | null): ScheduleFilter {
  return value === 'active' || value === 'paused' || value === 'ended' ? value : 'all';
}

function priceAlertStatusOf(code: PriceAlertErrorCode): number {
  switch (code) {
    case 'not-found': return 404;
    case 'invalid-input': return 400;
    case 'workspace-missing':
    case 'schedule_conflict': return 409;
    case 'storage-unavailable':
    case 'market-watch-unavailable': return 503;
    default: return 500;
  }
}

function priceFilterOf(value: string | null): PriceAlertFilter {
  return value === 'active' || value === 'paused' || value === 'error' ? value : 'all';
}

function priceRuleOf(value: unknown): PriceAlertRule | undefined {
  const record = recordField(value);
  if (record === undefined) return undefined;
  const level = record['level'];
  if (typeof level !== 'number' || !Number.isFinite(level)) return undefined;
  const timeframe = stringField(record['timeframe']);
  const direction = stringField(record['direction']);
  const venue = stringField(record['venue']);
  const ticker = stringField(record['ticker']);
  if (timeframe === undefined || direction === undefined || venue === undefined || ticker === undefined) return undefined;
  const venueLabel = recordField(record['venueLabel']);
  return {
    venue,
    ticker,
    timeframe: timeframe as PriceAlertRule['timeframe'],
    direction: direction as PriceAlertRule['direction'],
    level,
    ...(typeof record['assetClass'] === 'string' ? { assetClass: record['assetClass'] } : {}),
    ...(typeof record['marketType'] === 'string' ? { marketType: record['marketType'] } : {}),
    ...(venueLabel !== undefined && typeof venueLabel['zh'] === 'string' && typeof venueLabel['en'] === 'string'
      ? { venueLabel: { zh: venueLabel['zh'], en: venueLabel['en'] } }
      : {}),
  };
}

function priceAlertInputOf(body: Record<string, unknown>): CreatePriceAlertInput | undefined {
  const title = stringField(body['title']);
  const rule = priceRuleOf(body['rule']);
  if (title === undefined || rule === undefined) return undefined;
  const workspace = stringField(body['workspace']);
  const targets = targetsField(body['agentSessionIds']);
  const locale = body['locale'];
  return {
    title,
    rule,
    ...(targets === undefined ? {} : { agentSessionIds: targets }),
    ...(workspace === undefined ? {} : { workspace }),
    ...(locale === 'zh' || locale === 'en' ? { locale } : {}),
  };
}

function pricePatchOf(body: Record<string, unknown>): UpdatePriceAlertPatch {
  const nested = recordField(body['patch']);
  const source = nested ?? body;
  const rule = source['rule'] === undefined ? undefined : priceRuleOf(source['rule']);
  const workspace = source['workspace'];
  const targets = targetsField(source['agentSessionIds']);
  const locale = source['locale'];
  return {
    ...(stringField(source['title']) === undefined ? {} : { title: stringField(source['title']) }),
    ...(rule === undefined ? {} : { rule }),
    ...(source['agentSessionIds'] === null
      ? { agentSessionIds: null }
      : targets === undefined ? {} : { agentSessionIds: targets }),
    ...(workspace === null ? { workspace: null } : typeof workspace === 'string' ? { workspace } : {}),
    ...(locale === null ? { locale: null } : locale === 'zh' || locale === 'en' ? { locale } : {}),
  };
}

/**
 * 处理一条前缀路由。
 * @param req - 请求。
 * @param res - 响应。
 * @param deps - 任务服务与变更订阅。
 * @returns 是否由本路由处理;false 时调用方回 404。
 */
export async function handleScheduleRoute(
  req: ScheduleRouteRequest,
  res: ScheduleRouteResponse,
  deps: ScheduleRouteDeps,
): Promise<boolean> {
  if (!isUnderPrefix(req.url)) return false;
  if (!isLoopback(req)) {
    fail(req, res, 403, 'forbidden', '只允许 loopback 访问自动化任务。');
    return true;
  }
  const method = (req.method ?? 'GET').toUpperCase();
  const path = routeOf(req.url);
  const parts = path.split('/').filter((part) => part !== '');

  if ((method === 'POST' || method === 'PUT' || method === 'PATCH') && !isJsonRequest(req)) {
    fail(req, res, 415, 'unsupported-media-type', '只接受 application/json。');
    return true;
  }

  // GET /events —— SSE;不结束响应,直到连接关闭。
  if (method === 'GET' && (path === '/events' || path === '/events/')) {
    if (typeof res.write !== 'function') {
      fail(req, res, 500, 'unsupported', '这个 webServer 不支持流式响应。');
      return true;
    }
    res.statusCode = 200;
    res.setHeader('content-type', 'text/event-stream; charset=utf-8');
    res.setHeader('cache-control', 'no-cache, no-transform');
    res.setHeader('connection', 'keep-alive');
    res.setHeader('x-accel-buffering', 'no');
    res.flushHeaders?.();
    res.write('retry: 2000\n\n');
    let closed = false;
    const close = (): void => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      unsubscribe();
      if (res.writableEnded !== true) res.end();
    };
    const unsubscribe = deps.subscribeChanged(() => {
      if (!closed) res.write?.(`event: changed\ndata: ${JSON.stringify({ ok: true, value: tasksValueOf(deps) })}\n\n`);
    });
    // 心跳让代理/浏览器知道连接还活着;30 秒一次,足够便宜。
    const heartbeat = setInterval(() => {
      if (!closed) res.write?.(': ping\n\n');
    }, 30_000);
    (heartbeat as { unref?: () => void }).unref?.();
    req.on?.('close', close);
    req.on?.('error', close);
    return true;
  }

  // GET /status —— 界面用它区分“还没有任务”与“存储还没打开”。
  if (method === 'GET' && (path === '/status' || path === '/status/')) {
    write(req, res, 200, { ok: true, value: { ready: deps.service() !== undefined } });
    return true;
  }

  // GET /agent-sessions —— 可绑定会话与在线/归档状态（只读，不激活）。
  if (method === 'GET' && (path === '/agent-sessions' || path === '/agent-sessions/')) {
    try {
      const sessions = await (deps.agentSessions?.() ?? Promise.resolve([]));
      write(req, res, 200, { ok: true, value: { sessions } });
    } catch (error) {
      fail(req, res, 500, 'sessions-unavailable', error instanceof Error ? error.message : String(error));
    }
    return true;
  }

  const alerts = deps.priceAlerts?.();
  if (parts[0] === 'alerts') {
    if (alerts === undefined) {
      fail(req, res, 503, 'storage-unavailable', '价格预警存储尚未就绪。');
      return true;
    }
    if (method === 'GET' && parts.length === 1) {
      const query = queryOf(req.url);
      write(req, res, 200, { ok: true, value: { alerts: alerts.list(priceFilterOf(query.get('status')), query.get('search') ?? '') } });
      return true;
    }
    if (method === 'POST' && parts.length === 1) {
      const body = await readBody(req);
      if (body.status !== 'ok') {
        fail(req, res, body.status === 'too-large' ? 413 : 400, 'invalid-input', '请求体必须是 JSON 对象。');
        return true;
      }
      const input = priceAlertInputOf(body.value);
      if (input === undefined) {
        fail(req, res, 400, 'invalid-input', 'title / rule 都必填。');
        return true;
      }
      const result = await alerts.create(input);
      if (!result.ok) fail(req, res, priceAlertStatusOf(result.code), result.code, result.message);
      else write(req, res, 201, result);
      return true;
    }
    if (parts.length >= 2) {
      const id = decodeURIComponent(parts[1] ?? '');
      const action = parts[2];
      if (id === '') {
        fail(req, res, 404, 'not-found', '没有预警。');
        return true;
      }
      if (method === 'GET' && action === undefined) {
        const detail = alerts.view(id);
        if (detail === undefined) {
          fail(req, res, 404, 'not-found', `没有预警 ${id}。`);
          return true;
        }
        write(req, res, 200, { ok: true, value: detail });
        return true;
      }
      if (method === 'PATCH' && action === undefined) {
        const body = await readBody(req);
        if (body.status !== 'ok') {
          fail(req, res, body.status === 'too-large' ? 413 : 400, 'invalid-input', '请求体必须是 JSON 对象。');
          return true;
        }
        const patchSource = recordField(body.value['patch']) ?? body.value;
        if (patchSource['rule'] !== undefined && priceRuleOf(patchSource['rule']) === undefined) {
          fail(req, res, 400, 'invalid-input', 'rule 不完整。');
          return true;
        }
        const expected = stringField(body.value['expectedUpdatedAt']);
        const result = await alerts.update(id, pricePatchOf(body.value), expected);
        if (!result.ok) fail(req, res, priceAlertStatusOf(result.code), result.code, result.message);
        else write(req, res, 200, result);
        return true;
      }
      if (method === 'DELETE' && action === undefined) {
        const result = await alerts.remove(id);
        if (!result.ok) fail(req, res, priceAlertStatusOf(result.code), result.code, result.message);
        else write(req, res, 200, result);
        return true;
      }
      if (method === 'POST' && (action === 'pause' || action === 'resume')) {
        const body = await readBody(req);
        const expected = body.status === 'ok' ? stringField(body.value['expectedUpdatedAt']) : undefined;
        const result = action === 'pause' ? await alerts.pause(id, expected) : await alerts.resume(id, expected);
        if (!result.ok) fail(req, res, priceAlertStatusOf(result.code), result.code, result.message);
        else write(req, res, 200, result);
        return true;
      }
    }
    fail(req, res, 404, 'not-found', '未知的价格预警接口。');
    return true;
  }

  const service = deps.service();

  // GET /tasks —— 存储未就绪时仍返回内置投影。
  if (method === 'GET' && parts.length === 1 && parts[0] === 'tasks') {
    const query = queryOf(req.url);
    write(req, res, 200, {
      ok: true,
      value: tasksValueOf(deps, filterOf(query.get('status')), query.get('search') ?? ''),
    });
    return true;
  }

  // GET /declared/:id —— 聚合投影的子项（目录的每个 slot 等）。
  if (method === 'GET' && parts.length === 2 && parts[0] === 'declared') {
    const id = decodeURIComponent(parts[1] ?? '');
    const detail = deps.declaredDetail?.(id);
    if (detail === undefined || detail.view.origin === 'task') {
      fail(req, res, 404, 'not-found', `没有内置任务 ${id}。`);
      return true;
    }
    write(req, res, 200, { ok: true, value: declaredDetailOf(detail) });
    return true;
  }

  if (service === undefined) {
    fail(req, res, 503, 'storage-unavailable', '自动化任务存储尚未就绪。');
    return true;
  }

  // POST /tasks
  if (method === 'POST' && parts.length === 1 && parts[0] === 'tasks') {
    const body = await readBody(req);
    if (body.status !== 'ok') {
      fail(req, res, body.status === 'too-large' ? 413 : 400, 'invalid-input', '请求体必须是 JSON 对象。');
      return true;
    }
    const input = createInputOf(body.value);
    if (input === undefined) {
      fail(req, res, 400, 'invalid-input', 'title / handler / timing 都必填。');
      return true;
    }
    const result = await service.create(input);
    if (!result.ok) fail(req, res, statusOf(result.code), result.code, result.message);
    else write(req, res, 201, result);
    return true;
  }

  // /tasks/:id...
  if (parts.length >= 2 && parts[0] === 'tasks') {
    const id = decodeURIComponent(parts[1] ?? '');
    const action = parts[2];
    if (id === '') {
      writeScheduleNotFound(req, res);
      return true;
    }
    if (method === 'GET' && action === undefined) {
      const found = service.runsOf(id, 50);
      if (found === undefined) {
        fail(req, res, 404, 'not-found', `没有任务 ${id}。`);
        return true;
      }
      write(req, res, 200, {
        ok: true,
        value: {
          ...found,
          hits: deps.hits?.(id) ?? [],
        },
      });
      return true;
    }
    if (method === 'DELETE' && action === undefined) {
      const result = await service.remove(id);
      if (!result.ok) fail(req, res, statusOf(result.code), result.code, result.message);
      else write(req, res, 200, result);
      return true;
    }
    if (method === 'PATCH' && action === undefined) {
      const body = await readBody(req);
      if (body.status !== 'ok') {
        fail(req, res, body.status === 'too-large' ? 413 : 400, 'invalid-input', '请求体必须是 JSON 对象。');
        return true;
      }
      const expected = stringField(body.value['expectedUpdatedAt']);
      const result = await service.update(id, patchOf(body.value), expected);
      if (!result.ok) fail(req, res, statusOf(result.code), result.code, result.message);
      else write(req, res, 200, result);
      return true;
    }
    if (method === 'POST' && action === 'run') {
      const result = await service.runNow(id);
      if (!result.ok) fail(req, res, statusOf(result.code), result.code, result.message);
      else write(req, res, 200, result);
      return true;
    }
    if (method === 'POST' && (action === 'pause' || action === 'resume')) {
      const body = await readBody(req);
      const expected = body.status === 'ok' ? stringField(body.value['expectedUpdatedAt']) : undefined;
      const result = action === 'pause'
        ? await service.pause(id, expected)
        : await service.resume(id, expected);
      if (!result.ok) fail(req, res, statusOf(result.code), result.code, result.message);
      else write(req, res, 200, result);
      return true;
    }
  }

  writeScheduleNotFound(req, res);
  return true;
}
