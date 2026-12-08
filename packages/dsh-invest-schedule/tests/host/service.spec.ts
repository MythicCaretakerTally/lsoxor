import { describe, expect, it, vi } from 'vitest';
import { createInvestSchedule } from '../../../dsh-invest/src/host/schedule/service.ts';
import type { Domain } from '@deepseek-ai/dsh-storage-domain';
import { scheduleDomain, type ScheduleDomain } from '../../src/host/domain.ts';
import { ScheduleService, type ScheduleHandlerInput } from '../../src/host/service.ts';
import { firstFutureOccurrence, nextAfter, normalizeTiming, parseTiming, resolveOccurrence } from '../../src/host/recurrence.ts';
import type { CreateScheduleInput, ScheduleTiming } from '../../src/shared/schedule.ts';
import { timingKey } from '../../src/shared/schedule.ts';
import { FakeClock, flush } from './fake-clock.ts';
import { FakeDomain } from './fake-domain.ts';
import { createFakeScheduler } from './fake-scheduler.ts';

const CRON: ScheduleTiming = { kind: 'cron', expression: '* * * * *', timeZone: 'UTC' };

function makeDomain(): FakeDomain {
  return new FakeDomain();
}

function domainOf(fake: FakeDomain): Domain<ScheduleDomain> {
  return fake as unknown as Domain<ScheduleDomain>;
}

function makeService(options: {
  readonly clock: FakeClock;
  readonly domain?: FakeDomain;
  readonly handler?: (input: ScheduleHandlerInput) => void | Promise<void>;
  readonly timeoutMs?: number;
  readonly maxFailures?: number;
  readonly backoffBaseMs?: number;
  readonly isWorkspaceAvailable?: (workspace: string) => boolean | undefined;
}): { service: ScheduleService; domain: FakeDomain } {
  const domain = options.domain ?? makeDomain();
  const service = new ScheduleService({
    domain: domainOf(domain),
    now: () => options.clock.now,
    timers: options.clock.timersPort,
    timeoutMs: options.timeoutMs,
    maxFailures: options.maxFailures,
    backoffBaseMs: options.backoffBaseMs,
    isWorkspaceAvailable: options.isWorkspaceAvailable,
    randomId: (() => {
      let next = 0;
      return () => `id-${String(++next)}`;
    })(),
  });
  service.registerHandler('event-alert', options.handler ?? (() => { /* 默认空处理器 */ }));
  return { service, domain };
}

function input(overrides: Partial<CreateScheduleInput> = {}): CreateScheduleInput {
  return {
    title: '每分钟检查',
    handler: 'event-alert',
    workspace: '/tmp/ws',
    timing: CRON,
    payload: {},
    ...overrides,
  };
}

describe('domain 声明', () => {
  it('名字/版本/三张表符合宿主规则', () => {
    expect(scheduleDomain.name).toBe('dsh_invest_schedule');
    expect(scheduleDomain.version).toBe(1);
    expect((scheduleDomain as unknown as { compatibleVersions?: readonly number[] }).compatibleVersions).toBeUndefined();
    expect(Object.keys(scheduleDomain.tables).sort()).toEqual(['alerts', 'hits', 'price_hits', 'runs', 'tasks']);
  });
});

