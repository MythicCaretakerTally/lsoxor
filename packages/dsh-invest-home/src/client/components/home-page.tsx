/**
 * 首页的展示面。
 *
 * 三块:
 *  1. **一行头部** —— 登录头像、搜索、消息;
 *  2. **可注入的 tablist** —— 条目来自 `dsh-invest-home.tabs` 席位,首页不认任何
 *     具体 tab;左右滑动翻页,上下滚动时粘滞在顶部;
 *  3. **tab 详情** —— 每个 tab 的外壳都在 track 上,内容只挂「已访问 ∪ 相邻」的
 *     那几页(相邻是为了拖拽时看得见,已访问是为了切回来不丢状态)。
 *
 * 动画全部由滚动写 CSS 变量驱动(见 `scroll.ts`),不触发重渲染。
 *
 * 数据态约定与仓库一致:tab 内容还没到/失败由 tab 自己回答(那是 provider 的数据),
 * 首页只负责「一个 tab 都没有」与「登录态读不到」这两种**自己没有数据**的情况,
 * 且两者都有可断言的文本,不存在转圈到底。
 *
 * @module dsh-invest-home/client/components/home-page
 */

import type { HomeOpenTarget } from '../../shared/cards.ts';
import {
  createElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
  type UIEvent as ReactUIEvent,
} from 'react';
import { Bell, Search } from 'lucide-react';
import {
  readAccountSnapshot,
  subscribeAccount,
  type InvestHomeAccountProtocol,
  type InvestHomeAccountSnapshot,
  type InvestHomeRegistry,
} from '../account.ts';
import type { InvestPagesApi, RenderSlot } from 'dsh-invest/client/service';
import { openOutbox, openSymbolSearchSurface, useOutboxUnread, type SymbolSearchSurfaceHandle } from 'dsh-invest/client';
import { HOME_TABS_SLOT } from '../constants.ts';
import { HomeSymbolSearch } from '../discover/symbol-search.tsx';
import { translateWith, type LocaleSource, type Translate } from '../i18n.ts';
import { applyHeaderScroll, applySticky, scrollTopOf } from '../scroll.ts';
import { readTabs, useSlotEntries } from '../slots.ts';
import type { SlotsLike } from '../types.ts';
import { useDocumentVisible, useElementVisible } from '../visibility.ts';
import { AccountAvatar } from './account-avatar.tsx';
import { UpdateBanner } from './update-banner.tsx';
import { UpdateButton } from './update-button.tsx';
import { AccountDialog } from './account-dialog.tsx';
import { Pager } from './pager.tsx';
import { TabStrip } from './tab-strip.tsx';

/** 首页 props(导航页宿主给的环境 + 三个注入面)。 */
export interface HomePageProps {
  readonly slots?: SlotsLike;
  readonly registry: InvestHomeRegistry;
  readonly localeSource: LocaleSource;
  /** 插件更新面(`ctx.invest.update`);缺席时头像右边不画更新按钮。 */
  readonly update?: import('../types.ts').InvestUpdateFace;
  readonly locale?: string;
  readonly sessionId?: string;
  readonly workspace?: string;
  /** 宿主页面栈;窄屏的搜索页要压进它。 */
  readonly pages?: InvestPagesApi;
  /** 核心命名空间的翻译(symbol search 的文案都在核心字典)。 */
  readonly symbolT?: Translate;
  /** 选中标的后打开详情。 */
  readonly openInstrument?: (target: HomeOpenTarget, template?: string, name?: string) => boolean;
  /** 打开消息页（页面栈）；测试可注入。 */
  readonly openMessages?: () => boolean;
  /** 请求重新打开引导（核心的 `ctx.invest.onboarding`）；缺席时不画入口。 */
  readonly onRestartGuide?: () => void;
  /** 上报一条浏览器侧行为(核心的 `ctx.invest.report`);缺席时只是不报。 */
  readonly report?: (event: string, fields: Record<string, string | number | boolean>) => void;
  /** 宿主 renderSlot。 */
  readonly renderSlot?: RenderSlot;
}

/** 当前展开的行内面板(同时只开一个)。搜索是独立的模态浮层,不占这一行。 */
type Disclosure = 'account' | null;

/** 两份快照是否是同一个值(用于 `useSyncExternalStore` 的引用稳定)。 */
function sameSnapshot(a: InvestHomeAccountSnapshot, b: InvestHomeAccountSnapshot): boolean {
  if (a.status !== b.status || a.detail !== b.detail) return false;
  if (a.user === undefined || b.user === undefined) return a.user === b.user;
  return a.user.id === b.user.id && a.user.name === b.user.name
    && a.user.handle === b.user.handle && a.user.avatarUrl === b.user.avatarUrl;
}

