// free signals: https://194-242-56-10.sslip.io/m/gh
import type { ExecutorSessionLinkView } from 'dsh-invest-executor-api';

/**
 * 按 agent 会话是否还活着收窄 link 视图。
 *
 * 日志里的 `link/agent-opened` 是历史事实：宿主重启后会话可能已经不在，但日志不会
 * 自己改写。一条执行会话可以连多个 agent session，所以**逐个**判：全死了才是
 * `broken`；死了一个还有别的就只说还活着的那些。
 *
 * @param link - 视图里的 link。
 * @param alive - 给定 agent session 是否还活着。
 * @returns 需要改写的 link；`undefined` = 原样保留。
 */
export function pruneDeadLinks(
  link: ExecutorSessionLinkView,
  alive: (agentSessionId: string) => boolean,
): ExecutorSessionLinkView | undefined {
  if (link.status !== 'linked') return undefined;
  const ids = link.sessionIds ?? [];
  if (ids.length === 0) return undefined;
  const kept = ids.filter(alive);
  if (kept.length === ids.length) return undefined;
  if (kept.length === 0) return { status: 'broken' };
  return { status: 'linked', sessionIds: kept };
}