describe('recurrence', () => {
  it('cron 保留显式时区并给出严格未来时点', () => {
    const timing: ScheduleTiming = { kind: 'cron', expression: '20 9 * * 1-5', timeZone: 'Asia/Shanghai' };
    expect(parseTiming(timing)).toBeDefined();
    expect(nextAfter(timing, Date.parse('2026-11-29T00:00:00Z'))).toBe('2026-11-30T01:20:00.000Z');
  });

  it('rrue 需要两行 DTSTART/RRULE', () => {
    expect(() => parseTiming({ kind: 'rrule', rrule: 'FREQ=DAILY' })).toThrow();
    const timing: ScheduleTiming = { kind: 'rrule', rrule: 'DTSTART:20261129T090000Z\nRRULE:FREQ=DAILY' };
    expect(firstFutureOccurrence(timing, Date.parse('2026-11-29T00:00:00Z'))).toBe('2026-11-29T09:00:00.000Z');
  });

  it('补跑取最新到期时点并给出下一个未来时点', () => {
    const occurrence = resolveOccurrence(CRON, '2026-11-29T00:01:00.000Z', Date.parse('2026-11-29T00:10:00Z'));
    expect(occurrence.occurrenceAt).toBe('2026-11-29T00:10:00.000Z');
    expect(occurrence.nextScheduledAt).toBe('2026-11-29T00:11:00.000Z');
  });

  it('写入前把 cron 规范成权威表达式', () => {
    expect(normalizeTiming({ kind: 'cron', expression: '05 09 * * 1-5', timeZone: 'Asia/Shanghai' }))
      .toEqual({ kind: 'cron', expression: '5 9 * * 1-5', timeZone: 'Asia/Shanghai' });
  });

  it('timingKey 对等价 cron 相同、对改时区不同', () => {
    expect(timingKey({ kind: 'cron', expression: ' 20 9 * * 1-5 ', timeZone: 'Asia/Shanghai' }))
      .toBe(timingKey({ kind: 'cron', expression: '20 9 * * 1-5', timeZone: 'Asia/Shanghai' }));
    expect(timingKey({ kind: 'cron', expression: '20 9 * * 1-5', timeZone: 'UTC' }))
      .not.toBe(timingKey({ kind: 'cron', expression: '20 9 * * 1-5', timeZone: 'Asia/Shanghai' }));
  });
});

describe('ScheduleService：创建与编辑', () => {
  it('创建时算第一个严格未来时点', async () => {
    const clock = new FakeClock(Date.parse('2026-11-29T00:00:00Z'));
    const { service } = makeService({ clock });
    const created = await service.create(input());
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.value.scheduledAt).toBe('2026-11-29T00:01:00.000Z');
    expect(created.value.status).toBe('active');
    expect(created.value.nextAt).toBe('2026-11-29T00:01:00.000Z');
    await service.dispose();
  });

  it('等价编辑不移动已提交时点；改规则才重算', async () => {
    const clock = new FakeClock(Date.parse('2026-11-29T00:00:00Z'));
    const { service } = makeService({ clock });
    const created = await service.create(input());
    if (!created.ok) throw new Error('create failed');
    const before = created.value.scheduledAt;
    clock.now = Date.parse('2026-11-29T00:00:10Z');

    const renamed = await service.update(created.value.id, { title: '改名' }, created.value.updatedAt);
    expect(renamed.ok).toBe(true);
    if (!renamed.ok) return;
    expect(renamed.value.scheduledAt).toBe(before);

    const equivalent = await service.update(created.value.id, { timing: { ...CRON } }, renamed.value.updatedAt);
    expect(equivalent.ok).toBe(true);
    if (!equivalent.ok) return;
    expect(equivalent.value.scheduledAt).toBe(before);

    const nonCanonical = await service.update(created.value.id, {
      timing: { kind: 'cron', expression: '*/1 * * * *', timeZone: 'UTC' },
    }, equivalent.value.updatedAt);
    expect(nonCanonical.ok).toBe(true);
    if (!nonCanonical.ok) return;
    expect(nonCanonical.value.scheduledAt).toBe(before);

    const changed = await service.update(created.value.id, {
      timing: { kind: 'cron', expression: '0 9 * * *', timeZone: 'UTC' },
    }, nonCanonical.value.updatedAt);
    expect(changed.ok).toBe(true);
    if (!changed.ok) return;
    expect(changed.value.scheduledAt).toBe('2026-11-29T09:00:00.000Z');
    await service.dispose();
  });

  it('expectedUpdatedAt 不一致返回 schedule_conflict，且不写', async () => {
    const clock = new FakeClock(Date.parse('2026-11-29T00:00:00Z'));
    const { service } = makeService({ clock });
    const created = await service.create(input({ title: '原' }));
    if (!created.ok) throw new Error('create failed');

    const conflict = await service.update(created.value.id, { title: '新' }, '2020-01-01T00:00:00.000Z');
    expect(conflict).toMatchObject({ ok: false, code: 'schedule_conflict' });
    expect(service.view(created.value.id)?.title).toBe('原');

    const saved = await service.update(created.value.id, { title: '新' }, created.value.updatedAt);
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.value.title).toBe('新');
    expect(saved.value.updatedAt > created.value.updatedAt).toBe(true);
    await service.dispose();
  });

  it('暂停也带 CAS：版本不一致返回 schedule_conflict', async () => {
    const clock = new FakeClock(Date.parse('2026-11-29T00:00:00Z'));
    const { service } = makeService({ clock });
    const created = await service.create(input());
    if (!created.ok) throw new Error('create failed');
    const conflict = await service.pause(created.value.id, '2020-01-01T00:00:00.000Z');
    expect(conflict).toMatchObject({ ok: false, code: 'schedule_conflict' });
    expect(service.view(created.value.id)?.status).toBe('active');
    const paused = await service.pause(created.value.id, created.value.updatedAt);
    expect(paused.ok).toBe(true);
    await service.dispose();
  });

  it('无效 timing 在创建时拒绝', async () => {
    const clock = new FakeClock(Date.parse('2026-11-29T00:00:00Z'));
    const { service } = makeService({ clock });
    const bad = await service.create(input({ timing: { kind: 'cron', expression: '0 0 9 * * *', timeZone: 'UTC' } }));
    expect(bad).toMatchObject({ ok: false, code: 'invalid-input' });
    await service.dispose();
  });
});

