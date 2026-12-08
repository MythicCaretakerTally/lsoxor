// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import type { ScheduleApi } from '../../src/client/api.ts';
import { ScheduleEditorPage, type ScheduleEditorPageParams } from '../../src/client/components/editor-page.tsx';
import { createLocaleSource } from '../../src/client/i18n.ts';
import { ScheduleStore } from '../../src/client/store.ts';
import { ACTIVE, fakeApi, fakeSessionCatalog, setInput } from './fixtures.ts';
import { flush, mount, settle, stubRoster } from './kit.ts';

function editorPage(
  api: ScheduleApi,
  params: ScheduleEditorPageParams = {},
  options: {
    readonly sessionId?: string;
    readonly catalog?: ReturnType<typeof fakeSessionCatalog>;
  } = {},
) {
  const store = new ScheduleStore(api);
  const localeSource = createLocaleSource();
  const backs: string[] = [];
  return {
    store,
    backs,
    element: createElement(ScheduleEditorPage, {
      params,
      workspace: '/tmp/ws',
      ...(options.sessionId === undefined ? {} : { sessionId: options.sessionId }),
      back: () => { backs.push('back'); },
      t: (key: string) => key,
      store,
      api,
      localeSource,
      sessionCatalog: options.catalog
        ?? fakeSessionCatalog({ 'sess-1': { displayTitle: 'Session one' } }),
    }),
  };
}

function saveButton(mounted: ReturnType<typeof mount>): HTMLElement | undefined {
  return mounted.queryAll('button')
    .find((one) => one.textContent === 'Save' || one.textContent === 'Saving…') as HTMLElement | undefined;
}

