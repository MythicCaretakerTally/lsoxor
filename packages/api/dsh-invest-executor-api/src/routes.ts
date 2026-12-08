// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import type { ActionCall } from 'dsh-invest-executor';
import type { ExecutorSessionApi } from './api.ts';
import type { ExecutorHistoryRequest } from './history.ts';
import { ExecutorApiError } from './view.ts';

export interface ExecutorRouteRequest {
  readonly method: string;
  readonly path: string;
  readonly body?: unknown;
}

export type ExecutorRouteReply =
  | { readonly ok: true; readonly status: 200; readonly body: unknown }
  | { readonly ok: false; readonly status: 400 | 404 | 405; readonly code: string; readonly message: string };

export const EXECUTOR_SESSION_ROUTES = {
  collection: '/dsh-invest/executor-sessions',
  backtest: '/dsh-invest/executor-sessions/backtest',
  snapshot: '/dsh-invest/executor-sessions/:id',
  actions: '/dsh-invest/executor-sessions/:id/actions',
  history: '/dsh-invest/executor-sessions/:id/history',
} as const;

const PREFIX = '/dsh-invest/executor-sessions/';

function fail(status: 400 | 404 | 405, code: string, message: string): ExecutorRouteReply {
  return { ok: false, status, code, message };
}

function plain(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function routeOf(path: string): { id: string; kind: 'snapshot' | 'actions' | 'history'; query: string } | undefined {
  if (!path.startsWith(PREFIX)) return undefined;
  const [rest = '', query = ''] = path.slice(PREFIX.length).split('?', 2);
  const parts = rest.split('/');
  const id = parts[0];
  if (id === undefined || id === '') return undefined;
  if (parts.length === 1) return { id, kind: 'snapshot', query };
  if (parts.length === 2 && parts[1] === 'actions') return { id, kind: 'actions', query };
  if (parts.length === 2 && parts[1] === 'history') return { id, kind: 'history', query };
  return undefined;
}


function historyRequestOf(query: string): ExecutorHistoryRequest | undefined {
  const params = new URLSearchParams(query);
  const rawBefore = params.get('beforeSeq');
  if (rawBefore === null) return undefined;
  const before = Number(rawBefore);
  if (!Number.isSafeInteger(before) || before < 0) return undefined;
  const optional = (name: string, positive: boolean): number | undefined | false => {
    const raw = params.get(name);
    if (raw === null) return undefined;
    const value = Number(raw);
    if (!Number.isSafeInteger(value) || value < (positive ? 1 : 0)) return false;
    return value;
  };
  const minEvents = optional('minEvents', true);
  const minTurns = optional('minTurns', true);
  const maxEvents = optional('maxEvents', true);
  const throughSeq = optional('throughSeq', false);
  if (minEvents === false || minTurns === false || maxEvents === false || throughSeq === false) return undefined;
  if (minEvents !== undefined && minEvents > (maxEvents ?? 500)) return undefined;
  return {
    beforeSeq: before,
    ...(throughSeq === undefined ? {} : { throughSeq }),
    ...(minEvents === undefined ? {} : { minEvents }),
    ...(minTurns === undefined ? {} : { minTurns }),
    ...(maxEvents === undefined ? {} : { maxEvents }),
  };
}

/** 唯一 HTTP 形状；只把 request 翻成 API 调用，不复制业务逻辑。 */
export function createExecutorSessionRoutes(
  api: ExecutorSessionApi,
  options: { newActionId?: () => string } = {},
): (request: ExecutorRouteRequest) => Promise<ExecutorRouteReply> {
  return async (request) => {
    const pathname = request.path.split('?', 2)[0] ?? request.path;
    if (pathname === EXECUTOR_SESSION_ROUTES.backtest) {
      if (request.method !== 'POST') return fail(405, 'method-not-allowed', request.method);
      if (api.createBacktest === undefined) return fail(405, 'method-not-allowed', request.method);
      const body = request.body;
      if (!plain(body) || typeof body['name'] !== 'string' || typeof body['engineId'] !== 'string') {
        return fail(400, 'bad-body', 'name and engineId are required');
      }
      if (typeof body['initialCash'] !== 'number' || typeof body['finalEquity'] !== 'number') {
        return fail(400, 'bad-body', 'initialCash and finalEquity are required');
      }
      try {
        return { ok: true, status: 200, body: await api.createBacktest(body as never) };
      } catch (error) {
        if (error instanceof ExecutorApiError) return fail(error.code === 'not-found' ? 404 : 400, error.code, error.message);
        throw error;
      }
    }
    if (pathname === EXECUTOR_SESSION_ROUTES.collection) {
      if (request.method === 'GET') {
        if (api.list === undefined) return fail(405, 'method-not-allowed', request.method);
        return { ok: true, status: 200, body: await api.list() };
      }
      if (request.method === 'POST') {
        if (api.create === undefined) return fail(405, 'method-not-allowed', request.method);
        const body = request.body;
        if (!plain(body)) return fail(400, 'bad-body', 'body must be an object');
        if (body['sessionId'] !== undefined && (typeof body['sessionId'] !== 'string' || body['sessionId'] === '')) {
          return fail(400, 'bad-body', 'sessionId must be a non-empty string');
        }
        if (!Array.isArray(body['accounts']) || body['accounts'].length === 0) {
          return fail(400, 'bad-body', 'accounts must be a non-empty array');
        }
        try {
          return { ok: true, status: 200, body: await api.create(body as never) };
        } catch (error) {
          if (error instanceof ExecutorApiError) return fail(error.code === 'not-found' ? 404 : 400, error.code, error.message);
          throw error;
        }
      }
      return fail(405, 'method-not-allowed', request.method);
    }
    const route = routeOf(request.path);
    if (route === undefined) return fail(404, 'unknown-route', request.path);
    const expected = route.kind === 'actions' ? 'POST' : 'GET';
    if (request.method !== expected) return fail(405, 'method-not-allowed', request.method);
    if (route.kind === 'history') {
      const history = historyRequestOf(route.query);
      if (history === undefined) return fail(400, 'bad-history-query', 'beforeSeq is required and limits must be positive integers');
      try {
        return { ok: true, status: 200, body: await api.history(route.id, history) };
      } catch (error) {
        if (error instanceof ExecutorApiError) return fail(error.code === 'not-found' ? 404 : 400, error.code, error.message);
        throw error;
      }
    }
    if (route.kind === 'snapshot') {
      try {
        return { ok: true, status: 200, body: await api.snapshot(route.id) };
      } catch (error) {
        if (error instanceof ExecutorApiError) return fail(error.code === 'not-found' ? 404 : 400, error.code, error.message);
        throw error;
      }
    }
    const body = request.body;
    if (!plain(body) || !('target' in body)) return fail(400, 'missing-target', 'target is required');
    if (typeof body['name'] !== 'string' || body['name'] === '' || !plain(body['target'])) {
      return fail(400, 'bad-body', 'name and target are required');
    }
    const actionId = typeof body['actionId'] === 'string' && body['actionId'] !== ''
      ? body['actionId']
      : options.newActionId?.();
    if (actionId === undefined) return fail(400, 'missing-action-id', 'actionId or a generator is required');
    const agentSessionId = typeof body['agentSessionId'] === 'string' && body['agentSessionId'] !== ''
      ? body['agentSessionId']
      : undefined;
    const call: ActionCall = {
      actionId,
      name: body['name'],
      actor: body['actor'] === 'agent' || body['actor'] === 'loop' || body['actor'] === 'automation' ? body['actor'] : 'human',
      admission: body['admission'] === 'immediate' || body['admission'] === 'next-turn' || body['admission'] === 'inject'
        ? body['admission']
        : 'next-step',
      target: body['target'] as ActionCall['target'],
      args: body['args'] ?? {},
      ...(agentSessionId === undefined ? {} : { agentSessionId }),
      ...(typeof body['rationale'] === 'string' ? { rationale: body['rationale'] } : {}),
    };
    try {
      return { ok: true, status: 200, body: await api.submit(route.id, call) };
    } catch (error) {
      if (error instanceof ExecutorApiError) return fail(error.code === 'not-found' ? 404 : 400, error.code, error.message);
      throw error;
    }
  };
}
