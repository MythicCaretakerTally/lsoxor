/**
 * 浏览器半入口:核心「投资」tab 里的**首页**一级页面,以及它对外开的东西。
 *
 * ## 首页是导航组里的一项,不是独立 tab
 *
 * 与自选/资产同形:通过 `ctx.invest.nav.register` 挂进核心的导航组,order 0 ——
 * 它是打开投资面板时的默认落点。本包不注册右侧栏 tab,也不抢宿主的任何席位。
 *
 * ## 对外三样
 *
 *  · **tablist 席位** `dsh-invest-home.tabs`(list):下游插件注册 tab 条目,
 *    首页自己画 tablist 与面板;
 *  · **发现面席位** `dsh-invest-home.discover`(single):默认卡片容器以 priority
 *    1000 兜底,下游用更低的 priority 整页替换;同一个 overlay 条目还声明了卡片与
 *    卡片详情两个 list 席位;
 *  · **榜单席位** `dsh-invest-home.rankings`(list):一条榜一个条目,描述符挂在
 *    注册组件的 `.ranking` 上;
 *  · **服务面** `ctx.investHome`:登录协议 + 布局订阅/保存 + 搜索来源注册。
 *
 * 首页**自己**注册内建 `discover`(order 30)、`hot`(order 40)与 `guide`(order 50)
 * 三个 tab,priority 都是 -1:旧版 viben 也注册同 id 的条目(priority 0),按席位规则
 * 被内建的遮蔽;旧首页 + 新 viben 则只剩 viben 那一条。关注/推荐仍归 provider(10 / 20)。
 * 引导 tab 讲的是「用 DSH 创造模式给投资面板加页面」,「在创造模式里打开」走核心的
 * `startCreatorSession`(新建空白会话 + 创造模式 + 预填提示词)。
 *
 * ## 静态 inject 只有 `slots`
 *
 * 与核心同一条判据:`slots` 是外壳核心服务,任何部署都有;`locale` / `invest`
 * 都可能晚到或不存在,一律动态注入 + 形状再证。缺了只降级。
 *
 * @module dsh-invest-home/client
 */

import type { HomeOpenTarget } from '../shared/cards.ts';
import { createElement, type ReactElement } from 'react';
import { startCreatorSession } from 'dsh-invest/client';
import type { InvestPagesApi } from 'dsh-invest/client/service';
import { createHomeCardPage } from './pages/card-page.tsx';
import { House } from 'lucide-react';
import type { InstrumentDetailFace, InvestDataApi, InvestNavPageProps } from 'dsh-invest/client/service';
import { createInvestHomeRegistry } from './account.ts';
import {
  HOME_CARD_DETAILS_SLOT,
  HOME_CARDS_SLOT,
  HOME_DISCOVER_SLOT,
  HOME_NAV_ID,
  HOME_RANKINGS_SLOT,
  HOME_SLOT_OWNER_ID,
  HOME_TABS_SLOT,
  NAMESPACE,
  OVERLAY_SLOT,
} from './constants.ts';
import { GuidePage } from './guide/page.tsx';
import { HomePage } from './components/home-page.tsx';
import { DiscoverContainer } from './discover/container.tsx';
import { createSearchHub, registerCatalogSearch } from './discover/search.ts';
import {
  DEFAULT_DISCOVER_SURFACE_PRIORITY,
  DiscoverShell,
} from './discover/shell.tsx';
import { createLayoutHub, dataFaceOf } from './discover/use-layout.ts';
import { HotRankCard } from './discover/cards/hot-rank.tsx';
import { TodayCard, TodayDetail } from './discover/cards/today.tsx';
import { HotStocksCard, HotStocksDetail } from './discover/cards/hot-stocks.tsx';
import { HotSectorsCard, HotSectorsDetail } from './discover/cards/hot-sectors.tsx';
import { LimitUpCard, LimitUpDetail } from './discover/cards/limit-up.tsx';
import { CapitalFlowCard, CapitalFlowDetail } from './discover/cards/capital-flow.tsx';
import { CalendarCard, CalendarDetail } from './discover/cards/calendar.tsx';
import { TurnoverCard, TurnoverDetail } from './discover/cards/turnover.tsx';
import { GlobalCard, GlobalDetail } from './discover/cards/global.tsx';
import { ensureCardStyles } from './discover/cards/styles.ts';
import { RankingPage } from './rankings/page.tsx';
import { homeRankingBuiltins } from './rankings/builtin.ts';
import type { HomeCardProps } from '../shared/cards.ts';
import type { HomeCardDetailProps } from './discover/detail-props.ts';
import { fullCardId } from '../shared/card-id.ts';
import {
  createLocaleSource,
  DICT_EN,
  DICT_ZH,
  translateWith,
  type LocaleSource,
} from './i18n.ts';
import { asRecord, localeFaceOf, navFaceOf, reportFaceOf, slotsOf, updateFaceOf } from './services.ts';
import { entrySeated } from './slots.ts';
import { ensureStyles } from './styles.ts';
import type { InvestHomeTabProps } from './tab.ts';
import type { ClientCtx, InvestHomeService, SlotsLike } from './types.ts';

