// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器半的端到端接线。
 *
 * 这是整套测试里最重要的一支:它用**忠实实现 cordis 语义**的替身跑完整的
 * `apply`,于是「服务晚到」「服务缺失」「同页第二次挂载」「命名空间未被服务」
 * 这四条最微妙的行为都有断言。
 *
 * 覆盖的场景:
 *  1. 服务都没到时什么都不注册,也不 pending 整条链;
 *  2. `sidebarRightTabs` 到达 → tab 类型 + 正文席位 + 标题席位;
 *  3. 没有语言插件时界面出英文(本地回退字典),而不是一堆 key;
 *  4. 语言服务晚到 → 已注册的标题席位与已渲染的正文都跟随语言;
 *  5. `configForms` 到达但命名空间未被服务 → 不画设置卡片;
 *  6. 命名空间被服务 → 卡片注册,控件可写;
 *  7. 二次挂载守卫:账本里已坐着就不再注册;
 *  8. 卸载按 LIFO 撤回一切(席位、字典、语言面)。
 * @module tests/client/apply
 */

import { createElement, useEffect, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { apply, inject, name } from '../../src/client/index.ts';
import { getShell } from '../../src/client/shell.ts';
import { currentInvestService } from '../../src/client/invest/current.ts';
import { BROWSER_PAGE } from '../../src/shared/pages.ts';
import { InvestTab } from '../../src/client/components/invest-tab.tsx';
import { NAMESPACE, PANEL_ID, PANEL_ORDER, TAB_ID, WORKBENCH_BUNDLE } from '../../src/client/constants.ts';
import { DICT_EN, DICT_ZH } from '../../src/client/i18n.ts';
import { LIFECYCLE_STAGES } from '../../src/shared/stages.ts';
import type { TabTypeDefinition } from '../../src/client/types.ts';
import { TestConfigForms, TestCtx, TestLocale } from './helpers/harness.ts';
import { flush, mount } from './helpers/kit.ts';

/*
 * 真 Vela 不进 jsdom:这一支跑的是完整 `apply`,它会 `setPage('chart', ChartPage)`,
 * 于是席位渲染会走到图表页。把整份 Vela 适配层换成一个最小端口替身,页面自己的
 * 两阶段渲染保持真代码(它的行为由 tests/client/chart/page.spec.tsx 专门覆盖)。
 */
vi.mock('../../src/client/chart/vela-controller.ts', () => ({
  createVelaController: () => ({
    mount() { /* 替身不画 */ },
    destroy() { /* 替身不拆 */ },
    getState: () => ({ symbol: 'BINANCE:BTCUSDT', timeframe: '60', bars: [], drawings: [] }),
    setSymbol: async () => { /* 不在这一层 */ },
    setTimeframe: async () => { /* 不在这一层 */ },
    ensureProviders: () => { /* 不在这一层 */ },
    runScript: async () => ({ plots: [] }),
    addStudy: async () => { /* 不在这一层 */ },
    onDrawingsChange: () => () => { /* 不在这一层 */ },
    drawings: () => [],
    setDrawings() { /* 不在这一层 */ },
    onStatus: () => () => { /* 不在这一层 */ },
    screenshot: () => null,
    retry() { /* 不在这一层 */ },
  }),
  createVelaProviders: () => ({}),
  lastAsOfOf: () => undefined,
  readDocumentTheme: () => 'light',
}));

/**
 * `sidebarRightTabs` 服务替身。
 *
 * `register` 必须像宿主一样**同 id 抛错**(`SidebarRightTabRegistry.register`)。
 * 静默去重的替身会把「重复注册」测成通过,而那正是线上会炸的那条路。
 */
interface TabsStub {
  types: TabTypeDefinition[];
  entries(): readonly TabTypeDefinition[];
  register(type: TabTypeDefinition): () => void;
}

/**
 * 造一个 tab 类型注册表替身。
 * @returns 注册表与它收到的类型。
 */
function makeTabs(): TabsStub {
  const types: TabTypeDefinition[] = [];
  return {
    types,
    entries: () => [...types],
    register(type: TabTypeDefinition) {
      if (types.some((one) => one.id === type.id)) {
        throw new Error(`sidebarRight: tab type id "${type.id}" is already registered`);
      }
      types.push(type);
      return () => {
        const index = types.indexOf(type);
        if (index >= 0) types.splice(index, 1);
      };
    },
  };
}

/**
 * 撤掉页面级外壳,让 InvestTab 走「没有壳 → 静态 InvestPage」的回退。
 *
 * 这一组用例的对象是**旧面板**的语言/阶段文案;有壳时正文画的是路径页面(占位),
 * 不再包含阶段表 —— 那是新行为,由 tests/client/shell.spec.tsx 覆盖。
 */
function withoutShell(): void {
  getShell()?.dispose();
}

/** 把某个席位上的组件挂进 jsdom。 */
function renderSeat(ctx: TestCtx, slot: string): ReturnType<typeof mount> | undefined {
  const component = ctx.slots.componentOf<() => ReactElement>(slot);
  if (component === undefined) return undefined;
  return mount(createElement(component));
}

/** 把某个 keyed 席位上的组件挂进 jsdom。 */
function renderSeatKey(ctx: TestCtx, slot: string, key: string): ReturnType<typeof mount> | undefined {
  const component = ctx.slots.componentOfKey<() => ReactElement>(slot, key);
  if (component === undefined) return undefined;
  return mount(createElement(component));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('模块导出面', () => {
  test('静态 inject 只有 slots', () => {
    expect(name).toBe('dsh-invest');
    // 其余服务一律延迟注入:静态 inject 声明了就**必须等到位**,而等待会挡住启动链。
    expect(inject).toEqual(['slots']);
  });

  test('命名空间与 tab id 与包名一致(席位 key、字典 ns、Host entry id 同一个字符串)', () => {
    expect(NAMESPACE).toBe('dsh-invest');
    expect(TAB_ID).toBe('dsh-invest');
  });
});

describe('服务到达时序', () => {
  test('服务都没到时什么都不注册,也不抛错', () => {
    const ctx = new TestCtx();
    apply(ctx);
    expect(ctx.slots.countOf('sidebar.right.pane.tab')).toBe(0);
    /*
     * 四个界面延迟注入(locale / configForms / sidebarRightTabs / uiWorkspace)
     * + 页面级 shell 的 sidebarRight 注入(它只登记一次)
     * + Connection 的 WS 载体(桌面端 origin/认证;缺席时退回同源 URL)。
     * 这些都必须是**可选**依赖:一个都没有时界面照常起得来。
     */
    // 侧栏、语言、设置、窗口层、左栏、引导基础面、引导草稿面、插件页的 layout 座位、
    // 板式开关的 remote、湖目录的 remote.session（File 管理器）、插件行开关的 remote、
    // 执行会话目录的 sessions、链接右键菜单的 contextMenus。
    expect(ctx.pendingCount()).toBe(14);
  });

  test('ctx.inject 不可用时直接返回,不抛错(只是没有 tab)', () => {
    const registered: string[] = [];
    const bare = {
      effect() { /* 无 */ },
      slots: {
        inject: (name: string) => { registered.push(name); return () => { /* 无 */ }; },
        register: () => () => { /* 无 */ },
      },
    };
    expect(() => apply(bare as never)).not.toThrow();
    expect(registered).toEqual([]);
  });

  test('sidebarRightTabs 到达后注册一个 tab 类型与它的席位', () => {
    const ctx = new TestCtx();
    apply(ctx);
    const tabs = makeTabs();
    ctx.provide('sidebarRightTabs', tabs);

    expect(tabs.types).toHaveLength(1);
    expect(tabs.types[0]?.id).toBe(TAB_ID);
    expect(tabs.types[0]?.kind).toBe(TAB_ID);
    expect(tabs.types[0]?.priority).toBe('extension');
    expect(tabs.types[0]?.guide).toHaveLength(1);
    expect(tabs.types[0]?.guide?.[0]?.order).toBe(60);
    expect(ctx.slots.countOf('sidebar.right.pane.tab')).toBe(1);
    expect(ctx.slots.countOf('sidebar.right.pane.tab.title')).toBe(1);
  });

  test('聊天页 header 注册执行会话入口，卸载时撤掉', () => {
    const ctx = new TestCtx();
    apply(ctx);
    const slot = 'conversation.session.header.utilities';
    expect(ctx.slots.countOf(slot)).toBe(1);
    const options = ctx.slots.optionsOf(slot);
    expect(options?.id).toBe('dsh-invest.session-binding');
    // 排在会话面板（-10）等内建 utility 左边。
    expect(options?.order).toBe(-20);
    ctx.disposeAll();
    expect(ctx.slots.countOf(slot)).toBe(0);
  });

  test('正文席位声明了 key 与 locale(框架据此合成 t 席位)', () => {
    const ctx = new TestCtx();
    apply(ctx);
    ctx.provide('sidebarRightTabs', makeTabs());
    const options = ctx.slots.optionsOf('sidebar.right.pane.tab');
    expect(options?.key).toBe(TAB_ID);
    expect(options?.locale).toBe(NAMESPACE);
  });

  test('子席位名已被旧版 home 声明时,正文退回不带子席位的注册(不整块空白)', () => {
    const ctx = new TestCtx();
    apply(ctx);
    const register = ctx.slots.register.bind(ctx.slots);
    // 旧版 dsh-invest-home 在自己的 overlay 条目里声明过这个名字:宿主对重复声明抛错。
    ctx.slots.register = (spec, component) => {
      if (spec['children'] !== undefined) {
        throw new Error('slot "dsh-invest-home.tabs" is already declared (by an entry in "shell.overlay")');
      }
      return register(spec, component);
    };
    expect(() => ctx.provide('sidebarRightTabs', makeTabs())).not.toThrow();
    expect(ctx.slots.countOf('sidebar.right.pane.tab')).toBe(1);
    expect(ctx.slots.optionsOf('sidebar.right.pane.tab')?.['children']).toBeUndefined();
  });

  test('guide 图标真的产出 svg(写错就是胶囊上一个空位)', () => {
    const ctx = new TestCtx();
    apply(ctx);
    const tabs = makeTabs();
    ctx.provide('sidebarRightTabs', tabs);
    const icon = tabs.types[0]?.guide?.[0]?.icon as ((props: { size?: number }) => ReactElement<{ size?: number }>) | undefined;
    const element = icon?.({ size: 16 });
    // 图标来自 lucide-react(第三方),但必须真的渲染成 svg,不能是一个空占位。
    expect(renderToStaticMarkup(element!)).toContain('<svg');
    // 不给 size 时也有默认值(宿主不保证传)。
    expect(icon?.({})?.props?.size).toBe(16);
  });

  test('sidebarRightTabs 形状不符时跳过注册,不抛错', () => {
    const ctx = new TestCtx();
    apply(ctx);
    expect(() => ctx.provide('sidebarRightTabs', {})).not.toThrow();
    expect(ctx.slots.countOf('sidebar.right.pane.tab')).toBe(0);
  });

  test('slots 形状不符时 apply 直接返回(连延迟注入都不登记)', () => {
    // 这里必须用**裸 ctx**:TestCtx.slots 是替身自己的实例,换不掉。
    const calls: string[][] = [];
    const badCtx = {
      effect() { /* 不该被调用到 */ },
      slots: { inject: 'not a function' },
      inject(deps: readonly string[], fn: (injected: { get(name: string): unknown }) => unknown) {
        calls.push([...deps]);
        fn({ get: () => undefined });
        return { dispose() { /* 无 */ } };
      },
    };
    expect(() => apply(badCtx as never)).not.toThrow();
    // 早退在注册任何延迟注入之前 —— 没有席位系统就没有可接的东西。
    expect(calls).toHaveLength(0);
  });
});

describe('没有语言插件时的界面', () => {
  test('出英文(本地回退字典),而不是一堆 key', () => {
    const ctx = new TestCtx();
    apply(ctx);
    const tabs = makeTabs();
    ctx.provide('sidebarRightTabs', tabs);

    expect(tabs.types[0]?.title?.()).toBe(DICT_EN['tab.invest']);
    expect(tabs.types[0]?.guide?.[0]?.title?.()).toBe(DICT_EN['tab.invest']);
    expect(tabs.types[0]?.guide?.[0]?.description?.()).toBe(DICT_EN['sidebar.guideDescription']);
  });

  test('正文仍然渲染出三个阶段(领域文案自带两种语言)', () => {
    const ctx = new TestCtx();
    apply(ctx);
    ctx.provide('sidebarRightTabs', makeTabs());
    withoutShell();

    const view = renderSeat(ctx, 'sidebar.right.pane.tab');
    expect(view).toBeDefined();
    expect(view?.queryAll('.dsh-invest-stage')).toHaveLength(LIFECYCLE_STAGES.length);
    expect(view?.text()).toContain(LIFECYCLE_STAGES[0]!.title.en);
    view?.unmount();
  });

  test('样式表按 id 幂等注入,且不污染宿主', () => {
    const injected: Array<{ id: string; textContent: string }> = [];
    const doc = {
      getElementById: (id: string) => injected.find((one) => one.id === id) ?? null,
      createElement: () => ({ id: '', textContent: '' }),
      head: { appendChild: (node: { id: string; textContent: string }) => { injected.push(node); } },
    };
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'document');
    Object.defineProperty(globalThis, 'document', { configurable: true, value: doc });
    try {
      const ctx = new TestCtx();
      apply(ctx);
      apply(ctx);
      expect(injected).toHaveLength(1);
      expect(injected[0]?.id).toBe('dsh-invest-styles');
      expect(injected[0]?.textContent).toContain('.dsh-invest-root');
      expect(/(^|\n)\s*body\s*\{/.test(injected[0]?.textContent ?? '')).toBe(false);
      // 布局断点走容器查询(面板宽度跟随侧栏,视口宽度不变);媒体查询只留给
      // 输入能力((pointer: coarse)),宽度查询一律不许出现。
      expect(injected[0]?.textContent).toContain('@container dsh-invest');
      expect(injected[0]?.textContent).not.toMatch(/@media[^{]*\((?:min-|max-)?width\s*[<>=:)]/);
    } finally {
      if (descriptor === undefined) Reflect.deleteProperty(globalThis, 'document');
      else Object.defineProperty(globalThis, 'document', descriptor);
    }
  });
});

describe('语言服务晚到', () => {
  test('字典注册进命名空间,且已注册的标题席位跟随语言', async () => {
    const ctx = new TestCtx();
    apply(ctx);
    const tabs = makeTabs();
    ctx.provide('sidebarRightTabs', tabs);
    expect(tabs.types[0]?.title?.()).toBe(DICT_EN['tab.invest']);

    const locale = new TestLocale();
    await flush(() => { ctx.provide('locale', locale); });

    // provide 触发的重放里注册了字典。
    expect(locale.hasDict(NAMESPACE, 'zh')).toBe(true);
    expect(locale.hasDict(NAMESPACE, 'en')).toBe(true);

    await flush(() => { locale.setActive('zh'); });
    expect(tabs.types[0]?.title?.()).toBe(DICT_ZH['tab.invest']);
  });

  test('已经渲染的正文也跟随语言切换', async () => {
    const ctx = new TestCtx();
    apply(ctx);
    const locale = new TestLocale();
    ctx.provide('sidebarRightTabs', makeTabs());
    await flush(() => { ctx.provide('locale', locale); });
    withoutShell();

    const view = renderSeat(ctx, 'sidebar.right.pane.tab');
    expect(view?.text()).toContain('Artifacts');

    await flush(() => { locale.setActive('zh'); });
    expect(view?.text()).toContain('产出');
    expect(view?.text()).toContain(LIFECYCLE_STAGES[0]!.title.zh);

    await flush(() => { locale.setActive('en'); });
    expect(view?.text()).toContain('Artifacts');
    view?.unmount();
  });

  test('标题席位渲染出图标 + 名字', async () => {
    const ctx = new TestCtx();
    apply(ctx);
    const locale = new TestLocale();
    ctx.provide('sidebarRightTabs', makeTabs());
    await flush(() => { ctx.provide('locale', locale); });
    await flush(() => { locale.setActive('zh'); });

    const view = renderSeat(ctx, 'sidebar.right.pane.tab.title');
    expect(view?.query('svg')).not.toBeNull();
    expect(view?.text()).toBe(DICT_ZH['tab.invest']);
    view?.unmount();
  });

  test('命名空间被抢注且不含我们的 key 时,标题退到本地字典而不是显示原始 key', async () => {
    // 这是「服务在了、但本插件的字典没注册成功」的组合 —— 没有兜底就会漏出 `tab.invest`。
    const ctx = new TestCtx();
    apply(ctx);
    const tabs = makeTabs();
    ctx.provide('sidebarRightTabs', tabs);
    const locale = new TestLocale();
    locale.register(NAMESPACE, { en: { 'someone.else': 'x' } });
    await flush(() => { ctx.provide('locale', locale); });
    expect(tabs.types[0]?.title?.()).toBe(DICT_EN['tab.invest']);
  });

  test('语言面形状不符时界面回退到默认语言(服务面要被再证)', () => {
    const ctx = new TestCtx();
    apply(ctx);
    const tabs = makeTabs();
    ctx.provide('sidebarRightTabs', tabs);
    expect(() => ctx.provide('locale', { register: 'not a function' })).not.toThrow();
    expect(tabs.types[0]?.title?.()).toBe(DICT_EN['tab.invest']);
  });

  test('字典命名空间被占用时不抛错,界面仍然可用', async () => {
    const ctx = new TestCtx();
    apply(ctx);
    const tabs = makeTabs();
    ctx.provide('sidebarRightTabs', tabs);
    const locale = new TestLocale();
    // 抢先占住命名空间,模拟同页残留的注册。
    locale.register(NAMESPACE, { en: { 'tab.invest': '占位' } });
    await flush(() => { ctx.provide('locale', locale); });
    // 注册被拒:抢注的那份字典里有同名 key,所以标题按它显示(服务面优先)。
    expect(tabs.types[0]?.title?.()).toBe('占位');
    // 卸载时不该去撤一份从未注册成功的字典(那会误删别人占住的那份)。
    expect(() => ctx.disposeAll()).not.toThrow();
    expect(locale.hasDict(NAMESPACE, 'en')).toBe(true);
  });
});

describe('设置卡片', () => {
  test('configForms 到了但命名空间未被服务时不画卡片', () => {
    const ctx = new TestCtx();
    apply(ctx);
    ctx.provide('sidebarRightTabs', makeTabs());
    const forms = new TestConfigForms();
    ctx.provide('configForms', forms);
    expect(ctx.slots.optionsOfKey('plugins.bundle.config', NAMESPACE)).toBeUndefined();
  });

  test('命名空间被服务后卡片注册在 plugins.bundle.config 上', () => {
    const ctx = new TestCtx();
    apply(ctx);
    ctx.provide('sidebarRightTabs', makeTabs());
    const forms = new TestConfigForms();
    ctx.provide('configForms', forms);
    forms.serve(NAMESPACE);
    expect(ctx.slots.optionsOfKey('plugins.bundle.config', NAMESPACE)).toEqual(
      expect.objectContaining({ name: 'plugins.bundle.config', key: NAMESPACE }),
    );
  });

  test('宿主停止服务后卡片被撤掉', () => {
    const ctx = new TestCtx();
    apply(ctx);
    ctx.provide('sidebarRightTabs', makeTabs());
    const forms = new TestConfigForms();
    ctx.provide('configForms', forms);
    forms.serve(NAMESPACE);
    expect(ctx.slots.optionsOfKey('plugins.bundle.config', NAMESPACE)).toBeDefined();
    forms.unserve(NAMESPACE);
    expect(ctx.slots.optionsOfKey('plugins.bundle.config', NAMESPACE)).toBeUndefined();
  });

  test('卡片渲染出涨跌配色、行为下拉与左栏固定开关,并能把选择写回宿主', async () => {
    const ctx = new TestCtx();
    apply(ctx);
    ctx.provide('sidebarRightTabs', makeTabs());
    const forms = new TestConfigForms();
    ctx.provide('configForms', forms);
    forms.serve(NAMESPACE);
    forms.get(NAMESPACE).accept({});

    const view = renderSeatKey(ctx, 'plugins.bundle.config', NAMESPACE);
    expect(view?.text()).toContain(DICT_EN['settings.boardTitle']);
    expect(view?.text()).toContain(DICT_EN['settings.appliesNow']);
    // 枚举偏好是宿主原语的下拉(Menu + Button),不再是浏览器原生 select。
    expect(view?.queryAll('select')).toHaveLength(0);
    const triggers = view?.queryAll('[aria-haspopup="menu"]') as HTMLButtonElement[] | undefined;
    expect(triggers).toHaveLength(3);
    const trigger = triggers!.find((one) =>
      one.getAttribute('aria-label')?.startsWith(`${DICT_EN['settings.panelSwitch']}:`))!;
    const schemeTrigger = triggers!.find((one) =>
      one.getAttribute('aria-label')?.startsWith(`${DICT_EN['settings.colorScheme']}:`))!;
    const linkTrigger = triggers!.find((one) =>
      one.getAttribute('aria-label')?.startsWith(`${DICT_EN['settings.externalLinkOpening']}:`))!;
    // 外部链接默认走系统浏览器:改造前的行为,升级不改变点链接的去向。
    expect(linkTrigger.getAttribute('aria-label')).toBe(
      `${DICT_EN['settings.externalLinkOpening']}:${DICT_EN['settings.externalLinkBrowser']}`,
    );
    // 可访问名称带上当前取值:按钮上只有「Switch」时离开这一行就不知道在改什么。
    expect(trigger.getAttribute('aria-label')).toBe(
      `${DICT_EN['settings.panelSwitch']}:${DICT_EN['settings.panelSwitchSwitch']}`,
    );
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.disabled).toBe(false);
    // 默认红涨绿跌,按钮上画的就是这一项。
    expect(schemeTrigger.getAttribute('aria-label')).toBe(
      `${DICT_EN['settings.colorScheme']}:${DICT_EN['settings.colorSchemeCn']}`,
    );

    // 布尔偏好是宿主原语里的 switch(role=switch)。
    const toggles = view?.queryAll('[role="switch"]') ?? [];
    expect(toggles.map((one) => one.getAttribute('aria-label'))).toEqual([
      DICT_EN['settings.pinToSidebar'],
      DICT_EN['settings.experienceImprovement'],
    ]);
    const pinToggle = toggles.find((one) => one.getAttribute('aria-label') === DICT_EN['settings.pinToSidebar']);
    expect(pinToggle?.getAttribute('aria-checked')).toBe('true');

    // 打开涨跌配色下拉:两项,当前项被标成选中。
    await flush(() => { schemeTrigger.click(); });
    const schemeItems = view?.queryAll('[role="menuitem"]') ?? [];
    expect(schemeItems.map((one) => one.textContent)).toEqual([
      DICT_EN['settings.colorSchemeCn'],
      DICT_EN['settings.colorSchemeIntl'],
    ]);
    await flush(() => { (schemeItems[1] as HTMLElement).click(); });
    expect(forms.get(NAMESPACE).writes).toEqual([{ field: 'colorScheme', value: 'intl' }]);
    expect(view?.queryAll('[role="menuitem"]')).toHaveLength(0);

    // 打开行为下拉:两项,当前项被标成选中。
    await flush(() => { trigger.click(); });
    const items = view?.queryAll('[role="menuitem"]') ?? [];
    expect(items.map((one) => one.textContent)).toEqual([
      DICT_EN['settings.panelSwitchSwitch'],
      DICT_EN['settings.panelSwitchAsk'],
    ]);
    // 默认就是默认值:直接切。用户点"先问我"才算选择。
    await flush(() => { (items[1] as HTMLElement).click(); });
    expect(forms.get(NAMESPACE).writes.at(-1)).toEqual({ field: 'panelSwitch', value: 'ask' });
    expect(view?.queryAll('[role="menuitem"]')).toHaveLength(0);

    // 打开外部链接下拉:两项,默认项是「浏览器打开」。
    await flush(() => { linkTrigger.click(); });
    const linkItems = view?.queryAll('[role="menuitem"]') ?? [];
    expect(linkItems.map((one) => one.textContent)).toEqual([
      DICT_EN['settings.externalLinkBrowser'],
      DICT_EN['settings.externalLinkInApp'],
    ]);
    await flush(() => { (linkItems[1] as HTMLElement).click(); });
    expect(forms.get(NAMESPACE).writes.at(-1)).toEqual({ field: 'externalLinkOpening', value: 'in-app' });

    // 点开关 → 写的是布尔,不是字符串。
    await flush(() => { (toggles[0] as HTMLElement).click(); });
    expect(forms.get(NAMESPACE).writes.at(-1)).toEqual({ field: 'pinToSidebar', value: false });
    view?.unmount();
  });

  test('工作台 bundle 页也带同一张偏好卡片(桌面端只装 workbench，内核是它的一行)', () => {
    /*
     * 用户真正打开的插件详情页是 `dsh-invest-workbench` 这一页；偏好卡片只按
     * `dsh-invest` 这个 key 注册的话，那一页永远不匹配 —— 表现为「设置里没有
     * 涨跌配色 / 外部链接这些开关」。
     */
    const ctx = new TestCtx();
    apply(ctx);
    ctx.provide('sidebarRightTabs', makeTabs());
    const forms = new TestConfigForms();
    ctx.provide('configForms', forms);
    forms.serve(NAMESPACE);
    forms.get(NAMESPACE).accept({ externalLinkOpening: 'in-app' });

    const view = renderSeatKey(ctx, 'plugins.bundle.config', WORKBENCH_BUNDLE);
    expect(view?.query('[data-testid="settings-board"]')).not.toBeNull();
    expect(view?.query('[data-testid="plugin-summary"]')).not.toBeNull();
    // 开关那一行按当前取值画出来。
    const trigger = [...(view?.queryAll('[aria-haspopup="menu"]') ?? [])]
      .find((one) => one.getAttribute('aria-label')?.startsWith(`${DICT_EN['settings.externalLinkOpening']}:`));
    expect(trigger?.getAttribute('aria-label')).toBe(
      `${DICT_EN['settings.externalLinkOpening']}:${DICT_EN['settings.externalLinkInApp']}`,
    );
    view?.unmount();
  });

  test('Host 分段还没到时只说"正在读取",不把默认值画成当前设置', () => {
    /*
     * 这是数据态约定在**编辑面**上的判据:没读到就不展示值。
     * 展示默认值的后果不是「不好看」—— 用户会据此判断自己的配置有没有生效。
     */
    const ctx = new TestCtx();
    apply(ctx);
    ctx.provide('sidebarRightTabs', makeTabs());
    const forms = new TestConfigForms();
    ctx.provide('configForms', forms);
    forms.serve(NAMESPACE);
    // 不调用 accept:scope 停在 loading。

    const view = renderSeatKey(ctx, 'plugins.bundle.config', NAMESPACE);
    expect(view?.text()).toContain(DICT_EN['settings.loading']);
    // 值行整块不出现 —— 没有下拉、也没有开关,没有任何"当前设置"的暗示。
    expect(view?.queryAll('[aria-haspopup="menu"]')).toHaveLength(0);
    expect(view?.queryAll('[role="switch"]')).toHaveLength(0);
    expect(view?.text()).not.toContain(DICT_EN['settings.panelSwitch']);
    expect(view?.text()).not.toContain(DICT_EN['settings.pinToSidebar']);
    expect(view?.text()).not.toContain(DICT_EN['settings.colorScheme']);
    view?.unmount();
  });

  test('Host 分段到达后值行才出现(loading → ready 切换)', async () => {
    const ctx = new TestCtx();
    apply(ctx);
    ctx.provide('sidebarRightTabs', makeTabs());
    const forms = new TestConfigForms();
    ctx.provide('configForms', forms);
    forms.serve(NAMESPACE);

    const view = renderSeatKey(ctx, 'plugins.bundle.config', NAMESPACE);
    expect(view?.queryAll('[aria-haspopup="menu"]')).toHaveLength(0);

    await flush(() => { forms.get(NAMESPACE).accept({ panelSwitch: 'ask' }); });
    expect(view?.queryAll('[aria-haspopup="menu"]')).toHaveLength(3);
    expect(view?.text()).not.toContain(DICT_EN['settings.loading']);
    // 下拉按钮上画的是当前取值。
    const panelTrigger = (view?.queryAll('[aria-haspopup="menu"]') as HTMLButtonElement[] | undefined)
      ?.find((one) => one.getAttribute('aria-label')?.startsWith(`${DICT_EN['settings.panelSwitch']}:`));
    expect(panelTrigger?.textContent).toContain(DICT_EN['settings.panelSwitchAsk']);
    view?.unmount();
  });

  test('只读连接上控件被禁用并给出说明', () => {
    const ctx = new TestCtx();
    apply(ctx);
    ctx.provide('sidebarRightTabs', makeTabs());
    const forms = new TestConfigForms();
    ctx.provide('configForms', forms);
    forms.serve(NAMESPACE);
    forms.get(NAMESPACE).accept({}, 'ready', false);

    const view = renderSeatKey(ctx, 'plugins.bundle.config', NAMESPACE);
    expect((view?.queryAll('[aria-haspopup="menu"]') as HTMLButtonElement[] | undefined)
      ?.every((one) => one.disabled)).toBe(true);
    expect(view?.queryAll('[role="switch"]').every((one) => (one as HTMLButtonElement).disabled)).toBe(true);
    expect(view?.text()).toContain(DICT_EN['settings.unavailable']);
    view?.unmount();
  });

  test('命名空间不可用时卡片渲染为 null', () => {
    const ctx = new TestCtx();
    apply(ctx);
    ctx.provide('sidebarRightTabs', makeTabs());
    const forms = new TestConfigForms();
    ctx.provide('configForms', forms);
    forms.serve(NAMESPACE);
    forms.get(NAMESPACE).accept(undefined, 'unavailable', false);

    const view = renderSeatKey(ctx, 'plugins.bundle.config', NAMESPACE);
    // 组件返回 null ⇒ 容器是空的。
    expect(view?.text()).toBe('');
    view?.unmount();
  });

  test('configForms 形状不符时跳过(偏好停在默认值)', () => {
    const ctx = new TestCtx();
    apply(ctx);
    ctx.provide('sidebarRightTabs', makeTabs());
    expect(() => ctx.provide('configForms', { get: 'nope' })).not.toThrow();
    expect(ctx.slots.optionsOfKey('plugins.bundle.config', NAMESPACE)).toBeUndefined();
  });
});

describe('左侧栏入口', () => {
  test('默认就挂上 main 与 sidebar.panellist,且两席的 id/key 逐字相同', () => {
    const ctx = new TestCtx();
    apply(ctx);
    // 第一次同步用的是 store 的默认值(还没读到 Host 分段):左栏入口默认常驻。
    expect(ctx.slots.countOf('main')).toBe(1);
    expect(ctx.slots.countOf('sidebar.panellist')).toBe(1);
    expect(ctx.slots.optionsOf('main')?.key).toBe(PANEL_ID);
    expect(ctx.slots.optionsOf('sidebar.panellist')?.id).toBe(PANEL_ID);
    expect(ctx.slots.optionsOf('main')?.locale).toBe(NAMESPACE);
    expect(ctx.slots.optionsOf('sidebar.panellist')?.locale).toBe(NAMESPACE);
    expect(ctx.slots.optionsOf('sidebar.panellist')?.order).toBe(PANEL_ORDER);
    // 入口文字跟随语言:没装语言插件时走本地回退字典。
    const label = ctx.slots.optionsOf('sidebar.panellist')?.label as (() => string) | undefined;
    expect(label?.()).toBe(DICT_EN['tab.invest']);
  });

  test('main 席位画的是全局面板形态的 InvestTab(没有会话 prop,走 lastScreenSession)', () => {
    const ctx = new TestCtx();
    apply(ctx);
    const component = ctx.slots.componentOf<() => ReactElement>('main');
    const outer = component!();
    expect(outer.type).toBe(InvestTab);
    expect((outer.props as { surface?: string }).surface).toBe('panel');
  });

  test('偏好关掉时两席一起撤,打开时再挂回来(在线生效,不重挂插件)', () => {
    const ctx = new TestCtx();
    apply(ctx);
    ctx.provide('sidebarRightTabs', makeTabs());
    const forms = new TestConfigForms();
    ctx.provide('configForms', forms);
    expect(ctx.slots.countOf('main')).toBe(1);

    forms.get(NAMESPACE).accept({ pinToSidebar: false });
    expect(ctx.slots.countOf('main')).toBe(0);
    expect(ctx.slots.countOf('sidebar.panellist')).toBe(0);

    forms.get(NAMESPACE).accept({ pinToSidebar: true });
    expect(ctx.slots.countOf('main')).toBe(1);
    expect(ctx.slots.countOf('sidebar.panellist')).toBe(1);
  });

  test('只撤其中一席也不会被重复注册(账本里残留时按席补缺)', () => {
    const ctx = new TestCtx();
    apply(ctx);
    const forms = new TestConfigForms();
    ctx.provide('configForms', forms);
    forms.get(NAMESPACE).accept({ pinToSidebar: false });
    // 模拟上一次挂载残留了一席:再打开时只补缺的那一席,不重复。
    ctx.slots.register({ name: 'main', key: PANEL_ID }, () => null);
    forms.get(NAMESPACE).accept({ pinToSidebar: true });
    expect(ctx.slots.countOf('main')).toBe(1);
    expect(ctx.slots.countOf('sidebar.panellist')).toBe(1);
  });

  test('同页第二次 apply 不再加一份', () => {
    const ctx = new TestCtx();
    apply(ctx);
    ctx.provide('sidebarRightTabs', makeTabs());
    const before = { main: ctx.slots.countOf('main'), entry: ctx.slots.countOf('sidebar.panellist') };
    apply(ctx);
    expect(ctx.slots.countOf('main')).toBe(before.main);
    expect(ctx.slots.countOf('sidebar.panellist')).toBe(before.entry);
  });

  test('卸载时两席一起撤', () => {
    const ctx = new TestCtx();
    apply(ctx);
    expect(ctx.slots.countOf('main')).toBe(1);
    ctx.disposeAll();
    expect(ctx.slots.countOf('main')).toBe(0);
    expect(ctx.slots.countOf('sidebar.panellist')).toBe(0);
  });
});

describe('二次挂载守卫', () => {
  test('账本里已经坐着正文席位时,apply 直接返回', () => {
    const ctx = new TestCtx();
    // 模拟上一次挂载的残留。
    ctx.slots.register({ name: 'sidebar.right.pane.tab', key: TAB_ID }, () => null);
    const tabs = makeTabs();
    ctx.provide('sidebarRightTabs', tabs);
    apply(ctx);
    expect(tabs.types).toHaveLength(0);
    expect(ctx.pendingCount()).toBe(0);
  });

  test('同页第二次 apply 不再注册(否则每个席位会被画两遍)', () => {
    const ctx = new TestCtx();
    apply(ctx);
    const tabs = makeTabs();
    ctx.provide('sidebarRightTabs', tabs);
    expect(tabs.types).toHaveLength(1);

    apply(ctx);
    expect(tabs.types).toHaveLength(1);
    expect(ctx.slots.countOf('sidebar.right.pane.tab')).toBe(1);
    expect(ctx.slots.countOf('sidebar.right.pane.tab.title')).toBe(1);
  });

  test('守卫早退时仍补标准 props(席位还在、hooks 不能丢)', () => {
    /*
     * 席位可能比它那一轮的上下文活得久;那一轮的 `provideRoot` 已经撤销,而
     * `apply` 的入口守卫看到席位就早退 —— 漏掉的 hooks 会让卡片下一次渲染
     * 直接 `useQuoteBatch is not a function`,整块发现面回退成默认占位。
     */
    const ctx = new TestCtx();
    ctx.slots.register({ name: 'sidebar.right.pane.tab', key: TAB_ID }, () => null);
    apply(ctx);
    expect(typeof ctx.slots.rootProps()['useQuoteBatch']).toBe('function');
  });

  test('另一份挂载已提供标准 props 时不重复、也不中断 apply', () => {
    const ctx = new TestCtx();
    apply(ctx);
    const hook = ctx.slots.rootProps()['useQuoteBatch'];
    expect(() => apply(ctx)).not.toThrow();
    expect(ctx.slots.rootProps()['useQuoteBatch']).toBe(hook);
  });

  test('sidebarRightTabs 被替换时旧注册先撤、新注册只加一次(不留重复席位)', () => {
    const ctx = new TestCtx();
    apply(ctx);
    const first = makeTabs();
    ctx.provide('sidebarRightTabs', first);
    expect(first.types).toHaveLength(1);
    expect(ctx.slots.countOf('sidebar.right.pane.tab')).toBe(1);

    // cordis 在服务被重新提供时会重挂依赖它的回调:先跑旧 disposer,再跑一次。
    const second = makeTabs();
    ctx.replace('sidebarRightTabs', second);
    expect(first.types).toHaveLength(0);
    expect(second.types).toHaveLength(1);
    // 关键:席位不会因为重挂而变成两份。
    expect(ctx.slots.countOf('sidebar.right.pane.tab')).toBe(1);
    expect(ctx.slots.countOf('sidebar.right.pane.tab.title')).toBe(1);
  });

  test('服务到达前被别的挂载抢先注册了正文席位 → 回调内部的守卫拦住', () => {
    /*
     * 这是外层守卫(at apply 那一次)覆盖不到的**竞态窗口**:apply 时账本还是空的,
     * 之后另一个挂载先注册了正文席位,本插件的延迟注入才等到服务 —— 于是必须在
     * 注册之前再读一次账本。
     */
    const ctx = new TestCtx();
    apply(ctx);
    // 模拟另一次挂载抢先在同一个席位上注册。
    ctx.slots.register({ name: 'sidebar.right.pane.tab', key: TAB_ID }, () => null);
    const tabs = makeTabs();
    ctx.provide('sidebarRightTabs', tabs);
    expect(tabs.types).toHaveLength(0);
    // 抢先进来的那一份原样保留,没有被撤掉。
    expect(ctx.slots.countOf('sidebar.right.pane.tab')).toBe(1);
  });

  test('正文席位暂时塌了、tab 类型还在时,不重复注册类型(宿主的同 id 检查会抛)', () => {
    /*
     * 两条账本互不同步:类型在 `sidebarRightTabs` 的 `ids` 里,正文在席位账本里。
     * 宿主的 keyed 会话席位会随声明塌掉再回来;在这个窗口里再挂一次,只探席位
     * 就会漏掉「类型其实还在」,于是宿主抛 `tab type id "dsh-invest" is already
     * registered` —— 那会让整条挂载链断掉。
     */
    const ctx = new TestCtx();
    apply(ctx);
    const tabs = makeTabs();
    ctx.provide('sidebarRightTabs', tabs);
    expect(tabs.types).toHaveLength(1);

    ctx.slots.clear('sidebar.right.pane.tab');
    ctx.slots.clear('sidebar.right.pane.tab.title');

    expect(() => apply(ctx)).not.toThrow();
    expect(tabs.types).toHaveLength(1);
    // 缺的那两席补回来,已有的类型不动。
    expect(ctx.slots.countOf('sidebar.right.pane.tab')).toBe(1);
    expect(ctx.slots.countOf('sidebar.right.pane.tab.title')).toBe(1);
  });

  test('托管面没有 entries() 时,注册抛错被兜住(旧宿主也炸不了页面)', () => {
    // 旧宿主的 tab 注册表只暴露 register。探测不到就只能试 —— 这时兜底的
    // try/catch 是唯一不让异常穿出延迟注入的东西。
    const ctx = new TestCtx();
    apply(ctx);
    const tabs = {
      register() {
        throw new Error(`sidebarRight: tab type id "${TAB_ID}" is already registered`);
      },
    };
    expect(() => ctx.provide('sidebarRightTabs', tabs)).not.toThrow();
    // 类型没注册成,正文与标题也就不该挂(它们只对那个类型有意义)。
    expect(ctx.slots.countOf('sidebar.right.pane.tab')).toBe(0);
    expect(ctx.slots.countOf('sidebar.right.pane.tab.title')).toBe(0);
  });
});

describe('卸载', () => {
  test('撤掉席位、tab 类型与字典', async () => {
    const ctx = new TestCtx();
    apply(ctx);
    const tabs = makeTabs();
    ctx.provide('sidebarRightTabs', tabs);
    const locale = new TestLocale();
    ctx.provide('locale', locale);
    expect(locale.hasDict(NAMESPACE, 'zh')).toBe(true);

    ctx.disposeAll();

    expect(tabs.types).toHaveLength(0);
    expect(ctx.slots.countOf('sidebar.right.pane.tab')).toBe(0);
    expect(ctx.slots.countOf('sidebar.right.pane.tab.title')).toBe(0);
    expect(locale.hasDict(NAMESPACE, 'zh')).toBe(false);
    expect(locale.hasDict(NAMESPACE, 'en')).toBe(false);
  });

  test('语言面撤走后标题回退到本地字典(不残留死引用)', async () => {
    const ctx = new TestCtx();
    apply(ctx);
    const tabs = makeTabs();
    ctx.provide('sidebarRightTabs', tabs);
    const locale = new TestLocale();
    await flush(() => { ctx.provide('locale', locale); });
    await flush(() => { locale.setActive('zh'); });
    expect(tabs.types[0]?.title?.()).toBe(DICT_ZH['tab.invest']);

    ctx.disposeAll();
    // tab 类型已被撤掉,但即便再问一次也不该崩 —— 用守卫之前的实例验证回退链。
    expect(tabs.types).toHaveLength(0);
  });
});

describe('正文席位的组件形态', () => {
  test('席位渲染的是 tab 根,并把语言面传下去', () => {
    /*
     * 这一层断言的是**接线**:席位 → `InvestTab`(带 localeSource)。
     * 「面板被错误边界包住」由 tests/client/error-boundary.spec.tsx 里对
     * `InvestTab` 直接渲染并触发异常的那条用例证明 —— 两处合起来才是一条完整链,
     * 单看任何一处都不足以说明「面板出问题时会显示兜底界面」。
     */
    const ctx = new TestCtx();
    apply(ctx);
    ctx.provide('sidebarRightTabs', makeTabs());

    const component = ctx.slots.componentOf<() => ReactElement>('sidebar.right.pane.tab');
    const outer = component!();
    expect(outer.type).toBe(InvestTab);
    const props = outer.props as { localeSource: unknown };
    expect(props.localeSource).toBeDefined();
  });

  test('席位把宿主的会话 props 原样传给 tab 根', () => {
    const ctx = new TestCtx();
    apply(ctx);
    ctx.provide('sidebarRightTabs', makeTabs());

    const component = ctx.slots.componentOf<(props?: unknown) => ReactElement>(
      'sidebar.right.pane.tab',
    );
    const useSession = (): string => 'from-hook';
    const useSessions = (): string => 'from-list-hook';
    const outer = component!({ sessionId: 'session-a', useSession, useSessions });
    const props = outer.props as { sessionId?: unknown; useSession?: unknown; useSessions?: unknown };
    expect(props.sessionId).toBe('session-a');
    expect(props.useSession).toBe(useSession);
    // 工作区只能从会话列表读到(useSession 的 snapshot 没有 header)。
    expect(props.useSessions).toBe(useSessions);
    // 旧宿主/测试可能整个省掉 props:不能抛错,只是没有会话。
    expect(component!().type).toBe(InvestTab);
  });

  test('真实渲染出的正文正常显示(有壳时是标签页宿主;边界不产生额外 DOM)', () => {
    /*
     * apply 会挂页面级 shell 并把 `chart` 的占位换成**标签页宿主**（多图之后，
     * 路径 'chart' 装的是 ChartTabsPage；单张图的框架由它的子页面负责）。
     * 这里只钉「正文真的挂出来了、错误边界没接住」；图表框架本身在
     * tests/client/chart/page.spec.tsx 里断言。
     */
    const ctx = new TestCtx();
    apply(ctx);
    ctx.provide('sidebarRightTabs', makeTabs());
    const view = renderSeat(ctx, 'sidebar.right.pane.tab');
    expect(view?.query('.dsh-invest-chart-tabs-page')).not.toBeNull();
    expect(view?.query('.dsh-invest-error')).toBeNull();
    view?.unmount();
  });
});

describe('核心的 client 半接线:ctx.invest 服务面与窗口层', () => {
  test('把工作空间服务面提供成 ctx.invest(子插件靠它挂上来)', () => {
    // 替身没有"回读已提供的服务"的访问器,所以**在提供的那一刻**记下来 ——
    // 这样断言的正是"到底交出的是什么",而不是"之后还能不能查到"。
    const provided = new Map<string, unknown>();
    const ctx = new TestCtx();
    const original = ctx.provide.bind(ctx);
    ctx.provide = (serviceName: string, value: unknown): void => {
      provided.set(serviceName, value);
      original(serviceName, value);
    };
    apply(ctx);
    const invest = provided.get('invest') as { features?: readonly string[]; registrations?: unknown };
    expect(invest).toBeDefined();
    // 能力清单是子插件探测**唯一**该用的东西(不许比较版本号)。
    expect(invest.features).toContain('windowType');
    expect(invest.features).toContain('dataView');
    expect(typeof invest.registrations).toBe('function');
  });

  test('导航组注册了图表/策略，页面落进同一个投资 tab 的路径表', () => {
    const provided = new Map<string, unknown>();
    const ctx = new TestCtx();
    const original = ctx.provide.bind(ctx);
    ctx.provide = (serviceName: string, value: unknown): void => {
      provided.set(serviceName, value);
      original(serviceName, value);
    };
    apply(ctx);
    const invest = provided.get('invest') as {
      features: readonly string[];
      nav: {
        list(): readonly { id: string; title: string | (() => string) }[];
        get(id: string): { title: string | (() => string); component: unknown } | undefined;
      };
    };
    expect(invest.features).toContain('nav');
    expect(invest.nav.list().map((entry) => entry.id)).toEqual(['chart', 'strategy']);
    // 标题是 thunk:语言服务晚到/切换后仍然对。
    const title = invest.nav.get('strategy')?.title;
    expect(typeof (typeof title === 'function' ? title() : title)).toBe('string');
    // 页面由导航组的 host 落进壳的路径表 —— 没有第二套「页面注册」。
    expect(getShell()?.nav).toBe(invest.nav);
    expect(getShell()?.resolvePage('chart')).toBeDefined();
    expect(getShell()?.resolvePage('strategy')).toBeDefined();
  });

  test('keepAlive 页面切走后保留,切回不重建', async () => {
    const ctx = new TestCtx();
    apply(ctx);
    ctx.provide('sidebarRightTabs', makeTabs());
    const view = renderSeat(ctx, 'sidebar.right.pane.tab');
    const shell = getShell();
    const nav = (currentInvestService() as unknown as {
      nav: { register(entry: Record<string, unknown>): () => void };
    }).nav;
    let mounts = 0;
    function PageA(): ReactElement {
      useEffect(() => { mounts += 1; }, []);
      return createElement('div', { 'data-testid': 'page-a' }, 'a');
    }
    const offA = nav.register({ id: 'keep', title: 'keep', keepAlive: true, component: PageA });
    const offB = nav.register({
      id: 'plain',
      title: 'plain',
      component: () => createElement('div', { 'data-testid': 'page-b' }, 'b'),
    });

    await flush(() => { shell?.setPath('keep'); });
    expect(view?.query('[data-testid="page-a"]')).not.toBeNull();
    await flush(() => { shell?.setPath('plain'); });
    expect(view?.query('[data-testid="page-b"]')).not.toBeNull();
    // 保活的页面留在树上,只是隐藏(inert 由外壳补)。
    const hidden = view?.query('[data-testid="page-a"]');
    expect(hidden).not.toBeNull();
    expect(hidden?.closest('[hidden]')).not.toBeNull();
    await flush(() => { shell?.setPath('keep'); });
    expect(view?.query('[data-testid="page-a"]')?.closest('[hidden]')).toBeNull();
    expect(mounts).toBe(1);
    offA();
    offB();
    view?.unmount();
  });

  test('ctx.provide 不可用时只报警,不抛(界面不受影响)', () => {
    const ctx = new TestCtx();
    // 把 provide 拆掉:精简过的部署可能没有这个面。
    const without = Object.assign(Object.create(Object.getPrototypeOf(ctx)) as TestCtx, ctx, {
      provide: undefined,
    });
    expect(() => apply(without)).not.toThrow();
  });

  test('ctx.invest 注册被拒时只报警,不抛', () => {
    const ctx = new TestCtx();
    ctx.provide = () => { throw new Error('命名空间被占了'); };
    expect(() => apply(ctx)).not.toThrow();
    // 窗口层与通知宿主照常注册 —— 提供不出去只意味着没有子插件能挂上来。
    expect(ctx.slots.countOf('shell.overlay')).toBe(3);
  });

  test('窗口层注册在 shell.overlay 上(宿主唯一的帧级浮层)', () => {
    const ctx = new TestCtx();
    apply(ctx);
    const entries = ctx.slots.entries('shell.overlay') as Array<{ options: { id?: string; name?: string } }>;
    expect(entries).toHaveLength(3);
    // 每一席都带命名空间前缀:那一层是**列表槽**,别的插件也往上放东西。
    // 通知宿主占第三席:它在 `shell.overlay` 上,所以切走图表 tab 也不消失。
    expect(entries.map((entry) => entry.options.id))
      .toEqual(['dsh-invest.windows', 'dsh-invest.instrument-detail', 'dsh-invest.toasts']);
    expect(entries.every((entry) => entry.options.name === 'shell.overlay')).toBe(true);
  });

  test('窗口层的组件能被渲染出来(组件工厂体必须真的能跑)', () => {
    const ctx = new TestCtx();
    apply(ctx);
    const view = renderSeat(ctx, 'shell.overlay');
    expect(view?.query('[data-dsh-invest-window-layer]')).not.toBeNull();
    // 全局作用域:这一层画的是跨会话常驻的窗口。
    expect(view?.query('[data-dsh-invest-window-layer]')?.getAttribute('data-dsh-invest-window-layer'))
      .toBe('global');
    view?.unmount();
  });

  test('子插件的坏订阅者只被隔离,后面的订阅者照常收到通知', () => {
    const provided = new Map<string, unknown>();
    const ctx = new TestCtx();
    const original = ctx.provide.bind(ctx);
    ctx.provide = (serviceName: string, value: unknown): void => {
      provided.set(serviceName, value);
      original(serviceName, value);
    };
    vi.spyOn(console, 'warn').mockImplementation(() => { /* 订阅者抛错本来就会记一句 */ });
    apply(ctx);
    const invest = provided.get('invest') as {
      subscribe(listener: () => void): () => void;
      setActiveInstrument(instrument: { venue: string; ticker: string } | null, scope: { kind: 'global'; sessionId: null }): void;
    };
    let healthyCalls = 0;
    invest.subscribe(() => { throw new Error('子插件读错字段'); });
    invest.subscribe(() => { healthyCalls += 1; });
    // 必须传一个**变化**的值:设成同一个值是无操作,也就不会通知(见 service.ts)。
    invest.setActiveInstrument({ venue: 'test', ticker: 'inst-1' }, { kind: 'global', sessionId: null });
    expect(healthyCalls).toBe(1);
  });

  test('二次挂载守卫挡住 shell.overlay 的重复注册', () => {
    const ctx = new TestCtx();
    apply(ctx);
    expect(ctx.slots.countOf('shell.overlay')).toBe(3);
    // 同一个 ctx 再 apply 一次:整个 apply 会在开头早退(那是另一条守卫)。
    apply(ctx);
    expect(ctx.slots.countOf('shell.overlay')).toBe(3);
  });
});

/**
 * 外部链接的落点（偏好 `externalLinkOpening`）。
 *
 * 覆盖的是 `apply` 里那份 `inApp` 判据：左栏全局面板（页面栈挂在 `main` 席位）
 * 压一页应用内浏览器，右栏 tab 开宿主的浏览器 tab，默认回系统浏览器。
 */
describe('外部链接的落点', () => {
  /** 在 body 里摆一个「本工作台渲染的」链接。 */
  function workbenchLink(url = 'https://example.com/news', text = '要闻'): { link: HTMLAnchorElement; remove: () => void } {
    const host = document.createElement('div');
    host.className = 'dsh-invest-home-feed-item';
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('target', '_blank');
    link.textContent = text;
    host.append(link);
    document.body.append(host);
    return { link, remove: () => { host.remove(); } };
  }

  /** 派发一次普通左键。 */
  function click(link: HTMLAnchorElement): void {
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
  }

  test('默认「浏览器打开」:仍然开系统浏览器,不改道', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const ctx = new TestCtx();
    apply(ctx);
    ctx.provide('sidebarRightTabs', makeTabs());
    const forms = new TestConfigForms();
    ctx.provide('configForms', forms);
    forms.serve(NAMESPACE);
    forms.get(NAMESPACE).accept({});

    const { link, remove } = workbenchLink();
    try {
      click(link);
      expect(open).toHaveBeenCalledWith('https://example.com/news', '_blank', 'noopener,noreferrer');
    } finally {
      remove();
    }
  });

  test('「应用内打开」+ 左侧栏全局面板:压一页应用内浏览器到页面栈', () => {
    const ctx = new TestCtx();
    apply(ctx);
    ctx.provide('sidebarRightTabs', makeTabs());
    const forms = new TestConfigForms();
    ctx.provide('configForms', forms);
    forms.serve(NAMESPACE);
    forms.get(NAMESPACE).accept({ externalLinkOpening: 'in-app' });

    const pages = currentInvestService()?.pages;
    expect(pages).toBeDefined();
    // ShellBody 在 main 席位挂载时做的事；这里直接声明，省掉整棵工作台的渲染。
    const release = pages!.retainSeat('main');
    const { link, remove } = workbenchLink();
    try {
      click(link);
      expect(pages!.top()?.kind).toBe(BROWSER_PAGE);
      expect(pages!.top()?.params).toEqual({ url: 'https://example.com/news', title: '要闻' });
    } finally {
      pages!.closeAll();
      release();
      remove();
    }
  });

  test('右键链接交给宿主的链接菜单:应用内那一项按「这一刻能不能放下」禁用', () => {
    const ctx = new TestCtx();
    apply(ctx);
    ctx.provide('sidebarRightTabs', makeTabs());
    const forms = new TestConfigForms();
    ctx.provide('configForms', forms);
    forms.serve(NAMESPACE);
    forms.get(NAMESPACE).accept({ externalLinkOpening: 'in-app' });

    const opened: Array<{ target: unknown; point: unknown }> = [];
    const contributions: Array<{
      id: string; target: string; order: number; resolve(value: unknown): readonly { id: string; disabled?: boolean }[];
    }> = [];
    ctx.provide('contextMenus', {
      register(contribution: typeof contributions[number]) {
        contributions.push(contribution);
        return () => {
          const index = contributions.indexOf(contribution);
          if (index >= 0) contributions.splice(index, 1);
        };
      },
      open(target: unknown, point: unknown) { opened.push({ target, point }); },
      notify() { /* 反馈不是这条用例的判据 */ },
    });

    expect(contributions.map((contribution) => contribution.target)).toEqual(['dsh-invest.link']);
    const { link, remove } = workbenchLink();
    try {
      link.dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true, cancelable: true, button: 2, clientX: 5, clientY: 6,
      }));
      expect(opened).toEqual([{
        target: { kind: 'dsh-invest.link', value: { url: 'https://example.com/news', title: '要闻' } },
        point: { x: 5, y: 6 },
      }]);
    } finally {
      remove();
    }

    const actions = contributions[0]!.resolve({ url: 'https://example.com/news' });
    expect(actions.map((action) => action.id)).toEqual(['in-app', 'browser', 'copy']);
    // 没有工作台席位时「在应用内打开」不可用；main 席位一挂上就可用了。
    expect(actions[0]?.disabled).toBe(true);
    const pages = currentInvestService()!.pages!;
    const release = pages.retainSeat('main');
    try {
      expect(contributions[0]!.resolve({ url: 'https://example.com/news' })[0]?.disabled).toBe(false);
    } finally {
      release();
      pages.closeAll();
    }
  });

  test('「应用内打开」+ 右栏 tab:开一个新的宿主浏览器 tab,不动页面栈', () => {
    const ctx = new TestCtx();
    const opened: Array<[string, unknown]> = [];
    const registry = {
      ...makeTabs(),
      get: (kind: string) => (kind === 'browser' ? { id: 'browser' } : undefined),
    };
    // TestCtx 没有 `get()`;真实 cordis 一直有 —— 宿主浏览器 tab 的探测走它。
    (ctx as unknown as { get(name: string): unknown }).get = (name: string) =>
      (name === 'sidebarRightTabs' ? registry : undefined);
    apply(ctx);
    ctx.provide('sidebarRightTabs', registry);
    ctx.provide('sidebarRight', {
      openTab: (kind: string, options?: unknown) => { opened.push([kind, options]); },
    });
    const forms = new TestConfigForms();
    ctx.provide('configForms', forms);
    forms.serve(NAMESPACE);
    forms.get(NAMESPACE).accept({ externalLinkOpening: 'in-app' });

    const pages = currentInvestService()?.pages;
    const { link, remove } = workbenchLink();
    try {
      click(link);
      expect(opened).toEqual([['browser', { params: { url: 'https://example.com/news' } }]]);
      expect(pages!.stack()).toEqual([]);
    } finally {
      remove();
    }
  });
});
