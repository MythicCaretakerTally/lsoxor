// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 直接投递：在线才 followup，离线/归档只跳过，不激活、不唤醒。
 */

import { describe, expect, it } from 'vitest';
import { deliverToAgentSessions, listAgentSessions, type SessionDeliveryDeps } from '../../src/host/session-delivery.ts';

interface FakeAgent {
  readonly id: string;
  readonly status: 'idle' | 'running';
  readonly session: { readonly id: string };
  followup?(input: unknown): void;
}

function deps(options: {
  readonly agents?: readonly FakeAgent[];
  readonly archived?: readonly string[];
  readonly flush?: () => boolean | Promise<boolean>;
  readonly followupError?: Error;
} = {}): { readonly deps: SessionDeliveryDeps; readonly calls: Array<{ id: string; message: unknown }> } {
  const calls: Array<{ id: string; message: unknown }> = [];
  const agents = options.agents ?? [];
  const byId = new Map(agents.map((one) => [one.id, one]));
  return {
    calls,
    deps: {
      agents: () => ({
        get: (id: string) => byId.get(id),
        list: () => agents,
      }),
      sessions: () => ({ flush: async () => options.flush?.() ?? true }),
      archived: () => options.archived ?? [],
      newId: (() => { let next = 0; return () => `msg-${String(++next)}`; })(),
    },
  };
}

function agent(id: string, status: 'idle' | 'running' = 'idle', onCall?: (input: unknown) => void): FakeAgent {
  return {
    id,
    status,
    session: { id },
    followup(input) { onCall?.(input); },
  };
}

function message(id: string, messageId: string): unknown {
  return { id: messageId, role: 'user', content: [{ type: 'text', text: id }], source: { kind: 'test' } };
}

describe('deliverToAgentSessions', () => {
  it('只投在线会话，每个目标一条回执', async () => {
    const calls: Array<{ id: string; message: unknown }> = [];
    const live = agent('sess-1', 'idle', (input) => { calls.push({ id: 'sess-1', message: input }); });
    const running = agent('sess-2', 'running', (input) => { calls.push({ id: 'sess-2', message: input }); });
    const { deps: delivery } = deps({ agents: [live, running], archived: ['sess-archived'] });
    const results = await deliverToAgentSessions({
      targets: ['sess-1', 'sess-2', 'sess-offline', 'sess-archived'],
      message: (agentSessionId, messageId) => message(agentSessionId, messageId),
    }, delivery);
    expect(results).toMatchObject([
      { agentSessionId: 'sess-1', status: 'delivered' },
      { agentSessionId: 'sess-2', status: 'delivered' },
      { agentSessionId: 'sess-offline', status: 'skipped', reason: 'offline' },
      { agentSessionId: 'sess-archived', status: 'skipped', reason: 'archived' },
    ]);
    expect(calls.map((one) => one.id)).toEqual(['sess-1', 'sess-2']);
    expect(results[0]?.messageId).toBe('msg-1');
    expect(results[1]?.messageId).toBe('msg-2');
  });

  it('空目标不产生回执', async () => {
    const { deps: delivery } = deps();
    expect(await deliverToAgentSessions({ targets: [], message: () => ({}) }, delivery)).toEqual([]);
  });

  it('followup 抛错与持久化未确认都折成 failed', async () => {
    const broken = agent('sess-1', 'idle', () => { throw new Error('boom'); });
    const failed = await deliverToAgentSessions({
      targets: ['sess-1'],
      message: (id, messageId) => message(id, messageId),
    }, deps({ agents: [broken] }).deps);
    expect(failed[0]).toMatchObject({ status: 'failed', reason: 'boom' });

    const unflushed = agent('sess-2');
    const result = await deliverToAgentSessions({
      targets: ['sess-2'],
      message: (id, messageId) => message(id, messageId),
    }, deps({ agents: [unflushed], flush: () => false }).deps);
    expect(result[0]).toMatchObject({ status: 'failed', reason: 'flush' });
  });
});

describe('listAgentSessions', () => {
  it('合并持久化会话、在线状态与归档标记', async () => {
    const sessions = await listAgentSessions({
      agents: () => ({ list: () => [agent('sess-live', 'running')] }),
      persistence: () => ({
        async list() {
          return [
            { header: { id: 'sess-live', createdAt: 1 } },
            { header: { id: 'sess-idle', createdAt: 2 } },
            { header: { id: 'sess-child', createdAt: 3, origin: 'subagent', delegationDepth: 1 } },
          ];
        },
      }),
      archived: () => ['sess-archived'],
    });
    expect(sessions).toMatchObject([
      { id: 'sess-live', live: true, status: 'running', archived: false, subagent: false },
      { id: 'sess-child', live: false, archived: false, subagent: true },
      { id: 'sess-idle', live: false, archived: false, subagent: false },
      { id: 'sess-archived', live: false, archived: true, subagent: false },
    ]);
  });

  it('没有持久化服务时只列在线会话', async () => {
    const sessions = await listAgentSessions({
      agents: () => ({ list: () => [agent('sess-live')] }),
      persistence: () => undefined,
      archived: () => [],
    });
    expect(sessions).toMatchObject([{ id: 'sess-live', live: true }]);
  });
});
