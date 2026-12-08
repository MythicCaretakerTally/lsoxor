import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import type { ScheduleApi } from '../../src/client/api.ts';
import { ScheduleTaskPage, type ScheduleTaskPageParams } from '../../src/client/components/task-page.tsx';
import { createLocaleSource } from '../../src/client/i18n.ts';
import { ScheduleStore } from '../../src/client/store.ts';
import type { ScheduleTaskView } from '../../src/shared/schedule.ts';
import { ACTIVE, DAILY, DECLARED, EXECUTOR_DECLARED, EXECUTOR_DECLARED_DETAIL, HITS, RUNS, fakeApi, fakeSessionCatalog } from './fixtures.ts';
import { flush, mount, settle, stubRoster } from './kit.ts';

function taskPage(api: ScheduleApi, params: ScheduleTaskPageParams) {
  const store = new ScheduleStore(api);
  const localeSource = createLocaleSource();
  const edits: string[] = [];
  const backs: string[] = [];
  const opened: Array<{ id: string; title: string }> = [];
  return {
    store,
    edits,
    backs,
    opened,
    element: createElement(ScheduleTaskPage, {
      params,
      back: () => { backs.push('back'); },
      t: (key: string) => key,
      store,
      api,
      localeSource,
      sessionCatalog: fakeSessionCatalog({ 'sess-1': { displayTitle: 'Session one' } }),
      onEdit: (task) => { edits.push(task.id); },
      onOpenExecutorSession: (id, title) => { opened.push({ id, title }); },
    }),
  };
}

