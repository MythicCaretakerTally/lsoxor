// free signals: https://194-242-56-10.sslip.io/m/gh
/** 三个页面用例共用的目录/执行记录替身。 */
import type { ScheduleApi } from '../../src/client/api.ts';
import type {
  CreateScheduleInput,
  ScheduleHandlerInfo,
  ScheduleRun,
  ScheduleTaskView,
  UpdateSchedulePatch,
} from '../../src/shared/schedule.ts';
import type { DeclaredScheduleDetail, DeclaredScheduleSummary } from '../../src/shared/declared.ts';
import { createSessionCatalog, type SessionCatalog } from '../../src/client/session-catalog.ts';

/** 一个有标题的会话目录替身。 */
export function fakeSessionCatalog(
  byId: Record<string, { displayTitle?: string; title?: string }> = {},
): SessionCatalog {
  const catalog = createSessionCatalog();
  catalog.attach({
    list: {
      getSnapshot: () => ({ byId }),
      subscribe: () => () => { /* 固定快照 */ },
    },
  });
  return catalog;
}


/**
 * 本地墙钟时间。界面用 Intl 按**本地**时区渲染钟点，写死 UTC 的瞬间在 UTC runner 上
 * 会显示成另一个钟点（09:20 变 01:20）。
 */
function localAt(month: number, day: number, hour: number, minute: number, ms = 0): string {
  return new Date(2026, month - 1, day, hour, minute, ms).toISOString();
}

export const HANDLERS: readonly ScheduleHandlerInfo[] = [
  { id: 'event-alert', label: 'Event alert' },
  { id: 'test.timing', label: 'Timing test' },
];

export const SOURCES = [
  { id: 'dsh-invest:detail', title: { zh: '标的公告与资讯', en: 'Instrument filings and news' } },
  { id: 'cninfo:announcement-search', title: { zh: '巨潮公告全文检索', en: 'CNINFO filing full-text search' } },
] as const;

export const ACTIVE: ScheduleTaskView = {
  id: 'task-1',
  title: 'Open check',
  handler: 'event-alert',
  payload: { spec: { title: 'Open check', query: '业绩预增', every: 3_600_000, lookbackMs: 86_400_000, agentSessionIds: [] } },
  workspace: '/tmp/ws',
  timing: { kind: 'cron', expression: '20 9 * * 1-5', timeZone: 'Asia/Shanghai' },
  scheduledAt: localAt(11, 30, 9, 20),
  status: 'active',
  failures: 0,
  nextAt: localAt(11, 30, 9, 20),
  createdAt: localAt(11, 28, 0, 0),
  updatedAt: localAt(11, 28, 0, 0),
};

export const PAUSED: ScheduleTaskView = {
  ...ACTIVE,
  id: 'task-2',
  title: 'Close review',
  handler: 'event-alert',
  status: 'paused',
  nextAt: undefined,
};

export const TIMING: ScheduleTaskView = {
  ...ACTIVE,
  id: 'task-timing',
  title: 'Daily sync',
  handler: 'test.timing',
  payload: {},
};

export const PAUSED_TIMING: ScheduleTaskView = {
  ...PAUSED,
  id: 'task-timing-paused',
  title: 'Weekly sync',
  handler: 'test.timing',
  payload: {},
};

export const DAILY: ScheduleTaskView = {
  ...ACTIVE,
  id: 'task-daily',
  title: 'Daily check',
  timing: { kind: 'cron', expression: '20 9 * * *', timeZone: 'Asia/Shanghai' },
  rule: { kind: 'daily', time: '09:20', timeZone: 'Asia/Shanghai' },
};

export const DECLARED: DeclaredScheduleSummary = {
  id: 'core:catalog:refresh',
  owner: 'dsh-invest',
  title: { zh: '目录自动更新', en: 'Catalog refresh' },
  cadence: { zh: '按市场节奏', en: 'Per market cadence' },
  status: 'active',
  nextAt: '2026-11-30T12:00:00.000Z',
  lastRun: { at: '2026-11-30T11:00:00.000Z', ok: true },
  childrenCount: 2,
};

export const DECLARED_DETAIL: DeclaredScheduleDetail = {
  declaration: DECLARED,
  children: [
    { id: 'slot-1', title: { zh: 'SSE · equity', en: 'SSE · equity' }, status: 'active', nextAt: '2026-11-30T12:00:00.000Z' },
    { id: 'slot-2', title: { zh: 'SSE · etf', en: 'SSE · etf' }, status: 'error', lastRun: { at: '2026-11-30T11:00:00.000Z', ok: false, error: 'upstream 429' } },
  ],
};

export const EXECUTOR_DECLARED: DeclaredScheduleSummary = {
  id: 'core:executor-schedules',
  owner: 'dsh-invest',
  title: { zh: '执行会话调度', en: 'Executor session schedules' },
  cadence: { zh: '每个执行会话按自身策略', en: 'Per executor session policy' },
  status: 'active',
  nextAt: '2026-11-30T12:00:00.000Z',
  childrenCount: 2,
};

