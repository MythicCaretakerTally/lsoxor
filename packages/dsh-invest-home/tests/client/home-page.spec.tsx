// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 首页展示面:空态、可注入的 tab、切页、搜索、消息、登录协议与迟到的注册。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement, type ComponentType } from 'react';
import { HomePage } from '../../src/client/components/home-page.tsx';
import { createInvestHomeRegistry, type InvestHomeAccountProtocol } from '../../src/client/account.ts';
import { HOME_TABS_SLOT } from '../../src/client/constants.ts';
import { createLocaleSource, DICT_EN } from '../../src/client/i18n.ts';
import type { InvestHomeTabProps } from '../../src/client/tab.ts';
import type { SlotsLike } from '../../src/client/types.ts';
import { flush, mount, type Mounted } from './helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

/** 一条 tab 记录。 */
interface TabSeed {
  id: string;
  label: string;
  order?: number;
  component?: ComponentType<InvestHomeTabProps>;
}

/** 一个可以后补条目的席位面。 */
function makeSlots(initial: readonly TabSeed[] = []): { slots: SlotsLike; add(seed: TabSeed): Promise<void> } {
  const seeds = [...initial];
  const listeners = new Set<() => void>();
  const toStored = (): unknown[] => seeds.map((seed) => ({
    options: {
      id: seed.id,
      order: seed.order ?? 0,
      label: seed.label,
    },
    component: seed.component ?? Probe,
  }));
  return {
    slots: {
      inject(_name, fn) {
        const off = fn();
        return () => { if (typeof off === 'function') off(); };
      },
      register() { return () => undefined; },
      entries: (name: string) => (name === HOME_TABS_SLOT ? toStored() : []),
      subscribe: (_name: string, listener: () => void) => {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
    },
    async add(seed) {
      seeds.push(seed);
      await flush(() => {
        for (const listener of [...listeners]) listener();
      });
    },
  };
}

/** 一个把 props 写进文本的 tab,便于断言传到面板里的环境。 */
function Probe(props: InvestHomeTabProps) {
  return createElement('div', { 'data-probe': 'true' },
    `active=${String(props.active)};warm=${String(props.warm)};search=${props.search};locale=${props.locale ?? ''}`);
}

/** 账号弹窗(portal 到 document.body,不在页面容器里)。 */
function dialog(): Element | null {
  return document.querySelector('[role="dialog"]');
}

/** 弹窗里的文字。 */
function dialogText(): string {
  return dialog()?.textContent ?? '';
}

/** 点弹窗里的一个元素。 */
async function clickInDialog(selector: string): Promise<void> {
  const node = dialog()?.querySelector(selector);
  expect(node).not.toBeNull();
  await flush(() => { (node as HTMLElement).click(); });
}

/** 挂载首页。 */
function render(options: {
  slots?: SlotsLike;
  registry?: ReturnType<typeof createInvestHomeRegistry>;
  report?: (event: string, fields: Record<string, string | number | boolean>) => void;
  openMessages?: () => boolean;
} = {}): Mounted {
  mounted = mount(createElement(HomePage, {
    slots: options.slots ?? makeSlots().slots,
    registry: options.registry ?? createInvestHomeRegistry(),
    localeSource: createLocaleSource(),
    locale: 'en',
    ...(options.report === undefined ? {} : { report: options.report }),
    ...(options.openMessages === undefined ? {} : { openMessages: options.openMessages }),
  }));
  return mounted;
}

/** 点一个按钮。 */
async function click(view: Mounted, selector: string): Promise<void> {
  const node = view.query(selector);
  expect(node).not.toBeNull();
  await flush(() => { (node as HTMLElement).click(); });
}

/** 键盘事件。 */
async function press(node: Element | null, key: string): Promise<void> {
  expect(node).not.toBeNull();
  await flush(() => {
    node!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  });
}

describe('空态与注入', () => {
  it('没有任何 tab 时说清楚「还没有内容来源」并给出下一步', async () => {
    const view = render();
    await flush();
    expect(view.text()).toContain(DICT_EN['tabs.empty']);
    expect(view.text()).toContain(DICT_EN['tabs.emptyHint']);
    expect(view.query('.dsh-invest-home-stick')).toBeNull();
  });

  it('空态可以请求重新开始引导', async () => {
    const onRestartGuide = vi.fn();
    mounted = mount(createElement(HomePage, {
      slots: makeSlots().slots,
      registry: createInvestHomeRegistry(),
      localeSource: createLocaleSource(),
      locale: 'en',
      onRestartGuide,
    }));
    await flush();
    await click(mounted, '.dsh-invest-home-empty-action');
    expect(onRestartGuide).toHaveBeenCalledTimes(1);
  });

  it('席位里的 tab 按 order 渲染,第一个是当前项', async () => {
    const host = makeSlots([
      { id: 'b', label: 'Beta', order: 20 },
      { id: 'a', label: 'Alpha', order: 10 },
    ]);
    const view = render({ slots: host.slots });
    await flush();
    const tabs = view.queryAll('[role="tab"]');
    expect(tabs.map((node) => node.textContent)).toEqual(['Alpha', 'Beta']);
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('true');
    expect(view.queryAll('[data-probe="true"]')).toHaveLength(2);
  });

  it('提供方提名的初始 tab 优先于注册顺序', async () => {
    const host = makeSlots([
      { id: 'following', label: 'Following' },
      { id: 'discover', label: 'Discover' },
    ]);
    const registry = createInvestHomeRegistry();
    registry.setDefaultTab('discover');
    const view = render({ slots: host.slots, registry });
    await flush();
    expect(view.queryAll('[role="tab"]')[1]?.getAttribute('aria-selected')).toBe('true');
  });

  it('迟到的默认 tab 也会生效(用户还没选过)', async () => {
    const host = makeSlots([
      { id: 'a', label: 'Alpha' },
      { id: 'b', label: 'Beta' },
    ]);
    const registry = createInvestHomeRegistry();
    const view = render({ slots: host.slots, registry });
    await flush();
    expect(view.queryAll('[role="tab"]')[0]?.getAttribute('aria-selected')).toBe('true');
    await flush(() => { registry.setDefaultTab('b'); });
    expect(view.queryAll('[role="tab"]')[1]?.getAttribute('aria-selected')).toBe('true');
  });

  it('首页挂载之后才注册的 tab 会补上来', async () => {
    const host = makeSlots();
    const view = render({ slots: host.slots });
    await flush();
    expect(view.text()).toContain(DICT_EN['tabs.empty']);
    await host.add({ id: 'late', label: 'Late' });
    expect(view.text()).toContain('Late');
    expect(view.queryAll('[role="tab"]')).toHaveLength(1);
  });
});

describe('切页', () => {
  it('点标签切换面板:同一时刻只有一个面板可见', async () => {
    const host = makeSlots([{ id: 'a', label: 'Alpha' }, { id: 'b', label: 'Beta' }]);
    const view = render({ slots: host.slots });
    await flush();
    const panels = () => view.queryAll('[role="tabpanel"]');
    // 非当前页仍在 track 上(滑动预览),但 aria-hidden + inert。
    expect(panels()[0]?.getAttribute('aria-hidden')).toBeNull();
    expect(panels()[1]?.getAttribute('aria-hidden')).toBe('true');
    await click(view, '[role="tab"]:nth-of-type(2)');
    await flush();
    expect(panels()[0]?.getAttribute('aria-hidden')).toBe('true');
    expect(panels()[1]?.getAttribute('aria-hidden')).toBeNull();
    expect(panels()[1]?.textContent).toContain('active=true');
  });

  it('相邻页拿到 warm,当前页没有', async () => {
    const host = makeSlots([
      { id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' },
    ]);
    const view = render({ slots: host.slots });
    await flush();
    const panels = (): Element[] => view.queryAll('[role="tabpanel"]');
    expect(panels()[0]?.textContent).toContain('active=true');
    expect(panels()[1]?.textContent).toContain('warm=true');
    // 当前页不给 warm(它有 active),别把两档混成一个真值。
    expect(panels()[0]?.textContent).toContain('warm=undefined');
  });

  it('访问过的远页还在,但不再收 warm', async () => {
    const host = makeSlots([
      { id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' },
      { id: 'd', label: 'D' }, { id: 'e', label: 'E' }, { id: 'f', label: 'F' },
    ]);
    const view = render({ slots: host.slots });
    await flush();
    await click(view, '[role="tab"]:nth-of-type(6)'); // F
    await click(view, '[role="tab"]:nth-of-type(3)'); // C:A 现在离当前页两格
    const panelA = view.queryAll('[role="tabpanel"]')[0];
    // A 是访问过的,所以还挂着(缓存),但它不再是相邻页。
    expect(panelA?.querySelector('[data-probe="true"]')).not.toBeNull();
    expect(panelA?.textContent).toContain('warm=undefined');
  });

  it('方向键在 tab 之间移动(Home / End 也认)', async () => {
    const host = makeSlots([
      { id: 'a', label: 'Alpha' },
      { id: 'b', label: 'Beta' },
      { id: 'c', label: 'Gamma' },
    ]);
    const view = render({ slots: host.slots });
    await flush();
    const list = view.query('[role="tablist"]');
    await press(list, 'ArrowRight');
    expect(view.queryAll('[role="tab"]')[1]?.getAttribute('aria-selected')).toBe('true');
    await press(list, 'End');
    expect(view.queryAll('[role="tab"]')[2]?.getAttribute('aria-selected')).toBe('true');
    await press(list, 'Home');
    expect(view.queryAll('[role="tab"]')[0]?.getAttribute('aria-selected')).toBe('true');
  });

  it('tab 面板拿到 active / search / locale 与工作区', async () => {
    const host = makeSlots([{ id: 'a', label: 'Alpha' }]);
    mounted = mount(createElement(HomePage, {
      slots: host.slots,
      registry: createInvestHomeRegistry(),
      localeSource: createLocaleSource(),
      locale: 'zh',
      sessionId: 'session-1',
      workspace: '/work/demo',
    }));
    await flush();
    expect(mounted.text()).toContain('active=true');
    expect(mounted.text()).toContain('search=;');
    expect(mounted.text()).toContain('locale=zh');
  });
});

describe('搜索与消息', () => {
  it('搜索不再把词传给 tab:tab 的 search 永远是空串(兼容旧契约)', async () => {
    const host = makeSlots([{ id: 'a', label: 'Alpha' }]);
    const view = render({ slots: host.slots });
    await flush();
    expect(view.text()).toContain('search=;');
  });

  it('消息压一页到宿主页面栈,而不是把 tab 条推走', async () => {
    const openMessages = vi.fn(() => true);
    const view = render({ openMessages });
    await flush();
    const stripTop = () => view.query('.dsh-invest-home-stick')?.getBoundingClientRect().top ?? 0;
    const before = stripTop();
    await click(view, '[aria-label="Messages"]');
    expect(openMessages).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
    expect(view.query('.dsh-invest-home-stick')?.getBoundingClientRect().top ?? 0).toBe(before);
  });

  it('搜索按钮打开通用 symbol search 弹窗,导航行留在原地', async () => {
    const view = render();
    await flush();
    await click(view, '[aria-label="Search"]');
    expect(document.querySelector('[data-testid="batch-dialog"]')).not.toBeNull();
    // 导航行没有被搜索框替换:消息按钮还在。
    expect(view.query('[aria-label="Messages"]')).not.toBeNull();
    expect(view.query('.dsh-invest-home-search-row')).toBeNull();
    // Esc 关闭弹窗。
    await flush(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.querySelector('[data-testid="batch-dialog"]')).toBeNull();
  });
});

describe('登录协议', () => {
  it('没有协议时头像仍可点,弹窗说清楚原因', async () => {
    const view = render();
    await flush();
    const avatar = view.query('.dsh-invest-home-avatar');
    expect(avatar?.getAttribute('aria-label')).toBe(DICT_EN['account.signIn']);
    await click(view, '.dsh-invest-home-avatar');
    // 弹窗 portal 到 body:它不在页面容器里,但标题与正文都读得到。
    expect(dialog()).not.toBeNull();
    expect(view.container.contains(dialog())).toBe(false);
    expect(dialog()?.getAttribute('aria-label')).toBe(DICT_EN['account.menu']);
    expect(dialogText()).toContain(DICT_EN['account.noProvider']);
    expect(dialogText()).toContain(DICT_EN['account.noProviderHint']);
  });

  it('已登录时头像是用户,弹窗给出退出', async () => {
    const signOut = vi.fn();
    const protocol: InvestHomeAccountProtocol = {
      id: 'demo',
      label: () => 'Demo',
      getSnapshot: () => ({ status: 'authenticated', user: { id: 'u1', name: '兮尘', handle: 'xichen' } }),
      subscribe: () => () => undefined,
      signOut,
    };
    const registry = createInvestHomeRegistry();
    registry.registerAccount(protocol);
    const view = render({ registry });
    await flush();
    const avatar = view.query('.dsh-invest-home-avatar');
    expect(avatar?.getAttribute('aria-label')).toBe('Signed in as 兮尘');
    expect(view.text()).toContain('兮');
    await click(view, '.dsh-invest-home-avatar');
    expect(dialog()?.getAttribute('aria-label')).toBe('Demo');
    expect(dialogText()).toContain('@xichen');
    await clickInDialog('.dsh-invest-home-account-action');
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it('未登录时渲染 protocol 给的认证面板,成功后关弹窗', async () => {
    let signedIn: (() => void) | undefined;
    const protocol: InvestHomeAccountProtocol = {
      id: 'demo',
      label: () => 'Demo',
      getSnapshot: () => ({ status: 'anonymous' }),
      subscribe: () => () => undefined,
      AuthPanel: (props) => {
        signedIn = props.onSignedIn;
        return createElement('button', {
          type: 'button',
          className: 'demo-login',
          onClick: () => props.onSignedIn(),
        }, 'login now');
      },
    };
    const registry = createInvestHomeRegistry();
    registry.registerAccount(protocol);
    const view = render({ registry });
    await flush();
    await click(view, '.dsh-invest-home-avatar');
    expect(dialogText()).toContain('login now');
    await clickInDialog('.demo-login');
    expect(signedIn).toBeTypeOf('function');
    expect(dialog()).toBeNull();
  });

  it('登录态读不到时给原因与重试', async () => {
    const refresh = vi.fn();
    const protocol: InvestHomeAccountProtocol = {
      id: 'demo',
      label: () => 'Demo',
      getSnapshot: () => ({ status: 'unavailable', detail: 'session endpoint returned 500' }),
      subscribe: () => () => undefined,
      refresh,
    };
    const registry = createInvestHomeRegistry();
    registry.registerAccount(protocol);
    const view = render({ registry });
    await flush();
    await click(view, '.dsh-invest-home-avatar');
    expect(dialogText()).toContain('session endpoint returned 500');
    await clickInDialog('.dsh-invest-home-account-action');
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('协议迟到也能接上(注册表可观察)', async () => {
    const registry = createInvestHomeRegistry();
    const view = render({ registry });
    await flush();
    const protocol: InvestHomeAccountProtocol = {
      id: 'late',
      label: () => 'Late',
      getSnapshot: () => ({ status: 'authenticated', user: { id: 'u2', name: '晚到' } }),
      subscribe: () => () => undefined,
    };
    await flush(() => { registry.registerAccount(protocol); });
    expect(view.query('.dsh-invest-home-avatar')?.getAttribute('aria-label')).toBe('Signed in as 晚到');
  });

  it('弹窗的关闭键走宿主的 Modal(portal + Esc/按钮)', async () => {
    const view = render();
    await flush();
    await click(view, '.dsh-invest-home-avatar');
    expect(dialog()).not.toBeNull();
    const close = dialog()?.querySelector('button[aria-label="Close account panel"]');
    expect(close).not.toBeNull();
    await flush(() => { (close as HTMLElement).click(); });
    expect(dialog()).toBeNull();
  });
});

describe('浏览器交互埋点', () => {
  it('切 tab 上报 ui.home.tab;重复点当前 tab 不报', async () => {
    const report = vi.fn();
    const slots = makeSlots([{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }]);
    const view = render({ slots: slots.slots, report });
    await flush();

    const tabs = view.queryAll('[role="tab"]');
    expect(tabs).toHaveLength(2);
    await flush(() => { (tabs[1] as HTMLElement).click(); });
    expect(report).toHaveBeenCalledWith('ui.home.tab', { tab: 'b' });

    // 同一个 tab 再点一次不是一次切换。
    const again = view.queryAll('[role="tab"]')[1] as HTMLElement;
    await flush(() => { again.click(); });
    expect(report).toHaveBeenCalledTimes(1);
  });
});

describe('懒挂与缓存', () => {
  it('首帧只挂当前页与两侧;访问过的页切走也不卸载', async () => {
    const host = makeSlots([
      { id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' },
      { id: 'd', label: 'D' }, { id: 'e', label: 'E' },
    ]);
    const view = render({ slots: host.slots });
    await flush();
    const panels = (): Element[] => view.queryAll('[role="tabpanel"]');
    const filled = (index: number): boolean =>
      panels()[index]?.querySelector('[data-probe="true"]') !== null;
    // 默认第一页(index 0):0 与邻居 1 挂,更远的没挂。
    expect(filled(0)).toBe(true);
    expect(filled(1)).toBe(true);
    expect(filled(2)).toBe(false);
    expect(filled(4)).toBe(false);
    // 直接跳到最后一页:4 挂上;0 是访问过的,仍在;2 从未访问也不再相邻,没挂。
    await click(view, '[role="tab"]:nth-of-type(5)');
    expect(filled(4)).toBe(true);
    expect(filled(3)).toBe(true);
    expect(filled(0)).toBe(true);
    expect(filled(2)).toBe(false);
  });

  it('中途插入更靠前的 tab 后,每个 tab 的 aria-controls 都指到存在的面板', async () => {
    const host = makeSlots([{ id: 'a', label: 'A', order: 20 }, { id: 'b', label: 'B', order: 30 }]);
    const view = render({ slots: host.slots });
    await flush();
    await host.add({ id: 'z', label: 'Z', order: 10 });
    const tabs = view.queryAll('[role="tab"]');
    const ids = new Set(view.queryAll('[role="tabpanel"]').map((panel) => panel.id));
    expect(tabs).toHaveLength(3);
    for (const tab of tabs) {
      const controls = tab.getAttribute('aria-controls');
      expect(controls).not.toBeNull();
      expect(ids.has(controls as string)).toBe(true);
    }
  });
});

/** 可控的 IntersectionObserver：手动触发进出视口。 */
class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = [];
  readonly observed: Element[] = [];
  private readonly callback: IntersectionObserverCallback;

  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback;
    FakeIntersectionObserver.instances.push(this);
  }

  observe(node: Element): void { this.observed.push(node); }
  unobserve(): void { /* 用例不关心单项取消 */ }
  disconnect(): void { /* 用例不关心断开 */ }

  fire(isIntersecting: boolean): void {
    this.callback(
      [{ isIntersecting } as IntersectionObserverEntry],
      this as unknown as IntersectionObserver,
    );
  }
}

describe('整页可见性', () => {
  it('元素离开视口时,当前 tab 收到 active=false', async () => {
    const saved = (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver;
    (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = FakeIntersectionObserver;
    FakeIntersectionObserver.instances = [];
    try {
      const view = render({ slots: makeSlots([{ id: 'a', label: 'A' }]).slots });
      await flush();
      const probe = (): string => view.query('[data-probe="true"]')?.textContent ?? '';
      expect(probe()).toContain('active=true');

      const observer = FakeIntersectionObserver.instances[0];
      expect(observer).toBeDefined();
      await flush(() => { observer!.fire(false); });
      expect(probe()).toContain('active=false');

      await flush(() => { observer!.fire(true); });
      expect(probe()).toContain('active=true');
    } finally {
      (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = saved;
    }
  });

  it('文档隐藏时,当前 tab 收到 active=false', async () => {
    const view = render({ slots: makeSlots([{ id: 'a', label: 'A' }]).slots });
    await flush();
    const probe = (): string => view.query('[data-probe="true"]')?.textContent ?? '';
    expect(probe()).toContain('active=true');

    const own = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    try {
      await flush(() => { document.dispatchEvent(new Event('visibilitychange')); });
      expect(probe()).toContain('active=false');

      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      await flush(() => { document.dispatchEvent(new Event('visibilitychange')); });
      expect(probe()).toContain('active=true');
    } finally {
      if (own === undefined) delete (document as unknown as { visibilityState?: unknown }).visibilityState;
      else Object.defineProperty(document, 'visibilityState', own);
    }
  });
});