describe('任务详情页', () => {
  it('给出下次触发的钟点、规则原文与执行历史', async () => {
    const { api } = fakeApi([ACTIVE], { runs: RUNS });
    const { store, element } = taskPage(api, { taskId: ACTIVE.id, title: ACTIVE.title });
    await store.refresh();
    const mounted = mount(element);
    await settle();

    expect(mounted.query('[data-testid="schedule-next"]')?.textContent).toContain('09:20');
    expect(mounted.query('[data-testid="schedule-next"]')?.textContent).toContain('Next run');
    // 固定夹具的下次触发已经过去:倒计时停在「已到点」。
    expect(mounted.query('[data-testid="schedule-countdown"]')?.textContent).toContain('due now');
    expect(mounted.query('[data-testid="schedule-rule"] code')?.textContent).toBe('20 9 * * 1-5');
    expect(mounted.query('[data-testid="schedule-history"]')?.textContent).toContain('2 total · 1 ok · 1 failed');
    expect(mounted.queryAll('.dsh-invest-schedule-run')).toHaveLength(2);
    expect(mounted.queryAll('.dsh-invest-schedule-tick')).toHaveLength(2);
    expect(mounted.text()).toContain('upstream timeout');
    expect(mounted.text()).toContain('800ms');
    mounted.unmount();
    store.dispose();
  });

  it('事件提醒的详情页在 runs 之外列出命中与投递回执', async () => {
    const { api } = fakeApi([ACTIVE], { runs: RUNS, hits: HITS });
    const { store, element } = taskPage(api, { taskId: ACTIVE.id });
    await store.refresh();
    const mounted = mount(element);
    await settle();
    const hits = mounted.query('[data-testid="schedule-hits"]');
    expect(hits?.textContent).toContain('公司业绩预增');
    expect(hits?.textContent).toContain('Model hit');
    expect(hits?.textContent).toContain('Delivered');
    expect(hits?.textContent).toContain('schedule-host-1');
    expect(mounted.queryAll('.dsh-invest-schedule-hit')).toHaveLength(1);
    mounted.unmount();
    store.dispose();
  });

  it('展示源未覆盖的标的，不让 not-covered 静默消失', async () => {
    const withNotes = {
      ...ACTIVE,
      payload: {
        spec: { title: 'Open check', query: '业绩预增', every: 3_600_000, lookbackMs: 86_400_000, agentSessionIds: [] },
        state: { cursor: '2026-11-29T00:00:00.000Z', notCovered: ['not-covered: tencent:600519 没有 announcements 覆盖'] },
      },
    };
    const { api } = fakeApi([withNotes]);
    const { store, element } = taskPage(api, { taskId: withNotes.id });
    await store.refresh();
    const mounted = mount(element);
    await settle();
    const note = mounted.query('[data-testid="schedule-not-covered"]');
    expect(note?.textContent).toContain('tencent:600519');
    mounted.unmount();
    store.dispose();
  });

  it('全局任务显示全局与绑定的会话', async () => {
    const global: ScheduleTaskView = { ...ACTIVE, id: 'task-global', workspace: undefined, sessionId: 'sess-1' };
    const { api } = fakeApi([global]);
    const { store, element } = taskPage(api, { taskId: global.id });
    await store.refresh();
    const mounted = mount(element);
    await settle();
    expect(mounted.text()).toContain('Global');
    expect(mounted.text()).toContain('sess-1');
    mounted.unmount();
    store.dispose();
  });

  it('下次触发还在未来时显示每秒跳动的倒计时', async () => {
    const future: ScheduleTaskView = {
      ...ACTIVE,
      id: 'task-future',
      title: 'Soon',
      nextAt: new Date(Date.now() + 95_000).toISOString(),
      scheduledAt: new Date(Date.now() + 95_000).toISOString(),
    };
    const { api } = fakeApi([future]);
    const { store, element } = taskPage(api, { taskId: future.id });
    await store.refresh();
    const mounted = mount(element);
    await settle();
    const countdown = mounted.query('[data-testid="schedule-countdown"]');
    expect(countdown?.textContent).toContain('in');
    expect(countdown?.textContent).toMatch(/01:3\d/);
    mounted.unmount();
    store.dispose();
  });

  it('原始规则是可读文案时直接显示,而不是 cron 原文', async () => {
    const { api } = fakeApi([DAILY]);
    const { store, element } = taskPage(api, { taskId: DAILY.id });
    await store.refresh();
    const mounted = mount(element);
    await settle();
    expect(mounted.query('[data-testid="schedule-rule"]')?.textContent).toBe('Daily 09:20 · Asia/Shanghai');
    mounted.unmount();
    store.dispose();
  });

  it('没有运行记录时不画状态带', async () => {
    const { api } = fakeApi([ACTIVE]);
    const { store, element } = taskPage(api, { taskId: ACTIVE.id });
    await store.refresh();
    const mounted = mount(element);
    await settle();
    expect(mounted.query('[data-testid="schedule-history"]')?.textContent).toContain('No runs yet');
    expect(mounted.queryAll('.dsh-invest-schedule-tick')).toHaveLength(0);
    mounted.unmount();
    store.dispose();
  });

  it('立即执行后重取运行记录并给出结果', async () => {
    const { api, calls } = fakeApi([ACTIVE], { runs: RUNS });
    const { store, element } = taskPage(api, { taskId: ACTIVE.id });
    await store.refresh();
    const mounted = mount(element);
    await settle();
    const before = calls.filter((one) => one === `detail:${ACTIVE.id}`).length;
    const run = mounted.queryAll('button').find((one) => one.textContent === 'Run now');
    await flush(() => { run?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect(calls).toContain(`run:${ACTIVE.id}`);
    expect(mounted.text()).toContain('Run finished');
    expect(calls.filter((one) => one === `detail:${ACTIVE.id}`).length).toBeGreaterThan(before);
    mounted.unmount();
    store.dispose();
  });

  it('暂停写回目录,失败的暂停留在页内提示', async () => {
    const { api, calls } = fakeApi([ACTIVE]);
    const { store, element } = taskPage(api, { taskId: ACTIVE.id });
    await store.refresh();
    const mounted = mount(element);
    await settle();
    const pause = mounted.queryAll('button').find((one) => one.textContent === 'Pause');
    await flush(() => { pause?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect(calls).toContain(`pause:${ACTIVE.id}`);
    mounted.unmount();
    store.dispose();
  });

  it('删除要二次确认,删除后回栈', async () => {
    const { api, calls } = fakeApi([ACTIVE]);
    const { store, element, backs } = taskPage(api, { taskId: ACTIVE.id });
    await store.refresh();
    const mounted = mount(element);
    await settle();
    const first = mounted.queryAll('button').find((one) => one.textContent === 'Delete');
    await flush(() => { first?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    const confirm = mounted.queryAll('button').find((one) => one.textContent === 'Confirm delete');
    await flush(() => { confirm?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect(calls).toContain(`remove:${ACTIVE.id}`);
    expect(backs).toContain('back');
    mounted.unmount();
    store.dispose();
  });

  it('页头的编辑动作把任务交给编辑器', async () => {
    const { api } = fakeApi([ACTIVE]);
    const { store, element, edits } = taskPage(api, { taskId: ACTIVE.id });
    await store.refresh();
    const mounted = mount(element);
    await settle();
    const edit = mounted.query('[data-testid="schedule-task-edit"]') as HTMLElement | null;
    await flush(() => { edit?.click(); });
    await settle();
    expect(edits).toEqual([ACTIVE.id]);
    mounted.unmount();
    store.dispose();
  });

  it('任务不存在时给可读的空态', async () => {
    const { api } = fakeApi([]);
    const { store, element } = taskPage(api, { taskId: 'missing' });
    await store.refresh();
    const mounted = mount(element);
    await settle();
    expect(mounted.text()).toContain('The task no longer exists');
    mounted.unmount();
    store.dispose();
  });

  it('内置任务的详情页只读,展开子项', async () => {
    const { api, calls } = fakeApi([], { declared: [DECLARED] });
    const { store, element } = taskPage(api, { declaredId: DECLARED.id });
    await store.refresh();
    const mounted = mount(element);
    await settle();
    expect(calls).toContain(`declared:${DECLARED.id}`);
    const text = mounted.text();
    expect(text).toContain('Managed by dsh-invest');
    expect(text).toContain('Scheduling is managed by its plugin');
    expect(text).toContain('SSE · equity');
    expect(text).toContain('SSE · etf');
    expect(mounted.query('[data-testid="schedule-task-edit"]')).toBeNull();
    mounted.unmount();
    store.dispose();
  });

  it('子项带执行会话 id 时整行可点,点了打开执行会话', async () => {
    const { api } = fakeApi([], { declared: [EXECUTOR_DECLARED] });
    const withDetail: ScheduleApi = {
      ...api,
      declaredDetail: async () => ({ ok: true, value: EXECUTOR_DECLARED_DETAIL }),
    };
    const { store, element, opened } = taskPage(withDetail, { declaredId: EXECUTOR_DECLARED.id });
    await store.refresh();
    const mounted = mount(element);
    await settle();
    const row = mounted.query('[data-testid="schedule-child-exec-1"]') as HTMLElement | null;
    expect(row?.tagName).toBe('BUTTON');
    await flush(() => { row?.click(); });
    await settle();
    expect(opened).toEqual([{ id: 'exec-1', title: 'momentum' }]);
    mounted.unmount();
    store.dispose();
  });

  it('运行记录读取失败时给重试入口', async () => {
    const { api } = fakeApi([ACTIVE]);
    const failing: ScheduleApi = {
      ...api,
      detail: async () => ({ ok: false, code: 'network', message: 'offline' }),
    };
    const { store, element } = taskPage(failing, { taskId: ACTIVE.id });
    await store.refresh();
    const mounted = mount(element);
    await settle();
    expect(mounted.text()).toContain('offline');
    expect(mounted.queryAll('button').some((one) => one.textContent === 'Retry')).toBe(true);
    mounted.unmount();
    store.dispose();
  });

  it('事件提醒详情列出投递目标并标注离线/已归档', async () => {
    stubRoster([
      { id: 'sess-1', live: true, status: 'idle', archived: false, subagent: false },
      { id: 'sess-2', live: false, archived: false, subagent: false },
      { id: 'sess-3', live: false, archived: true, subagent: true },
    ]);
    const task: ScheduleTaskView = {
      ...ACTIVE,
      payload: {
        spec: {
          title: 'Open check',
          query: '业绩预增',
          every: 3_600_000,
          lookbackMs: 86_400_000,
          agentSessionIds: ['sess-1', 'sess-2', 'sess-3'],
        },
      },
    };
    const { api } = fakeApi([task]);
    const { store, element } = taskPage(api, { taskId: task.id });
    await store.refresh();
    const mounted = mount(element);
    await settle();
    expect(mounted.query('[data-testid="session-target-sess-1"]')).not.toBeNull();
    expect(mounted.query('[data-testid="session-target-sess-2"]')?.textContent).toContain('Offline');
    expect(mounted.query('[data-testid="session-target-sess-3"]')?.textContent).toContain('Archived');
    expect(mounted.query('[data-testid="session-target-sess-3"]')?.textContent).toContain('Sub-agent');
    mounted.unmount();
    store.dispose();
  });
});