/** Cordis 插件名。 */
export const name = 'dsh-invest-home';

/** 静态依赖:只有外壳核心服务。 */
export const inject = ['slots'];

/** 内建发现 tab 的 id(与旧版 viben 的 `discover` 同名,靠 priority 遮蔽而不是换名字)。 */
const DISCOVER_TAB_ID = 'discover';

/**
 * `ctx.investHome` 的能力清单。
 *
 * 只增不减:消费方用 `includes()` 探测,删一项等于让旧界面静默降级。
 */
const INVEST_HOME_FEATURES: readonly string[] = Object.freeze([
  'cards',
  'cardDetails',
  'surfaces',
  'rankings',
  'search',
  'layout',
]);

/** 已经挂过本插件的**宿主**。 */
const mountedHosts = new WeakSet<object>();

/** 首页图标(行内图标库组件,不依赖宿主图标包)。 */
function homeIcon(size: number, selected: boolean): ReactElement {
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
      d: 'M11.3 1.8a1 1 0 0 1 1.4 0l9 8.1a1 1 0 0 1-1.4 1.5L19 10.3V20a2 2 0 0 1-2 2h-3.5v-5.5a1.5 1.5 0 0 0-3 0V22H7a2 2 0 0 1-2-2v-9.7l-1.3 1.1a1 1 0 1 1-1.4-1.5l9-8.1Z',
    }));
  }
  return createElement(House, {
    size,
    strokeWidth: 1.75,
    'aria-hidden': 'true',
    style: { flex: 'none' },
  });
}

/**
 * 造导航页组件。
 * @param deps - 席位面、登录协议注册表、搜索来源注册表与语言面。
 * @returns 导航页组件。
 */
function makeHomeNavPage(deps: {
  readonly slots: SlotsLike;
  readonly registry: ReturnType<typeof createInvestHomeRegistry>;
  readonly localeSource: LocaleSource;
  /** 宿主页面栈;窄屏的搜索页要用它。 */
  readonly pages?: InvestPagesApi;
  /** 打开标的详情(symbol search 选中后跳转)。 */
  readonly openInstrument?: (target: HomeOpenTarget, template?: string, name?: string) => boolean;
  /** 插件更新面;核心老一点时缺席,首页只是不画那个按钮。 */
  readonly update?: import('./types.ts').InvestUpdateFace;
  readonly onRestartGuide?: () => void;
  readonly report?: (event: string, fields: Record<string, string | number | boolean>) => void;
}): (props: InvestNavPageProps) => ReactElement {
  return function HomeNavPage(props: InvestNavPageProps): ReactElement {
    return createElement(HomePage, {
      slots: deps.slots,
      registry: deps.registry,
      localeSource: deps.localeSource,
      symbolT: props.t,
      ...(deps.pages === undefined ? {} : { pages: deps.pages }),
      ...(deps.openInstrument === undefined ? {} : { openInstrument: deps.openInstrument }),
      ...(deps.update === undefined ? {} : { update: deps.update }),
      ...(props.locale === undefined ? {} : { locale: props.locale }),
      ...(props.sessionId === undefined ? {} : { sessionId: props.sessionId }),
      ...(props.workspace === undefined ? {} : { workspace: props.workspace }),
      ...(props.renderSlot === undefined ? {} : { renderSlot: props.renderSlot }),
      ...(deps.onRestartGuide === undefined ? {} : { onRestartGuide: deps.onRestartGuide }),
      ...(deps.report === undefined ? {} : { report: deps.report }),
    });
  };
}

