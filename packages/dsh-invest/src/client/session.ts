/**
 * 当前页面所属的会话 id(模块级持有者)。
 *
 * ## 为什么需要它
 *
 * 文档客户端与行情适配器都是**模块级**单例(`documents` 在 `mountShell` 里建一次,
 * 宿主适配器按 provider id 常驻),而会话 id 只有 tab 正文拿得到。请求头必须在
 * **发起请求时**读这里,不能在建对象时捕获 —— 否则晚到的会话 id 永远进不了请求,
 * 而且切会话后旧值会一直用下去。
 *
 * 每个浏览器页面各自一份模块实例,所以这个持有者不会跨标签页泄漏;同一页里
 * 「后渲染的 tab 正文」写它,请求读它,二者在同一个 JS 上下文。
 *
 * @module dsh-invest/client/session
 */

import { LOCALE_HEADER, SESSION_HEADER, WORKSPACE_HEADER, encodeWorkspaceHeader } from '../shared/session.ts';

/** 当前页面的会话 id;没有声明时 undefined。 */
let currentSessionId: string | undefined;
/** 当前页面工作区(绝对路径);Host 在会话服务不可用时用它。 */
let currentWorkspace: string | undefined;
/**
 * 当前页面语言(发给 Host 的审批文案用)。
 *
 * 它不是会话的一部分:切语言不需要重建连接,下一次请求带上新值就够了。
 */
let currentLocale: string | undefined;
const listeners = new Set<() => void>();
const workspaceListeners = new Set<() => void>();

/**
 * 记录当前页面的会话 id。
 *
 * 非字符串/空串一律视为「没有会话」:把 `undefined` 拼进请求头只会让 Host 去查
 * 一个永远不存在的会话。
 * @param value - 槽位给的会话 id(来自 `sessionId` 或 `useSession` 选择器)。
 */
export function setSessionId(value: unknown): void {
  const next = typeof value === 'string' && value.trim() !== '' ? value : undefined;
  if (next === currentSessionId) return;
  currentSessionId = next;
  for (const listener of listeners) listener();
}

/** 订阅会话 id 变化；供 useSyncExternalStore 使用。 */
export function subscribeSessionId(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** 当前页面的会话 id(测试与诊断用)。 */
export function getSessionId(): string | undefined {
  return currentSessionId;
}

/**
 * 记录当前页面的工作区路径。
 * @param value - `useSession` 里的 cwd;空值表示不知道。
 */
export function setRequestWorkspace(value: unknown): void {
  const next = typeof value === 'string' && value.trim() !== '' ? value : undefined;
  if (next === currentWorkspace) return;
  currentWorkspace = next;
  for (const listener of workspaceListeners) listener();
}

/** 当前页面工作区(测试与诊断用)。 */
export function getRequestWorkspace(): string | undefined {
  return currentWorkspace;
}

/**
 * 一次请求的身份键:agent session id + 工作区路径。
 *
 * 会话是数据分片的主维度;工作区是请求头里实际带的补充路径,会话目录晚到时
 * 让缓存换一把键重读。两者都可能缺席,缺席时留空。
 * @param sessionId - agent session id。
 * @param workspace - 工作区绝对路径。
 * @returns 可直接当缓存桶键的字符串。
 */
export function identityOf(sessionId: string | undefined, workspace: string | undefined): string {
  return `${sessionId ?? ''}|${workspace ?? ''}`;
}

/** 当前请求身份;与 {@link identityOf} 同一把键,供 HTTP 客户端与缓存使用。 */
export function requestIdentity(): string {
  return identityOf(currentSessionId, currentWorkspace);
}

/** 请求身份变化订阅(会话或工作区任一变化);给按身份重读的 hook 用。 */
export function subscribeRequestIdentity(listener: () => void): () => void {
  const offs = [subscribeSessionId(listener), subscribeWorkspace(listener)];
  return () => { for (const off of offs) off(); };
}

/** 工作区变化订阅;页面在它晚到时重读,不能一直等下一次 10 秒轮询。 */
export function subscribeWorkspace(listener: () => void): () => void {
  workspaceListeners.add(listener);
  return () => { workspaceListeners.delete(listener); };
}

/** agent session → workspace 的本地缓存键。 */
const SESSION_WORKSPACE_PREFIX = 'dsh-invest:session-workspace:';

/**
 * 记住某个 agent session 的工作区。
 *
 * 切换 session 的那一帧,宿主的 `useSession` 可能还停在上一个 session;先读这
 * 份缓存,就不会拿 B 的 workspace 去请求 A 的路径。
 * @param sessionId - agent session id。
 * @param workspace - 绝对路径。
 */
export function rememberSessionWorkspace(sessionId: string | undefined, workspace: string | undefined): void {
  if (sessionId === undefined || workspace === undefined || workspace.trim() === '') return;
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(`${SESSION_WORKSPACE_PREFIX}${sessionId}`, workspace);
  } catch {
    // 隐私模式/配额:记不住工作区时仍可按会话头解析。
  }
}

/** 读某个 agent session 缓存的工作区。 */
export function workspaceOfSession(sessionId: string | undefined): string | undefined {
  if (sessionId === undefined) return undefined;
  try {
    return typeof localStorage === 'undefined' ? undefined : (localStorage.getItem(`${SESSION_WORKSPACE_PREFIX}${sessionId}`) ?? undefined);
  } catch {
    return undefined;
  }
}

/**
 * 记录当前页面语言。空串/非字符串当作「不知道」,下一次请求不带这个头。
 * @param value - 语言 id,例如 `zh` / `en`。
 */
export function setRequestLocale(value: unknown): void {
  currentLocale = typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/** 当前页面语言(测试与诊断用)。 */
export function getRequestLocale(): string | undefined {
  return currentLocale;
}

/**
 * 在给定请求头上补上会话头。
 *
 * 没有会话 id 时**原样返回**,连空头都不写:Host 因此能区分「这个客户端不声明
 * 会话」与「声明了一个空会话」。
 * @param headers - 已有请求头(不会被修改)。
 * @returns 带 `x-dsh-invest-session` 的新对象,或原对象。
 */
export function withSessionHeader(
  headers: Record<string, string> = {},
): Record<string, string> {
  const sessionId = getSessionId();
  const locale = currentLocale;
  const workspace = currentWorkspace;
  if (sessionId === undefined && locale === undefined && workspace === undefined) return headers;
  return {
    ...headers,
    ...(sessionId === undefined ? {} : { [SESSION_HEADER]: sessionId }),
    ...(locale === undefined ? {} : { [LOCALE_HEADER]: locale }),
    ...(workspace === undefined ? {} : { [WORKSPACE_HEADER]: encodeWorkspaceHeader(workspace) }),
  };
}