describe('任务编辑器', () => {
  it('空表单保存给出表单内错误', async () => {
    const { api } = fakeApi([]);
    const { store, element } = editorPage(api);
    await store.refresh();
    const mounted = mount(element);
    await flush(() => { saveButton(mounted)?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect(mounted.query('.dsh-invest-schedule-form-error')?.textContent)
      .toBe('Title and query are required.');
    mounted.unmount();
    store.dispose();
  });

  it('新建:留空工作区提交全局，可用当前工作区回填', async () => {
    const { api, created } = fakeApi([]);
    const { store, element } = editorPage(api);
    await store.refresh();
    const mounted = mount(element);
    await flush(() => { setInput(mounted.query('[data-field="title"]'), 'Global check'); });
    const useCurrent = mounted.queryAll('button').find((one) => one.textContent === 'Use current workspace');
    await flush(() => { useCurrent?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect((mounted.query('[data-field="workspace"]') as HTMLInputElement | null)?.value).toBe('/tmp/ws');
    await flush(() => { setInput(mounted.query('[data-field="workspace"]'), ''); });
    await flush(() => { saveButton(mounted)?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect(created[0]?.workspace).toBeUndefined();
    mounted.unmount();
    store.dispose();
  });

  it('编辑:可以清空工作区改回全局', async () => {
    const { api, updated } = fakeApi([ACTIVE]);
    const { store, element } = editorPage(api, { taskId: ACTIVE.id });
    await store.refresh();
    const mounted = mount(element);
    await settle();
    expect((mounted.query('[data-field="workspace"]') as HTMLInputElement | null)?.disabled).toBe(false);
    await flush(() => { setInput(mounted.query('[data-field="workspace"]'), ''); });
    await flush(() => { saveButton(mounted)?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect(updated[0]?.workspace).toBeNull();
    mounted.unmount();
    store.dispose();
  });

  it('切到 RRULE 换成文本域;每周收星期', async () => {
    const { api } = fakeApi([]);
    const { store, element } = editorPage(api);
    await store.refresh();
    const mounted = mount(element);
    await flush(() => { mounted.query('[data-handler="test.timing"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    const rrule = mounted.queryAll('.dsh-invest-schedule-chip').find((one) => one.textContent === 'RRULE');
    await flush(() => { rrule?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect(mounted.query('[data-field="rrule"]')).not.toBeNull();
    expect(mounted.query('[data-field="expression"]')).toBeNull();

    const weekly = mounted.query('[data-kind="weekly"]');
    await flush(() => { weekly?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect(mounted.queryAll('[data-weekday]')).toHaveLength(7);
    mounted.unmount();
    store.dispose();
  });

  it('新建:每天收钟点,保存后提交 daily 规则并回栈', async () => {
    const { api, created } = fakeApi([]);
    const { store, element, backs } = editorPage(api);
    await store.refresh();
    const mounted = mount(element);
    await flush(() => { setInput(mounted.query('[data-field="title"]'), 'Daily check'); });
    await flush(() => { setInput(mounted.query('[data-field="workspace"]'), '/tmp/ws'); });
    await flush(() => { mounted.query('[data-handler="test.timing"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    const daily = mounted.query('[data-kind="daily"]');
    await flush(() => { daily?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    await flush(() => { setInput(mounted.query('[data-field="time"]'), '09:20'); });
    await flush(() => { saveButton(mounted)?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect(created[0]?.timing).toMatchObject({ kind: 'daily', time: '09:20' });
    expect(created[0]?.title).toBe('Daily check');
    expect(backs).toContain('back');
    mounted.unmount();
    store.dispose();
  });

  it('新建:每周默认周一至周五,点掉周五后提交四天', async () => {
    const { api, created } = fakeApi([]);
    const { store, element } = editorPage(api);
    await store.refresh();
    const mounted = mount(element);
    await flush(() => { setInput(mounted.query('[data-field="title"]'), 'Weekly check'); });
    await flush(() => { setInput(mounted.query('[data-field="workspace"]'), '/tmp/ws'); });
    await flush(() => { mounted.query('[data-handler="test.timing"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    const weekly = mounted.query('[data-kind="weekly"]');
    await flush(() => { weekly?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    await flush(() => { setInput(mounted.query('[data-field="time"]'), '10:30'); });
    await flush(() => {
      mounted.query('[data-weekday="5"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await flush(() => { saveButton(mounted)?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect(created[0]?.timing).toMatchObject({ kind: 'weekly', time: '10:30', weekdays: [1, 2, 3, 4] });
    mounted.unmount();
    store.dispose();
  });

  it('编辑:用任务现值填表,保存走 update 并回栈', async () => {
    const { api, updated } = fakeApi([ACTIVE]);
    const { store, element, backs } = editorPage(api, { taskId: ACTIVE.id });
    await store.refresh();
    const mounted = mount(element);
    await settle();
    const title = mounted.query('[data-field="title"]') as HTMLInputElement | null;
    expect(title?.value).toBe('Open check');
    await flush(() => { setInput(title, 'Open check v2'); });
    await flush(() => { saveButton(mounted)?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect(updated[0]?.title).toBe('Open check v2');
    expect(backs).toContain('back');
    mounted.unmount();
    store.dispose();
  });

  it('标的行缺少代码时拦下，不提交', async () => {
    const { api, created } = fakeApi([]);
    const { store, element } = editorPage(api);
    await store.refresh();
    const mounted = mount(element);
    await flush(() => { setInput(mounted.query('[data-field="title"]'), 'Filings watch'); });
    await flush(() => { setInput(mounted.query('[data-field="query"]'), '公告'); });
    const add = mounted.queryAll('button').find((one) => one.textContent === 'Add subject');
    await flush(() => { add?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    await flush(() => { saveButton(mounted)?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect(created).toHaveLength(0);
    expect(mounted.query('.dsh-invest-schedule-form-error')?.textContent).toContain('Subject 1');
    mounted.unmount();
    store.dispose();
  });

  it('事件参数不合法时指出字段，不提交', async () => {
    const { api, created } = fakeApi([]);
    const { store, element } = editorPage(api);
    await store.refresh();
    const mounted = mount(element);
    await flush(() => { setInput(mounted.query('[data-field="title"]'), 'Bad'); });
    await flush(() => { setInput(mounted.query('[data-field="query"]'), '测试'); });
    await flush(() => { setInput(mounted.query('[data-field="event-every"]'), '0'); });
    await flush(() => { saveButton(mounted)?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect(created).toHaveLength(0);
    expect(mounted.query('.dsh-invest-schedule-form-error')?.textContent).toContain('spec.every');
    mounted.unmount();
    store.dispose();
  });

  it('编辑事件订阅保留标的上的 assetClass / family', async () => {
    const withMeta = {
      ...ACTIVE,
      payload: {
        spec: {
          title: 'Open check',
          query: '业绩预增',
          every: 3_600_000,
          lookbackMs: 86_400_000,
          subjects: [{ venue: 'longbridge', ticker: 'BTCUSDT', assetClass: 'crypto', family: 'spot' }],
        },
      },
    };
    const { api, updated } = fakeApi([withMeta]);
    const { store, element } = editorPage(api, { taskId: withMeta.id });
    await store.refresh();
    const mounted = mount(element);
    await settle();
    await flush(() => { saveButton(mounted)?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect(updated[0]?.payload).toMatchObject({
      spec: { subjects: [{ venue: 'longbridge', ticker: 'BTCUSDT', assetClass: 'crypto', family: 'spot' }] },
    });
    mounted.unmount();
    store.dispose();
  });

  it('编辑事件订阅保留 cursor / 去重窗口', async () => {
    const withState = {
      ...ACTIVE,
      payload: {
        spec: { title: 'Open check', query: '业绩预增', every: 3_600_000, lookbackMs: 86_400_000, agentSessionIds: [] },
        state: { cursor: '2026-11-29T00:00:00.000Z', recent: ['e2e:fake:hit-1'] },
      },
    };
    const { api, updated } = fakeApi([withState]);
    const { store, element } = editorPage(api, { taskId: withState.id });
    await store.refresh();
    const mounted = mount(element);
    await settle();
    await flush(() => { saveButton(mounted)?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect(updated[0]?.payload).toMatchObject({
      state: { cursor: '2026-11-29T00:00:00.000Z', recent: ['e2e:fake:hit-1'] },
    });
    mounted.unmount();
    store.dispose();
  });

  it('编辑其它处理器时保留它的 payload', async () => {
    const custom = {
      ...ACTIVE,
      handler: 'test.timing',
      payload: { venue: 'SSE', threshold: 42 },
      rule: { kind: 'cron' as const, expression: '20 9 * * 1-5', timeZone: 'Asia/Shanghai' },
      timing: { kind: 'cron' as const, expression: '20 9 * * 1-5', timeZone: 'Asia/Shanghai' },
    };
    const { api, updated } = fakeApi([custom]);
    const { store, element } = editorPage(api, { taskId: custom.id });
    await store.refresh();
    const mounted = mount(element);
    await settle();
    await flush(() => { saveButton(mounted)?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect(updated[0]?.payload).toEqual({ venue: 'SSE', threshold: 42 });
    mounted.unmount();
    store.dispose();
  });

  it('默认处理器是事件提醒，填查询与节奏即可保存 spec', async () => {
    const { api, created } = fakeApi([]);
    const { store, element } = editorPage(api);
    await store.refresh();
    const mounted = mount(element);
    await flush(() => { setInput(mounted.query('[data-field="title"]'), 'Earnings watch'); });
    await flush(() => { setInput(mounted.query('[data-field="query"]'), '业绩预增'); });
    await flush(() => { saveButton(mounted)?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect(created[0]?.handler).toBe('event-alert');
    expect(created[0]?.payload).toMatchObject({
      spec: { title: 'Earnings watch', query: '业绩预增', every: 3_600_000, agentSessionIds: [] },
    });
    expect(created[0]?.timing).toMatchObject({ kind: 'every', everyMs: 3_600_000 });
    mounted.unmount();
    store.dispose();
  });

  it('事件提醒入口只给 event-alert 处理器', async () => {
    const { api } = fakeApi([]);
    const { store, element } = editorPage(api, { scope: 'event-alert', handler: 'event-alert' });
    await store.refresh();
    const mounted = mount(element);
    // 只有一个可选处理器时不再画选择器。
    expect(mounted.queryAll('[data-handler]')).toHaveLength(0);
    expect(mounted.query('[data-field="query"]')).not.toBeNull();
    mounted.unmount();
    store.dispose();
  });

  it('自动化任务入口不提供 event-alert，新建用非事件处理器', async () => {
    const { api } = fakeApi([]);
    const { store, element } = editorPage(api, { scope: 'schedule', handler: 'test.timing' });
    await store.refresh();
    const mounted = mount(element);
    expect(mounted.queryAll('[data-handler]')).toHaveLength(0);
    expect(mounted.query('[data-field="query"]')).toBeNull();
    expect(mounted.queryAll('[data-kind]').length).toBeGreaterThan(0);
    mounted.unmount();
    store.dispose();
  });

  it('投递目标可多选、可清空；新建默认带上当前会话', async () => {
    stubRoster([
      { id: 'sess-1', live: true, status: 'idle', archived: false, subagent: false },
      { id: 'sess-2', live: false, archived: false, subagent: false },
      { id: 'sess-3', live: false, archived: true, subagent: true },
    ]);
    const { api, created } = fakeApi([]);
    const catalog = fakeSessionCatalog({
      'sess-1': { displayTitle: 'Session one' },
      'sess-2': { displayTitle: 'Session two' },
      'sess-3': { displayTitle: 'Session three' },
    });
    const { store, element } = editorPage(api, {}, { sessionId: 'sess-1', catalog });
    await store.refresh();
    const mounted = mount(element);
    await settle();
    expect(mounted.query('[data-testid="session-target-sess-1"]')?.textContent).toContain('Session one');

    await flush(() => { mounted.query('[data-testid="session-targets-add"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect(mounted.query('[data-testid="session-option-sess-2"]')?.textContent).toContain('Offline');
    expect(mounted.query('[data-testid="session-option-sess-3"]')?.textContent).toContain('Archived');
    await flush(() => { mounted.query('[data-testid="session-option-sess-2"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect(mounted.query('[data-testid="session-target-sess-2"]')).not.toBeNull();

    await flush(() => { setInput(mounted.query('[data-field="title"]'), '多目标'); });
    await flush(() => { setInput(mounted.query('[data-field="query"]'), '业绩预增'); });
    await flush(() => { saveButton(mounted)?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect((created[0]?.payload as { spec?: { agentSessionIds?: readonly string[] } }).spec?.agentSessionIds)
      .toEqual(['sess-1', 'sess-2']);
    mounted.unmount();
    store.dispose();
  });

  it('清空投递目标后保存空数组', async () => {
    const { api, created } = fakeApi([]);
    const { store, element } = editorPage(api, {}, { sessionId: 'sess-1' });
    await store.refresh();
    const mounted = mount(element);
    await settle();
    const remove = mounted.query('[data-testid="session-target-sess-1"] .dsh-invest-schedule-target-remove');
    await flush(() => { remove?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect(mounted.query('[data-testid="session-targets-empty"]')).not.toBeNull();
    await flush(() => { setInput(mounted.query('[data-field="title"]'), '只记录'); });
    await flush(() => { setInput(mounted.query('[data-field="query"]'), '业绩预增'); });
    await flush(() => { saveButton(mounted)?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect((created[0]?.payload as { spec?: { agentSessionIds?: readonly string[] } }).spec?.agentSessionIds)
      .toEqual([]);
    mounted.unmount();
    store.dispose();
  });
});
