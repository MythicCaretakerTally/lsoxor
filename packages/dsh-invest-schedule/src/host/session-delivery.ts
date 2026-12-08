// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 直接把命中消息投进 agent 会话：`ctx.agents.get(id).followup(...)`，不建宿主任务、
 * 不激活任何存储中的会话。
 *
 * 目标不在线（含已归档、子 agent 已结束）时记一条 skipped，不尝试唤醒；只有
 * `followup` 抛错或持久化确认失败才记 failed。
 *
 * @module dsh-invest-schedule/host/session-delivery
 */

import {
  normalizeAgentSessionIds,
  type DeliveryTargetResult,
} from '../shared/delivery.ts';
import type { AgentSessionInfo } from '../shared/session-targets.ts';

/** agent 的最小面：`followup` 开一轮，`session` 交给持久化确认。 */
interface AgentLike {
  readonly status?: unknown;
  readonly session?: unknown;
  followup?(input: unknown): unknown;
}

/** `ctx.agents` 的最小面。 */
interface AgentsLike {
  get?(id: string): unknown;
  list?(): readonly unknown[];
}

/** `ctx.sessions` 的最小面。 */
interface SessionsLike {
  flush?(session: unknown): boolean | Promise<boolean>;
}

/** `sessionPersistence` 的最小面。 */
interface SessionHeaderLike {
  readonly id?: unknown;
  readonly origin?: unknown;
  readonly delegationDepth?: unknown;
}

/** 投递依赖；服务可能晚到，所以都是惰性取值。 */
export interface SessionDeliveryDeps {
  readonly agents: () => unknown;
  readonly sessions: () => unknown;
  readonly archived: () => readonly string[];
  readonly newId?: () => string;
}

