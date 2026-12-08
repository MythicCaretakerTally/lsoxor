// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器半入口:核心「投资」tab 里的自选一级页面、`watchlist:table` 窗口、
 * 语言/偏好/命令/快捷键。
 *
 * ## 一级页面，不是独立 tab
 *
 * 自选页通过 `ctx.invest.nav.register` 挂进核心的导航组（与宿主
 * `sidebar.panellist` 同形：插件只加一项，不拥有导航条）。所以本包**不再注册**
 * 右侧栏 tab：三个一级页面（图表/自选/策略）住在同一个投资 tab 里。
 *
 * ## 静态 inject 只有 `slots`
 *
 * 与核心同一条判据:`slots` 是外壳核心服务,任何部署都有;`locale`、`configForms`、
 * `invest`、`commands`、`shortcuts`、`notifications` 都可能晚到或不存在,一律
 * 动态注入 + 形状再证。缺了只降级。
 *
 * @module dsh-invest-watchlist/client
 */

import { createElement, useSyncExternalStore, type ReactElement } from 'react';
import { ListChecks } from 'lucide-react';
import { createRoot } from 'react-dom/client';
import type {
  InvestNavPageProps,
  InvestScope,
  InvestWorkbenchServiceLike,
  WatchlistChartTarget,
  WindowComponentProps,
} from 'dsh-invest/client/service';
import {
  NAMESPACE,
  SETTINGS_SLOT,
  SESSION_PANEL_SECTION_ACTIONS_SLOT,
  SESSION_PANEL_SECTION_SLOT,
  WATCHLIST_PANEL_SECTION_ID,
  WATCHLIST_PANEL_SECTION_ORDER,
  WATCHLIST_DYNAMIC_PAGE,
  WATCHLIST_NAV_ID,
  WATCHLIST_WINDOW_ID,
} from './constants.ts';
import { WatchlistDynamicPage } from './dynamic-page.tsx';
import { makeSettingsCard } from './components/settings-card.tsx';
import {
  WatchPanelCount,
  WatchlistPanelSection,
  type WatchPanelSectionProps,
} from './components/session-panel-section.tsx';
import { LazyWatchlistSurface } from './lazy-watchlist-surface.tsx';
import { NavGroupsPopover } from './components/nav-groups-popover.tsx';
import { createWatchlistNavGroups } from './nav-groups.ts';
import { makeWatchlistWindow } from './window.tsx';
import { setWatchlistHistory } from './history.ts';
import { builtInColumns } from './columns.ts';
import { positionsSourceOf, type PositionsSource } from './positions.ts';
import { boundTranslate, translateWith, createLocaleSource, type LocaleSource } from './i18n.ts';
import { DICT_EN, DICT_ZH } from './i18n.ts';
import {
  commandUiOf,
  commandsOf,
  configFormsFaceOf,
  entrySeated,
  investOf,
  layoutOf,
  localeFaceOf,
  notificationsOf,
  shortcutsOf,
  slotsOf,
} from './services.ts';
import { createWatchlistSettings, type WatchlistSettingsStore } from './settings.ts';
import { ensureStyles } from './styles.ts';
import type {
  ClientCtx,
  CommandsLike,
  NotificationsLike,
  SlotsLike,
  TabSessionProps,
} from './types.ts';

/** Cordis 插件名。 */
export const name = 'dsh-invest-watchlist';

/** 静态依赖:只有外壳核心服务。 */
export const inject = ['slots'];

/** 一个可观察的单值持有者(晚到的服务要让已经渲染的面重渲染)。 */
interface ValueStore<T> {
  subscribe(listener: () => void): () => void;
  getSnapshot(): T | undefined;
  set(value: T | undefined): void;
}

/**
 * 造一个单值持有者。
 * @returns 持有者。
 */
function createValueStore<T>(): ValueStore<T> {
  let value: T | undefined;
  const listeners = new Set<() => void>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot: () => value,
    set(next) {
      if (next === value) return;
      value = next;
      for (const listener of [...listeners]) listener();
    },
  };
}