/** 一句异常文本(只用于诊断)。 */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 内建发现 tab 的标题。
 *
 * 标题跟随 `dsh-invest-home` 字典的 `tab.discover`;语言面缺席时走本地默认字典
 * (英文),不会把 key 漏到界面上。
 * @param localeSource - 语言面持有者。
 * @returns 标题 thunk。
 */
function discoverTabLabel(localeSource: LocaleSource): () => string {
  return () => translateWith(localeSource, 'tab.discover');
}

/**
 * 形状再证核心的标的详情面。
 * @param invest - `ctx.invest` 原始值。
 * @returns 合法的详情面;缺失或形状不符时 undefined。
 */
function instrumentDetailOf(invest: unknown): InstrumentDetailFace | undefined {
  const detail = asRecord(asRecord(invest)?.['instrumentDetail']);
  if (detail === null || typeof detail['open'] !== 'function') return undefined;
  return detail as unknown as InstrumentDetailFace;
}

/** 发现面拿到的两个外部打开动作(都是失败开放:没有对应服务时返回 false)。 */
interface DiscoverOpeners {
  openInstrument(target: HomeOpenTarget, template?: string, name?: string): boolean;
  openPage(pageId: string): boolean;
}

/**
 * 用核心的详情/导航服务造打开动作。
 *
 * 卡片详情栈**不在**这里:它归发现面外壳(`discover/shell.tsx`),因为栈要进 React
 * 状态并复用发现面的 DOM(焦点/滚动)。这里只造两条离开首页的动作;`openCardDetail`
 * 的 target 回退由外壳用同一对 `openInstrument` / `openPage` 完成,绝不把卡片 id
 * (`<plugin>:<local>`)猜成标的 id 打开 —— 两者同形但语义不同。
 * @param invest - `ctx.invest` 原始值。
 * @returns 两个打开动作。
 */
function makeDiscoverOpeners(invest: unknown): DiscoverOpeners {
  const detail = instrumentDetailOf(invest);
  const coreOpen = asRecord(invest)?.['openInstrument'];
  const nav = navFaceOf(invest)?.nav;
  return {
    openInstrument(target, template, name) {
      if (target.ticker.trim() === '') return false;
      if (typeof coreOpen === 'function') {
        try {
          return (coreOpen as (value: HomeOpenTarget, tpl?: string, display?: string) => boolean)(target, template, name) === true;
        } catch {
          return false;
        }
      }
      if (detail === undefined) return false;
      try {
        void Promise.resolve(detail.open({
          ...target,
          ...(template === undefined ? {} : { template }),
          ...(name === undefined ? {} : { name }),
        })).catch(() => undefined);
        return true;
      } catch {
        return false;
      }
    },
    openPage(pageId) {
      if (nav === undefined || typeof pageId !== 'string' || pageId === '') return false;
      try {
        return nav.show(pageId) === true;
      } catch {
        return false;
      }
    },
  };
}

/**
 * 造内建发现 tab 的组件。
 * @param deps - 席位面、数据面与打开动作。
 * @returns tab 组件。
 */
function makeDiscoverTabPage(deps: {
  readonly slots: SlotsLike;
  readonly data: InvestDataApi;
  readonly openers: DiscoverOpeners;
  readonly pages?: InvestPagesApi;
}): (props: InvestHomeTabProps) => ReactElement {
  return function DiscoverTab(props: InvestHomeTabProps): ReactElement {
    return createElement(DiscoverShell, {
        active: props.active,
        slots: deps.slots,
        ...(props.locale === undefined ? {} : { locale: props.locale }),
        ...(props.sessionId === undefined ? {} : { sessionId: props.sessionId }),
        ...(props.workspace === undefined ? {} : { workspace: props.workspace }),
        data: deps.data,
        ...(props.renderSlot === undefined ? {} : { renderSlot: props.renderSlot }),
        openInstrument: deps.openers.openInstrument,
        openPage: deps.openers.openPage,
        ...(deps.pages === undefined ? {} : { pages: deps.pages }),
    });
  };
}

/** 没有数据面时的发现 tab:只说明它缺什么,不假装有内容。 */
function UnavailableDiscoverTab(): ReactElement {
  return createElement('div', { className: 'dsh-invest-home-discover-unavailable' }, '数据面不可用');
}