/** 一次投递的输入。 */
export interface SessionDeliveryInput {
  readonly targets: readonly string[];
  /** 目标会话与消息 id 都定了之后再造消息；同一段正文可以发给多个会话。 */
  readonly message: (agentSessionId: string, messageId: string) => unknown;
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function agentsOf(service: unknown): AgentsLike | undefined {
  const record = recordOf(service);
  return record === undefined ? undefined : service as AgentsLike;
}

function sessionsOf(service: unknown): SessionsLike | undefined {
  const record = recordOf(service);
  return record === undefined ? undefined : service as SessionsLike;
}

function agentOf(service: unknown, id: string): AgentLike | undefined {
  const agents = agentsOf(service);
  if (agents === undefined || typeof agents.get !== 'function') return undefined;
  try {
    const agent = agents.get(id);
    return recordOf(agent) === undefined ? undefined : agent as AgentLike;
  } catch {
    return undefined;
  }
}

function defaultId(): string {
  return `msg_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
}

/**
 * 把一条正文投给若干 agent 会话。
 * @param input - 目标与消息构造器。
 * @param deps - 惰性服务面与诊断时钟。
 * @returns 每个目标一条结果，顺序与去重后的目标一致。
 */
export async function deliverToAgentSessions(
  input: SessionDeliveryInput,
  deps: SessionDeliveryDeps,
): Promise<DeliveryTargetResult[]> {
  const targets = normalizeAgentSessionIds(input.targets);
  if (targets.length === 0) return [];
  let archived = new Set<string>();
  try {
    archived = new Set(deps.archived());
  } catch {
    /* 归档表读不到时按未归档处理；离线检查仍会拦住不能投的目标 */
  }
  const sessions = sessionsOf(deps.sessions());
  const newId = deps.newId ?? defaultId;
  const results: DeliveryTargetResult[] = [];
  for (const agentSessionId of targets) {
    if (archived.has(agentSessionId)) {
      results.push({ agentSessionId, status: 'skipped', reason: 'archived' });
      continue;
    }
    const agent = agentOf(deps.agents(), agentSessionId);
    if (agent === undefined || typeof agent.followup !== 'function') {
      results.push({ agentSessionId, status: 'skipped', reason: 'offline' });
      continue;
    }
    const messageId = newId();
    try {
      agent.followup(input.message(agentSessionId, messageId));
    } catch (error) {
      results.push({
        agentSessionId,
        status: 'failed',
        reason: error instanceof Error ? error.message : String(error),
      });
      continue;
    }
    if (agent.session !== undefined && sessions !== undefined && typeof sessions.flush === 'function') {
      try {
        const flushed = await sessions.flush(agent.session);
        if (flushed === false) {
          results.push({ agentSessionId, status: 'failed', reason: 'flush' });
          continue;
        }
      } catch (error) {
        results.push({
          agentSessionId,
          status: 'failed',
          reason: error instanceof Error ? error.message : String(error),
        });
        continue;
      }
    }
    results.push({ agentSessionId, status: 'delivered', messageId });
  }
  return results;
}

/** 会话清单依赖。 */
export interface AgentSessionRosterDeps {
  readonly agents: () => unknown;
  readonly persistence: () => unknown;
  readonly archived: () => readonly string[];
}

function liveAgents(service: unknown): Map<string, 'idle' | 'running' | undefined> {
  const map = new Map<string, 'idle' | 'running' | undefined>();
  const agents = agentsOf(service);
  if (agents === undefined || typeof agents.list !== 'function') return map;
  let list: readonly unknown[];
  try {
    list = agents.list();
  } catch {
    return map;
  }
  for (const entry of list) {
    const record = recordOf(entry);
    if (record === undefined) continue;
    const id = typeof record['id'] === 'string' ? record['id'] : undefined;
    if (id === undefined) continue;
    const status = record['status'];
    map.set(id, status === 'idle' || status === 'running' ? status : undefined);
  }
  return map;
}

function headerOf(snapshot: unknown): SessionHeaderLike | undefined {
  const record = recordOf(snapshot);
  const header = recordOf(record?.['header']);
  return header === undefined ? undefined : header as SessionHeaderLike;
}

function subagentOf(header: SessionHeaderLike | undefined): boolean {
  if (header === undefined) return false;
  if (header.origin === 'subagent') return true;
  return typeof header.delegationDepth === 'number' && header.delegationDepth > 0;
}

/**
 * 列出可绑定的 agent 会话与它们的在线/归档状态。
 *
 * 只读持久化元数据与 agents 注册表；不会激活任何会话。没有持久化服务时只列
 * 在线会话。
 * @param deps - 惰性服务面。
 * @returns 会话清单；在线在前，其次按 id 稳定排序。
 */
export async function listAgentSessions(
  deps: AgentSessionRosterDeps,
): Promise<AgentSessionInfo[]> {
  const live = liveAgents(deps.agents());
  const archived = new Set(deps.archived());
  const byId = new Map<string, AgentSessionInfo>();
  const persistence = recordOf(deps.persistence());
  if (persistence !== undefined && typeof persistence['list'] === 'function') {
    try {
      const snapshots = await (persistence['list'] as () => Promise<readonly unknown[]>)();
      for (const snapshot of snapshots) {
        const header = headerOf(snapshot);
        const id = header !== undefined && typeof header.id === 'string' ? header.id : undefined;
        if (id === undefined) continue;
        byId.set(id, {
          id,
          live: live.has(id),
          ...(live.get(id) === undefined ? {} : { status: live.get(id) }),
          archived: archived.has(id),
          subagent: subagentOf(header),
        });
      }
    } catch {
      /* 读不到持久化元数据时退回在线表，不让清单整页失败 */
    }
  }
  for (const [id, status] of live) {
    if (byId.has(id)) continue;
    byId.set(id, {
      id,
      live: true,
      ...(status === undefined ? {} : { status }),
      archived: archived.has(id),
      subagent: false,
    });
  }
  for (const id of archived) {
    if (byId.has(id)) continue;
    byId.set(id, { id, live: false, archived: true, subagent: false });
  }
  return [...byId.values()].sort((left, right) => {
    if (left.archived !== right.archived) return left.archived ? 1 : -1;
    if (left.live !== right.live) return left.live ? -1 : 1;
    return left.id.localeCompare(right.id);
  });
}

/** 已归档的会话 id 集合；服务缺席时为空。 */
export function archivedSessionIdsOf(registry: unknown): readonly string[] {
  const record = recordOf(registry);
  const ids = record?.['archivedSessionIds'];
  if (ids === undefined || ids === null) return [];
  const iterable = ids as Iterable<unknown>;
  try {
    return [...iterable].filter((id): id is string => typeof id === 'string');
  } catch {
    return [];
  }
}
