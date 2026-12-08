/**
 * 页面栈 push 时**底层页面不重渲染**。
 *
 * 这不是实现细节：底页可能是首页卡片网格、自选表或 Vela 图表，push 一下把它
 * 整棵重走一遍，4× CPU 降速下就是一次 >100ms 的长帧。判据用渲染计数，不用日志。
 *
 * @module tests/client/page-stack-base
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

afterEach(() => {
  getShell()?.dispose();
});

describe('页面栈与底层页面', () => {
  test('push 一页不会重渲染底层页面', async () => {
    const ctx = new TestCtx();
    const nav = createInvestNav();
    const shell = mountShell(ctx, { WebSocketImpl: NoopSocket as never, nav });
    const detach = attachNav(shell, nav);
    let renders = 0;
    nav.register({
      id: 'home',
      title: 'Home',
      component: () => {
        renders += 1;
        return createElement('div', { 'data-base': '' }, 'home');
      },
    });
    shell.setPath('home');
    const pages = createPages();
    pages.register({ kind: 'detail', component: () => createElement('div', { 'data-detail': '' }, 'detail') });

    const view = mount(createElement(InvestTab, { localeSource: createLocaleSource(), pages }));
    try {
      expect(view.query('[data-base]')).toBeTruthy();
      const before = renders;
      await flush(() => { pages.open({ kind: 'detail', params: {} }); });
      expect(view.query('[data-detail]')).toBeTruthy();
      // 栈变化只该重画盖在上面的那一层，底页的组件函数不该再跑一次。
      expect(renders).toBe(before);
    } finally {
      view.unmount();
      detach();
    }
  });
});