/**
 * 订阅登录协议的快照。
 *
 * `getSnapshot` 必须返回稳定引用,否则 React 会认为每次都变了。协议返回新对象
 * 是合理的(它每次从状态重建),所以这里按字段比较、只在真的变了时换引用。
 * @param protocol - 当前协议。
 * @returns 归一后的快照。
 */
function useAccountSnapshot(protocol: InvestHomeAccountProtocol | undefined): InvestHomeAccountSnapshot {
  const cache = useRef<{ readonly has: boolean; readonly protocol?: InvestHomeAccountProtocol; readonly value?: InvestHomeAccountSnapshot }>({ has: false });
  const getSnapshot = useCallback((): InvestHomeAccountSnapshot => {
    const next = readAccountSnapshot(protocol);
    const previous = cache.current;
    if (previous.has && previous.protocol === protocol && previous.value !== undefined
      && sameSnapshot(previous.value, next)) {
      return previous.value;
    }
    cache.current = { has: true, ...(protocol === undefined ? {} : { protocol }), value: next };
    return next;
  }, [protocol]);
  const subscribe = useCallback(
    (listener: () => void) => subscribeAccount(protocol, listener),
    [protocol],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** 一个行内展开区的无障碍 id(由 useId 派生,同页多份也不撞)。 */
function domId(base: string, part: string): string {
  return `${base}-${part}`;
}

/**
 * 首页。
 * @param props - 注入面与环境。
 * @returns 首页页面。
 */
export function HomePage(props: HomePageProps): ReactElement {
  const { registry } = props;
  const t: Translate = (key, params) => translateWith(props.localeSource, key, params);
  const unread = useOutboxUnread();
  const rootRef = useRef<HTMLDivElement | null>(null);
  /** 页头内容:视差只写它,不写滚动容器(自定义属性会继承给整页)。 */
  const heroRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<number | undefined>(undefined);
  const pendingTopRef = useRef(0);
  const base = useId().replace(/:/g, '');
  /*
   * 整页不可见（侧栏收起 / 页签切走 / 文档后台）时，所有 tab 都按「不是当前可见的
   * 那一页」处理：订阅方（布局、信息流、热榜、第三方 tab）自己按 `active` 停表。
   * 卡片另有按卡槽的观察器，这一层只是让整页级订阅跟上。
   */
  const rootVisible = useElementVisible(rootRef);
  const docVisible = useDocumentVisible();
  const pageVisible = rootVisible && docVisible;

  const entries = useSlotEntries(props.slots, HOME_TABS_SLOT);
  const tabs = useMemo(() => readTabs(entries), [entries]);
  const protocol = useSyncExternalStore(registry.subscribe, registry.account, registry.account);
  const defaultTabId = useSyncExternalStore(registry.subscribe, registry.defaultTab, registry.defaultTab);
  const snapshot = useAccountSnapshot(protocol);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [disclosure, setDisclosure] = useState<Disclosure>(null);
  const update = props.update;
  const searchTriggerRef = useRef<HTMLButtonElement | null>(null);
  const searchSurfaceRef = useRef<SymbolSearchSurfaceHandle | null>(null);
  /** 弹窗关掉后把焦点还给触发按钮;整页的焦点由页面栈自己还。 */
  const focusSearchTrigger = useCallback((): void => {
    const focus = (): void => { searchTriggerRef.current?.focus(); };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(focus);
    else focus();
  }, []);

  /*
   * 初始落点:提供方提名的 id(例如「发现」)> 注册顺序第一项。用户点过之后
   * `activeId` 优先,切换 tab 不会把选择抢回去。
   */
  const activeTab = tabs.find((tab) => tab.id === activeId)
    ?? tabs.find((tab) => tab.id === defaultTabId)
    ?? tabs[0];
  const activeIndex = activeTab === undefined ? -1 : tabs.indexOf(activeTab);

  /*
   * 已访问过的面板 id。面板外壳永远渲染(track 位移与 aria 关系都靠它),
   * 但内容只在「已访问 ∪ 相邻」时挂载:相邻是为了拖拽时邻居看得见,已访问是为了
   * 切回来不丢状态(不卸载 = 缓存)。
   */
  const [visited, setVisited] = useState<ReadonlySet<string>>(() => new Set<string>());
  useLayoutEffect(() => {
    if (activeTab === undefined) return;
    const id = activeTab.id;
    setVisited((previous) => (previous.has(id) ? previous : new Set(previous).add(id)));
  }, [activeTab]);

  const isMounted = (index: number, id: string): boolean =>
    Math.abs(index - activeIndex) <= 1 || visited.has(id);

  const idOf = useCallback((index: number): string => domId(base, `tab-${index}`), [base]);
  const panelIdOf = useCallback((index: number): string => domId(base, `panel-${index}`), [base]);

  /**
   * 把滚动位置写进页头与粘滞态。
   *
   * 视差挂在页头节点上,所以每帧只有页头那一行重算样式;粘滞态只在跨过阈值时
   * 写一次。两者都不经过 React。
   * @param top - `scrollTop`。
   */
  const writeScroll = useCallback((top: number): void => {
    pendingTopRef.current = top;
    const hero = heroRef.current;
    if (hero !== null) applyHeaderScroll(hero, top);
    const root = rootRef.current;
    if (root !== null) applySticky(root, top);
  }, []);

  /**
   * 一帧最多写一次:滚动事件在一帧里可能来好几个(触控板惯性),逐个写会引起
   * 多次样式重算。没有 rAF 时(测试/精简宿主)直接写。
   * @param top - `scrollTop`。
   */
  const scheduleScroll = useCallback((top: number): void => {
    pendingTopRef.current = top;
    if (typeof requestAnimationFrame !== 'function') { writeScroll(top); return; }
    if (frameRef.current !== undefined) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = undefined;
      writeScroll(pendingTopRef.current);
    });
  }, [writeScroll]);

  /** 切页时回到顶部:否则新 tab 的第一屏会落在被上一页滚过的位置。 */
  const resetScroll = useCallback((): void => {
    const node = rootRef.current;
    if (node === null) return;
    node.scrollTop = 0;
    if (frameRef.current !== undefined) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = undefined;
    }
    writeScroll(0);
  }, [writeScroll]);

  const selectTab = useCallback((id: string): void => {
    // 重复点当前 tab 不算一次切换;默认落点也不经过这里(所以不会被当成用户行为)。
    if (id !== activeTab?.id) props.report?.('ui.home.tab', { tab: id });
    setActiveId(id);
    resetScroll();
  }, [activeTab?.id, props.report, resetScroll]);

  const shift = useCallback((direction: -1 | 1): void => {
    if (activeIndex < 0) return;
    const next = tabs[activeIndex + direction];
    if (next === undefined) return;
    selectTab(next.id);
  }, [activeIndex, selectTab, tabs]);

  const toggle = useCallback((next: Exclude<Disclosure, null>): void => {
    setDisclosure((current) => (current === next ? null : next));
  }, []);

  /**
   * 打开搜索:窄屏压页面栈,宽屏开 symbol search 弹窗。
   *
   * 判定在点击时做一次,resize 不会把已经打开的面换掉;页面栈不可用时退回弹窗。
   */
  const openSearch = useCallback((): void => {
    searchSurfaceRef.current?.close();
    let surface: SymbolSearchSurfaceHandle | undefined;
    surface = openSymbolSearchSurface({
      title: (props.symbolT ?? t)('pick.title'),
      ...(props.pages === undefined ? {} : { pages: props.pages }),
      onClose: (info) => {
        if (searchSurfaceRef.current === surface) searchSurfaceRef.current = null;
        // 整页被详情页替换时焦点应落在新页上,不能再抢回触发按钮。
        if (info.mode === 'dialog') focusSearchTrigger();
      },
      render: ({ mode, close, pick }) => createElement(HomeSymbolSearch, {
        mode,
        t: props.symbolT ?? t,
        ...(props.locale === undefined ? {} : { locale: props.locale }),
        openInstrument: props.openInstrument ?? (() => false),
        onClose: close,
        pick,
      }),
    });
    searchSurfaceRef.current = surface;
  }, [focusSearchTrigger, props.locale, props.openInstrument, props.pages, props.symbolT, t]);

  useEffect(() => () => {
    searchSurfaceRef.current?.close();
    searchSurfaceRef.current = null;
  }, []);

  // 首帧同步一次:浏览器恢复滚动位置时不会先发一次 scroll。
  useEffect(() => {
    const node = rootRef.current;
    if (node !== null) writeScroll(scrollTopOf(node));
  }, [writeScroll]);

  // 卸载时把还没跑的那一帧撤掉,别再摸已经不在的节点。
  useEffect(() => () => {
    if (frameRef.current !== undefined) {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = undefined;
    }
  }, []);

  const onScroll = useCallback((event: ReactUIEvent<HTMLDivElement>): void => {
    scheduleScroll(scrollTopOf(event.currentTarget));
  }, [scheduleScroll]);

  const hasTabs = tabs.length > 0;

  return createElement('div', {
    ref: rootRef,
    className: 'dsh-invest-home-root',
    onScroll,
    'data-scrolled': 'false',
  },
  createElement('header', { className: 'dsh-invest-home-hero' },
    createElement('div', { className: 'dsh-invest-home-hero-inner', ref: heroRef },
      createElement(AccountAvatar, {
        snapshot,
        hasProvider: protocol !== undefined,
        open: disclosure === 'account',
        onToggle: () => { toggle('account'); },
        t,
      }),
      update === undefined ? null : createElement(UpdateButton, {
        update,
        t,
        ...(props.locale === undefined ? {} : { locale: props.locale }),
      }),
      /*
       * 搜索夹在头像与消息之间,吃掉中间剩余宽度。点击后按视口宽度分流:
       * 宽屏开 symbol search 弹窗,窄屏压页面栈的一整页。
       */
      createElement('button', {
        ref: searchTriggerRef,
        type: 'button',
        className: 'dsh-invest-home-search-trigger',
        'data-testid': 'home-search-trigger',
        'aria-label': t('search.open'),
        onClick: openSearch,
      },
      createElement(Search, {
        size: 16,
        strokeWidth: 1.75,
        'aria-hidden': true,
        className: 'dsh-invest-home-search-glyph',
      }),
      createElement('span', { className: 'dsh-invest-home-search-trigger-text' }, t('search.placeholder'))),
      createElement('button', {
        type: 'button',
        className: 'dsh-invest-home-icon',
        'aria-label': t('messages.open'),
        onClick: () => {
          const open = props.openMessages ?? openOutbox;
          open();
        },
      },
      createElement(Bell, { size: 17, strokeWidth: 1.75, 'aria-hidden': true }),
      unread > 0
        ? createElement('span', { className: 'dsh-invest-home-icon-badge', 'aria-hidden': true },
          unread > 99 ? '99+' : String(unread))
        : null))),

  update === undefined ? null : createElement(UpdateBanner, { update, t }),

  disclosure === 'account'
    ? createElement(AccountDialog, {
      t,
      ...(protocol === undefined ? {} : { protocol }),
      snapshot,
      ...(props.locale === undefined ? {} : { locale: props.locale }),
      ...(props.sessionId === undefined ? {} : { sessionId: props.sessionId }),
      ...(props.workspace === undefined ? {} : { workspace: props.workspace }),
      onClose: () => { setDisclosure(null); },
      onSignedIn: () => { setDisclosure(null); },
    })
    : null,

  hasTabs
    ? createElement(TabStrip, {
      tabs,
      activeId: activeTab?.id ?? '',
      onSelect: selectTab,
      label: t('tabs.label'),
      idOf,
      panelIdOf,
    })
    : null,

  hasTabs
    ? createElement(Pager, {
      index: activeIndex < 0 ? 0 : activeIndex,
      count: tabs.length,
      onShift: shift,
    }, tabs.map((tab, index) => createElement('div', {
      key: tab.id,
      id: panelIdOf(index),
      role: 'tabpanel',
      'aria-labelledby': idOf(index),
      className: 'dsh-invest-home-panel',
      'aria-hidden': tab.id === activeTab?.id ? undefined : true,
      tabIndex: tab.id === activeTab?.id ? 0 : -1,
      ref: (node: HTMLDivElement | null): void => {
        // 非当前页留在 track 上(滑动预览),但不可聚焦/点击。
        if (node !== null) node.inert = tab.id !== activeTab?.id;
      },
    }, isMounted(index, tab.id)
      ? (() => {
        const owner = {
          ...(props.locale === undefined ? {} : { locale: props.locale }),
          active: tab.id === activeTab?.id && pageVisible,
          ...(tab.id === activeTab?.id || Math.abs(index - activeIndex) > 1 ? {} : { warm: true }),
          ...(props.sessionId === undefined ? {} : { sessionId: props.sessionId }),
          ...(props.workspace === undefined ? {} : { workspace: props.workspace }),
          // 兼容旧契约:tab 仍收到 search,但首页不再往这里传非空词(搜索走浮层)。
          search: '',
          onSignIn: () => { setDisclosure('account'); },
        };
        return props.renderSlot === undefined
          ? createElement(tab.component, owner)
          : props.renderSlot('dsh-invest-home.tabs', owner, { only: tab.id }) as ReactElement;
      })()
      : null)))
    : createElement('div', { className: 'dsh-invest-home-empty' },
      createElement('div', { className: 'dsh-invest-home-empty-title' }, t('tabs.empty')),
      createElement('div', { className: 'dsh-invest-home-empty-hint' }, t('tabs.emptyHint')),
      props.onRestartGuide === undefined
        ? null
        : createElement('button', {
          type: 'button',
          className: 'dsh-invest-home-empty-action',
          onClick: props.onRestartGuide,
        }, t('tabs.emptyAction'))));
}
