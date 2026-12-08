// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 「我的」列表页:整行可点、两种去处、失败提示、状态跟随与空态。
 */

import { describe, expect, it, vi } from 'vitest';
import { act, createElement, type ReactElement } from 'react';
import { MePage } from '../../src/client/components/me-page.tsx';
import { createValueStore } from '../../src/client/store.ts';
import { createLocaleSource, type LocaleSource } from '../../src/client/i18n.ts';
import { meEntry } from '../../src/entries.ts';
import type { InvestNavRegistry, InvestPagesApi } from 'dsh-invest/client/service';
import type { PluginNavigationFace } from '../../src/client/types.ts';
import { flush, mount } from './helpers/kit.ts';

/** 一个只读账本。 */
function makeSlots(rows: unknown[]) {
  return {
    inject: (_name: string, fn: () => (() => void) | void) => {
      const off = fn();
      return () => { if (typeof off === 'function') off(); };
    },
    register: () => () => undefined,
    entries: () => rows,
    subscribe: () => () => undefined,
  };
}

/** 页面替身:记录 open,按 kind 报注册。 */
function makePages(kinds: readonly string[]) {
  const open = vi.fn();
  const pages = {
    register: vi.fn(() => () => undefined),
    open,
    back: vi.fn(() => true),
    subscribe: () => () => undefined,
    registration: (kind: string) => (kinds.includes(kind) ? { kind, component: () => null } : undefined),
    top: () => undefined,
    stack: () => [],
    seat: () => 'tab' as const,
    retainSeat: () => () => undefined,
    setSeat: () => undefined,
    hasSeat: () => true,
    closeAll: () => undefined,
  };
  return { pages, open };
}

/** 导航替身。 */
function makeNav(ids: readonly string[]) {
  const show = vi.fn((id: string) => ids.includes(id));
  const nav = {
    register: vi.fn(() => () => undefined),
    get: () => undefined,
    list: () => [],
    subscribe: () => () => undefined,
    has: (id: string) => ids.includes(id),
    show,
    attachHost: () => () => undefined,
  };
  return { nav, show };
}

/** 造一条可渲染的账本行。 */
function row(id: string, component: unknown, order = 0) {
  return { options: { id, order, priority: 0 }, component };
}

/** 渲染页面。 */
function render(props: {
  rows: unknown[];
  pages?: ReturnType<typeof makePages>['pages'];
  nav?: ReturnType<typeof makeNav>['nav'];
  plugin?: PluginNavigationFace;
  workspace?: string;
  report?: (event: string, fields: Record<string, string | number | boolean>) => void;
  localeSource?: LocaleSource;
}): ReactElement {
  const navStore = createValueStore<InvestNavRegistry | undefined>(props.nav as InvestNavRegistry | undefined);
  const pagesStore = createValueStore<InvestPagesApi | undefined>(props.pages as InvestPagesApi | undefined);
  const pluginStore = createValueStore<PluginNavigationFace | undefined>(props.plugin);
  return createElement(MePage, {
    slots: makeSlots(props.rows),
    localeSource: props.localeSource ?? createLocaleSource(),
    navStore,
    pagesStore,
    pluginStore,
    ...(props.workspace === undefined ? {} : { workspace: props.workspace }),
    ...(props.report === undefined ? {} : { report: props.report }),
  });
}