describe('处理器注册面', () => {
  it('注册时可带展示名，撤销后一起消失', () => {
    const clock = new FakeClock(0);
    const { service } = makeService({ clock });
    const dispose = service.registerHandler('acme.sync', () => undefined, '夜间同步');
    expect(service.handlersList()).toContainEqual({ id: 'acme.sync', label: '夜间同步' });
    dispose();
    expect(service.handlersList().some((handler) => handler.id === 'acme.sync')).toBe(false);
    void service.dispose();
  });
});

describe('原始规则的保留', () => {
  it('新建 daily / 编辑 weekly 后视图都带 rule', async () => {
    const clock = new FakeClock(Date.parse('2026-11-29T00:00:00Z'));
    const { service } = makeService({ clock });
    const created = await service.create({
      title: '每天检查',
      handler: 'event-alert',
      workspace: '/tmp/ws',
      timing: { kind: 'daily', time: '09:20', timeZone: 'Asia/Shanghai' },
    });
    if (!created.ok) throw new Error('create failed');
    expect(created.value.timing).toEqual({ kind: 'cron', expression: '20 9 * * *', timeZone: 'Asia/Shanghai' });
    expect(created.value.rule).toEqual({ kind: 'daily', time: '09:20', timeZone: 'Asia/Shanghai' });

    const updated = await service.update(created.value.id, {
      timing: { kind: 'weekly', time: '10:30', weekdays: [1, 3], timeZone: 'Asia/Shanghai' },
    }, created.value.updatedAt);
    if (!updated.ok) throw new Error('update failed');
    expect(updated.value.rule).toEqual({ kind: 'weekly', time: '10:30', weekdays: [1, 3], timeZone: 'Asia/Shanghai' });
    expect(updated.value.timing).toEqual({ kind: 'cron', expression: '30 10 * * 1,3', timeZone: 'Asia/Shanghai' });
    void service.dispose();
  });
});

