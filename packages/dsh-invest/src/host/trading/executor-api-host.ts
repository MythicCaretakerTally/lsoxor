import type { ExecutorSessionApi, ExecutorSessionRecord, ExecutorSessionSource } from 'dsh-invest-executor-api';
import type { OrderForm, OrderFormPreview, OrderFormPreviewRequest } from 'dsh-invest-executor';
import { createExecutorSessionRoutes } from 'dsh-invest-executor-api';
import type { ExecutorSessionHandle } from 'dsh-invest-executor-session';
import { SessionLifecycleError } from 'dsh-invest-executor-session';
import type { TriggerFireResult } from './executor-session-triggers.ts';
import type { EquityPage, EquityQuery } from './executor-session-equity.ts';


export interface HostRequestLike {
  readonly method?: string;
  readonly url?: string;
  readonly headers?: Readonly<Record<string, string | string[] | undefined>>;
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
  destroy?(): void;
}

export interface HostResponseLike {
  statusCode: number;
  setHeader(name: string, value: string): void;
  write(chunk: string): void;
  end(body?: string): void;
  destroy?(): void;
}

export interface ExecutorApiHostOptions {
  readonly api: ExecutorSessionApi;
  readonly prefix?: string;
  readonly body?: () => Promise<unknown>;
  readonly newActionId?: () => string;
  readonly onError?: (error: unknown) => void;
  readonly decideApproval?: (executorSessionId: string, actionId: string, outcome: 'approved' | 'rejected') => boolean | Promise<boolean>;
  readonly setApprovalPolicy?: (executorSessionId: string, actionId: string, policy: 'auto-reject' | 'auto-accept' | 'agent') => boolean | Promise<boolean>;
  readonly controlSession?: (executorSessionId: string) => boolean | Promise<boolean>;
  /** 执行器按「账户 + 标的」产出的下单表单。 */
  readonly orderForm?: (
    executorSessionId: string,
    input: { readonly accountId: string; readonly ticker: string },
  ) => Promise<OrderForm | null>;
  /** 只算不下的下单预览。 */
  readonly orderPreview?: (
    executorSessionId: string,
    request: OrderFormPreviewRequest,
  ) => Promise<OrderFormPreview | null>;
  /** 执行会话的权益曲线：从日志与历史 bar 合成。 */
  readonly readEquity?: (
    executorSessionId: string,
    query: EquityQuery,
  ) => Promise<EquityPage>;
  /** external.webhook 的握手：触发 ID 来自路径，鉴权/去重头交给会话层。 */
  readonly fireWebhook?: (
    executorSessionId: string,
    triggerId: string,
    input: { readonly headers: Readonly<Record<string, string | string[] | undefined>>; readonly body?: unknown },
  ) => Promise<TriggerFireResult>;
}

/**
 * 执行器拒绝（`code: 'not-covered'` 等）是业务失败，不是服务端故障；会话还没挂上
 * 执行器的 `not-found` / `account-not-found` 走 404，让票据按失败态重试。
 */
function replyRouteFailure(error: unknown, response: HostResponseLike): boolean {
  const message = error instanceof Error ? error.message : '';
  if (message === 'not-found' || message === 'account-not-found') {
    response.statusCode = 404;
    response.setHeader('content-type', 'application/json; charset=utf-8');
    response.end(JSON.stringify({ code: message, message }));
    return true;
  }
  const code = error !== null && typeof error === 'object'
    ? (error as { code?: unknown }).code
    : undefined;
  if (typeof code === 'string' && code !== '') {
    response.statusCode = 400;
    response.setHeader('content-type', 'application/json; charset=utf-8');
    response.end(JSON.stringify({ code, message: error instanceof Error ? error.message : code }));
    return true;
  }
  return false;
}