describe('「我的」列表页', () => {
  it('整行是一个按钮:标题与状态都在里面,aria 两段都念', () => {
    const component = meEntry({
      title: '报告',
      status: () => ({ text: '3 个任务在跑', tone: 'accent' }),
      target: { kind: 'page', pageKind: 'me:automation' },
    });
    const view = mount(render({ rows: [row('automation', component)] }));
    const button = view.query('.dsh-invest-me-row');
    expect(button).not.toBeNull();
    expect(button?.textContent).toContain('报告');
    expect(button?.textContent).toContain('3 个任务在跑');
    expect(button?.getAttribute('aria-label')).toContain('3 个任务在跑');
    expect(view.query('.dsh-invest-me-row-status')?.getAttribute('data-tone')).toBe('accent');
    view.unmount();
  });

  it('插件功能一组在上、自带系统一组在下,中间留空', () => {
    const tokenPlan = meEntry({
      title: 'Token Plan',
      target: { kind: 'page', pageKind: 'me:token-plan' },
    });
    const settings = meEntry({
      title: '设置',
      section: 'builtin',
      target: { kind: 'plugin', packageName: 'dsh-invest-workbench' },
    });
    const view = mount(render({
      rows: [row('settings', settings, 0), row('token-plan', tokenPlan, 15)],
    }));
    const lists = view.queryAll('.dsh-invest-me-list');
    expect(lists).toHaveLength(2);
    expect(lists[0]?.getAttribute('data-section')).toBe('plugin');
    expect(lists[1]?.getAttribute('data-section')).toBe('builtin');
    expect(lists[0]?.textContent).toContain('Token Plan');
    expect(lists[1]?.textContent).toContain('设置');
    expect(view.query('.dsh-invest-me-groups')).not.toBeNull();
    view.unmount();
  });

  it('只有一组时不渲染空列表', () => {
    const component = meEntry({
      title: '价格预警',
      target: { kind: 'page', pageKind: 'invest:price-alerts' },
    });
    const view = mount(render({ rows: [row('price-alerts', component, 26)] }));
    expect(view.queryAll('.dsh-invest-me-list')).toHaveLength(1);
    view.unmount();
  });

  it('不渲染说明性文案,只留标题、行与状态', () => {
    const component = meEntry({
      title: '报告',
      status: () => ({ text: '3 条' }),
      target: { kind: 'page', pageKind: 'plugin:reports' },
    });
    const view = mount(render({ rows: [row('reports', component)] }));
    expect(view.query('.dsh-invest-me-lede')).toBeNull();
    expect(view.text()).not.toContain('图表');
    expect(view.text()).toContain('报告');
    expect(view.text()).toContain('3 条');
    view.unmount();
  });

  it('alert 状态在状态文字前渲染小红点', () => {
    const component = meEntry({
      title: '更新与关于',
      status: () => ({ text: '有新版本 v0.2.1', tone: 'alert' }),
      target: { kind: 'page', pageKind: 'me:about' },
    });
    const view = mount(render({ rows: [row('about', component)] }));
    expect(view.query('.dsh-invest-me-row-alert')).not.toBeNull();
    expect(view.query('.dsh-invest-me-row-status')?.textContent).toContain('有新版本');
    view.unmount();
  });

  it('二级页去处:先看 kind 是否注册,再带标题压栈', () => {
    const opened = makePages(['me:about']);
    const component = meEntry({
      title: '更新与关于',
      target: {
        kind: 'page',
        pageKind: 'me:about',
        params: (context) => ({ workspace: context.workspace ?? '' }),
      },
    });
    const view = mount(render({ rows: [row('about', component)], pages: opened.pages, workspace: '/w' }));
    act(() => { (view.query('.dsh-invest-me-row') as HTMLElement).click(); });
    expect(opened.open).toHaveBeenCalledWith({
      kind: 'me:about',
      params: { workspace: '/w' },
      title: '更新与关于',
    });
    view.unmount();
  });

  it('插件详情去处:调用 pluginNavigation.openBundle', () => {
    const openBundle = vi.fn();
    const component = meEntry({ title: '设置', target: { kind: 'plugin', packageName: 'dsh-invest-workbench' } });
    const view = mount(render({ rows: [row('settings', component)], plugin: { openBundle } }));
    act(() => { (view.query('.dsh-invest-me-row') as HTMLElement).click(); });
    expect(openBundle).toHaveBeenCalledWith('dsh-invest-workbench');
    view.unmount();
  });

  it('插件详情服务缺席时给提示,不假装打开', () => {
    const component = meEntry({ title: '设置', target: { kind: 'plugin', packageName: 'dsh-invest-workbench' } });
    const view = mount(render({ rows: [row('settings', component)] }));
    act(() => { (view.query('.dsh-invest-me-row') as HTMLElement).click(); });
    expect(view.query('.dsh-invest-me-notice')).not.toBeNull();
    view.unmount();
  });

  it('宿主已有页面:直接切一级页面', () => {
    const nav = makeNav(['assets']);
    const component = meEntry({ title: '设置', target: { kind: 'nav', navId: 'assets' } });
    const view = mount(render({ rows: [row('wallet', component)], nav: nav.nav }));
    act(() => { (view.query('.dsh-invest-me-row') as HTMLElement).click(); });
    expect(nav.show).toHaveBeenCalledWith('assets');
    view.unmount();
  });

  it('去处还没注册:不压栈,落一行可读提示,并上报一次失败', async () => {
    const opened = makePages([]);
    const report = vi.fn();
    const component = meEntry({ title: '报告', target: { kind: 'page', pageKind: 'plugin:reports' } });
    const view = mount(render({ rows: [row('review', component)], pages: opened.pages, report }));
    await flush(() => { (view.query('.dsh-invest-me-row') as HTMLElement).click(); });
    expect(opened.open).not.toHaveBeenCalled();
    expect(view.query('.dsh-invest-me-notice')?.textContent).toContain('报告');
    expect(report).toHaveBeenCalledWith('ui.me.open', { target: 'page', ok: false });
    view.unmount();
  });

  it('导航页不在时也不谎称打开了', () => {
    const nav = makeNav([]);
    const component = meEntry({ title: '设置', target: { kind: 'nav', navId: 'assets' } });
    const view = mount(render({ rows: [row('wallet', component)], nav: nav.nav }));
    act(() => { (view.query('.dsh-invest-me-row') as HTMLElement).click(); });
    expect(nav.show).toHaveBeenCalledWith('assets');
    expect(view.query('.dsh-invest-me-notice')).not.toBeNull();
    view.unmount();
  });

  it('状态源通知后重读,行内文字跟着变', async () => {
    let text = '3 个任务在跑';
    const listeners = new Set<() => void>();
    const status = {
      read: () => ({ text }),
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
    };
    const component = meEntry({
      title: '报告',
      status,
      target: { kind: 'page', pageKind: 'me:automation' },
    });
    const view = mount(render({ rows: [row('automation', component)] }));
    expect(view.text()).toContain('3 个任务在跑');
    text = '4 个任务在跑';
    await flush(() => { for (const listener of [...listeners]) listener(); });
    expect(view.text()).toContain('4 个任务在跑');
    view.unmount();
  });

  it('语言面变化后标题与状态重新求值(不是冻在登记时)', async () => {
    let lang: 'en' | 'zh' = 'en';
    const component = meEntry({
      title: () => (lang === 'en' ? 'Reports' : '报告'),
      status: () => ({ text: lang === 'en' ? 'idle' : '空闲' }),
      target: { kind: 'page', pageKind: 'me:automation' },
    });
    const source = createLocaleSource();
    const view = mount(render({ rows: [row('automation', component)], localeSource: source }));
    expect(view.text()).toContain('Reports');
    lang = 'zh';
    await flush(() => {
      source.set({
        register: () => () => undefined,
        bind: () => (key: string) => key,
        getSnapshot: () => ({ active: 'zh' }),
        subscribe: () => () => undefined,
      });
    });
    expect(view.text()).toContain('报告');
    expect(view.text()).toContain('空闲');
    view.unmount();
  });

  it('语言服务自身切换(同一语言面对象)也会让标题与状态重新求值', async () => {
    let lang: 'en' | 'zh' = 'en';
    const listeners = new Set<() => void>();
    const face = {
      register: () => () => undefined,
      bind: () => (key: string) => key,
      getSnapshot: () => ({ active: lang }),
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
    };
    const component = meEntry({
      title: () => (lang === 'en' ? 'Reports' : '报告'),
      status: () => ({ text: lang === 'en' ? 'idle' : '空闲' }),
      target: { kind: 'page', pageKind: 'plugin:reports' },
    });
    const source = createLocaleSource();
    source.set(face);
    const view = mount(render({ rows: [row('review', component)], localeSource: source }));
    expect(view.text()).toContain('Reports');
    lang = 'zh';
    await flush(() => { for (const listener of [...listeners]) listener(); });
    expect(view.text()).toContain('报告');
    expect(view.text()).toContain('空闲');
    view.unmount();
  });

  it('空账本给出空态,不画列表', () => {
    const view = mount(render({ rows: [] }));
    expect(view.text()).toContain('Nothing here');
    expect(view.query('.dsh-invest-me-row')).toBeNull();
    view.unmount();
  });
});