/** 已经注册过窗口类型的 invest 实例(HMR/重注入时不重复注册)。 */
const windowOwners = new WeakSet<object>();

/**
 * 已经挂过本插件的**宿主**。
 *
 * 原来是读席位账本（`entrySeated`）判断的；自选不再占 tab 席位，所以换成拿
 * `ctx.slots` 当键：同一页的第二次挂载共享同一个 slots 服务（runner 会为每次
 * 注册分配新的 shadowing priority，席位账本去重不会触发），而不同页/不同宿主
 * 替身各有自己的 slots 对象。effect 清理时删键，真实的卸载-重挂仍能再注册。
 */
const mountedHosts = new WeakSet<object>();

/** 自选图标(行内 SVG,不依赖宿主图标包)。 */
function watchlistIcon(size: number, selected: boolean): ReactElement {
  if (selected) {
    return createElement('svg', {
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      fill: 'currentColor',
      'aria-hidden': 'true',
      focusable: 'false',
      style: { flex: 'none' },
    }, createElement('path', {
      fillRule: 'evenodd',
      d: 'M4 4.5A2.5 2.5 0 0 1 6.5 2h11A2.5 2.5 0 0 1 20 4.5v15A2.5 2.5 0 0 1 17.5 22h-11A2.5 2.5 0 0 1 4 19.5v-15Zm3.5 3.25a1 1 0 0 0 0 2h9a1 1 0 0 0 0-2h-9Zm0 4.5a1 1 0 0 0 0 2h9a1 1 0 0 0 0-2h-9Zm0 4.5a1 1 0 0 0 0 2h5a1 1 0 0 0 0-2h-5Z',
    }));
  }
  return createElement(ListChecks, {
    size,
    strokeWidth: 1.75,
    'aria-hidden': 'true',
    style: { flex: 'none' },
  });
}

/**
 * 把内建列注册进核心的扩展注册表。
 *
 * 已经存在的 id 跳过(HMR/重注入),所以「注册一次」与「服务重新出现」都安全。
 * @param invest - 核心服务面。
 * @param localeSource - 语言面(列标题是 thunk,跟随语言)。
 * @returns 本次注册的 disposer。
 */
function registerBuiltInColumns(
  invest: InvestWorkbenchServiceLike,
  localeSource: LocaleSource,
  log: { warn(message: string): void },
): Array<() => void> {
  const disposers: Array<() => void> = [];
  const existing = new Set(invest.watchlist.snapshot().columns.map((column) => column.id));
  for (const column of builtInColumns(() => boundTranslate(localeSource.getSnapshot()))) {
    if (existing.has(column.id)) continue;
    try {
      disposers.push(invest.watchlist.registerColumn(column));
    } catch (error) {
      log.warn(`内建列 '${column.id}' 注册失败:${String(error)}`);
    }
  }
  return disposers;
}

/**
 * 浏览器半入口。
 * @param ctx - 浏览器插件上下文。
 */

/** 本次 apply 的 logger;宿主没提供时退回 console 后备。 */
function logOf(ctx: { logger?: unknown }): { warn(message: string): void; info(message: string): void } {
  let named: { warn?(message: string): void; info?(message: string): void } | undefined;
  if (typeof ctx.logger === 'function') {
    try {
      named = (ctx.logger as (name?: string) => { warn?(message: string): void; info?(message: string): void })('dsh-invest-watchlist');
    } catch {
      named = undefined;
    }
  }
  return {
    warn: (message) => { if (named?.warn) named.warn(message); else console.warn(`[dsh-invest-watchlist] ${message}`); },
    info: (message) => { if (named?.info) named.info(message); else console.info(`[dsh-invest-watchlist] ${message}`); },
  };
}