describe('ScheduleService：define 桥', () => {
  function bridged(clock: FakeClock) {
    const domain = new FakeDomain();
    const fake = createFakeScheduler(() => clock.now);
    const service = new ScheduleService({
      domain: domainOf(domain),
      now: () => clock.now,
      timers: clock.timersPort,
      scheduler: fake.service,
      randomId: (() => {
        let next = 0;
        return () => `id-${String(++next)}`;
      })(),
    });
    const handler = vi.fn(async (_input: ScheduleHandlerInput) => {});
    service.registerHandler('event-alert', handler);
    return { service, domain, fake, handler };
  }

  it('启动后把任务 define 成 task: 条目', async () => {
    const clock = new FakeClock(Date.parse('2026-11-29T00:00:00Z'));
    const { service, fake } = bridged(clock);
    service.start();
    const created = await service.create(input());
    if (!created.ok) throw new Error('create failed');
    expect(fake.defined.has(`task:${created.value.id}`)).toBe(true);
    await service.dispose();
  });

  it('拆除时不重排 core 定时器（宿主上下文此时已失效）', async () => {
    const clock = new FakeClock(Date.parse('2026-11-29T00:00:00Z'));
    const { service, fake } = bridged(clock);
    service.start();
    const created = await service.create(input());
    if (!created.ok) throw new Error('create failed');
    fake.touched.length = 0;
    await service.dispose();
    expect(fake.defined.size).toBe(0);
    expect(fake.touched).toEqual([]);
  });

  it('摘掉 core 调度器时不重排定时器', async () => {
    const clock = new FakeClock(Date.parse('2026-11-29T00:00:00Z'));
    const { service, fake } = bridged(clock);
    service.start();
    const created = await service.create(input());
    if (!created.ok) throw new Error('create failed');
    fake.touched.length = 0;
    service.attachScheduler(undefined);
    expect(fake.defined.size).toBe(0);
    expect(fake.touched).toEqual([]);
    await service.dispose();
  });

  it('due 的 run/onSettled 写 run 并推进 scheduledAt', async () => {
    const clock = new FakeClock(Date.parse('2026-11-29T00:00:00Z'));
    const { service, fake, handler } = bridged(clock);
    service.start();
    const created = await service.create(input());
    if (!created.ok) throw new Error('create failed');
    const id = created.value.id;
    const spec = fake.defined.get(`task:${id}`);
    if (spec === undefined) throw new Error('not defined');
    const scheduledAt = Date.parse(created.value.scheduledAt);
    clock.advance(60_000);
    const outcome = await spec.run({ at: clock.now, scheduledAt, cause: 'due', signal: new AbortController().signal });
    await spec.onSettled?.({ at: clock.now, scheduledAt, cause: 'due', outcome });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler.mock.calls[0]?.[0]).toMatchObject({ trigger: 'schedule' });
    expect(service.runsOf(id)?.runs[0]).toMatchObject({ trigger: 'schedule', ok: true });
    expect(service.view(id)?.scheduledAt).toBe('2026-11-29T00:02:00.000Z');
    await service.dispose();
  });

  it('runNow 走 manual，不推进 scheduledAt', async () => {
    const clock = new FakeClock(Date.parse('2026-11-29T00:00:00Z'));
    const { service, handler } = bridged(clock);
    service.start();
    const created = await service.create(input());
    if (!created.ok) throw new Error('create failed');
    const id = created.value.id;
    const before = service.view(id)?.scheduledAt;
    clock.advance(30_000);
    const run = await service.runNow(id);
    expect(run.ok).toBe(true);
    expect(handler.mock.calls[0]?.[0]).toMatchObject({ trigger: 'manual' });
    expect(service.view(id)?.scheduledAt).toBe(before);
    await service.dispose();
  });

  it('全局任务可建、可切回全局，scope 跟着变', async () => {
    const clock = new FakeClock(Date.parse('2026-11-29T00:00:00Z'));
    const { service, fake } = bridged(clock);
    service.start();
    const created = await service.create(input({ workspace: undefined }));
    if (!created.ok) throw new Error('create failed');
    const id = created.value.id;
    expect(created.value.workspace).toBeUndefined();
    expect(fake.defined.get(`task:${id}`)?.scope).toEqual({ kind: 'global' });

    const moved = await service.update(id, { workspace: '/tmp/ws' });
    expect(moved.ok).toBe(true);
    expect(service.view(id)?.workspace).toBe('/tmp/ws');
    expect(fake.defined.get(`task:${id}`)?.scope).toEqual({ kind: 'workspace', root: '/tmp/ws' });

    const cleared = await service.update(id, { workspace: null });
    expect(cleared.ok).toBe(true);
    expect(service.view(id)?.workspace).toBeUndefined();
    expect(fake.defined.get(`task:${id}`)?.scope).toEqual({ kind: 'global' });
    await service.dispose();
  });

  it('未注册的 handler 在创建/编辑时被拒', async () => {
    const clock = new FakeClock(Date.parse('2026-11-29T00:00:00Z'));
    const { service } = bridged(clock);
    service.start();
    const created = await service.create(input({ handler: 'nope' }));
    expect(created).toMatchObject({ ok: false, code: 'invalid-input' });
    const valid = await service.create(input());
    if (!valid.ok) throw new Error('create failed');
    const updated = await service.update(valid.value.id, { handler: 'nope' });
    expect(updated).toMatchObject({ ok: false, code: 'invalid-input' });
    await service.dispose();
  });

  it('sessionId 落盘并传进 handler', async () => {
    const clock = new FakeClock(Date.parse('2026-11-29T00:00:00Z'));
    const { service, fake, handler } = bridged(clock);
    service.start();
    const created = await service.create(input({ sessionId: 'sess-1' }));
    if (!created.ok) throw new Error('create failed');
    expect(created.value.sessionId).toBe('sess-1');
    const spec = fake.defined.get(`task:${created.value.id}`);
    if (spec === undefined) throw new Error('not defined');
    const scheduledAt = Date.parse(created.value.scheduledAt);
    clock.advance(60_000);
    const outcome = await spec.run({ at: clock.now, scheduledAt, cause: 'due', signal: new AbortController().signal });
    expect(handler.mock.calls[0]?.[0]).toMatchObject({ sessionId: 'sess-1' });
    await spec.onSettled?.({ at: clock.now, scheduledAt, cause: 'due', outcome });
    await service.dispose();
  });

  it('pause/resume 写记录，移除会撤销 define', async () => {
    const clock = new FakeClock(Date.parse('2026-11-29T00:00:00Z'));
    const { service, fake } = bridged(clock);
    service.start();
    const created = await service.create(input());
    if (!created.ok) throw new Error('create failed');
    const id = created.value.id;
    expect((await service.pause(id)).ok).toBe(true);
    expect(service.view(id)?.status).toBe('paused');
    expect((await service.resume(id)).ok).toBe(true);
    expect(service.view(id)?.status).toBe('active');
    await service.remove(id);
    expect(fake.defined.has(`task:${id}`)).toBe(false);
    await service.dispose();
  });
});

