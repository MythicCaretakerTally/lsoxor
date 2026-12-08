/**
 * 「后台会话要面板」的**待批准**状态。
 *
 * ## 为什么是模块级的
 *
 * 写入者是壳(非 React,`ui.ensure` 里),读取者是批准框(React),两者在同一页。
 * 走 `useSyncExternalStore` 是这里最省的接法:宿主不需要知道这件事,数据也不需要
 * 跨进程 —— 一次批准从头到尾只影响这一页的这一个动作。
 *
 * ## 冷却为什么必须有
 *
 * agent 会把「失败」当成可重试的信号(哪怕我们说了别重试)。没有冷却的话,一次
 * 拒绝之后每 5 秒重试一次就弹一次框,人就被自己的助手挡住了。60 秒足够长到让
 * 它停手,又短到不会让「我刚才点错了」变成永久拒绝。
 * @module dsh-invest/client/invest/approval
 */

/** 一次待批准的请求:谁要面板、当前画着谁、要开哪个 tab。 */
export interface ApprovalRequest {
  /** 请求方会话(要被提到前台的那个)。 */
  readonly caller: string;
  /** 这一页此刻画着的会话;读不到时缺席。 */
  readonly onScreen?: string;
  /** 批准后要打开的 tab 类型。 */
  readonly kind: string;
}

/** 拒绝之后的冷却窗口。 */
export const DECLINE_COOLDOWN_MS = 60_000;

let pending: ApprovalRequest | undefined;
/** 每个会话最近一次被拒绝的时刻(冷却用)。 */
const declinedAt = new Map<string, number>();
const listeners = new Set<() => void>();

/** 通知订阅者。 */
function notify(): void {
  for (const listener of listeners) listener();
}

/**
 * 登记一次待批准请求。
 *
 * 同一个请求方已经在等的话**不重复登记**:两个一模一样的框叠在一起,人只会
 * 觉得这个东西坏了。
 * @param request - 请求。
 */
export function requestApproval(request: ApprovalRequest): void {
  if (pending?.caller === request.caller && pending.kind === request.kind) return;
  pending = request;
  notify();
}

/** 当前的待批准请求;没有时 `undefined`。 */
export function getApproval(): ApprovalRequest | undefined {
  return pending;
}

/**
 * 这个会话最近是不是刚被拒绝过。
 * @param caller - 请求方会话。
 * @param now - 当前时刻(测试注入)。
 * @returns 还在冷却窗口内时 true。
 */
export function isDeclined(caller: string, now: number = Date.now()): boolean {
  const at = declinedAt.get(caller);
  return at !== undefined && now - at < DECLINE_COOLDOWN_MS;
}

/** 批准:清掉待批准状态(切换与开 tab 由调用方做)。 */
export function approveRequest(): void {
  if (pending === undefined) return;
  declinedAt.delete(pending.caller);
  pending = undefined;
  notify();
}

/** 拒绝:清掉待批准状态,并给这个会话上一次冷却。 */
export function declineRequest(now: number = Date.now()): void {
  if (pending === undefined) return;
  declinedAt.set(pending.caller, now);
  pending = undefined;
  notify();
}

/**
 * 订阅待批准状态。
 * @param listener - 变化时调用。
 * @returns 退订函数。
 */
export function subscribeApproval(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** 清空全部状态(测试与壳卸载用:一页的批准不该活过这一页)。 */
export function resetApproval(): void {
  const had = pending !== undefined;
  pending = undefined;
  declinedAt.clear();
  if (had) notify();
}