export function createExecutorRouteHandler(
  options: ExecutorApiHostOptions,
): (req: HostRequestLike, res: HostResponseLike, route: string) => Promise<boolean> {
  const prefix = options.prefix ?? '/executor-sessions';
  const dispatch = createExecutorSessionRoutes(options.api, {
    ...(options.newActionId === undefined ? {} : { newActionId: options.newActionId }),
  });
  return async (request, response, route) => {
    if (route !== prefix && !route.startsWith(`${prefix}/`)) return false;
    try {
      const approval = /^\/executor-sessions\/([^/]+)\/approvals\/([^/]+)$/.exec(route);
      if (approval !== null && (request.method ?? 'GET').toUpperCase() === 'POST' && options.decideApproval !== undefined) {
        const body = await options.body?.();
        const outcome = typeof body === 'object' && body !== null ? (body as { outcome?: unknown }).outcome : undefined;
        if (outcome !== 'approved' && outcome !== 'rejected') {
          response.statusCode = 400;
          response.setHeader('content-type', 'application/json; charset=utf-8');
          response.end(JSON.stringify({ code: 'bad-outcome', message: 'outcome 必须是 approved 或 rejected' }));
          return true;
        }
        const decided = await options.decideApproval(decodeURIComponent(approval[1]!), decodeURIComponent(approval[2]!), outcome);
        response.statusCode = decided ? 200 : 404;
        response.setHeader('content-type', 'application/json; charset=utf-8');
        response.end(JSON.stringify(decided ? { ok: true, outcome } : { code: 'approval-not-found', message: '没有等待中的审批' }));
        return true;
      }
      const approvalPolicy = /^\/executor-sessions\/([^/]+)\/approvals\/([^/]+)\/policy$/.exec(route);
      if (approvalPolicy !== null && (request.method ?? 'GET').toUpperCase() === 'POST' && options.setApprovalPolicy !== undefined) {
        const body = await options.body?.();
        const policy = typeof body === 'object' && body !== null ? (body as { policy?: unknown }).policy : undefined;
        if (policy !== 'auto-reject' && policy !== 'auto-accept' && policy !== 'agent') {
          response.statusCode = 400;
          response.setHeader('content-type', 'application/json; charset=utf-8');
          response.end(JSON.stringify({ code: 'bad-policy', message: 'policy 必须是 auto-reject / auto-accept / agent' }));
          return true;
        }
        const ok = await options.setApprovalPolicy(decodeURIComponent(approvalPolicy[1]!), decodeURIComponent(approvalPolicy[2]!), policy);
        response.statusCode = ok ? 200 : 404;
        response.setHeader('content-type', 'application/json; charset=utf-8');
        response.end(JSON.stringify(ok ? { ok: true } : { code: 'approval-not-found', message: '没有等待中的审批' }));
        return true;
      }
      const accountSummary = /^\/executor-sessions\/([^/]+)\/accounts\/([^/]+)\/summary$/.exec(route);
      if (accountSummary !== null && (request.method ?? 'GET').toUpperCase() === 'GET') {
        const view = await options.api.snapshot(decodeURIComponent(accountSummary[1]!));
        const accountId = decodeURIComponent(accountSummary[2]!);
        const slice = view.portfolio.byAccount.find((entry) => entry.accountId === accountId);
        if (slice === undefined) {
          response.statusCode = 404;
          response.setHeader('content-type', 'application/json; charset=utf-8');
          response.end(JSON.stringify({ code: 'not-found', message: '没有这个账户' }));
          return true;
        }
        const amount = (value: string | null) => value === null || value === '' ? null : Number(value);
        response.statusCode = 200;
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify({ summary: {
          equity: amount(slice.equity), pnl: amount(slice.unrealizedPnl), dayPnl: 0, positionsValue: amount(slice.exposure),
        } }));
        return true;
      }
      const orderFormPath = /^\/executor-sessions\/([^/]+)\/order-form$/.exec(route);
      if (orderFormPath !== null && (request.method ?? 'GET').toUpperCase() === 'GET' && options.orderForm !== undefined) {
        const query = new URL(request.url ?? '/', 'http://localhost').searchParams;
        const accountId = query.get('accountId') ?? '';
        const ticker = query.get('ticker') ?? '';
        if (accountId === '' || ticker === '') {
          response.statusCode = 400;
          response.setHeader('content-type', 'application/json; charset=utf-8');
          response.end(JSON.stringify({ code: 'bad-params', message: 'accountId 与 ticker 必填' }));
          return true;
        }
        try {
          const form = await options.orderForm(decodeURIComponent(orderFormPath[1]!), { accountId, ticker });
          response.statusCode = 200;
          response.setHeader('content-type', 'application/json; charset=utf-8');
          response.end(JSON.stringify({ form }));
        } catch (error) {
          if (!replyRouteFailure(error, response)) throw error;
        }
        return true;
      }
      const orderPreviewPath = /^\/executor-sessions\/([^/]+)\/order-preview$/.exec(route);
      if (orderPreviewPath !== null && (request.method ?? 'GET').toUpperCase() === 'POST' && options.orderPreview !== undefined) {
        const body = await options.body?.();
        const row = typeof body === 'object' && body !== null && !Array.isArray(body) ? body as Record<string, unknown> : undefined;
        const accountId = row?.['accountId'];
        const ticker = row?.['ticker'];
        const side = row?.['side'];
        const type = row?.['type'];
        const qty = row?.['qty'];
        const notional = row?.['notional'];
        const price = row?.['price'];
        const referencePrice = row?.['referencePrice'];
        const leverage = row?.['leverage'];
        const reduceOnly = row?.['reduceOnly'];
        const session = row?.['session'];
        const takeProfitPrice = row?.['takeProfitPrice'];
        const stopLossPrice = row?.['stopLossPrice'];
        const stopLossLimitPrice = row?.['stopLossLimitPrice'];
        if (row === undefined || typeof accountId !== 'string' || accountId === ''
          || typeof ticker !== 'string' || ticker === ''
          || (side !== 'buy' && side !== 'sell')
          || typeof type !== 'string' || type === ''
          || (qty !== undefined && (typeof qty !== 'string' || qty === ''))
          || (notional !== undefined && (typeof notional !== 'number' || !Number.isFinite(notional) || notional <= 0))
          || (qty === undefined && notional === undefined)
          || (price !== undefined && typeof price !== 'string')
          || (referencePrice !== undefined && typeof referencePrice !== 'string')
          || (leverage !== undefined && (typeof leverage !== 'number' || !Number.isFinite(leverage)))
          || (reduceOnly !== undefined && typeof reduceOnly !== 'boolean')
          || (session !== undefined && (typeof session !== 'string' || session === ''))
          || (takeProfitPrice !== undefined && typeof takeProfitPrice !== 'string')
          || (stopLossPrice !== undefined && typeof stopLossPrice !== 'string')
          || (stopLossLimitPrice !== undefined && typeof stopLossLimitPrice !== 'string')) {
          response.statusCode = 400;
          response.setHeader('content-type', 'application/json; charset=utf-8');
          response.end(JSON.stringify({ code: 'bad-request', message: 'accountId / ticker / side / type / qty 必填' }));
          return true;
        }
        const requestPreview: OrderFormPreviewRequest = {
          accountId, ticker, side, type,
          ...(qty === undefined ? {} : { qty }),
          ...(notional === undefined ? {} : { notional }),
          ...(price === undefined ? {} : { price }),
          ...(referencePrice === undefined ? {} : { referencePrice }),
          ...(leverage === undefined ? {} : { leverage }),
          ...(reduceOnly === undefined ? {} : { reduceOnly }),
          ...(session === undefined ? {} : { session }),
          ...(takeProfitPrice === undefined ? {} : { takeProfitPrice }),
          ...(stopLossPrice === undefined ? {} : { stopLossPrice }),
          ...(stopLossLimitPrice === undefined ? {} : { stopLossLimitPrice }),
        };
        try {
          const preview = await options.orderPreview(decodeURIComponent(orderPreviewPath[1]!), requestPreview);
          response.statusCode = 200;
          response.setHeader('content-type', 'application/json; charset=utf-8');
          response.end(JSON.stringify({ preview }));
        } catch (error) {
          if (!replyRouteFailure(error, response)) throw error;
        }
        return true;
      }
      const equity = /^\/executor-sessions\/([^/]+)\/equity$/.exec(route);
      if (equity !== null && (request.method ?? 'GET').toUpperCase() === 'GET' && options.readEquity !== undefined) {
        const query = new URL(request.url ?? '/', 'http://localhost').searchParams;
        const agent = query.get('agent') ?? undefined;
        const account = query.get('account') ?? undefined;
        const limitRaw = query.get('limit');
        const limit = limitRaw === null ? undefined : Number(limitRaw);
        if (limit !== undefined && (!Number.isInteger(limit) || limit <= 0)) {
          response.statusCode = 400;
          response.setHeader('content-type', 'application/json; charset=utf-8');
          response.end(JSON.stringify({ code: 'bad-limit', message: 'limit 必须是正整数' }));
          return true;
        }
        const beforeRaw = query.get('before');
        const before = beforeRaw === null ? undefined : Number(beforeRaw);
        if (before !== undefined && (!Number.isInteger(before) || before <= 0)) {
          response.statusCode = 400;
          response.setHeader('content-type', 'application/json; charset=utf-8');
          response.end(JSON.stringify({ code: 'bad-before', message: 'before 必须是正整数毫秒时刻' }));
          return true;
        }
        const body = await options.readEquity(decodeURIComponent(equity[1]!), {
          ...(agent === undefined || agent === '' ? {} : { agent }),
          ...(account === undefined || account === '' ? {} : { account }),
          ...(before === undefined ? {} : { before }),
          ...(limit === undefined ? {} : { limit }),
        });
        response.statusCode = 200;
        response.setHeader('content-type', 'application/json; charset=utf-8');
        response.end(JSON.stringify(body));
        return true;
      }
      const link = /^\/executor-sessions\/([^/]+)\/link$/.exec(route);
      if (link !== null && (request.method ?? 'GET').toUpperCase() === 'POST' && options.api.link !== undefined) {
        const body = await options.body?.();
        const agentSessionId = typeof body === 'object' && body !== null ? (body as { agentSessionId?: unknown }).agentSessionId : undefined;
        if (typeof agentSessionId !== 'string' || agentSessionId === '') {
          response.statusCode = 400;
          response.setHeader('content-type', 'application/json; charset=utf-8');
          response.end(JSON.stringify({ code: 'bad-agent-session', message: 'agentSessionId 必须是非空字符串' }));
          return true;
        }
        const linked = await options.api.link(decodeURIComponent(link[1]!), agentSessionId);
        response.statusCode = linked ? 200 : 404;
        response.setHeader('content-type', 'application/json; charset=utf-8');
        response.end(JSON.stringify(linked ? { ok: true } : { code: 'link-failed', message: '没有这条执行会话，或会话已终止/这个 agent 已经连上' }));
        return true;
      }
      const unlink = /^\/executor-sessions\/([^/]+)\/unlink$/.exec(route);
      if (unlink !== null && (request.method ?? 'GET').toUpperCase() === 'POST' && options.api.unlink !== undefined) {
        const body = await options.body?.();
        const bodyId = typeof body === 'object' && body !== null ? (body as { agentSessionId?: unknown }).agentSessionId : undefined;
        const queryId = new URL(request.url ?? '/', 'http://localhost').searchParams.get('agentSessionId') ?? undefined;
        const candidate = bodyId ?? queryId;
        if (candidate !== undefined && (typeof candidate !== 'string' || candidate === '')) {
          response.statusCode = 400;
          response.setHeader('content-type', 'application/json; charset=utf-8');
          response.end(JSON.stringify({ code: 'bad-agent-session', message: 'agentSessionId 必须是非空字符串' }));
          return true;
        }
        // 不给 agentSessionId = 解除全部（旧路由行为）。
        const agentSessionId = typeof candidate === 'string' ? candidate : undefined;
        const id = decodeURIComponent(unlink[1]!);
        const unlinked = agentSessionId === undefined ? await options.api.unlink(id) : await options.api.unlink(id, agentSessionId);
        response.statusCode = unlinked ? 200 : 409;
        response.setHeader('content-type', 'application/json; charset=utf-8');
        response.end(JSON.stringify(unlinked ? { ok: true } : { code: 'invalid-state', message: '没有可解除的 agent link（会话不存在、已终止，或该 agent 未连接）' }));
        return true;
      }
      const webhook = /^\/executor-sessions\/([^/]+)\/triggers\/([^/]+)\/webhook$/.exec(route);
      if (webhook !== null && (request.method ?? 'GET').toUpperCase() === 'POST' && options.fireWebhook !== undefined) {
        const result = await options.fireWebhook(
          decodeURIComponent(webhook[1]!),
          decodeURIComponent(webhook[2]!),
          { headers: request.headers ?? {}, ...(options.body === undefined ? {} : { body: await options.body() }) },
        );
        const status = result.fired
          ? 200
          : result.reason === 'unknown-trigger' || result.reason === 'unknown-session'
            ? 404
            : result.reason === 'duplicate-fire' || result.reason === 'cooldown' || result.reason === 'budget'
              ? 409
              : 400;
        response.statusCode = status;
        response.setHeader('content-type', 'application/json; charset=utf-8');
        response.end(JSON.stringify(result));
        return true;
      }
      const control = /^\/executor-sessions\/([^/]+)\/stop$/.exec(route);
      if (control !== null && (request.method ?? 'GET').toUpperCase() === 'POST' && options.controlSession !== undefined) {
        let ok: boolean;
        try {
          ok = await options.controlSession(decodeURIComponent(control[1]!));
        } catch (error) {
          /*
           * created 没有到 stopped 的合法迁移，service 拒绝时会抛出状态机错误。
           * 那是「当前状态不允许」，不是服务端故障 —— 500 会让客户端把整页换成
           * 读取失败，而它其实只是命令被拒。
           */
          if (error instanceof SessionLifecycleError && (error.code === 'invalid-transition' || error.code === 'closed')) {
            response.statusCode = 409;
            response.setHeader('content-type', 'application/json; charset=utf-8');
            response.end(JSON.stringify({ code: 'invalid-state', message: '当前状态不允许这个操作' }));
            return true;
          }
          throw error;
        }
        response.statusCode = ok ? 200 : 409;
        response.setHeader('content-type', 'application/json; charset=utf-8');
        response.end(JSON.stringify(ok ? { ok: true } : { code: 'invalid-state', message: '当前状态不允许这个操作' }));
        return true;
      }
      const search = new URL(request.url ?? '/', 'http://localhost').search;
      const reply = await dispatch({
        method: request.method ?? 'GET',
        path: `/dsh-invest${route}${route.includes('?') ? '' : search}`,
        ...(options.body === undefined ? {} : { body: await options.body() }),
      });
      if (!reply.ok) {
        response.statusCode = reply.status;
        response.setHeader('content-type', 'application/json; charset=utf-8');
        response.end(JSON.stringify({ code: reply.code, message: reply.message }));
        return true;
      }
      response.statusCode = 200;
      response.setHeader('content-type', 'application/json; charset=utf-8');
      response.end(JSON.stringify(reply.body));
      return true;
    } catch (error) {
      options.onError?.(error);
      response.statusCode = 500;
      response.setHeader('content-type', 'application/json; charset=utf-8');
      response.end(JSON.stringify({ code: 'internal' }));
      return true;
    }
  };
}

export type { ExecutorSessionHandle, ExecutorSessionRecord, ExecutorSessionSource };