describe('ScheduleService：兼容 handler 与 sweep', () => {
  it('只注册 event-alert，退役 id 不注册', async () => {
    const clock = new FakeClock(0);
    const domain = new FakeDomain();
    const service = new ScheduleService({
      domain: domainOf(domain),
      now: () => clock.now,
      timers: clock.timersPort,
    });
    expect(service.handlersList().map((one) => one.id)).toContain('event-alert');
    for (const retired of ['executor.tick', 'market.alert', 'review.judge', 'event.remind']) {
      expect(service.handlersList().map((one) => one.id)).not.toContain(retired);
    }
    await service.dispose();
  });

  it('旧任务里的退役 handler 在 start 时连同 runs/hits 删除', async () => {
    const clock = new FakeClock(Date.parse('2026-11-29T00:00:00Z'));
    const domain = new FakeDomain();
    const service = new ScheduleService({
      domain: domainOf(domain),
      now: () => clock.now,
      timers: clock.timersPort,
      randomId: (() => { let next = 0; return () => `id-${String(++next)}`; })(),
    });
    // 直接写一条旧记录：绕过 create 的「handler 已注册」检查。
    await domain.tables.tasks.put('task-old', {
      id: 'task-old', title: '旧任务', handler: 'executor.tick', payload: {},
      timing: CRON, scheduledAt: '2026-11-29T00:00:00.000Z', status: 'active', failures: 0,
      createdAt: '2026-11-29T00:00:00.000Z', updatedAt: '2026-11-29T00:00:00.000Z',
    });
    await domain.tables.runs.put('run-old', {
      id: 'run-old', taskId: 'task-old', trigger: 'schedule',
      occurrenceAt: '2026-11-29T00:00:00.000Z', startedAt: '2026-11-29T00:00:00.000Z',
      finishedAt: '2026-11-29T00:00:00.100Z', ok: true, durationMs: 100,
    });
    await domain.tables.hits.put('hit-old', {
      id: 'hit-old', taskId: 'task-old', occurrenceKey: 'x:1', source: 'x',
      candidateId: '1', at: '2026-11-29T00:00:00.000Z', title: '旧命中',
      verdict: 'keyword', deliveries: [], createdAt: '2026-11-29T00:00:00.100Z',
    });
    service.start();
    await flush();
    expect(service.view('task-old')).toBeUndefined();
    expect(domain.tables.runs.get('run-old')).toBeUndefined();
    expect(domain.tables.hits.get('hit-old')).toBeUndefined();
    await service.dispose();
  });

  it('5 分钟 sweep 停用 workspace 消失的任务', async () => {
    const clock = new FakeClock(Date.parse('2026-11-29T00:00:00Z'));
    const domain = new FakeDomain();
    const fake = createFakeScheduler(() => clock.now);
    const service = new ScheduleService({
      domain: domainOf(domain),
      now: () => clock.now,
      timers: clock.timersPort,
      scheduler: fake.service,
      isWorkspaceAvailable: () => false,
      randomId: (() => {
        let next = 0;
        return () => `id-${String(++next)}`;
      })(),
    });
    service.registerHandler('event-alert', () => {});
    service.start();
    const created = await service.create(input());
    const global = await service.create(input({ workspace: undefined }));
    if (!created.ok || !global.ok) throw new Error('create failed');
    clock.advance(5 * 60_000);
    await flush();
    expect(service.view(created.value.id)?.status).toBe('disabled');
    expect(service.view(created.value.id)?.disabledReason).toBe('workspace-missing');
    expect(service.view(global.value.id)?.status).toBe('active');
    await service.dispose();
  });
});

