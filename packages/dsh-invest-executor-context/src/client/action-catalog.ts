// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 动作读面的浏览器客户端。
 *
 * 两件事：拼同源 URL、把 HTTP/形状错误折成可读结果。它不抛给渲染层 —— 页面要能
 * 把失败画成「可重试的说明」，而不是让整块 tab 崩掉。
 * @module dsh-invest-executor-context/client/action-catalog
 */

/** 一次调用「事情做成了没有」。 */
export type ActionTraceOutcome = 'ok' | 'rejected' | 'failed';

/** 一条调用痕迹（与宿主同形，插件独立打包所以重述一次）。 */
export interface ActionTrace {
  readonly at: number;
  readonly action: string;
  readonly meta: boolean;
  readonly outcome: ActionTraceOutcome;
  readonly code?: string;
  readonly ms: number;
  readonly sessionId?: string;
  readonly argKeys: readonly string[];
  readonly payload?: string;
}

/** 当前页面（agent 会话）的 ready 状态。 */
export interface ActionCatalogClient {
  readonly connected: boolean;
  readonly paths: readonly string[];
  readonly path?: string;
  readonly sessionId?: string;
  readonly workspace?: string;
}

/** 目录里的一项：动作元数据 + 示例。 */
export interface ActionCatalogEntry {
  readonly name: string;
  readonly side: 'host' | 'client';
  readonly class?: 'render' | 'display' | 'headless';
  readonly title: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly autoOpen?: string;
  readonly displayAt?: string;
  readonly idempotency: 'pure' | 'mutable';
  readonly timeoutMs?: number;
  readonly example?: {
    readonly name: string;
    readonly args: Readonly<Record<string, unknown>>;
  };
}

/** 目录接口的数据部分。 */
export interface ActionCatalogData {
  readonly client: ActionCatalogClient;
  readonly actions: readonly ActionCatalogEntry[];
}

/** 痕迹接口的数据部分。 */
export interface ActionTraceData {
  readonly since: number;
  readonly traces: readonly ActionTrace[];
  readonly total: number;
}

/** 注入用的 fetch 形状（测试不 mock 全局）。 */
export type FetchLike = (
  input: string,
  init?: { readonly signal?: AbortSignal },
) => Promise<{ readonly ok: boolean; readonly status: number; json(): Promise<unknown> }>;

/** 一次读取的结果；失败是值，不是异常。 */
export type ReadResult<T> = { readonly ok: true; readonly data: T } | { readonly ok: false; readonly message: string };

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function urlOf(path: string, params: readonly (readonly [string, string | number | undefined])[]): string {
  const query = params
    .filter(([, value]) => value !== undefined && value !== '')
    .map(([key, value]) => `${key}=${encodeURIComponent(String(value))}`)
    .join('&');
  return `${path}${query === '' ? '' : `?${query}`}`;
}

async function readJson(fetchImpl: FetchLike, url: string, signal?: AbortSignal): Promise<ReadResult<Record<string, unknown>>> {
  try {
    const response = await fetchImpl(url, signal === undefined ? {} : { signal });
    if (!response.ok) return { ok: false, message: `HTTP ${response.status}` };
    const body = await response.json();
    return isRecord(body) ? { ok: true, data: body } : { ok: false, message: '响应不是 JSON 对象' };
  } catch (error) {
    return { ok: false, message: messageOf(error) };
  }
}

/**
 * 读动作目录。
 * @param fetchImpl - fetch（生产传全局 fetch，测试注入）。
 * @param sessionId - 执行会话绑定的 agent 会话；缺席 = host-only。
 * @param signal - 取消信号。
 * @returns 目录或可读失败。
 */
export async function fetchActionCatalog(
  fetchImpl: FetchLike,
  sessionId: string | undefined,
  signal?: AbortSignal,
): Promise<ReadResult<ActionCatalogData>> {
  const body = await readJson(fetchImpl, urlOf('/dsh-invest/action-catalog', [['sessionId', sessionId]]), signal);
  if (!body.ok) return body;
  const { client, actions } = body.data;
  if (!isRecord(client) || !Array.isArray(actions)) return { ok: false, message: '目录响应形状不对' };
  return { ok: true, data: { client: client as unknown as ActionCatalogClient, actions: actions as unknown as ActionCatalogEntry[] } };
}

/**
 * 读调用痕迹。
 * @param fetchImpl - fetch。
 * @param sessionId - 精确会话；缺席 = 全部。
 * @param signal - 取消信号。
 * @param limit - 最多条数；缺省由宿主给 50。
 * @returns 痕迹或可读失败。
 */
export async function fetchActionTraces(
  fetchImpl: FetchLike,
  sessionId: string | undefined,
  signal?: AbortSignal,
  limit?: number,
): Promise<ReadResult<ActionTraceData>> {
  const body = await readJson(fetchImpl, urlOf('/dsh-invest/action-traces', [['sessionId', sessionId], ['limit', limit]]), signal);
  if (!body.ok) return body;
  const { since, traces, total } = body.data;
  if (typeof since !== 'number' || !Array.isArray(traces) || typeof total !== 'number') {
    return { ok: false, message: '痕迹响应形状不对' };
  }
  return { ok: true, data: { since, traces: traces as unknown as ActionTrace[], total } };
}