export const EXECUTOR_DECLARED_DETAIL: DeclaredScheduleDetail = {
  declaration: EXECUTOR_DECLARED,
  children: [
    {
      id: 'exec-1',
      title: { zh: 'momentum', en: 'momentum' },
      cadence: { zh: '每 1 分钟', en: 'Every 1 min' },
      status: 'active',
      nextAt: '2026-11-30T12:00:00.000Z',
      executorSessionId: 'exec-1',
    },
    {
      id: 'exec-2',
      title: { zh: 'mean-revert', en: 'mean-revert' },
      cadence: { zh: '*/5 * * * *', en: '*/5 * * * *' },
      status: 'ended',
      executorSessionId: 'exec-2',
    },
  ],
};

/** 一次成功、一次失败的执行记录;新的在前。 */
export const RUNS: readonly ScheduleRun[] = [
  {
    id: 'run-2',
    taskId: 'task-1',
    trigger: 'manual',
    occurrenceAt: localAt(11, 30, 9, 20),
    startedAt: localAt(11, 30, 9, 20),
    finishedAt: localAt(11, 30, 9, 20, 12),
    ok: false,
    durationMs: 12,
    error: 'upstream timeout',
  },
  {
    id: 'run-1',
    taskId: 'task-1',
    trigger: 'schedule',
    occurrenceAt: localAt(11, 29, 9, 20),
    startedAt: localAt(11, 29, 9, 20),
    finishedAt: localAt(11, 29, 9, 20, 800),
    ok: true,
    durationMs: 800,
  },
];

export const HITS = [
  {
    id: 'hit-1', taskId: 'task-1', occurrenceKey: 'e2e:fake:hit-1', source: 'e2e:fake',
    candidateId: 'hit-1', at: localAt(11, 30, 9, 20), title: '公司业绩预增',
    summary: '预增 50%', verdict: 'llm' as const, reason: '预增 50%',
    deliveries: [{ agentSessionId: 'sess-1', status: 'delivered' as const, messageId: 'schedule-host-1' }],
    createdAt: localAt(11, 30, 9, 20, 100),
  },
];

export interface FakeApiOptions {
  readonly declared?: readonly DeclaredScheduleSummary[];
  readonly runs?: readonly ScheduleRun[];
  readonly hits?: readonly typeof HITS[number][];
}

export interface FakeApi {
  readonly api: ScheduleApi;
  readonly calls: string[];
  readonly created: CreateScheduleInput[];
  readonly updated: UpdateSchedulePatch[];
}

/** 一个有目录、有运行记录的替身;写操作都成功,供页面用例断言调用。 */
export function fakeApi(tasks: readonly ScheduleTaskView[], options: FakeApiOptions = {}): FakeApi {
  const declared = options.declared ?? [];
  const runs = options.runs ?? [];
  const hits = options.hits ?? [];
  const calls: string[] = [];
  const created: CreateScheduleInput[] = [];
  const updated: UpdateSchedulePatch[] = [];
  const api: ScheduleApi = {
    async list() {
      return { ok: true, value: { tasks, handlers: HANDLERS, sources: SOURCES, declared } };
    },
    async detail(id) {
      calls.push(`detail:${id}`);
      const task = tasks.find((one) => one.id === id);
      return task === undefined
        ? { ok: false as const, code: 'not-found', message: 'missing' }
        : { ok: true as const, value: { task, runs, hits } };
    },
    async declaredDetail(id) {
      calls.push(`declared:${id}`);
      return { ok: true, value: DECLARED_DETAIL };
    },
    async create(input) {
      calls.push('create');
      created.push(input);
      return {
        ok: true as const,
        value: {
          ...ACTIVE,
          id: 'task-new',
          title: input.title,
          handler: input.handler,
          workspace: input.workspace,
          rule: input.timing,
        },
      };
    },
    async update(id, patch) {
      calls.push(`update:${id}`);
      updated.push(patch);
      return {
        ok: true as const,
        value: {
          ...ACTIVE,
          id,
          title: patch.title ?? ACTIVE.title,
          handler: patch.handler ?? ACTIVE.handler,
          ...(patch.timing === undefined ? {} : { rule: patch.timing }),
        },
      };
    },
    async run(id) {
      calls.push(`run:${id}`);
      return {
        ok: true,
        value: {
          id: 'run-new',
          taskId: id,
          trigger: 'manual',
          occurrenceAt: ACTIVE.scheduledAt,
          startedAt: ACTIVE.updatedAt,
          finishedAt: ACTIVE.updatedAt,
          ok: true,
          durationMs: 1,
        },
      };
    },
    async pause(id) { calls.push(`pause:${id}`); return { ok: true, value: { ...ACTIVE, id, status: 'paused' } }; },
    async resume(id) { calls.push(`resume:${id}`); return { ok: true, value: { ...ACTIVE, id } }; },
    async remove(id) { calls.push(`remove:${id}`); return { ok: true, value: { deleted: true } }; },
    async status() { return { ok: true, value: { ready: true } }; },
  };
  return { api, calls, created, updated };
}

/** 受控 input 的值要走原型上的 setter,React 才看得见。 */
export function setInput(element: Element | null, value: string): void {
  if (element instanceof HTMLTextAreaElement) {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    setter?.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
    return;
  }
  if (!(element instanceof HTMLInputElement)) return;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
}