/**
 * 声明挂在 overlay 上的子席位(目前只有卡片详情)。
 *
 * 挂到宿主的 `shell.overlay` 上:那是一个 list 席位(宿主一定有),条目本身返回
 * `null`、什么都不画,只把子席位写进 `children` 表。宿主的席位核心要求「先声明后
 * 注册」,而首页不是宿主画的席位 —— 这是在不改核心/不占席位的前提下拿到一张空表
 * 的办法。
 *
 * 失败只告警:首页仍能渲染自己的空状态,只是下游注入不进来。
 * @param ctx - 插件 context。
 * @param slots - 席位面。
 * @param warn - 诊断出口。
 */
function declareHomeSlots(ctx: ClientCtx, slots: SlotsLike, warn: (message: string) => void): void {
  try {
    ctx.effect(() => slots.inject(OVERLAY_SLOT, () => {
      if (entrySeated(slots, OVERLAY_SLOT, HOME_SLOT_OWNER_ID)) return undefined;
      try {
        return slots.register({
          name: OVERLAY_SLOT,
          id: HOME_SLOT_OWNER_ID,
          children: {
            [HOME_CARD_DETAILS_SLOT]: { kind: 'list', scope: 'root' },
          },
        }, () => null);
      } catch (error) {
        warn(`首页席位声明被拒(下游注入不可用):${messageOf(error)}`);
        return undefined;
      }
    }), 'dsh-invest-home: home slots');
  } catch (error) {
    warn(`首页席位注入失败(下游注入不可用):${messageOf(error)}`);
  }
}

/**
 * 注册默认发现面(priority 1000 的兜底条目)。
 *
 * 默认面是 masonry 卡片容器({@link DiscoverContainer});外壳在布局首帧之后把
 * `config` / `components` 一起交给它。条目**不带 id**(宿主的 single 席位只定义
 * priority):发现面外壳把「无 id」当作默认面的标记,逃生口据此在替换面还注册着
 * 的时候也能找回它。
 * @param ctx - 插件 context。
 * @param slots - 席位面。
 * @param warn - 诊断出口。
 */
function registerDefaultDiscoverSurface(
  ctx: ClientCtx,
  slots: SlotsLike,
  warn: (message: string) => void,
): void {
  try {
    ctx.effect(() => slots.inject(HOME_DISCOVER_SLOT, () => {
      try {
        return slots.register({
          name: HOME_DISCOVER_SLOT,
          priority: DEFAULT_DISCOVER_SURFACE_PRIORITY,
          children: {
            'dsh-invest-home.cards': { kind: 'list', scope: 'root' },
          },
        }, DiscoverContainer);
      } catch (error) {
        warn(`默认发现面注册被拒(发现 tab 只剩占位):${messageOf(error)}`);
        return undefined;
      }
    }), 'dsh-invest-home: default discover surface');
  } catch (error) {
    warn(`默认发现面注入失败(发现 tab 只剩占位):${messageOf(error)}`);
  }
}

/**
 * 注册内建发现 tab。
 * @param ctx - 插件 context。
 * @param registry - 登录协议注册表(顺带提名默认 tab)。
 * @param slots - 席位面。
 * @param component - tab 组件。
 * @param label - 标题 thunk。
 * @param warn - 诊断出口。
 * @returns 撤销函数;席位还没声明时由 `slots.inject` 在声明后自动执行。
 */
function registerDiscoverTab(
  ctx: ClientCtx,
  registry: ReturnType<typeof createInvestHomeRegistry>,
  slots: SlotsLike,
  component: (props: InvestHomeTabProps) => ReactElement,
  label: () => string,
  warn: (message: string) => void,
): () => void {
  try {
    return slots.inject(HOME_TABS_SLOT, () => {
      let disposeTab: (() => void) | undefined;
      let disposeDefault: (() => void) | undefined;
      try {
        disposeTab = slots.register({
          name: HOME_TABS_SLOT,
          id: DISCOVER_TAB_ID,
          order: 30,
          priority: -1,
          label,
          children: {
            [HOME_DISCOVER_SLOT]: { kind: 'single', scope: 'root' },
          },
        }, component);
        // 首页提名自己的发现 tab 作为初始落点;用户点过别的 tab 之后选择优先。
        disposeDefault = registry.setDefaultTab(DISCOVER_TAB_ID);
      } catch (error) {
        warn(`内建发现 tab 注册被拒:${messageOf(error)}`);
      }
      return () => {
        if (typeof disposeDefault === 'function') disposeDefault();
        if (typeof disposeTab === 'function') disposeTab();
      };
    });
  } catch (error) {
    warn(`内建发现 tab 席位注入失败:${messageOf(error)}`);
    return () => undefined;
  }
}

