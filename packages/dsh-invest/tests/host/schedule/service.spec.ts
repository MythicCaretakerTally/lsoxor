// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { createInvestSchedule } from '../../../src/host/schedule/service.ts';

const text = (zh: string) => ({ zh, en: zh });

describe('invest schedule service', () => {
  it('投影与驱动的 pause/resume/runNow 都走服务面', async () => {
    const pause = vi.fn(async () => {});
    const resume = vi.fn(async () => {});
    const service = createInvestSchedule({ now: () => 1_000_000, warn: () => {} });
    service.declare({
      id: 'p', owner: 'dsh-invest', origin: 'built-in',
      title: text('投影'), cadence: text('每天'),
      status: () => 'active', nextAt: () => undefined,
      pause, resume, runNow: async () => ({ ok: true }),
    });
    await service.pause('p');
    await service.resume('p');
    expect(pause).toHaveBeenCalledTimes(1);
    expect(resume).toHaveBeenCalledTimes(1);
    expect(await service.runNow('p')).toEqual({ ok: true });

    const run = vi.fn(async () => ({ ok: true }));
    service.define({
      id: 'd', owner: 'dsh-invest-schedule', origin: 'task',
      title: text('驱动'), cadence: text('每天'),
      dueAt: () => 2_000_000, run,
    });
    expect(await service.runNow('d')).toEqual({ ok: true });
    expect(run).toHaveBeenCalledTimes(1);
    expect(service.list().map((view) => view.id).sort()).toEqual(['d', 'p']);
    service.touch();
    await service.dispose();
  });
});