describe('ScheduleService：失败阶梯与补跑', () => {
  function bridged(clock: FakeClock, handler?: (input: ScheduleHandlerInput) => void | Promise<void>) {
    const domain = new FakeDomain();
    const fake = createFakeScheduler(() => clock.now);
    const service = new ScheduleService({
      domain: domainOf(domain),
      now: () => clock.now,
      timers: clock.timersPort,
      scheduler: fake.service,
      randomId: (() => {
        let next = 0;
        return () => `id-${String(++next)}`;
      })(),
    });
    if (handler !== undefined) service.registerHandler('event-alert', handler);
    return { service, fake };
  }

  it('timeout 走 failures/backoff，第 5 次停用', async () => {
    const clock = new FakeClock(Date.parse('2026-11-29T00:00:00Z'));
    const { service, fake } = bridged(clock, async () => {});
    service.start();
    const created = await service.create(input());
    if (!created.ok) throw new Error('create failed');
    const id = created.value.id;
    const spec = fake.defined.get(`task:${id}`);
    if (spec === undefined) throw new Error('not defined');
    const scheduledAt = Date.parse(created.value.scheduledAt);
    clock.advance(60_000);
    for (let index = 0; index < 5; index += 1) {
      const at = clock.now;
      await spec.onSettled?.({ at, scheduledAt, cause: 'due', outcome: { ok: false, code: 'timeout', error: 'timeout' } });
    }
    const view = service.view(id);
    expect(view?.failures).toBe(5);
    expect(view?.status).toBe('disabled');
    expect(service.runsOf(id)?.runs[0]?.error).toBe('timeout');
    await service.dispose();
  });

  it('handler-missing 终态停用，不走退避', async () => {
    const clock = new FakeClock(Date.parse('2026-11-29T00:00:00Z'));
    const { service, fake } = bridged(clock);
    service.start();
    const off = service.registerHandler('temp.handler', async () => {});
    const created = await service.create(input({ handler: 'temp.handler' }));
    off();
    if (!created.ok) throw new Error('create failed');
    const id = created.value.id;
    const spec = fake.defined.get(`task:${id}`);
    if (spec === undefined) throw new Error('not defined');
    const scheduledAt = Date.parse(created.value.scheduledAt);
    const outcome = await spec.run({ at: clock.now, scheduledAt, cause: 'due', signal: new AbortController().signal });
    await spec.onSettled?.({ at: clock.now, scheduledAt, cause: 'due', outcome });
    expect(service.view(id)?.status).toBe('disabled');
    expect(service.view(id)?.disabledReason).toBe('handler-missing');
    await service.dispose();
  });

  it('workspace 消失时停用且不写 run', async () => {
    const clock = new FakeClock(Date.parse('2026-11-29T00:00:00Z'));
    const domain = new FakeDomain();
    const fake = createFakeScheduler(() => clock.now);
    const service = new ScheduleService({
      domain: domainOf(domain),
      now: () => clock.now,
      timers: clock.timersPort,
      scheduler: fake.service,
      isWorkspaceAvailable: () => false,
      randomId: (() => {
        let next = 0;
        return () => `id-${String(++next)}`;
      })(),
    });
    service.registerHandler('event-alert', () => {});
    service.start();
    const created = await service.create(input());
    if (!created.ok) throw new Error('create failed');
    const id = created.value.id;
    const spec = fake.defined.get(`task:${id}`);
    if (spec === undefined) throw new Error('not defined');
    const scheduledAt = Date.parse(created.value.scheduledAt);
    const outcome = await spec.run({ at: clock.now, scheduledAt, cause: 'due', signal: new AbortController().signal });
    await spec.onSettled?.({ at: clock.now, scheduledAt, cause: 'due', outcome });
    expect(service.view(id)?.status).toBe('disabled');
    expect(service.runsOf(id)?.runs).toEqual([]);
    expect(await service.runNow(id)).toMatchObject({ ok: false, code: 'workspace-missing' });
    await service.dispose();
  });

  it('catchup 推进时点，run 记 catchup', async () => {
    const clock = new FakeClock(Date.parse('2026-11-29T00:00:00Z'));
    const { service, fake } = bridged(clock, async () => {});
    service.start();
    const created = await service.create(input());
    if (!created.ok) throw new Error('create failed');
    const id = created.value.id;
    const spec = fake.defined.get(`task:${id}`);
    if (spec === undefined) throw new Error('not defined');
    const scheduledAt = Date.parse(created.value.scheduledAt);
    clock.advance(120_000);
    const outcome = await spec.run({ at: clock.now, scheduledAt, cause: 'catchup', signal: new AbortController().signal });
    await spec.onSettled?.({ at: clock.now, scheduledAt, cause: 'catchup', outcome });
    expect(service.runsOf(id)?.runs[0]).toMatchObject({ trigger: 'catchup', ok: true });
    expect(service.view(id)?.scheduledAt).toBe('2026-11-29T00:03:00.000Z');
    await service.dispose();
  });

  it('resume 清空失败并恢复 active', async () => {
    const clock = new FakeClock(Date.parse('2026-11-29T00:00:00Z'));
    const { service, fake } = bridged(clock, async () => {});
    service.start();
    const created = await service.create(input());
    if (!created.ok) throw new Error('create failed');
    const id = created.value.id;
    const spec = fake.defined.get(`task:${id}`);
    if (spec === undefined) throw new Error('not defined');
    const scheduledAt = Date.parse(created.value.scheduledAt);
    clock.advance(60_000);
    await spec.onSettled?.({ at: clock.now, scheduledAt, cause: 'due', outcome: { ok: false, code: 'timeout', error: 'timeout' } });
    expect(service.view(id)?.failures).toBe(1);
    const resumed = await service.resume(id);
    expect(resumed.ok).toBe(true);
    expect(service.view(id)?.failures).toBe(0);
    expect(service.view(id)?.status).toBe('active');
    await service.dispose();
  });
});