/** 一个席位条目:卡片与详情各有一套 props,注册面只收组件本身。 */
interface SeatedEntry<P> {
  readonly id: string;
  readonly component: (props: P) => ReactElement;
}

/**
 * 往 list 席位里补注册条目,跳过账本里已经坐着的 id。
 * @param ctx - 插件 context。
 * @param slots - 席位面。
 * @param slot - 席位名。
 * @param entries - 待注册条目。
 * @param label - effect 名与诊断前缀。
 * @param warn - 诊断出口。
 */
function registerSeatedEntries<P>(
  ctx: ClientCtx,
  slots: SlotsLike,
  slot: string,
  entries: readonly SeatedEntry<P>[],
  label: string,
  warn: (message: string) => void,
): void {
  try {
    ctx.effect(() => slots.inject(slot, () => {
      const disposers: Array<() => void> = [];
      for (const entry of entries) {
        if (entrySeated(slots, slot, entry.id)) continue;
        try {
          disposers.push(slots.register({ name: slot, id: entry.id }, entry.component));
        } catch (error) {
          warn(`${label} 注册被拒(${entry.id}):${messageOf(error)}`);
        }
      }
      return () => {
        for (const dispose of disposers.reverse()) {
          try {
            dispose();
          } catch {
            /* 已清理 */
          }
        }
      };
    }), label);
  } catch (error) {
    warn(`${label} 注入失败:${messageOf(error)}`);
  }
}

/**
 * 注册首页自己的卡片与详情组件(元数据在宿主半的 `register` 里)。
 *
 * 与下游卡片走同一条席位路径,id 与宿主的注册对齐;想换掉它们就注册同 id 的组件。
 * @param ctx - 插件 context。
 * @param slots - 席位面。
 * @param warn - 诊断出口。
 */
function registerHomeCards(
  ctx: ClientCtx,
  slots: SlotsLike,
  warn: (message: string) => void,
): void {
  const owner = ctx.fiber?.name ?? 'dsh-invest-home';
  registerSeatedEntries<HomeCardProps>(ctx, slots, HOME_CARDS_SLOT, [
    { id: fullCardId(owner, 'today'), component: TodayCard },
    { id: fullCardId(owner, 'hot'), component: HotRankCard },
    { id: fullCardId(owner, 'hot-stocks'), component: HotStocksCard },
    { id: fullCardId(owner, 'hot-sectors'), component: HotSectorsCard },
    { id: fullCardId(owner, 'limit-up'), component: LimitUpCard },
    { id: fullCardId(owner, 'capital-flow'), component: CapitalFlowCard },
    { id: fullCardId(owner, 'calendar'), component: CalendarCard },
    { id: fullCardId(owner, 'turnover'), component: TurnoverCard },
    { id: fullCardId(owner, 'global'), component: GlobalCard },
  ], 'dsh-invest-home: home card components', warn);
  registerSeatedEntries<HomeCardDetailProps>(ctx, slots, HOME_CARD_DETAILS_SLOT, [
    { id: fullCardId(owner, 'today'), component: TodayDetail },
    { id: fullCardId(owner, 'hot-stocks'), component: HotStocksDetail },
    { id: fullCardId(owner, 'hot-sectors'), component: HotSectorsDetail },
    { id: fullCardId(owner, 'limit-up'), component: LimitUpDetail },
    { id: fullCardId(owner, 'capital-flow'), component: CapitalFlowDetail },
    { id: fullCardId(owner, 'calendar'), component: CalendarDetail },
    { id: fullCardId(owner, 'turnover'), component: TurnoverDetail },
    { id: fullCardId(owner, 'global'), component: GlobalDetail },
  ], 'dsh-invest-home: home card details', warn);
}

/** 热榜 tab 的 id：沿用旧 id，用户看到的入口名仍是「热榜」。 */
const RANKING_TAB_ID = 'hot';

/** 引导 tab 的 id。 */
const GUIDE_TAB_ID = 'guide';

/**
 * 造热榜 tab 的组件。
 * @param deps - 席位面、数据面与打开动作。
 * @returns tab 组件。
 */
