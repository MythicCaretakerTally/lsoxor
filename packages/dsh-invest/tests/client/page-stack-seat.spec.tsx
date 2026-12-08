// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 页面栈的席位由**真实挂载**驱动。
 *
 * 两个席位（右栏 tab 与左栏 main 全局面板）共享同一个栈，但只有活动席位渲染
 * 整页：两个同时渲染会让同一页画两遍、Esc 一次退两格。左栏面板此前拿得到
 * `pages` 却看不见压进去的页面（「点了没反应」），这组用真实挂载钉住。
 *
 * @module tests/client/page-stack-seat
 */
import { createElement } from 'react';
import { afterEach, describe, expect, test } from 'vitest';
import { InvestTab } from '../../src/client/components/invest-tab.tsx';
import { createInvestNav } from '../../src/client/invest/nav.ts';
import { createPages } from '../../src/client/invest/pages.ts';
import { createLocaleSource } from '../../src/client/locale-source.ts';
import { getShell, mountShell, type Shell } from '../../src/client/shell.ts';
import { TestCtx } from './helpers/harness.ts';
import { flush, mount } from './helpers/kit.ts';

/** 最小 socket 替身：壳要一条连接，但这组用例不断言通道行为。 */
class NoopSocket {
  addEventListener(): void { /* no-op */ }
  send(): void { /* no-op */ }
  close(): void { /* no-op */ }
}

/** 把导航注册表的页面登记进壳的路由表。 */
function attachNav(shell: Shell, nav: ReturnType<typeof createInvestNav>): () => void {
  return nav.attachHost({
    setPage: (id, component) => { shell.setPage(id, component); },
    activate: (id) => { shell.setPath(id); },
  });
}

/** 一套挂进真壳的最小工作台：底页 + 页面栈。 */
function workbench(): { pages: ReturnType<typeof createPages>; detach: () => void; shell: Shell } {
  const ctx = new TestCtx();
  const nav = createInvestNav();
  const shell = mountShell(ctx, { WebSocketImpl: NoopSocket as never, nav });
  const detach = attachNav(shell, nav);
  nav.register({
    id: 'home',
    title: 'Home',
    component: () => createElement('div', { 'data-base': '' }, 'home'),
  });
  shell.setPath('home');
  const pages = createPages();
  pages.register({
    kind: 'detail',
    title: () => 'Detail',
    component: () => createElement('div', { 'data-detail': '' }, 'detail'),
  });
  return { pages, detach, shell };
}

afterEach(() => {
  getShell()?.dispose();
});

describe('页面栈席位', () => {
  test('左栏全局面板压栈后，整页画在面板里', async () => {
    const { pages, detach } = workbench();
    const panel = mount(createElement(InvestTab, {
      localeSource: createLocaleSource(),
      pages,
      surface: 'panel',
    }));
    try {
      expect(pages.seat()).toBe('main');
      await flush(() => { pages.open({ kind: 'detail', params: {} }); });
      expect(panel.query('[data-detail]')).toBeTruthy();
      expect(panel.query('[data-dsh-invest-page-stack]')).toBeTruthy();
    } finally {
      panel.unmount();
      detach();
    }
  });

  test('两个席位同时挂着：整页只画一份，活动席位卸载后换另一边', async () => {
    const { pages, detach } = workbench();
    const tab = mount(createElement(InvestTab, {
      localeSource: createLocaleSource(),
      pages,
    }));
    const panel = mount(createElement(InvestTab, {
      localeSource: createLocaleSource(),
      pages,
      surface: 'panel',
    }));
    try {
      // 面板后挂上，它就是活动席位。
      expect(pages.seat()).toBe('main');
      await flush(() => { pages.open({ kind: 'detail', params: {} }); });
      expect(document.querySelectorAll('[data-dsh-invest-page-stack]')).toHaveLength(1);
      expect(panel.query('[data-detail]')).toBeTruthy();
      expect(tab.query('[data-detail]')).toBeNull();

      panel.unmount();
      await flush(() => {});
      expect(pages.seat()).toBe('tab');
      expect(tab.query('[data-detail]')).toBeTruthy();
    } finally {
      tab.unmount();
      detach();
    }
  });

  test('两个席位同时挂着：点哪边就把栈空时的活动席位带过去', async () => {
    const { pages, detach } = workbench();
    const tab = mount(createElement(InvestTab, {
      localeSource: createLocaleSource(),
      pages,
    }));
    const panel = mount(createElement(InvestTab, {
      localeSource: createLocaleSource(),
      pages,
      surface: 'panel',
    }));
    try {
      expect(pages.seat()).toBe('main');
      const base = tab.query('[data-base]');
      expect(base).toBeTruthy();
      await flush(() => {
        base!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      });
      expect(pages.seat()).toBe('tab');
      await flush(() => { pages.open({ kind: 'detail', params: {} }); });
      expect(tab.query('[data-detail]')).toBeTruthy();
      expect(panel.query('[data-detail]')).toBeNull();
    } finally {
      tab.unmount();
      panel.unmount();
      detach();
    }
  });
});
