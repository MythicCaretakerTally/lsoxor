// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import type { ScheduleApi } from '../../src/client/api.ts';
import { SchedulePage } from '../../src/client/components/schedule-page.tsx';
import { createLocaleSource, DICT_EN, DICT_ZH } from '../../src/client/i18n.ts';
import { ScheduleStore } from '../../src/client/store.ts';
import type { ScheduleTaskView } from '../../src/shared/schedule.ts';
import { ACTIVE, DECLARED, PAUSED_TIMING, TIMING, fakeApi, fakeSessionCatalog, setInput } from './fixtures.ts';
import { flush, mount, settle } from './kit.ts';

function page(api: ScheduleApi, scope: 'schedule' | 'event-alert' = 'schedule') {
  const store = new ScheduleStore(api);
  const localeSource = createLocaleSource();
  const opened: string[] = [];
  const news: string[] = [];
  return {
    store,
    opened,
    news,
    element: createElement(SchedulePage, {
      params: {},
      scope,
      back: () => undefined,
      t: (key: string) => key,
      store,
      localeSource,
      sessionCatalog: fakeSessionCatalog({ 'sess-1': { displayTitle: 'Session one' } }),
      onOpenTask: (task) => { opened.push(`task:${task.id}`); },
      onOpenDeclared: (one) => { opened.push(`declared:${one.id}`); },
      onNewTask: (handler) => { news.push(handler ?? ''); },
    }),
  };
}