function makeRankingTabPage(deps: {
  readonly slots: SlotsLike;
  readonly data?: InvestDataApi;
  readonly openers: DiscoverOpeners;
}): (props: InvestHomeTabProps) => ReactElement {
  const RankingTab = function RankingTab(props: InvestHomeTabProps): ReactElement {
    return createElement(RankingPage, {
      slots: deps.slots,
      ...(deps.data === undefined ? {} : { data: deps.data }),
      active: props.active,
      ...(props.locale === undefined ? {} : { locale: props.locale }),
      openInstrument: deps.openers.openInstrument,
    });
  };
  return RankingTab;
}

/**
 * 注册热榜 tab（order 40），并在自己的条目里声明榜单席位。
 * @param ctx - 插件 context。
 * @param slots - 席位面。
 * @param component - tab 组件。
 * @param label - 标题 thunk。
 * @param warn - 诊断出口。
 * @returns 撤销函数。
 */
function registerRankingTab(
  ctx: ClientCtx,
  slots: SlotsLike,
  component: (props: InvestHomeTabProps) => ReactElement,
  label: () => string,
  warn: (message: string) => void,
): () => void {
  try {
    return slots.inject(HOME_TABS_SLOT, () => {
      if (entrySeated(slots, HOME_TABS_SLOT, RANKING_TAB_ID)) return undefined;
      try {
        return slots.register({
          name: HOME_TABS_SLOT,
          id: RANKING_TAB_ID,
          order: 40,
          priority: -1,
          label,
          children: {
            [HOME_RANKINGS_SLOT]: { kind: 'list', scope: 'root' },
          },
        }, component);
      } catch (error) {
        warn(`热榜 tab 注册被拒:${messageOf(error)}`);
        return undefined;
      }
    });
  } catch (error) {
    warn(`热榜 tab 席位注入失败:${messageOf(error)}`);
    return () => undefined;
  }
}

/**
 * 造引导 tab 的组件：用创造模式给投资面板加页面。
 * @param deps - 新建任务的入口与行为上报。
 * @returns tab 组件。
 */
function makeGuideTabPage(deps: {
  readonly report?: (event: string, fields: Record<string, string | number | boolean>) => void;
}): (props: InvestHomeTabProps) => ReactElement {
  return function GuideTab(props: InvestHomeTabProps): ReactElement {
    return createElement(GuidePage, {
      startCreator: startCreatorSession,
      ...(props.locale === undefined ? {} : { locale: props.locale }),
      ...(deps.report === undefined ? {} : { report: deps.report }),
    });
  };
}

/**
 * 注册引导 tab（order 50）。
 *
 * 引导页不声明子席位：它讲的是「让创造模式写新页面」，不接收下游条目。
 * @param ctx - 插件 context。
 * @param slots - 席位面。
 * @param component - tab 组件。
 * @param label - 标题 thunk。
 * @param warn - 诊断出口。
 * @returns 撤销函数。
 */
function registerGuideTab(
  ctx: ClientCtx,
  slots: SlotsLike,
  component: (props: InvestHomeTabProps) => ReactElement,
  label: () => string,
  warn: (message: string) => void,
): () => void {
  try {
    return slots.inject(HOME_TABS_SLOT, () => {
      if (entrySeated(slots, HOME_TABS_SLOT, GUIDE_TAB_ID)) return undefined;
      try {
        return slots.register({
          name: HOME_TABS_SLOT,
          id: GUIDE_TAB_ID,
          order: 50,
          priority: -1,
          label,
        }, component);
      } catch (error) {
        warn(`引导 tab 注册被拒:${messageOf(error)}`);
        return undefined;
      }
    });
  } catch (error) {
    warn(`引导 tab 席位注入失败:${messageOf(error)}`);
    return () => undefined;
  }
}

/**
 * 注册首页自己的榜单条目（同花顺人气 + 期货四家）。
 * @param ctx - 插件 context。
 * @param slots - 席位面。
 * @param warn - 诊断出口。
 */
