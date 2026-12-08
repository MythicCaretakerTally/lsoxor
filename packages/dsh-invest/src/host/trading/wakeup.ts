// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * DSH `ctx.agents` 与准入门之间的窄适配层。
 *
 * 核心不 import `@deepseek-ai/dsh-agent-loop`：这里只依赖三个成员（get / status /
 * followup / steer），形状不符就当作 agent 缺席。消息是可重建的 user message，
 * 带 signal id；它不是系统提示词，也不把原始 event payload 拼进去。
 *
 * @module dsh-invest/host/trading/wakeup
 */

import { randomUUID } from 'node:crypto';
import { instrumentLabelOf, type AdmissionRoute, type Signal } from '../../shared/trading/index.ts';
import type { WakeupSink } from './admission.ts';

/** agent 的最小面。 */
interface AgentLike {
  readonly status?: unknown;
  followup?(input: unknown): unknown;
  steer?(input: unknown): unknown;
}

/** agents 服务的最小面。 */
interface AgentsLike {
  get?(id: string): unknown;
}

/**
 * 截断一行摘要，防止不可信文本撑爆上下文。
 *
 * 必须带 `executorSessionId`：叫醒 agent 的是「某个 Executor Session 上的某个事件」，没有 executorSessionId 的消息
 * 只能让它去 `session.list` 里猜是哪一个 —— 在同时开着两个 Executor Session 时这是错的。
 * 结尾那句是给模型的下一步，不是给人看的说明。
 */
function digestOf(signal: Signal): string {
  const text = signal.digest.replace(/\s+/g, ' ').trim().slice(0, 600);
  const executorSession = signal.executorSessionId === undefined ? '' : ` executorSession=${signal.executorSessionId}`;
  return `[dsh-invest signal] ${signal.kind} ${instrumentLabelOf(signal.instrument)} @ ${new Date(signal.at).toISOString()}`
    + ` seq ${signal.pointer.fromSeq}..${signal.pointer.toSeq}${executorSession}: ${text}`
    + '\n下一步：invest_action list_actions → session.status / session.journal 看事实 → 需要时 trade.place。';
}

/** 造一个 user message；id 让重放时仍可去重。 */
export function signalMessageOf(signal: Signal): Record<string, unknown> {
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text: digestOf(signal) }],
    source: { kind: 'dsh-invest.signal', signalId: signal.id },
  };
}

/**
 * 把 agents 服务适配成准入门端口。
 * @param service - `ctx.agents` 的值。
 * @returns 投递端口；服务形状不符时永不投递。
 */
export function createAgentWakeup(service: unknown): WakeupSink {
  const agents = typeof service === 'object' && service !== null ? service as AgentsLike : {};
  const lookup = (sessionId: string): AgentLike | undefined => {
    try {
      const agent = agents.get?.(sessionId);
      return typeof agent === 'object' && agent !== null ? agent as AgentLike : undefined;
    } catch {
      return undefined;
    }
  };

  return {
    status(sessionId) {
      const agent = lookup(sessionId);
      return agent?.status === 'idle' || agent?.status === 'running' ? agent.status : undefined;
    },

    async deliver(sessionId, route: AdmissionRoute, signal) {
      const agent = lookup(sessionId);
      if (agent === undefined) return false;
      const method = route === 'followup' ? agent.followup : agent.steer;
      if (typeof method !== 'function') return false;
      method.call(agent, signalMessageOf(signal));
      return true;
    },
  };
}