export function apply(ctx: ClientCtx): void {
  const log = logOf(ctx);
  ensureStyles();
  const slots: SlotsLike | undefined = slotsOf(ctx);
  if (slots === undefined) {
    log.warn('slots 形状不符,自选页面未注册。');
    return;
  }
  if (mountedHosts.has(slots)) {
    log.info('本页已挂载过本插件,跳过重复注册。');
    return;
  }
  if (typeof ctx.inject !== 'function') {
    log.warn('ctx.inject 不可用,自选页面未注册。');
    return;
  }
  mountedHosts.add(slots);
  ctx.effect(() => () => { mountedHosts.delete(slots); }, 'dsh-invest-watchlist: mount guard');

  const localeSource = createLocaleSource();
  const settings: WatchlistSettingsStore = createWatchlistSettings();
  const investHolder = createValueStore<InvestWorkbenchServiceLike>();
  const positionsHolder = createValueStore<PositionsSource>();
  const notificationsHolder = createValueStore<NotificationsLike>();
  const layoutHolder = createValueStore<{ openRightbar(track: boolean, fullscreen: boolean): void }>();
  const navGroups = createWatchlistNavGroups();

  const t = (key: string, params?: Record<string, string | number>): string =>
    translateWith(localeSource, key, params);
  const notify = (message: string): void => {
    const notifications = notificationsHolder.getSnapshot();
    try {
      notifications?.notify({ title: t('tab.title'), body: message, level: 'success' });
    } catch {
      /* 通知是可选面 */
    }
  };

  /**
   * 打开自选页(降级路径)。
   *
   * 必须先展开右侧栏:sidebar-right 的 `openTab` 只作用于**已 adopt 的会话**,
   * 而会话是在展开时 adopt 的。顺序反了的表现是「命令执行了,面板没出现」。
   * 导航组本身也走 `shell.navigate`(同样要求 tab 已在前台)。
   */
  const openInvestTab = (after?: () => void): void => {
    const invest = investHolder.getSnapshot();
    if (invest === undefined || !invest.features.includes('nav')) return;
    try {
      layoutHolder.getSnapshot()?.openRightbar(true, false);
    } catch {
      /* 布局服务缺席:继续尝试切页 */
    }
    /*
     * 展开右侧栏是 React 状态更新;`openTab` 在 adopt 之前调用会被静默丢弃。
     * 50ms 足够一次提交,又短到用户感知不到。
     */
    setTimeout(() => {
      try {
        invest.pages?.setSeat('tab');
        invest.nav.show(WATCHLIST_NAV_ID);
      } catch {
        /* 宿主没有导航组:只是少一个入口 */
      }
      try {
        after?.();
      } catch {
        /* 打开后续页面的失败由调用方决定怎么处理 */
      }
    }, 50);
  };
  const openTab = (): void => { openInvestTab(); };

  /**
   * 从会话面板打开一只标的：先开投资 tab 的自选页，再把标的详情压进页面栈。
   * @param target - 结构化标的。
   */
  const openWatchlistInstrument = (target: WatchlistChartTarget): void => {
    openInvestTab(() => {
      const invest = investHolder.getSnapshot();
      if (invest === undefined) return;
      try {
        invest.openInstrument({
          venue: target.venue,
          ticker: target.ticker,
          ...(target.market === undefined ? {} : { market: target.market }),
          ...(target.name === undefined ? {} : { name: target.name }),
        }, undefined, target.name);
      } catch {
        /* 页面栈不可用时静默退回自选页 */
      }
    });
  };

  /**
   * 自选一级页面。
   *
   * 会话/工作区由核心的页面壳随渲染传下来(它在 tab 根里已经解析过这两样),
   * 这里不再自己读 `useSession`/`useSessions` —— 少一条会漏的时序,也不会
   * 因为页面从 tab 搬到导航组而丢掉 `x-dsh-invest-workspace`。
   * @param props - 导航组宿主给的环境。
   * @returns 自选主表。
   */
  function WatchlistPage(props: InvestNavPageProps): ReactElement {
    const invest = useSyncExternalStore(
      investHolder.subscribe,
      investHolder.getSnapshot,
      investHolder.getSnapshot,
    );
    const notifications = useSyncExternalStore(
      notificationsHolder.subscribe,
      notificationsHolder.getSnapshot,
      notificationsHolder.getSnapshot,
    );
    const sessionId = props.sessionId;
    /*
     * 有会话 id 就是「这个会话的工作区」，即使 workspace 还没到：有会话却判成
     * global 会把新标的写进全局自选，而表格读的是工作区那份 —— 看起来就像
     * 「加了没反应」。只有连会话都没有时才按全局自选。
     */
    const scope: InvestScope = sessionId === undefined
      ? { kind: 'global', workspaceId: null, sessionId: null }
      : { kind: 'workspace', workspaceId: null, sessionId };
    return createElement(LazyWatchlistSurface, {
      ctx,
      scope,
      // 保活页面切走后容器是 0×0:面板自己的可见性观察会停表、停订阅、暂停详情。
      visible: true,
      localeSource,
      settings,
      ...(sessionId === undefined ? {} : { sessionId }),
      // 请求带上它,Host 才能在会话服务给不出 cwd 时仍选中本工作区。
      ...(props.workspace === undefined ? {} : { workspace: props.workspace }),
      ...(invest === undefined ? {} : { invest }),
      ...(invest?.pages === undefined ? {} : { pages: invest.pages }),
      positionsService: positionsHolder,
      navGroups,
      onNotify: (message) => {
        try {
          notifications?.notify({ title: t('tab.title'), body: message, level: 'success' });
        } catch {
          /* 可选面 */
        }
      },
    });
  }

  /**
   * 命令/快捷键的入口:优先开**工作台窗口**,没有窗口能力才退回投资 tab 的自选页。
   *
   * 新页面里右侧栏还没有 adopt 会话,`openTab` 会被宿主静默丢弃 —— 命令看起来
   * 什么也没打开。工作台窗口是全局的(product surface),不依赖会话;核心支持
   * `windowType` 时它才是可靠入口。窗口打开失败(铺层缺席/类型没注册)时仍退回
   * 导航组,不让一个入口彻底失效。
   */
  const openWatchlist = (): void => {
    const invest = investHolder.getSnapshot();
    if (invest !== undefined && invest.features.includes('windowType')) {
      try {
        invest.openWindow(
          { typeId: WATCHLIST_WINDOW_ID },
          { kind: 'global', workspaceId: null, sessionId: null },
        );
        return;
      } catch {
        /* 窗口层不可用:退回导航组 */
      }
    }
    openTab();
  };

  /*
   * 会话面板的「自选」区：宿主 `ui-session-panel` 声明这个列表席。旧宿主没有它时
   * `slots.inject` 等不到回调，只少这一块，不影响自选页与工作台。
   */
  ctx.effect(() => {
    if (entrySeated(slots, SESSION_PANEL_SECTION_SLOT, WATCHLIST_PANEL_SECTION_ID)) return undefined;
    return slots.inject(SESSION_PANEL_SECTION_SLOT, () => slots.register(
      {
        name: SESSION_PANEL_SECTION_SLOT,
        id: WATCHLIST_PANEL_SECTION_ID,
        order: WATCHLIST_PANEL_SECTION_ORDER,
        label: () => translateWith(localeSource, 'panel.watch.title'),
      },
      (props: Record<string, unknown>) => createElement(WatchlistPanelSection, {
        ...(props as unknown as WatchPanelSectionProps),
        localeSource,
        settings,
        investSource: investHolder,
        openWatchlist: openTab,
        openInstrument: openWatchlistInstrument,
      }),
    ));
  }, 'dsh-invest-watchlist: session panel');

  // 标题尾部的计数走宿主的 actions 席；与后台任务的总数徽标同一处。
  ctx.effect(() => {
    if (entrySeated(slots, SESSION_PANEL_SECTION_ACTIONS_SLOT, WATCHLIST_PANEL_SECTION_ID)) return undefined;
    return slots.inject(SESSION_PANEL_SECTION_ACTIONS_SLOT, () => slots.register(
      {
        name: SESSION_PANEL_SECTION_ACTIONS_SLOT,
        key: WATCHLIST_PANEL_SECTION_ID,
      },
      (props: Record<string, unknown>) => createElement(WatchPanelCount, {
        ...(props as unknown as TabSessionProps),
        localeSource,
      }),
    ));
  }, 'dsh-invest-watchlist: session panel count');

  // 语言:注册字典 + 把服务面交给界面。缺了走本地默认语言。
  ctx.inject(['locale'], (injected) => {
    const face = localeFaceOf(injected.get('locale'));
    if (face === undefined) {
      log.warn('locale 形状不符,界面回退默认语言。');
      return;
    }
    localeSource.set(face);
    let disposeDictionaries = (): void => { /* 未注册成功时无事可撤 */ };
    try {
      disposeDictionaries = face.register(NAMESPACE, { zh: DICT_ZH, en: DICT_EN });
    } catch (error) {
      log.warn(`字典注册被拒(界面回退默认语言):${String(error)}`);
    }
    return () => {
      localeSource.set(undefined);
      disposeDictionaries();
    };
  });

  // 偏好:cards 由 host 的 Config 提供命名空间;缺服务时 store 停在默认值。
  ctx.inject(['configForms'], (injected) => {
    const forms = configFormsFaceOf(injected.get('configForms'));
    if (forms === undefined) {
      log.warn('configForms 形状不符,偏好停在默认值。');
      return;
    }
    ctx.effect(() => settings.attach(forms.get(NAMESPACE)), 'dsh-invest-watchlist: settings scope');
    ctx.effect(() => forms.whileServed([NAMESPACE], () => slots.inject(SETTINGS_SLOT, () => slots.register(
      { name: SETTINGS_SLOT, key: NAMESPACE, locale: NAMESPACE },
      makeSettingsCard(settings, localeSource),
    ))), 'dsh-invest-watchlist: settings card');
  });

  // 布局:openTab 需要右侧栏先展开(见 openTab 的注释)。
  ctx.inject(['layout'], (injected) => {
    const layout = layoutOf(injected.get('layout'));
    layoutHolder.set(layout === undefined ? undefined : {
      openRightbar: (track, fullscreen) => layout.openRightbar(track, fullscreen),
    });
    return () => {
      if (layoutHolder.getSnapshot() !== undefined) layoutHolder.set(undefined);
    };
  });

  // 通知:只持有服务面,不注册任何东西。
  ctx.inject(['notifications'], (injected) => {
    const face = notificationsOf(injected.get('notifications'));
    notificationsHolder.set(face);
    return () => {
      if (notificationsHolder.getSnapshot() === face) notificationsHolder.set(undefined);
    };
  });

  // 持仓:资产包暴露的只读面;缺席时自选页不画「持仓」页签。
  ctx.inject(['investAsset'], (injected) => {
    const source = positionsSourceOf(injected.get('investAsset'));
    positionsHolder.set(source);
    return () => {
      if (positionsHolder.getSnapshot() === source) positionsHolder.set(undefined);
    };
  });

  // 命令与快捷键:缺了页面与主表照常工作。
  /*
   * `/watchlist`:输入框命令注册表是 `commandUi`;host 的 `commands` 管人类命令的
   * 执行与结果文本,是另一条。保留 `commands` 那条是给旧部署的降级 ——
   * 两个都缺席时只是少一个入口。
   */
  ctx.inject(['commandUi'], (injected) => {
    const commandUi = commandUiOf(injected.get('commandUi'));
    if (commandUi === undefined) return;
    try {
      return commandUi.register({
        name: 'watchlist',
        label: () => t('command.open'),
        // 真实运行时无条件调用它;不给就是 candidates 里的一条 TypeError。
        available: () => true,
        ui: { kind: 'action', run: () => openWatchlist() },
      });
    } catch (error) {
      log.warn(`/watchlist 命令注册被拒:${String(error)}`);
      return;
    }
  });
  ctx.inject(['commands'], (injected) => {
    const commands: CommandsLike | undefined = commandsOf(injected.get('commands'));
    if (commands === undefined) return;
    try {
      return commands.register({
        name: 'watchlist',
        description: t('command.open'),
        run: openWatchlist,
      });
    } catch (error) {
      log.warn(`commands.register 被拒:${String(error)}`);
      return;
    }
  });
  ctx.inject(['shortcuts'], (injected) => {
    const shortcuts = shortcutsOf(injected.get('shortcuts'));
    if (shortcuts === undefined) return;
    const binding = { code: 'KeyW', modifiers: ['primary', 'shift'] };
    try {
      return shortcuts.register({
        id: 'dsh-invest-watchlist.open',
        label: () => t('shortcut.open'),
        aliases: ['watchlist', '自选'],
        defaults: {
          'desktop:macos': binding,
          'desktop:windows': binding,
          'desktop:linux': binding,
          'web:macos': binding,
          'web:windows': binding,
        },
        regions: ['page', 'editable', 'terminal'],
        modals: [],
        resolve: () => ({ status: 'handled', run: openWatchlist }),
      });
    } catch (error) {
      log.warn(`快捷键注册被拒:${String(error)}`);
      return;
    }
  });

  // 核心工作台:窗口类型 + 内建列。核心太老(没有 windowType/watchlist)就只少窗口。
  ctx.inject(['invest'], (injected) => {
    const invest = investOf(injected.get('invest'));
    if (invest === undefined) {
      setWatchlistHistory(undefined);
      log.warn('invest 形状不符,窗口与扩展面未接。');
      return;
    }
    investHolder.set(invest);
    setWatchlistHistory(invest.history);
    const disposers: Array<() => void> = [];
    if (invest.features.includes('windowType') && !windowOwners.has(invest)) {
      windowOwners.add(invest);
      try {
        disposers.push(invest.registerWindowType({
          id: WATCHLIST_WINDOW_ID,
          title: () => t('window.title'),
          singleton: true,
          instrumentAware: false,
          geometry: { w: 900, h: 560 },
          component: makeWatchlistWindow({
            localeSource,
            settings,
            positionsService: positionsHolder,
            onNotify: (message) => notify(message),
          }),
        }));
      } catch (error) {
        log.warn(`窗口类型注册被拒:${String(error)}`);
      }
    }
    if (Array.isArray(invest.features) && invest.features.includes('watchlist')) {
      disposers.push(...registerBuiltInColumns(invest, localeSource, log));
      /*
       * 把富自选视图挂进核心「投资」tab 的图表侧栏。核心只提供宿主与联动位,
       * 分组/表格/增删改查/详情都由本插件渲染,数据仍走同一份 `/watchlist`。
       */
      if (typeof invest.watchlist.registerPanelView === 'function') {
        try {
          disposers.push(invest.watchlist.registerPanelView({
            id: 'dsh-invest-watchlist:panel',
            mount(container, api) {
              container.style.height = '100%';
              container.style.overflow = 'hidden';
              let root: ReturnType<typeof createRoot> | undefined;
              let observer: ResizeObserver | undefined;
              /*
               * 侧栏先建 DOM、点开才最大化。容器还是 0×0 时建 Grid,虚拟化会把
               * 首行算到窗口外;等它真的有尺寸再挂 React。
               */
              const render = (): void => {
                if (root !== undefined) return;
                const rect = container.getBoundingClientRect();
                if (rect.width === 0 || rect.height === 0) return;
                observer?.disconnect();
                observer = undefined;
                root = createRoot(container);
                root.render(createElement(LazyWatchlistSurface, {
                  ctx,
                  /*
                   * 有会话 id 就是「这个会话的工作区」,即使 `api.workspace` 还没到
                   * (面板先建 DOM、绑定后到,或者宿主拿不到 workspace)。添加/动态
                   * 分组弹层按 scope 决定写哪一份;有会话却判成 global,会把新标的
                   * 写进全局自选,而表格读的是工作区那份 —— 看起来就像「加了没反应」。
                   * 只有连会话都没有时才按全局自选。
                   */
                  scope: api.workspace === undefined && api.sessionId === undefined
                    ? { kind: 'global', workspaceId: null, sessionId: null }
                    : { kind: 'workspace', workspaceId: null, sessionId: api.sessionId ?? null },
                  visible: true,
                  localeSource,
                  settings,
                  invest,
                  positionsService: positionsHolder,
                  ...(api.sessionId === undefined ? {} : { sessionId: api.sessionId }),
                  // 请求带上它,Host 才能在会话服务给不出 cwd 时仍选中本工作区。
                  ...(api.workspace === undefined ? {} : { workspace: api.workspace }),
                  showAddBar: false,
                  showDetailHint: false,
                  // 详情由核心的 instrumentDetail 提供,宽分栏、窄整页,见 WatchlistSurface。
                  velaPanel: true,
                  ...(api.panelMaximized === undefined ? {} : { panelMaximized: api.panelMaximized }),
                  ...(api.onPanelMaximizedChange === undefined
                    ? {}
                    : { onPanelMaximizedChange: api.onPanelMaximizedChange }),
                  onNotify: (message) => notify(message),
                  onSelectInstrument: (target) => api.onSelectChart(target),
                }));
              };
              if (typeof ResizeObserver === 'undefined') {
                render();
              } else {
                observer = new ResizeObserver(render);
                observer.observe(container);
              }
              return () => {
                observer?.disconnect();
                root?.unmount();
              };
            },
          }));
        } catch (error) {
          log.warn(`富自选视图注册被拒:${String(error)}`);
        }
      }
    } else {
      log.warn('核心没有 watchlist 能力面:主表只用内建列。');
    }
    /*
     * 一级页面：往核心的导航组里加「自选」。核心不认识本插件，所以页面由**这里**
     * 注册；核心只负责把按钮排进左侧/底部导航条并切页。
     */
    if (invest.features.includes('nav')) {
      try {
        disposers.push(invest.nav.register({
          id: WATCHLIST_NAV_ID,
          order: 20,
          title: () => t('nav.title'),
          description: () => t('nav.description'),
          icon: (size, selected) => watchlistIcon(size, selected),
          // 切走保留这一页:表格与分组、滚动位置、选中行都不用重建。
          keepAlive: true,
          component: WatchlistPage,
          popover: (props) => createElement(NavGroupsPopover, {
            localeSource,
            settings,
            active: props.active,
            close: props.close,
            navigate: props.navigate,
            ...(props.sessionId === undefined ? {} : { sessionId: props.sessionId }),
            ...(props.workspace === undefined ? {} : { workspace: props.workspace }),
            groups: navGroups,
          }),
        }));
      } catch (error) {
        log.warn(`自选页面注册被拒:${String(error)}`);
      }
    } else {
      log.warn('核心没有 nav 能力面:自选页挂不进导航组。');
    }
    /*
     * 窄屏动态分组：注册成核心页面栈的一页。表面只在自选一级页（同一席位挂着
     * `PageStackView`）里把 `pages` 传下去；窗口/Vela 侧栏没有页面栈，仍用弹窗。
     */
    if (invest.pages !== undefined) {
      try {
        disposers.push(invest.pages.register({
          kind: WATCHLIST_DYNAMIC_PAGE,
          component: WatchlistDynamicPage,
        }));
      } catch (error) {
        log.warn(`动态分组页面注册被拒:${String(error)}`);
      }
    }
    return () => {
      setWatchlistHistory(undefined);
      if (investHolder.getSnapshot() === invest) investHolder.set(undefined);
      for (const dispose of disposers.reverse()) {
        try {
          dispose();
        } catch {
          /* 已清理 */
        }
      }
    };
  });

}

export type { WindowComponentProps };