function registerHomeRankings(ctx: ClientCtx, slots: SlotsLike, warn: (message: string) => void): void {
  const builtins = homeRankingBuiltins();
  try {
    ctx.effect(() => slots.inject(HOME_RANKINGS_SLOT, () => {
      const disposers: Array<() => void> = [];
      for (const { entry, component } of builtins) {
        if (entrySeated(slots, HOME_RANKINGS_SLOT, entry.id)) continue;
        try {
          disposers.push(slots.register({
            name: HOME_RANKINGS_SLOT,
            id: entry.id,
            order: entry.order ?? 0,
          }, component));
        } catch (error) {
          warn(`内置榜单注册被拒(${entry.id}):${messageOf(error)}`);
        }
      }
      return () => {
        for (const dispose of disposers.reverse()) {
          try {
            dispose();
          } catch {
            /* 已清理 */
          }
        }
      };
    }), 'dsh-invest-home: ranking builtins');
  } catch (error) {
    warn(`内置榜单注入失败:${messageOf(error)}`);
  }
}

/**
 * 浏览器半入口。
 * @param ctx - 浏览器插件上下文。
 */
export function apply(ctx: ClientCtx): void {
  ensureStyles();
  ensureCardStyles();
  const slots = slotsOf(ctx);
  if (slots === undefined) {
    console.warn('[dsh-invest-home] slots 形状不符,首页未注册。');
    return;
  }
  if (mountedHosts.has(slots)) {
    console.info('[dsh-invest-home] 本页已挂载过本插件,跳过重复注册。');
    return;
  }
  if (typeof ctx.inject !== 'function') {
    console.warn('[dsh-invest-home] ctx.inject 不可用,首页未注册。');
    return;
  }
  mountedHosts.add(slots);
  ctx.effect(() => () => { mountedHosts.delete(slots); }, 'dsh-invest-home: mount guard');

  const localeSource: LocaleSource = createLocaleSource();
  const t = (key: string, params?: Record<string, string | number>): string =>
    translateWith(localeSource, key, params);
  const warn = (message: string): void => { console.warn(`[dsh-invest-home] ${message}`); };
  const registry = createInvestHomeRegistry(warn);
  // 数据面要到 invest 到位才可能有;hub 先造空壳,布局订阅/保存方法一开始就可以给。
  const layoutHub = createLayoutHub();
  // 搜索来源注册表同理:头部的浮层先拿到空表,默认目录来源在 invest 到位后补上。
  const searchHub = createSearchHub();

  /*
   * 对外服务面:登录协议(原有)+ 发现面/布局/搜索(本轮新增)。provide 失败只意味着
   * 下游挂不上来 —— 首页仍然完整,所以只报一句、不抛。
   */
  const investHome: InvestHomeService = {
    ...registry,
    features: INVEST_HOME_FEATURES,
    subscribeLayout: (listener) => layoutHub.subscribe(listener),
    saveLayout: (patch) => layoutHub.save(patch),
    registerSearch: (provider) => searchHub.register(provider),
  };
  if (typeof ctx.provide !== 'function') {
    console.warn('[dsh-invest-home] ctx.provide 不可用,下游插件拿不到 ctx.investHome(首页不受影响)。');
  } else {
    try {
      ctx.provide('investHome', investHome);
    } catch (error) {
      console.warn(`[dsh-invest-home] ctx.investHome 注册被拒(下游插件挂不上来):${String(error)}`);
    }
  }

  declareHomeSlots(ctx, slots, warn);
  registerDefaultDiscoverSurface(ctx, slots, warn);

  // 语言:注册字典 + 把服务面交给界面。缺了走本地默认语言。
  ctx.inject(['locale'], (injected) => {
    const face = localeFaceOf(injected.get('locale'));
    if (face === undefined) {
      console.warn('[dsh-invest-home] locale 形状不符,界面回退默认语言。');
      return;
    }
    localeSource.set(face);
    let disposeDictionaries = (): void => { /* 未注册成功时无事可撤 */ };
    try {
      disposeDictionaries = face.register(NAMESPACE, { zh: DICT_ZH, en: DICT_EN });
    } catch (error) {
      console.warn(`[dsh-invest-home] 字典注册被拒(界面回退默认语言):${String(error)}`);
    }
    return () => {
      localeSource.set(undefined);
      disposeDictionaries();
    };
  });

  // 导航组:首页是第一个一级页面;顺带注册内建发现 tab。
  ctx.inject(['invest'], (injected) => {
    const invest = injected.get('invest');
    // 数据面挂在 workbench 服务的 `data` 上(`invest.data`),不是服务本身。
    const data = dataFaceOf(asRecord(invest)?.['data']);
    layoutHub.attach(data);

    const nav = navFaceOf(invest);
    if (nav === undefined) {
      console.warn('[dsh-invest-home] invest 形状不符,首页挂不进导航组。');
      return;
    }
    if (!nav.features.includes('nav')) {
      console.warn('[dsh-invest-home] 核心没有 nav 能力面:首页挂不进导航组。');
      return;
    }

    const openers = makeDiscoverOpeners(invest);
    const pages = asRecord(asRecord(invest)?.['pages']) !== null
      ? (asRecord(invest)?.['pages'] as unknown as InvestPagesApi)
      : undefined;
    const updateFace = updateFaceOf(invest);
    const report = reportFaceOf(invest);
    let disposeNav: (() => void) | undefined;
    try {
      disposeNav = nav.nav.register({
        id: HOME_NAV_ID,
        order: 0,
        title: () => t('nav.title'),
        description: () => t('nav.description'),
        icon: (size: number, selected) => homeIcon(size, selected),
        component: makeHomeNavPage({
          slots,
          registry,
          localeSource,
          ...(pages === undefined ? {} : { pages }),
          openInstrument: openers.openInstrument,
          ...(updateFace === undefined ? {} : { update: updateFace }),
          ...(report === undefined ? {} : { report }),
          onRestartGuide: () => {
            const raw = invest as { onboarding?: { request?: () => void } } | undefined;
            raw?.onboarding?.request?.();
          },
        }),
      });
      console.info(`[dsh-invest-home] 首页已注册到导航组(${HOME_NAV_ID})。`);
    } catch (error) {
      console.warn(`[dsh-invest-home] 首页注册被拒:${String(error)}`);
    }
    const component = data === undefined
      ? UnavailableDiscoverTab
      : makeDiscoverTabPage({
          slots,
          data,
          openers,
          ...(pages === undefined ? {} : { pages }),
        });
    let disposeHomeCardPage = (): void => { /* 没有页面栈时无事可撤 */ };
    if (data !== undefined && pages !== undefined) {
      try {
        disposeHomeCardPage = pages.register({
          kind: 'home-card',
          sharedId: (params) => `card-${params.cardId}-title`,
          component: createHomeCardPage({ slots, data, openInstrument: openers.openInstrument, openPage: openers.openPage }),
        });
      } catch (error) {
        warn(`home-card 页面注册被拒(详情退回 target 回退):${messageOf(error)}`);
      }
    }
    const disposeDiscoverTab = registerDiscoverTab(
      ctx,
      registry,
      slots,
      component,
      discoverTabLabel(localeSource),
      warn,
    );

    const disposeRankingTab = registerRankingTab(
      ctx,
      slots,
      makeRankingTabPage({ slots, ...(data === undefined ? {} : { data }), openers }),
      () => translateWith(localeSource, 'tab.hot'),
      warn,
    );
    const disposeGuideTab = registerGuideTab(
      ctx,
      slots,
      makeGuideTabPage({ ...(report === undefined ? {} : { report }) }),
      () => translateWith(localeSource, 'tab.guide'),
      warn,
    );
    registerHomeRankings(ctx, slots, warn);
    registerHomeCards(ctx, slots, warn);

    /*
     * 默认搜索来源 = 核心目录索引。`registerCatalogSearch` 给它一个兜底 order,
     * 社区源(例如 viben)注册更小的 order 就能整条覆盖。
     *
     * 标的详情面在 invest 到位时读一次:没有它时结果仍然展示但全部 disabled ——
     * 点开一个打不开的标的比不显示它更糟。
     */
    const hasInstrumentDetail = instrumentDetailOf(invest) !== undefined;
    let disposeSearch = (): void => { /* 未注册成功时无事可撤 */ };
    try {
      disposeSearch = registerCatalogSearch(searchHub, hasInstrumentDetail
        ? { openInstrument: openers.openInstrument }
        : {});
    } catch (error) {
      warn(`内置搜索来源注册被拒(搜索浮层只剩说明):${messageOf(error)}`);
    }

    return () => {
      disposeSearch();
      disposeHomeCardPage();
      disposeGuideTab();
      disposeRankingTab();
      disposeDiscoverTab();
      if (typeof disposeNav === 'function') disposeNav();
    };
  });
}

export type { InvestNavPageProps };
