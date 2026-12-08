import { describe, expect, it } from 'vitest';
import type { ActionRegistry, InvestAction } from 'dsh-invest';
import type { Domain } from '@deepseek-ai/dsh-storage-domain';
import { scheduleDomain, type ScheduleDomain } from '../../src/host/domain.ts';
import { ScheduleService } from '../../src/host/service.ts';
import { registerScheduleActions } from '../../src/host/actions.ts';
import { FakeDomain } from './fake-domain.ts';

const CRON = { kind: 'cron', expression: '* * * * *', timeZone: 'UTC' } as const;

function setup() {
  const domain = new FakeDomain();
  const service = new ScheduleService({
    domain: domain as unknown as Domain<ScheduleDomain>,
    now: () => Date.parse('2026-11-29T00:00:00Z'),
    randomId: (() => {
      let next = 0;
      return () => `id-${String(++next)}`;
    })(),
  });
  const actions = new Map<string, InvestAction>();
  const registry = {
    register(action: InvestAction) {
      actions.set(action.name, action);
      return () => { actions.delete(action.name); };
    },
  } as unknown as ActionRegistry;
  service.registerHandler('event-alert', () => {});
  const dispose = registerScheduleActions(registry, service);
  return { service, actions, dispose };
}

describe('me.schedule.event-alert.* 动作', () => {
  it('注册七个动作', () => {
    const { service, actions, dispose } = setup();
    expect([...actions.keys()]).toEqual(expect.arrayContaining([
      'me.schedule.event-alert.list', 'me.schedule.event-alert.create', 'me.schedule.event-alert.update',
      'me.schedule.event-alert.pause', 'me.schedule.event-alert.resume', 'me.schedule.event-alert.run', 'me.schedule.event-alert.lastResult',
    ]));
    dispose();
    void service.dispose();
  });

  it('create 用动作上下文作默认投递目标；显式空数组只记录', async () => {
    const { service, actions, dispose } = setup();
    const created = await actions.get('me.schedule.event-alert.create')?.run(
      { title: '全局', payload: { spec: { title: '全局', query: '测试', every: 60_000, lookbackMs: 3_600_000 } } },
      { sessionId: 'sess-1' },
    ) as { id: string; sessionId?: string; workspace?: string; payload: { spec: { agentSessionIds?: readonly string[] } } };
    expect(created.sessionId).toBe('sess-1');
    expect(created.payload.spec.agentSessionIds).toEqual(['sess-1']);
    expect(created.workspace).toBeUndefined();

    const explicit = await actions.get('me.schedule.event-alert.create')?.run(
      { title: '只记录', payload: { spec: { title: '只记录', query: '测试', every: 60_000, lookbackMs: 3_600_000, agentSessionIds: [] } } },
      { sessionId: 'sess-1' },
    ) as { payload: { spec: { agentSessionIds?: readonly string[] } } };
    expect(explicit.payload.spec.agentSessionIds).toEqual([]);

    // 更新时不带目标：保留原目标，不清空。
    const kept = await actions.get('me.schedule.event-alert.update')?.run({
      id: created.id,
      payload: { spec: { title: '改名', query: '测试', every: 60_000, lookbackMs: 3_600_000 } },
    }) as { payload: { spec: { agentSessionIds?: readonly string[] } } };
    expect(kept.payload.spec.agentSessionIds).toEqual(['sess-1']);

    // 显式空数组才清空。
    const cleared = await actions.get('me.schedule.event-alert.update')?.run({
      id: created.id,
      payload: { spec: { title: '改名', query: '测试', every: 60_000, lookbackMs: 3_600_000, agentSessionIds: [] } },
    }) as { payload: { spec: { agentSessionIds?: readonly string[] } } };
    expect(cleared.payload.spec.agentSessionIds).toEqual([]);

    const updated = await actions.get('me.schedule.event-alert.update')?.run({ id: created.id, workspace: null }) as { workspace?: string };
    expect(updated.workspace).toBeUndefined();
    dispose();
    await service.dispose();
  });

  it('event-alert 可由 payload.spec.every 推出 timing', async () => {
    const { service, actions, dispose } = setup();
    const spec = (every: number) => ({
      title: '事件', query: '业绩预增', every, lookbackMs: 86_400_000, agentSessionIds: [],
    });
    const created = await actions.get('me.schedule.event-alert.create')?.run({
      title: '事件', payload: { spec: spec(120_000) },
    }) as { id: string; rule?: unknown; handler: string };
    expect(created.handler).toBe('event-alert');
    expect(created.rule).toMatchObject({ kind: 'every', everyMs: 120_000 });

    const updated = await actions.get('me.schedule.event-alert.update')?.run({
      id: created.id, payload: { spec: spec(300_000) },
    }) as { rule?: unknown };
    expect(updated.rule).toMatchObject({ kind: 'every', everyMs: 300_000 });
    dispose();
    await service.dispose();
  });

  it('list 只列事件提醒，create 固定 event-alert', async () => {
    const { service, actions, dispose } = setup();
    service.registerHandler('test.timing', () => {});
    const other = await service.create({ title: '其它任务', handler: 'test.timing', timing: CRON, payload: {} });
    expect(other.ok).toBe(true);
    await actions.get('me.schedule.event-alert.create')?.run({
      title: '事件', payload: { spec: { title: '事件', query: '业绩预增', every: 60_000, lookbackMs: 86_400_000, agentSessionIds: [] } },
    }, {});
    const list = await actions.get('me.schedule.event-alert.list')?.run({}) as { tasks: Array<{ handler: string }> };
    expect(list.tasks.map((task) => task.handler)).toEqual(['event-alert']);
    dispose();
    await service.dispose();
  });
});