describe('自动化任务列表页', () => {
  it('全局任务也在列表里', async () => {
    const { api } = fakeApi([{ ...TIMING, id: 'task-global', workspace: undefined }]);
    const { store, element } = page(api);
    await store.refresh();
    const mounted = mount(element);
    await settle();
    expect(mounted.query('[data-testid="schedule-row-task-global"]')).not.toBeNull();
    mounted.unmount();
    store.dispose();
  });

  it('绑定会话的任务在行内显示标记', async () => {
    const { api } = fakeApi([{ ...TIMING, sessionId: 'sess-1' }]);
    const { store, element } = page(api);
    await store.refresh();
    const mounted = mount(element);
    await settle();
    expect(mounted.text()).toContain('Session sess-1');
    mounted.unmount();
    store.dispose();
  });

  it('任务存储未就绪时说明原因，不显示首次使用空态', async () => {
    const { api } = fakeApi([]);
    const storageDown: ScheduleApi = {
      ...api,
      list: async () => ({ ok: true as const, value: { tasks: [], handlers: [], sources: [], declared: [DECLARED], storage: false } }),
    };
    const { store, element } = page(storageDown);
    await store.refresh();
    const mounted = mount(element);
    await settle();
    const text = mounted.text();
    expect(text).toContain('Task storage is not ready');
    expect(mounted.query('[data-testid="schedule-empty"]')).toBeNull();
    mounted.unmount();
    store.dispose();
  });


  it('中英字典键位一致且都非空', () => {
    expect(Object.keys(DICT_EN).sort()).toEqual(Object.keys(DICT_ZH).sort());
    for (const value of Object.values(DICT_EN)) expect(value.trim()).not.toBe('');
  });

  it('页头复用核心 PageHeader:图标返回键 + 标题 + 新建动作', async () => {
    const { api } = fakeApi([]);
    const { store, element } = page(api);
    await store.refresh();
    const mounted = mount(element);
    const header = mounted.query('.dsh-invest-page-header');
    expect(header).not.toBeNull();
    const back = header?.querySelector('.dsh-invest-page-back');
    expect(back?.getAttribute('aria-label')).toBe('pageStack.back');
    expect(header?.querySelector('.dsh-invest-page-title')?.textContent).toBe('Scheduled tasks');
    expect(header?.querySelector('.dsh-invest-page-actions button')?.textContent).toBe('New');
    mounted.unmount();
    store.dispose();
  });

  it('列表显示状态与下次触发', async () => {
    const { api } = fakeApi([TIMING, PAUSED_TIMING]);
    const { store, element } = page(api);
    await store.refresh();
    const mounted = mount(element);
    const text = mounted.text();
    expect(text).toContain('Daily sync');
    expect(text).toContain('Active');
    expect(text).toContain('09:20');
    mounted.unmount();
    store.dispose();
  });

  it('切换到全部后显示暂停任务', async () => {
    const { api } = fakeApi([TIMING, PAUSED_TIMING]);
    const { store, element } = page(api);
    await store.refresh();
    const mounted = mount(element);
    const all = mounted.queryAll('.dsh-invest-schedule-filter').find((one) => one.textContent?.startsWith('All'));
    await flush(() => { all?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect(mounted.text()).toContain('Weekly sync');
    mounted.unmount();
    store.dispose();
  });

  it('内置任务单独成节,点一行交给详情页', async () => {
    const { api } = fakeApi([], { declared: [DECLARED] });
    const { store, element, opened } = page(api);
    await store.refresh();
    const mounted = mount(element);
    expect(mounted.text()).toContain('Built in');
    expect(mounted.text()).toContain('Catalog refresh');
    expect(mounted.text()).toContain('2 items');
    const row = mounted.query('[data-testid="schedule-row-core:catalog:refresh"]') as HTMLElement | null;
    await flush(() => { row?.click(); });
    await settle();
    expect(opened).toContain('declared:core:catalog:refresh');
    mounted.unmount();
    store.dispose();
  });

  it('点任务行打开详情页', async () => {
    const { api } = fakeApi([TIMING]);
    const { store, element, opened } = page(api);
    await store.refresh();
    const mounted = mount(element);
    const row = mounted.query('[data-testid="schedule-row-task-timing"]') as HTMLElement | null;
    await flush(() => { row?.click(); });
    await settle();
    expect(opened).toEqual(['task:task-timing']);
    mounted.unmount();
    store.dispose();
  });

  it('空态只说明怎么开始，新建按钮交给页面栈', async () => {
    const { api } = fakeApi([]);
    const { store, element, news } = page(api);
    await store.refresh();
    const mounted = mount(element);
    expect(mounted.text()).toContain('Built-in tasks are declared by plugins');
    const create = mounted.query('[data-testid="schedule-new"]') as HTMLElement | null;
    await flush(() => { create?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect(news).toEqual(['test.timing']);
    mounted.unmount();
    store.dispose();
  });

  it('列表按下次触发排,只有最近的一行用强调色标记', async () => {
    const later: ScheduleTaskView = { ...TIMING, id: 'task-3', title: 'Later sync', nextAt: new Date(2026, 11, 5, 10, 0).toISOString() };
    const { api } = fakeApi([later, PAUSED_TIMING, TIMING]);
    const { store, element } = page(api);
    await store.refresh();
    const mounted = mount(element);
    const all = mounted.queryAll('.dsh-invest-schedule-filter').find((one) => one.textContent?.startsWith('All'));
    await flush(() => { all?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    const rows = mounted.queryAll('.dsh-invest-schedule-row');
    expect(rows.map((row) => row.getAttribute('data-testid'))).toEqual([
      'schedule-row-task-timing',
      'schedule-row-task-3',
      'schedule-row-task-timing-paused',
    ]);
    expect(rows[0]?.getAttribute('data-state')).toBe('next');
    expect(rows[1]?.getAttribute('data-state')).toBe('active');
    expect(rows[2]?.getAttribute('data-state')).toBe('paused');
    mounted.unmount();
    store.dispose();
  });

  it('事件提醒页只列 event-alert，新建交给事件处理器', async () => {
    const { api } = fakeApi([TIMING, ACTIVE]);
    const { store, element, opened, news } = page(api, 'event-alert');
    await store.refresh();
    const mounted = mount(element);
    expect(mounted.query('[data-testid="event-alert-page"]')).not.toBeNull();
    expect(mounted.query('[data-testid="schedule-row-task-timing"]')).toBeNull();
    const row = mounted.query('[data-testid="schedule-row-task-1"]') as HTMLElement | null;
    await flush(() => { row?.click(); });
    await settle();
    expect(opened).toEqual(['task:task-1']);
    const create = mounted.query('[data-testid="event-alert-new"]') as HTMLElement | null;
    await flush(() => { create?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect(news).toEqual(['event-alert']);
    mounted.unmount();
    store.dispose();
  });

  it('事件提醒页没有内置任务节', async () => {
    const { api } = fakeApi([ACTIVE], { declared: [DECLARED] });
    const { store, element } = page(api, 'event-alert');
    await store.refresh();
    const mounted = mount(element);
    expect(mounted.text()).not.toContain('Built in');
    mounted.unmount();
    store.dispose();
  });

  it('自动化任务页不列事件提醒任务', async () => {
    const { api } = fakeApi([ACTIVE, TIMING]);
    const { store, element } = page(api);
    await store.refresh();
    const mounted = mount(element);
    expect(mounted.query('[data-testid="schedule-row-task-1"]')).toBeNull();
    expect(mounted.query('[data-testid="schedule-row-task-timing"]')).not.toBeNull();
    mounted.unmount();
    store.dispose();
  });

  it('事件提醒页按标题或查询搜索', async () => {
    const { api } = fakeApi([ACTIVE]);
    const { store, element } = page(api, 'event-alert');
    await store.refresh();
    const mounted = mount(element);
    const search = mounted.query('[data-testid="event-alert-page"] input[type="search"]');
    await flush(() => { setInput(search, '业绩预增'); });
    await settle();
    expect(mounted.query('[data-testid="schedule-row-task-1"]')).not.toBeNull();
    await flush(() => { setInput(search, '不存在的查询'); });
    await settle();
    expect(mounted.query('[data-testid="schedule-row-task-1"]')).toBeNull();
    mounted.unmount();
    store.dispose();
  });
});
