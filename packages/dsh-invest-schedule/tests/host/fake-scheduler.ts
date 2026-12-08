import type { DrivenSchedule, InvestScheduleService, ScheduleOutcome } from 'dsh-invest';

export function createFakeScheduler(now: () => number) {
  const defined = new Map<string, DrivenSchedule>();
  const touched: string[] = [];
  const service = {
    declare: () => () => {},
    define(spec: DrivenSchedule) {
      defined.set(spec.id, spec);
      return () => { defined.delete(spec.id); };
    },
    list: () => [],
    view: () => undefined,
    detail: () => undefined,
    subscribe: () => () => {},
    async pause(id: string) { await defined.get(id)?.pause?.(); },
    async resume(id: string) { await defined.get(id)?.resume?.(); },
    async runNow(id: string): Promise<ScheduleOutcome> {
      const spec = defined.get(id);
      if (spec === undefined) return { ok: false, code: 'not-runnable' };
      const at = now();
      const outcome = await spec.run({ at, scheduledAt: at, cause: 'manual', signal: new AbortController().signal });
      await spec.onSettled?.({ at, scheduledAt: at, cause: 'manual', outcome });
      return outcome;
    },
    touch: () => { touched.push('touch'); },
    dispose: async () => {},
  } satisfies InvestScheduleService;
  return { service, defined, touched };
}
