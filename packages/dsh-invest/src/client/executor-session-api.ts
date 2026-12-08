// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import type { ActionCall, ExecutorBacktestCreateInput, ExecutorHistoryPage, ExecutorHistoryRequest, ExecutorJournalFrame, ExecutorSessionCreateInput, ExecutorSessionSummaryView, ExecutorSessionView, OrderForm, OrderFormPreview, OrderFormPreviewRequest } from 'dsh-invest-executor-api';
import { encodeWorkspaceHeader, SESSION_HEADER, WORKSPACE_HEADER } from '../shared/session.ts';
import { muxExecutorPort, type ExecutorPort } from './mux/port.ts';
import { withSessionHeader } from './session.ts';

const BASE = '/dsh-invest/executor-sessions';

/**
 * 单次 JSON 读取的时限。
 *
 * 流（view/journal SSE）不在这里：它们是长连接，不能按一次请求计时。
 * 页面在 `view` 回来之前只有骨架；没有时限时骨架可以无限转。读侧现在只读日志
 * （恢复在后台跑），30s 是给宿主机重启后第一次读留的余量，创建/提交同值。
 */
const READ_TIMEOUT_MS = 30_000;
const WRITE_TIMEOUT_MS = 30_000;

async function call<T>(path: string, init: RequestInit = {}, timeoutMs = WRITE_TIMEOUT_MS): Promise<T> {
  const response = await fetch(`${BASE}${path}`, {
    ...init,
    headers: withSessionHeader({ ...(init.body === undefined ? {} : { 'content-type': 'application/json' }), ...(init.headers as Record<string, string> | undefined) }),
    signal: init.signal ?? AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    /*
     * 路由失败时回的是 `{code, message}`；只留 HTTP 状态码等于把「为什么」扔掉，
     * 界面上只剩一个读不懂的数字。message 原样带上，code 供调用方分支判断。
     */
    let code: string | undefined;
    let message: string | undefined;
    try {
      const body = await response.json() as { code?: unknown; message?: unknown };
      code = typeof body.code === 'string' && body.code !== '' ? body.code : undefined;
      message = typeof body.message === 'string' && body.message !== '' ? body.message : undefined;
    } catch {
      // 非 JSON 的错误页（代理/网关）只有状态码可用。
    }
    const detail = [code, message].filter((part): part is string => part !== undefined).join(': ');
    throw new Error(`executor-session-http-${String(response.status)}${detail === '' ? '' : `: ${detail}`}`);
  }
  return await response.json() as T;
}

/** 列表读取的身份；缺省用页面当前的会话/工作区。 */
export interface ExecutorSessionListQuery {
  /** 当前 agent session；工作区里的会话按它解析目录（没有工作区时也靠它）。 */
  readonly sessionId?: string;
  /** 工作区绝对路径；会话服务晚到/不可用时仍能选对目录。 */
  readonly workspace?: string;
}

/**
 * 列表的身份头。
 *
 * 头部入口（聊天页 header）不在投资 tab 里，模块级会话持有者这时可能还是空的，
 * 所以要把席位给的会话/工作区显式带过去；显式值会盖过 `withSessionHeader` 的
 * 模块级值。
 * @param query - 显式身份。
 * @returns 额外的请求头（可能为空）。
 */
function listHeadersOf(query: ExecutorSessionListQuery): Record<string, string> {
  return {
    ...(query.sessionId === undefined ? {} : { [SESSION_HEADER]: query.sessionId }),
    ...(query.workspace === undefined ? {} : { [WORKSPACE_HEADER]: encodeWorkspaceHeader(query.workspace) }),
  };
}

/**
 * 读执行会话列表。
 * @param query - 显式会话/工作区；省略时按页面当前绑定解析。
 * @returns 会话摘要。
 */
export function listExecutorSessions(query: ExecutorSessionListQuery = {}): Promise<readonly ExecutorSessionSummaryView[]> {
  return call('', { headers: listHeadersOf(query) });
}

export function createExecutorSession(input: ExecutorSessionCreateInput): Promise<ExecutorSessionView> {
  return call('', { method: 'POST', body: JSON.stringify(input) });
}

export function createBacktestExecutorSession(input: ExecutorBacktestCreateInput): Promise<ExecutorSessionView> {
  return call('/backtest', { method: 'POST', body: JSON.stringify(input) });
}

export interface ExecutorSessionStreamHandlers {
  onView(view: ExecutorSessionView): void;
  onPatch?(patch: Partial<ExecutorSessionView>): void;
  onError?(error: Error): void;
}

/**
 * 执行会话的订阅只走页面级 mux 端口。端口缺席说明装配没完成（不是一种可
 * 降级的状态），直接报错，免得页面拿着首帧快照静静停住。
 */
function executorPort(): ExecutorPort {
  const port = muxExecutorPort();
  if (port === undefined) throw new Error('executor-stream-requires-mux');
  return port;
}

/**
 * 订阅执行会话的主视图。
 * @param executorSessionId - 会话 id。
 * @param fromSeq - 从这个序号之后续读。
 * @param handlers - 视图与游标信号。
 * @param workspace - 会话所在工作区；省略时用连接当前工作区。
 * @returns 退订。
 */
export function subscribeExecutorSessionView(
  executorSessionId: string,
  fromSeq: number,
  handlers: ExecutorSessionStreamHandlers,
  workspace?: string,
): () => void {
  return executorPort().subscribeView(executorSessionId, fromSeq, handlers, workspace);
}

/** 一条权益点；`EquityPoint` 的 wire 形状。 */
export interface ExecutorEquityPointView {
  readonly at: number;
  readonly equity: number;
  readonly cash: number;
  readonly positionsValue: number;
  /** 合成时按账户给；HTTP 汇总结果没有这个字段。 */
  readonly accountId?: string;
}

/** 持仓标记在会话快照里的轨迹；按账户与结构化标的区分。 */
export interface ExecutorPositionMarkSeriesView {
  readonly accountId: string;
  readonly instrument: { readonly venue: string; readonly ticker: string; readonly market?: string };
  readonly points: readonly { readonly at: number; readonly mark: number; readonly avg: number; readonly qty: number; readonly volume: number }[];
}

/** 权益曲线的推送处理面。 */
export interface ExecutorEquityHandlers {
  onPoints(points: readonly ExecutorEquityPointView[], hasOlder: boolean): void;
  onError?(error: Error): void;
}

/**
 * 把按账户的点按账户过滤，并按时刻汇总成一条曲线。
 * @param points - 宿主推来的点（可能带 accountId）。
 * @param account - 只看这个账户；省略 = 全部相加。
 * @returns 升序的曲线点。
 */
export function equitySeriesOf(
  points: readonly ExecutorEquityPointView[],
  account?: string,
): readonly { readonly at: number; readonly equity: number; readonly cash: number; readonly positionsValue: number }[] {
  const filtered = account === undefined || account === ''
    ? points
    : points.filter((point) => point.accountId === account);
  const byAt = new Map<number, { equity: number; cash: number; positionsValue: number }>();
  for (const point of filtered) {
    if (!Number.isFinite(point.at) || !Number.isFinite(point.equity)) continue;
    const current = byAt.get(point.at) ?? { equity: 0, cash: 0, positionsValue: 0 };
    byAt.set(point.at, {
      equity: current.equity + point.equity,
      cash: current.cash + point.cash,
      positionsValue: current.positionsValue + point.positionsValue,
    });
  }
  return [...byAt.entries()]
    .sort((left, right) => left[0] - right[0])
    .map(([at, value]) => ({ at, ...value }));
}

/**
 * 汇总曲线的可靠起点：**每个账户都报过快照之后**。
 *
 * 实盘会话里两个账户的快照不是同一毫秒到的（现货先报 0，永续下一秒才报出余额）。
 * 直接按第一帧汇总会得到一条从 0 跳到真实权益的竖线，区间变化也变成「+全部资金」。
 * 所以只在所有可见账户都有第一帧之后才开始画。
 * @param points - 宿主推来的点（带 accountId）。
 * @param account - 只看这个账户；省略 = 全部。
 * @returns 可靠起点的时刻；没有点时为 undefined。
 */
export function equityStartOf(
  points: readonly ExecutorEquityPointView[],
  account?: string,
): number | undefined {
  const firstAt = new Map<string, number>();
  for (const point of points) {
    if (!Number.isFinite(point.at)) continue;
    if (account !== undefined && account !== '' && point.accountId !== account) continue;
    const key = point.accountId ?? '';
    const current = firstAt.get(key);
    if (current === undefined || point.at < current) firstAt.set(key, point.at);
  }
  if (firstAt.size === 0) return undefined;
  return Math.max(...firstAt.values());
}

/**
 * 订阅权益曲线。
 *
 * 宿主按会话日志合成、在日志变化后推一帧新的完整序列；页面不轮询。
 * @param executorSessionId - 会话 id。
 * @param handlers - 点与错误。
 * @param workspace - 会话所在工作区；省略时用连接当前工作区。
 * @returns 退订。
 */
export function subscribeExecutorEquity(
  executorSessionId: string,
  handlers: ExecutorEquityHandlers,
  workspace?: string,
): () => void {
  return executorPort().subscribeEquity(executorSessionId, handlers, workspace);
}

/** 权益曲线的分页读取；`before` 是向更早翻的游标（epoch ms）。 */
export interface ExecutorEquityQuery {
  readonly agent?: string;
  readonly account?: string;
  readonly before?: number;
  readonly limit?: number;
}

/**
 * 读一页更早的权益点。
 * @param executorSessionId - 会话 id。
 * @param query - 账户过滤、游标与页大小。
 * @returns 这一页与是否还有更早的点。
 */
export function readExecutorSessionEquity(
  executorSessionId: string,
  query: ExecutorEquityQuery = {},
): Promise<{
  readonly points: readonly ExecutorEquityPointView[];
  readonly hasOlder: boolean;
  readonly marks: readonly ExecutorPositionMarkSeriesView[];
}> {
  const params = new URLSearchParams();
  if (query.agent !== undefined && query.agent !== '') params.set('agent', query.agent);
  if (query.account !== undefined && query.account !== '') params.set('account', query.account);
  if (query.before !== undefined) params.set('before', String(query.before));
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  const suffix = params.toString() === '' ? '' : `?${params.toString()}`;
  return call<{
    points?: readonly ExecutorEquityPointView[];
    hasOlder?: boolean;
    marks?: readonly ExecutorPositionMarkSeriesView[];
  }>(
    `/${encodeURIComponent(executorSessionId)}/equity${suffix}`,
    {},
    READ_TIMEOUT_MS,
  ).then((body) => ({
    points: Array.isArray(body.points) ? body.points : [],
    hasOlder: body.hasOlder === true,
    marks: Array.isArray(body.marks) ? body.marks : [],
  }));
}


/** 读执行器按「账户 + 标的」产出的下单表单；`form: null` 表示执行器不提供表单。 */
export function readExecutorOrderForm(
  executorSessionId: string,
  input: { readonly accountId: string; readonly ticker: string },
): Promise<{ readonly form: OrderForm | null }> {
  const query = new URLSearchParams({ accountId: input.accountId, ticker: input.ticker });
  return call(`/${encodeURIComponent(executorSessionId)}/order-form?${query.toString()}`, {}, READ_TIMEOUT_MS);
}

/** 只算不下的下单预览；`preview: null` 表示执行器没有 previewOrder。 */
export function previewExecutorOrder(
  executorSessionId: string,
  request: OrderFormPreviewRequest,
): Promise<{ readonly preview: OrderFormPreview | null }> {
  return call(`/${encodeURIComponent(executorSessionId)}/order-preview`, {
    method: 'POST',
    body: JSON.stringify(request),
  });
}

export function readExecutorSessionView(executorSessionId: string): Promise<ExecutorSessionView> {
  return call(`/${encodeURIComponent(executorSessionId)}`, {}, READ_TIMEOUT_MS);
}

export function readExecutorSessionHistory(executorSessionId: string, request: ExecutorHistoryRequest): Promise<ExecutorHistoryPage> {
  const query = new URLSearchParams({
    beforeSeq: String(request.beforeSeq),
    throughSeq: String(request.throughSeq ?? Math.max(0, request.beforeSeq - 1)),
  });
  if (request.minEvents !== undefined) query.set('minEvents', String(request.minEvents));
  if (request.minTurns !== undefined) query.set('minTurns', String(request.minTurns));
  if (request.maxEvents !== undefined) query.set('maxEvents', String(request.maxEvents));
  return call(`/${encodeURIComponent(executorSessionId)}/history?${query.toString()}`, {}, READ_TIMEOUT_MS);
}

export function decideExecutorSessionApproval(executorSessionId: string, actionId: string, outcome: 'approved' | 'rejected'): Promise<unknown> {
  return call(`/${encodeURIComponent(executorSessionId)}/approvals/${encodeURIComponent(actionId)}`, {
    method: 'POST',
    body: JSON.stringify({ outcome }),
  });
}

export function setExecutorSessionApprovalPolicy(executorSessionId: string, actionId: string, policy: 'auto-reject' | 'auto-accept' | 'agent'): Promise<unknown> {
  return call(`/${encodeURIComponent(executorSessionId)}/approvals/${encodeURIComponent(actionId)}/policy`, {
    method: 'POST', body: JSON.stringify({ policy }),
  });
}

export function linkExecutorSession(executorSessionId: string, agentSessionId: string): Promise<unknown> {
  return call(`/${encodeURIComponent(executorSessionId)}/link`, {
    method: 'POST', body: JSON.stringify({ agentSessionId }),
  });
}

export function unlinkExecutorSession(executorSessionId: string): Promise<unknown> {
  return call(`/${encodeURIComponent(executorSessionId)}/unlink`, { method: 'POST' });
}

export function controlExecutorSession(executorSessionId: string, action: 'stop'): Promise<unknown> {
  return call(`/${encodeURIComponent(executorSessionId)}/${action}`, { method: 'POST' });
}

export function submitExecutorSessionAction(executorSessionId: string, action: ActionCall): Promise<unknown> {
  return call(`/${encodeURIComponent(executorSessionId)}/actions`, {
    method: 'POST',
    body: JSON.stringify({
      actionId: action.actionId,
      name: action.name, target: action.target, args: action.args,
      actor: action.actor, admission: action.admission,
      ...(action.rationale === undefined ? {} : { rationale: action.rationale }),
    }),
  });
}


export interface ExecutorJournalHandlers {
  onFrame(frame: ExecutorJournalFrame): void;
  onError?(error: Error): void;
}

/** 订阅执行会话的 journal。 */
export function subscribeExecutorJournal(
  executorSessionId: string,
  fromSeq: number,
  handlers: ExecutorJournalHandlers,
  workspace?: string,
): () => void {
  return executorPort().subscribeJournal(executorSessionId, fromSeq, handlers, workspace);
}