describe('ScheduleService：真实 core 契约', () => {
  function real(clock: FakeClock) {
    const domain = new FakeDomain();
    const coreTimers = {
      setTimer: (run: () => void, delayMs: number) => clock.timersPort.set(run, delayMs),
      clearTimer: (handle: unknown) => { clock.timersPort.clear(handle); },
    };
    const core = createInvestSchedule({ now: () => clock.now, timers: coreTimers });
    const service = new ScheduleService({
      domain: domainOf(domain),
      now: () => clock.now,
      timers: clock.timersPort,
      scheduler: core,
      randomId: (() => {
        let next = 0;
        return () => `id-${String(++next)}`;
      })(),
    });
    return { service, core };
  }

  it('update 之后 runNow 仍写 run，duration 非 0', async () => {
    const clock = new FakeClock(Date.parse('2026-11-29T00:00:00Z'));
    const { service, core } = real(clock);
    service.registerHandler('event-alert', async () => { clock.advance(40); });
    service.start();
    const created = await service.create(input());
    if (!created.ok) throw new Error('create failed');
    const id = created.value.id;
    await service.update(id, { title: '改过' });
    const result = await service.runNow(id);
    expect(result.ok).toBe(true);
    const run = service.runsOf(id)?.runs[0];
    expect(run).toMatchObject({ ok: true });
    expect(run?.durationMs).toBeGreaterThan(0);
    expect(service.view(id)?.scheduledAt).toBe(created.value.scheduledAt);
    await service.dispose();
    await core.dispose();
  });

  it('全局任务在真实 core 上能跑', async () => {
    const clock = new FakeClock(Date.parse('2026-11-29T00:00:00Z'));
    const { service, core } = real(clock);
    service.start();
    service.registerHandler('event-alert', async () => { clock.advance(5); });
    const created = await service.create(input({ workspace: undefined }));
    if (!created.ok) throw new Error('create failed');
    const result = await service.runNow(created.value.id);
    expect(result.ok).toBe(true);
    expect(service.view(created.value.id)?.workspace).toBeUndefined();
    expect(service.runsOf(created.value.id)?.runs[0]?.ok).toBe(true);
    await service.dispose();
    await core.dispose();
  });

  it('连续失败停用后可以 resume', async () => {
    const clock = new FakeClock(Date.parse('2026-11-29T00:00:00Z'));
    const { service, core } = real(clock);
    service.registerHandler('event-alert', async () => { throw new Error('boom'); });
    service.start();
    const created = await service.create(input());
    if (!created.ok) throw new Error('create failed');
    const id = created.value.id;
    for (let index = 0; index < 5; index += 1) {
      const result = await service.runNow(id);
      expect(result.ok).toBe(true);
    }
    expect(service.view(id)?.status).toBe('disabled');
    const resumed = await service.resume(id);
    expect(resumed.ok).toBe(true);
    expect(service.view(id)?.status).toBe('active');
    expect(service.view(id)?.failures).toBe(0);
    await service.dispose();
    await core.dispose();
  });
});
