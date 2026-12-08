/**
 * dsh-invest 浏览器半入口:注册官方右侧栏 tab(类型 + 正文 + 标题),
 * 并把语言与偏好两条可选能力接上。
 *
 * 注册路径(照 dsh-client-ui-sidebar-right 的公开两阶段):
 *   1. `ctx.inject(['sidebarRightTabs'], …)` 等服务到位后,
 *      `tabs.register({ id, kind, title, guide })` —— 类型声明;
 *   2. `ctx.slots.inject('sidebar.right.pane.tab', …)` → `slots.register(…, Body)` —— 正文;
 *   3. `sidebar.right.pane.tab.title` 席位 —— chip 上的图标 + 名字。
 *
 * ## 静态 inject 里为什么只有 `slots`
 *
 * cordis 的静态 `inject` 只有「必需」一种语义:声明了就**必须等到位**,而等待本身
 * 会挡住整条客户端启动链(表现是整个 Web UI 起不来)。所以判据是「这个服务是不是
 * **外壳核心**、在任何部署里都一定在」:
 *   · `slots` —— 是。界面在它就一定在,所以它留在静态 `inject` 里,这样
 *     `ctx.slots` 是**合法**的属性访问(cordis 会拒绝访问未声明的服务属性);
 *   · `sidebarRightTabs` —— 否。真会来,只是比我们的 `apply` 晚;
 *   · `locale` / `configForms` —— 否。它们来自另外的插件包(语言、设置),
 *     一个精简过的部署完全可能没有。
 *
 * 后三类一律走动态 `ctx.inject`。三种写法的取舍:
 *   · 静态 inject ⇒ 太硬(服务不来就一起挂);
 *   · `ctx.get()` 采样一次 ⇒ 太早(服务晚到就永远不接,且不报错);
 *   · `ctx.inject([...], cb)` ⇒ 正好:到了就接,不来就什么都不做,不阻塞本插件激活。
 *
 * ## 二次挂载守卫
 *
 * 见 `services.ts` 的 `entrySeated` 与 `tabTypeSeated`。没有它们,同一个 bundle 被
 * 挂两次会让每个席位画两遍 —— client-plugin runner 为每次注册强制分配新的
 * shadowing priority,所以注册表自带的同 id 去重在跨挂载时永远不触发。
 *
 * **两条账本要分开探**:正文/标题在席位账本里(tab 的 keyed 会话席位塌掉时会
 * 整席消失),tab 类型在 `sidebarRightTabs` 的注册表里(不受席位声明影响)。
 * 只探席位会在「类型还在、席位暂时空着」的窗口里重复注册类型,宿主抛错。
 * @module dsh-invest/client
 */

import { createElement, Fragment, type ReactElement } from 'react';
import { CandlestickChart, TrendingUp, Wallet } from 'lucide-react';
import { ChartNavFill, StrategyNavFill } from './components/nav-fill-icons.tsx';
import { BUILD_STAMP } from '../shared/about.ts';
import type { LocaleId } from '../shared/locale.ts';
import { ChartTabsPage } from './components/chart-tabs-page.tsx';
import { ChartQuickSwitch } from './components/chart-quick-switch.tsx';
import { TradingWorkspacePage } from './components/trading-workspace-page.tsx';
import { InvestTab } from './components/invest-tab.tsx';
import { SessionBindingChip, type SessionBindingChipProps } from './components/session-binding-chip.tsx';
import { makeSettingsCard } from './components/settings-card.tsx';
import { installDiagnostics, observeLongTasks } from './diagnostics.ts';
import { installTracePropagation } from './trace-context.ts';
import { createLogger, type InvestLogger } from '../shared/log.ts';
import { SessionApprovalDialog } from './components/session-approval-dialog.tsx';
import { InvestToastHost } from './components/toast-host.tsx';
import { outboxStore, startOutbox } from './outbox/singleton.ts';
import { OUTBOX_PAGE } from './outbox/constants.ts';
import { OutboxPage } from './outbox/page.tsx';
import { setOutboxPageOpener } from './outbox/open.ts';
import { showDetailToast } from './notifications.ts';
import { NAMESPACE, PANEL_ID, PANEL_ORDER, TAB_ID } from './constants.ts';
import type { FrameScheduler } from './frame-batch.ts';
import { ALL_DICT_EN, ALL_DICT_ZH, DICT_EN, DICT_ZH, type Translate } from './i18n.ts';
import { INVEST_FEATURES, createInvestWorkbenchService } from './invest/service.ts';
import { createInvestHistoryApi } from './history/api.ts';
import { createPages, type InvestPagesApi } from './invest/pages.ts';
import {
  SYMBOL_SEARCH_PAGE_KIND,
  SymbolSearchSurfacePage,
} from './symbol-search/surface.tsx';
import { CHART_DIALOG_PAGE_KIND } from './chart/chart-dialog.ts';
import { attachPageHistory } from './pages/back-history.ts';
import { BROWSER_PAGE } from '../shared/pages.ts';
import { browserPageTitle, createBrowserPage } from './pages/browser-page.tsx';
import {
  installExternalLinkClicks,
  installExternalLinkTargets,
  applyExternalLinkOpening,
} from './external-link.ts';
import { installLinkContextMenu, openLinkMenu } from './link-menu.ts';
import { useDataJournal, useDataNeed, usePrice, useQuoteBatch } from './use-data-need.ts';
import { createInstrumentPage } from './pages/instrument-page.tsx';
import { EXECUTOR_SESSION_PAGE, ExecutorSessionPageView, executorSessionPageTitle } from './pages/executor-session-page.tsx';
import { OnboardingPageView } from './pages/onboarding-page.tsx';
import { ONBOARDING_PAGE } from '../shared/pages.ts';
import { applyViewRequest } from './view-request.ts';

export { AnimatePresence, LayoutGroup, MotionConfig, motion, useReducedMotion } from './pages/motion.ts';
export { PageHeader } from './pages/page-header.tsx';
export type { PageHeaderProps } from './pages/page-header.tsx';
export { getRequestWorkspace, withSessionHeader } from './session.ts';
import { setCurrentInvestService } from './invest/current.ts';
import { setWatchlistPanelProvider } from './invest/panel-host.ts';
import { setPageInvest } from './invest/page-link.ts';
import { globalScope } from './invest/scope.ts';
import { WindowLayer } from './invest/window-layer.tsx';
import { createLocaleSource, type LocaleSource } from './locale-source.ts';
import { installPluginPage } from './plugin-page.tsx';
import { installPathReveal, revealInstalledPath } from './path-reveal.ts';
import { setRequestLocale } from './session.ts';
import { installSessionDirectory } from './session-directory.ts';
import { configFormsFaceOf, entrySeated, localeFaceOf, slotsOf, tabTypeSeated } from './services.ts';
import { createInvestSettings, type InvestSettingsStore } from './settings.ts';
import { applyColorScheme, clearColorScheme, resolveColorScheme } from './color-scheme.ts';
import { getShell, mountShell } from './shell.ts';
import { adoptLandingPath } from './landing.ts';
import { createOnboardingApi } from './onboarding-api.ts';
import { attachOnboardingDraft, attachOnboardingRuntime } from './onboarding-host.tsx';
import { installWsCarrier } from './ws-carrier.ts';
import { createMuxTransport } from './mux/transport.ts';
import { carrierSocketImpl } from './ws-carrier.ts';
import { createMuxClient } from './mux/client.ts';
import { createMuxCatalogPort } from './mux/catalog.ts';
import { installCatalogEventPort } from './catalog-events.ts';
import { createMuxNeedTransport, installNeedTransport } from './mux/needs.ts';
import { createMuxChannelLane, installMuxChannelLane } from './mux/lane.ts';
import {
  createMuxAlertsPort,
  createMuxDatasetPort,
  createMuxDetailPort,
  createMuxExecutorPort,
  createMuxMarketPort,
  createMuxOutboxPort,
  createMuxPortfoliosPort,
  createMuxQuotesPort,
  createMuxWatchlistPort,
  installMuxAlertsPort,
  installMuxDatasetPort,
  installMuxDetailPort,
  installMuxExecutorPort,
  installMuxMarketPort,
  installMuxOutboxPort,
  installMuxPortfoliosPort,
  installMuxQuotesPort,
  installMuxWatchlistPort,
  muxOutboxPort,
  muxAlertsPort,
  muxDatasetPort,
  muxPortfoliosPort,
  muxQuotesPort,
  muxWatchlistPort,
  type DatasetPort,
} from './mux/port.ts';
import { KIND_IDS, MUX_PATH } from '../shared/mux/wire.ts';
import { getRequestWorkspace, getSessionId, withSessionHeader } from './session.ts';
import { wsUrlOf } from './ws-url.ts';
import { setPluginNavigation, setUiWorkspace, type PluginNavigationFace, type UiWorkspaceFace } from './navigation.ts';
import { ensureStyles } from './styles.ts';
import type { ClientCtx, RenderSlot, SidebarRightTabsLike, SlotsLike, TabSessionProps } from './types.ts';

import { translateWith } from './viewkit.ts';
import { createCatalogApi } from './catalog-api.ts';
import { createDetailApi } from './detail-api.ts';
import { sharedDetailStream } from './detail-stream.ts';
import { createNullDatasetPort } from './no-mux.ts';
import { registerDetailChartActions } from './detail-chart-actions.ts';
import { createDetailPersistence } from './instrument/persistence.ts';
import { createSlotRegistry, createTemplateRegistry } from './instrument/registry.ts';
import { createInstrumentDetailInstance } from './instrument/instance.tsx';
import { createInstrumentDetailFace } from './instrument/global.ts';
import { InstrumentDetailOverlay } from './instrument/overlay.tsx';
import { registerInstrumentDetailActions } from './instrument/actions.ts';
import { registerBuiltinTemplates } from './instrument/builtin/templates.tsx';
import { createDetailMarketApi } from './instrument/market.ts';
import type { VenueInfoPort } from './instrument/types.ts';
import { createDatasetStore } from './dataset-store.ts';
import { createInvestDataApi, installDatasetStore } from './data-api.ts';
import { createInvestQuotesApi } from './quotes-api.ts';
import { createInvestAlertsApi } from './alerts-api.ts';
import { createInvestPortfoliosApi } from './portfolios-api.ts';
import { createInvestWatchlistDocumentApi } from './watchlist-document-api.ts';
import { createInvestUpdateStore } from './update/store.ts';
import { createUpdateInstallPort } from './update/remote.ts';
import { createUpdateRequest } from './update/request.ts';

/** Cordis 插件名。 */
export const name = 'dsh-invest';

/** 静态依赖:只有外壳核心服务。理由见文件头。 */
export const inject = ['slots'];

/** 正文席位名。 */
const BODY_SLOT = 'sidebar.right.pane.tab';

/** 标题席位名。 */
const TITLE_SLOT = 'sidebar.right.pane.tab.title';

/**
 * 聊天页 header 右上角的 utility 席位。
 *
 * 当前 agent session 绑定了执行会话时，这里多一个 chip；点击打开投资 tab 的那条会话。
 * 席位名属于宿主 `ui-conversation`，`slots.inject` 会等到 header 挂上才注册。
 */
const SESSION_BINDING_SLOT = 'conversation.session.header.utilities';

/** chip 在 utility 行里的 id 与位置：排在所有内建入口（会话面板 -10）左边。 */
const SESSION_BINDING_ID = 'dsh-invest.session-binding';
const SESSION_BINDING_ORDER = -20;

/**
 * 会话面板里的自定义分区。
 *
 * 宿主 `ui-session-panel` 声明 `conversation.session.panel.section` 列表席；
 * 老宿主没有这个席位时 `slots.inject` 只是等不到回调，不影响其余界面。
 */

/**
 * 左侧栏全局面板的两个席位。
 *
 * 成对注册:宿主的 panellist 契约是「列表 id 与 `main` 的 key 逐字相同才配对」,
 * 只有入口没有页面会让点击处的 `selectPanel` 直接 throw,只有页面没有入口则没人
 * 能点开。两席一起挂、一起撤,所以用同一个函数管。
 */
const MAIN_SLOT = 'main';
const PANELLIST_SLOT = 'sidebar.panellist';

/**
 * 窗口层在 `shell.overlay` 上的席位 id。
 *
 * 带命名空间前缀:那一席是**列表槽**,别的插件也会往上放东西(例如 dsh-git 的提示条),
 * 所以 id 必须能一眼看出是谁的。
 */
const WINDOW_LAYER_ID = 'dsh-invest.windows';

/** 详情浮层在 `shell.overlay` 上的席位 id。 */
const DETAIL_OVERLAY_ID = 'dsh-invest.instrument-detail';

/**
 * 通知宿主在 `shell.overlay` 上的席位 id。
 *
 * 独立一席而不是塞进窗口层:它画的是**帧级**的反馈,要在详情浮层之上,且不随任何
 * 页面的挂载/卸载消失 —— 失败发生在切走 tab 之后也得看得见。
 */
const TOAST_HOST_ID = 'dsh-invest.toasts';

export { NAMESPACE, TAB_ID } from './constants.ts';

/**
 * 浏览器半入口。
 * @param ctx - 浏览器插件上下文。
 */
export function apply(ctx: ClientCtx): void {
  ensureStyles();
  const log = createLogger(ctx.logger, 'dsh-invest');
  /*
   * 诊断桥先于所有早退安装:页面最需要证据的时刻,正是 slots/locale 还没到、
   * 下面任何一条 return 正在发生的时候。
   */
  ctx.effect(() => installDiagnostics(ctx.logger), 'dsh-invest: diagnostics');
  observeLongTasks();
  /*
   * 外部链接的点击拦截装在最前面:它不依赖 slots/locale/壳,任何一条早退都不该
   * 让「点链接」这件事失去偏好(插件详情页也在这条路里)。
   */
  ctx.effect(
    () => installExternalLinkClicks({ openMenu: (request) => openLinkMenu(request) }),
    'dsh-invest: external links',
  );
  // 只给发往 /dsh-invest* 的请求带 traceparent;宿主自己的请求不碰。
  ctx.effect(() => installTracePropagation(), 'dsh-invest: trace propagation');
  // 前端产物同样会陈旧:刷新页面会重新拉 lib/client.js,但**不会**重新拉 host 半。
  // 把构建时间打进控制台,便于对照「界面是新的、host 是旧的」这种版本错配。
  log.info(`client build ${BUILD_STAMP} UTC`);

  const slots = slotsOf(ctx);
  if (slots === undefined) {
    log.warn('slots 服务形状不符,右侧栏 tab 未注册。');
    return;
  }
  /*
   * 标准 props 先于二次挂载守卫。席位可能在上一轮挂载里还坐着(守卫据此早退),
   * 但上一轮的 `provideRoot` 已随它自己的上下文撤销 —— 早退会把 hooks 一起漏掉,
   * 页面上握着旧席位的卡片下一次渲染就是 `useQuoteBatch is not a function`。
   * 另一份挂载还活着时同名 prop 会撞,那份已够用,吞掉即可。
   */
  if (slots.provideRoot !== undefined) {
    try {
      ctx.effect(
        () => slots.provideRoot!({
          props: { useDataNeed, usePrice, useQuoteBatch, useDataJournal },
        }),
        'dsh-invest: standard props',
      );
    } catch (error) {
      log.info(`标准 props 已由另一份挂载提供:${String(error)}`);
    }
  }
  // 二次挂载守卫(见文件头)。失败开放:探测失误只会导致重复注册,不会导致不注册。
  if (entrySeated(ctx, BODY_SLOT, TAB_ID)) {
    log.info('本页已经挂载过本插件,跳过重复注册。');
    return;
  }
  if (typeof ctx.inject !== 'function') {
    log.warn('ctx.inject 不可用,右侧栏 tab 未注册。');
    return;
  }

  /*
   * 消息中心：与外壳无关，先于页面挂载启动。第一次同步把 IndexedDB 里的缓存
   * 立刻放进 store，之后由 mux `outbox` 实时合并。
   */
  ctx.effect(() => startOutbox({ warn: (message) => { log.warn(message); } }), 'dsh-invest: outbox');

  /*
   * 页面级外壳:连接、路径路由与 ready 握手都建在 `apply`(不是 tab 组件里),
   * 于是「tab 还没打开」不等于「没有客户端」—— 宿主的 navigate 才有落点。
   * 它同时提供 `investActions` / `investIndicatorEngines` 两个客户端注册表。
   */
  /*
   * 偏好先建:壳要一个读「后台会话要面板时怎么办」的 getter。传值会把那一刻的
   * 选择冻死 —— 用户可能在设置页里随时改。
   */
  const settings = createInvestSettings();
  /*
   * 涨跌配色要**在壳挂载前**就写到根元素:壳里的图表、下单面板与详情页都在
   * 首帧读这两个变量。订阅本身只处理后续改动;偏好第一次到达(status → ready)
   * 也会经由同一个回调落下去。
   */
  ctx.effect(() => {
    const sync = (): void => {
      const snapshot = settings.getSnapshot();
      applyColorScheme(resolveColorScheme(snapshot.colorScheme));
      applyExternalLinkOpening(snapshot.externalLinkOpening);
    };
    sync();
    const unsubscribe = settings.subscribe(sync);
    return () => {
      unsubscribe();
      clearColorScheme();
      applyExternalLinkOpening(undefined);
    };
  }, 'dsh-invest: color scheme and links');
  const localeSource = createLocaleSource();
  /*
   * 插件页上的三块贡献(打开投资 / workbench 总览 / provider 行页)。它们是
   * `plugins.*` 席位,和投资面板是否打开无关;放在这里是为了在 configForms
   * 到达之前就挂上 —— workbench 的总览不依赖宿主设置命名空间。
   */
  // 行情湖在宿主目录（可能在工作区之外），文件管理器的打开入口只来自宿主 Remote。
  // 先装它：插件页的安装哪怕抛错，数据页的「打开目录」仍应可用。
  installPathReveal(ctx, (message) => { log.warn(message); });
  // 更新面要赶在插件页之前建好：插件详情页的「通用」分区里有一行更新通道。
  /*
   * 插件更新面。检查走 host 的 24h 缓存(懒启动:有人订阅才问),安装走 DSH
   * 插件管理器的远端面;两者都只在这一处装配,首页按钮与设置页共用同一份状态。
   */
  const getService = typeof ctx.get === 'function' ? (name: string) => ctx.get?.(name) : undefined;
  const update = createInvestUpdateStore({
    request: createUpdateRequest(),
    /*
     * 首页挂载只读缓存里的结果；registry 检查挪到首屏之后。检查要问 registry，
     * 宿主那边可能跑 pnpm（秒级），排在首屏数据前面会把打开面板拖慢。
     */
    autoCheckDelayMs: 10_000,
    install: (input) => createUpdateInstallPort(getService ? () => getService('remote') : undefined).install(input),
    /*
     * 通道偏好就住在这个 store 旁边:读的是偏好快照,写走同一条受围栏的写入。
     * 宿主那边的检查读同一份配置,所以这里不需要把通道塞进请求。
     */
    channel: {
      read: () => settings.getSnapshot().updateChannel,
      writable: () => settings.getSnapshot().writable,
      write: (channel) => settings.set('updateChannel', channel),
      subscribe: (listener) => settings.subscribe(listener),
    },
    warn: (message) => { log.warn(message); },
  });
  ctx.effect(() => () => update.dispose(), 'dsh-invest: update store');
  /*
   * 只读 peer(liveshare 访客)没有安装权限:先按「没有」放着,`remoteAccess` 说
   * 可以时再放开。服务缺席(老宿主)则维持默认的「有权限」—— 那时也没有远端可调,
   * 实际失败会以一次可读的错误出现在更新尝试里。
   */
  const remoteAccess = getService?.('remoteAccess') as {
    whenAccess?(action: string, callback: () => (() => void) | void): (() => void) | void;
  } | undefined;
  if (remoteAccess !== undefined && typeof remoteAccess.whenAccess === 'function') {
    update.setAllowed(false);
    try {
      ctx.effect(() => remoteAccess.whenAccess?.('pluginManager/updateBundle', () => {
        update.setAllowed(true);
        return () => { update.setAllowed(false); };
      }) as (() => void) | void, 'dsh-invest: update access');
    } catch (error) {
      update.setAllowed(true);
      log.warn(`更新权限探测失败,按有权限处理:${String(error)}`);
    }
  }

  installPluginPage(ctx, {
    localeSource,
    settings,
    update,
    warn: (message) => { log.warn(message); },
  });

  /*
   * 标的详情的基建：注册表、持久化、实例工厂与全局 face。
   *
   * 注册表与内置模板必须在任何实例/`open()` 之前就位；face 本身不创建实例，
   * 第一次 open 才懒建。`detailLocale` 在**请求时**读语言面，因此切语言不需要
   * 重建实例。
   */
  const detailLocale = (): 'zh' | 'en' => (localeSource.getSnapshot()?.getSnapshot().active === 'en' ? 'en' : 'zh');
  const detailVenueInfo: VenueInfoPort = {
    async info(venue) {
      const shell = getShell();
      if (shell === undefined) return undefined;
      /*
       * 只读这一个 venue（`/sources/:id`）：详情模板判定只要三个字段，冷启动
       * 直链不该为它拉整份源清单。清单已在内存时 store 直接命中，不发请求。
       */
      const source = await shell.sources.get(venue);
      if (source?.venue === undefined) return undefined;
      return {
        ...(source.assetClass === undefined ? {} : { assetClass: source.assetClass }),
        ...(source.venue.marketType === undefined ? {} : { marketType: source.venue.marketType }),
        ...(source.venue.markets === undefined ? {} : { markets: source.venue.markets }),
      };
    },
  };
  const detailCatalog = createCatalogApi();
  const detailTemplates = createTemplateRegistry({
    warn: (message) => { log.warn(`${message}`); },
    features: INVEST_FEATURES,
    venueInfo: detailVenueInfo,
    catalog: detailCatalog,
  });
  const detailSlots = createSlotRegistry({
    warn: (message) => { log.warn(`${message}`); },
    features: INVEST_FEATURES,
  });
  const detailPersistence = createDetailPersistence();
  let detailSequence = 0;
  const createDetailInstance = (options: Parameters<typeof createInstrumentDetailInstance>[1]) =>
    createInstrumentDetailInstance({
      api: createDetailApi({ locale: detailLocale }),
      stream: sharedDetailStream(),
      locale: detailLocale,
      templates: detailTemplates,
      slots: detailSlots,
      persistence: detailPersistence,
      nextId: () => `detail:${++detailSequence}`,
      translate: (key, params) => translateWith(localeSource, NAMESPACE, key, params),
      warn: (message) => { log.warn(message); },
      // 详情页的失败以前只进日志:用户看不到。现在走插件级通知面,日志继续留一份。
      onToast: (message, kind) => { log.warn(message); showDetailToast(message, kind); },
      market: createDetailMarketApi(),
      subscribeLocale: (listener) => localeSource.subscribe(listener),
    }, options);
  const instrumentDetail = createInstrumentDetailFace({
    createInstance: createDetailInstance,
    templates: detailTemplates,
    slots: detailSlots,
    persistence: detailPersistence,
    getShell,
    warn: (message) => { log.warn(message); },
  });
  ctx.effect(() => registerBuiltinTemplates({
    templates: detailTemplates,
    slots: detailSlots,
    translate: (key) => translateWith(localeSource, NAMESPACE, key),
  }), 'dsh-invest: detail builtins');
  /*
   * dataset 账本在**这里**建一次；mux 端口要等 connection 服务到位才装得上，
   * 所以每次订阅时动态解析。没有 mux 时用空端口，不再回退旧 /stream。
   */
  const nullDatasetPort = createNullDatasetPort();
  const datasetBackend = {
    subscribeDataset: (...args: Parameters<DatasetPort['subscribeDataset']>) =>
      (muxDatasetPort() ?? nullDatasetPort).subscribeDataset(...args),
    onStatus: (callback: (connected: boolean) => void) =>
      (muxDatasetPort() ?? nullDatasetPort).onStatus(callback),
    get connected() { return (muxDatasetPort() ?? nullDatasetPort).connected; },
    get status() { return (muxDatasetPort() ?? nullDatasetPort).status; },
  };
  const datasetStore = createDatasetStore({ stream: datasetBackend });
  const data = createInvestDataApi({
    store: datasetStore,
    warn: (message) => { log.warn(message); },
  });
  /*
   * 账本装进数据面的模块级槽位，而不是让它只在**这一轮**的 `apply` 里可见：
   * 首页发现面的布局/卡片和 provider 注册进来的 tab 会活过一轮宿主重挂，它们
   * 握着的旧数据面必须能接上新账本（见 `data-api.ts` 的文件头）。
   */
  ctx.effect(() => {
    const remove = installDatasetStore(datasetStore);
    return () => {
      remove();
      datasetStore.dispose();
    };
  }, 'dsh-invest: dataset store');
  const pages = createPages({
    warn: (message) => { log.warn(`${message}`); },
    env: () => ({
      t: (key, params) => translateWith(localeSource, NAMESPACE, key, params),
    }),
  });
  /*
   * 消息中心是宿主页面栈里的一页，不是模态：Bell 与图表「提醒」只调
   * `openOutbox()`，返回/Esc/浏览器后退都由页面栈负责。
   */
  ctx.effect(() => {
    const disposePage = pages.register({
      kind: OUTBOX_PAGE,
      title: (_params, env) => env.t('outbox.title'),
      component: OutboxPage,
    });
    const clearOpener = setOutboxPageOpener(() => {
      if (pages.top()?.kind === OUTBOX_PAGE) return true;
      try {
        pages.open({ kind: OUTBOX_PAGE, params: {} });
        return true;
      } catch {
        return false;
      }
    });
    return () => {
      clearOpener();
      disposePage();
    };
  }, 'dsh-invest: outbox page');
  /*
   * 页面栈接浏览器历史：手机的系统返回（Android 返回手势/实体键、iOS 边缘）
   * 走的是历史后退，不接这条桥就只能退出页面。没有 window 的环境（verify）里
   * 它是 no-op。
   */
  ctx.effect(() => attachPageHistory({
    pages,
    warn: (message) => { log.warn(message); },
  }), 'dsh-invest: page history');
  /*
   * 外部链接的应用内去路。判据放在**调用时**:偏好可以在线改,而且两个席位谁在
   * 屏上也是会变的。右栏 tab 里开宿主的浏览器 tab;左栏全局面板(页面栈挂在 main
   * 席位)里压一页应用内浏览器。两者都做不到时 `inApp` 返回 false,调用方退回
   * 系统浏览器。
   */
  /** 此刻能不能应用内打开：页面栈挂在 main 席位，或宿主有浏览器 tab。 */
  const canOpenInAppNow = (): boolean => {
    if (pages.seat() === 'main' && pages.hasSeat('main')) return true;
    return getShell()?.canOpenBrowserTab() === true;
  };
  ctx.effect(() => installExternalLinkTargets({
    inApp: (url, title) => {
      if (pages.seat() === 'main' && pages.hasSeat('main')) {
        try {
          pages.open({
            kind: BROWSER_PAGE,
            params: { url, ...(title === undefined ? {} : { title }) },
          });
          return true;
        } catch (error) {
          // 页面没注册(精简装配)时不能把这一次点击变成「点了没反应」:退回系统浏览器。
          log.warn(`压入应用内浏览器页失败,改开系统浏览器:${String(error)}`);
          return false;
        }
      }
      return getShell()?.openBrowserTab(url) === true;
    },
    available: canOpenInAppNow,
  }), 'dsh-invest: external link targets');
  /*
   * 链接右键菜单：应用内 / 在浏览器打开 / 复制链接。注册的是我们自己的目标族
   * (`dsh-invest.link`)，不污染宿主那个通用的 `url` 菜单。
   */
  installLinkContextMenu(ctx, {
    t: (key) => translateWith(localeSource, NAMESPACE, key),
    warn: (message) => { log.warn(message); },
  });
  const invest = createInvestWorkbenchService({
    warn: (message) => { log.warn(`${message}`); },
    instrumentDetail,
    data,
    /*
     * 报价订阅面：端口要等 `connection` 服务到位才装得上，所以每次订阅时再解析
     * （与 `datasetBackend` 同一条理由）。没有端口时 `subscribe` 返回 undefined，
     * 自选/资产据此回退自己的 HTTP 轮询。
     */
    quotes: createInvestQuotesApi({ port: () => muxQuotesPort() }),
    /* 组合视图：资产页订阅账户/策略切片；没有端口时门面缺席。 */
    portfolios: createInvestPortfoliosApi({ port: () => muxPortfoliosPort() }),
    watchlistDocument: createInvestWatchlistDocumentApi({ port: () => muxWatchlistPort() }),
    alerts: createInvestAlertsApi({ port: () => muxAlertsPort() }),
    history: createInvestHistoryApi(),
    pages,
    update,
    session: {
      withHeaders: (headers = {}) => withSessionHeader(headers),
      workspace: getRequestWorkspace,
      sessionId: getSessionId,
    },
  });
  ctx.effect(() => pages.register({
    kind: 'instrument',
    component: createInstrumentPage(instrumentDetail),
  }), 'dsh-invest: instrument page');
  /*
   * 标的搜索在窄屏是整页。过渡页：选中后打开详情时替换它，而不是把详情压在
   * 一个停在下面的搜索页上；替换不改变栈深度，浏览器返回键仍退一格。
   */
  ctx.effect(() => pages.register({
    kind: SYMBOL_SEARCH_PAGE_KIND,
    transient: true,
    component: SymbolSearchSurfacePage,
  }), 'dsh-invest: symbol search page');
  /* 图表内的通用对话框复用同一套页面壳；宽屏仍挂弹窗，窄屏压整页。 */
  ctx.effect(() => pages.register({
    kind: CHART_DIALOG_PAGE_KIND,
    transient: true,
    component: SymbolSearchSurfacePage,
  }), 'dsh-invest: chart dialog page');
  /*
   * 策略 tab 的第三层（Executor Session）也走页面栈：和行情卡打开标的详情同一条
   * 路，整页覆盖工作台、Esc/返回键退栈，底页保留列表/策略详情与滚动位置。
   */
  ctx.effect(() => pages.register({
    kind: EXECUTOR_SESSION_PAGE,
    title: (params: Parameters<typeof executorSessionPageTitle>[0]) => executorSessionPageTitle(params),
    component: ExecutorSessionPageView,
  }), 'dsh-invest: executor session page');
  /* 窄屏的首跑引导是整页，不是弹窗：注册在核心里，宿主 provider 只负责 open。 */
  ctx.effect(() => pages.register({
    kind: ONBOARDING_PAGE,
    component: OnboardingPageView,
  }), 'dsh-invest: onboarding page');
  /* 应用内浏览器页:偏好「应用内打开」时,全局页面里的外部链接压这一页。 */
  ctx.effect(() => pages.register({
    kind: BROWSER_PAGE,
    title: (params: Parameters<typeof browserPageTitle>[0], env) => browserPageTitle(params, env.t),
    component: createBrowserPage(),
  }), 'dsh-invest: browser page');
  /*
   * 宿主 Connection 的 WS 载体(桌面端的「自带 ws」)。页面在 `dsh-app://app` 下时
   * 只有它知道真实 origin 与宿主的认证;三条 WS 的构造器在**连接时**读这份载体,
   * 所以晚到也没关系 —— 没装(旧宿主/测试)就退回 `wsUrlOf` 拼出来的同源 URL。
   */
  if (typeof ctx.inject === 'function') {
    ctx.inject(['connection'], (injected) => {
      const connection = injected.get('connection') as {
        openWebSocket?: (path: string) => {
          addEventListener(type: 'open' | 'message' | 'close' | 'error', listener: (event: any) => void): void;
          send(data: string): void;
          close(code?: number, reason?: string): void;
        };
      } | undefined;
      if (typeof connection?.openWebSocket !== 'function') return undefined;
      const removeCarrier = installWsCarrier({
        open: (path) => connection.openWebSocket!(path),
      });
      /*
       * mux 传输：**只有拿到载体才启动**。没有载体 = 旧宿主或非 DSH 页面，
       * 一次升级请求都不发（不靠连失败去探测）。T1 还没有 kind，先用它把
       * 「一条 socket 能长期活着」钉住；数据面在 T2 之后接上来。
       */
      /*
       * 载体由宿主的 `connection.openWebSocket` 提供；**没有它就不建传输**（旧宿主一次升级请求都不发）。
       * 构造与「载体在位就用它」已经在 `ws-carrier.carrierSocketImpl` 里，这里不再包一层。
       */
      const impl = typeof connection?.openWebSocket === 'function'
        ? carrierSocketImpl(MUX_PATH)
        : undefined;
      const transport = impl === undefined
        ? undefined
        : createMuxTransport({
          url: () => wsUrlOf(MUX_PATH),
          revision: BUILD_STAMP,
          WebSocketImpl: impl,
          sessionId: () => getSessionId(),
          /*
           * 声明的 kind 目录（§12 `hello.wants`）：宿主据此只回这一页要的部分目录。
           * 这一层还分不清"哪个页面要哪个 kind"，所以列全部内建 kind —— 多回几条目录
           * 不产生流量，实际订阅仍由端口按需发起。
           */
          wants: KIND_IDS,
        });
      transport?.start();
      /*
       * 订阅客户端与行情端口：装上去之后 `sharedMarketStream()` 自动走 mux
       * （图表/行情页的调用点一行不改）；没有连接时端口缺席，旧数据面照常。
       */
      /*
       * 动作通道也并到这条 socket 上（T6）：lane 让 `client/channel/client.ts` 的
       * `WebSocketLike` 直接落在 mux 上。装在这里、且必须早于 `mountShell` 建通道，
       * 否则页面会先开动作通道的独立 socket。
       */
      const removeLane = transport === undefined
        ? undefined
        : installMuxChannelLane(createMuxChannelLane(transport));
      const mux = transport === undefined ? undefined : createMuxClient({ transport, workspace: getRequestWorkspace });
      const removeCatalogPort = mux === undefined
        ? undefined
        : installCatalogEventPort(createMuxCatalogPort(mux));
      const removeNeedTransport = mux === undefined
        ? undefined
        : installNeedTransport(() => createMuxNeedTransport(mux));
      const removePort = mux === undefined
        ? undefined
        : installMuxMarketPort(createMuxMarketPort(mux));
      const removeDatasetPort = mux === undefined
        ? undefined
        : installMuxDatasetPort(createMuxDatasetPort(mux));
      /*
       * 端口是晚到的：发现面的布局、卡片可能在它之前就订阅了（那时后端落到
       * 空端口上，句柄永远收不到帧）。装好后必须让账本按新端口重开一次 ——
       * 否则只能等 12s 首帧超时，把「连接晚到」画成「布局同步不可用」。
       */
      if (removeDatasetPort !== undefined) datasetStore.reconnect();
      const removeDetailPort = mux === undefined
        ? undefined
        : installMuxDetailPort(createMuxDetailPort(mux));
      // 执行会话的两条流（view / journal）：同样只在有 socket 载体时才装。
      const removeExecutorPort = mux === undefined
        ? undefined
        : installMuxExecutorPort(createMuxExecutorPort(mux));
      // 自选/资产的批量报价：两个页面共用一个上游节奏。
      const removeQuotesPort = mux === undefined
        ? undefined
        : installMuxQuotesPort(createMuxQuotesPort(mux));
      // 资产页的组合视图（账户/策略切片）订阅。
      const removePortfoliosPort = mux === undefined
        ? undefined
        : installMuxPortfoliosPort(createMuxPortfoliosPort(mux));
      // 自选文档：文件变化推送整份文档，替代 5s 轮询。
      const removeWatchlistPort = mux === undefined
        ? undefined
        : installMuxWatchlistPort(createMuxWatchlistPort(mux));
      // 价格预警命中/状态：mux `alerts` kind；没有端口时页面回退 10 秒轮询。
      const removeAlertsPort = mux === undefined
        ? undefined
        : installMuxAlertsPort(createMuxAlertsPort(mux));
      // 消息中心：mux `outbox` kind；没有端口时列表只剩 IndexedDB 缓存。
      const removeOutboxPort = mux === undefined
        ? undefined
        : installMuxOutboxPort(createMuxOutboxPort(mux));
      if (removeOutboxPort !== undefined) outboxStore().setPort(muxOutboxPort());
      /*
       * 页面可见性只在这一处判定（§18 / D-65）：隐藏时告诉宿主停止投递，
       * 恢复时让它补一帧 `replay`。由每个消费方自己实现的话，漏一处就漏一条上游。
       */
      const visibilityDoc = (globalThis as { document?: { addEventListener?: (type: string, listener: () => void) => void; removeEventListener?: (type: string, listener: () => void) => void } }).document;
      const onVisibility = (): void => { mux?.pushVisibility(); };
      if (mux !== undefined) visibilityDoc?.addEventListener?.('visibilitychange', onVisibility);
      return () => {
        visibilityDoc?.removeEventListener?.('visibilitychange', onVisibility);
        removeCatalogPort?.();
        removeNeedTransport?.();
        removeQuotesPort?.();
        removePortfoliosPort?.();
        removeWatchlistPort?.();
        removeAlertsPort?.();
        if (removeOutboxPort !== undefined) outboxStore().setPort(undefined);
        removeOutboxPort?.();
        removeExecutorPort?.();
        removeDetailPort?.();
        removeDatasetPort?.();
        removePort?.();
        removeLane?.();
        mux?.dispose();
        transport?.stop();
        removeCarrier();
      };
    });
  }

  setCurrentInvestService(invest);
  const shell = mountShell(ctx, {
    log,
    panelSwitch: () => settings.getSnapshot().panelSwitch,
    nav: invest.nav,
  });
  ctx.effect(() => () => shell.dispose(), 'dsh-invest: shell');

  /*
   * 后台会话刚创建执行会话时，宿主推一条 view 请求。先把投资 tab 摆到前台，
   * 再把整页压进页面栈 —— 入场动画只发生在 `pages.open` 这一步；直接改底页
   * 只会换内容，用户看不出「这一页是从哪里来的」。
   *
   * 已经被同一会话的整页占着时 `applyViewRequest` 不会再压一页，动画也不会重播。
   */
  ctx.effect(() => shell.onViewRequested((view) => {
    try {
      shell.openTab(TAB_ID);
      // 宿主请求的是「在投资 tab 里展示」：两个席位都挂着时也要落在 tab 上。
      pages.setSeat('tab');
      applyViewRequest(view, pages);
    } catch (error) {
      log.warn(`自动展示 ${view.kind} 失败:${String(error)}`);
    }
  }), 'dsh-invest: view requests');

  /*
   * 当前 agent session ↔ 执行会话的绑定要摆到聊天页 header 上：用户在对话里
   * 让 agent 建了一条执行会话，回头不必自己翻「策略 → 会话」才能看见它。
   *
   * 数据面与投资 tab 共用同一份 dataset 账本（列表推送），所以 agent 新建/加入
   * 执行会话后 chip 会自己出现；没有 mux 时退回一次 HTTP 读取。点击走
   * `shell.openTab` + 页面栈，和宿主推 `view` 请求的落点完全一致。
   */
  ctx.effect(() => {
    // 二次挂载守卫：账本里已经坐着就不再加一份（见 services.ts 的 entrySeated）。
    if (entrySeated(ctx, SESSION_BINDING_SLOT, SESSION_BINDING_ID)) return undefined;
    return slots.inject(SESSION_BINDING_SLOT, () => slots.register(
      { name: SESSION_BINDING_SLOT, id: SESSION_BINDING_ID, order: SESSION_BINDING_ORDER },
      (props: Record<string, unknown>) => createElement(SessionBindingChip, {
        ...(props as unknown as SessionBindingChipProps),
        data,
        localeSource,
      }),
    ));
  }, 'dsh-invest: session binding');


  // 动作注册依赖 shell（actions 注册表），必须放在 mountShell 之后；effect 回调
  // 在 apply 期间就会执行，提前引用会是 TDZ 错误。
  ctx.effect(() => registerInstrumentDetailActions(shell.actions, instrumentDetail), 'dsh-invest: detail actions');
  ctx.effect(() => registerDetailChartActions(shell.actions, () =>
    instrumentDetail.focused()?.controller.getChartPort()
    ?? instrumentDetail.global()?.controller.getChartPort()), 'dsh-invest: detail chart actions');
  // 插件卸载时把常驻全局实例的 WS/订阅一并停掉；浮层 DOM 由宿主卸载。
  ctx.effect(() => () => { instrumentDetail.global()?.dispose(); }, 'dsh-invest: detail global dispose');

  /*
   * 左侧栏入口(偏好 `pinToSidebar`,默认开)。它和右侧栏 tab 是同一块工作台的
   * 两个席位:**面板**在左栏常驻(中列整页),**tab** 跟着会话按需打开。
   * 偏好是 volatile 的,所以订阅着在线改 —— 用户改一下开关就该立刻出现/消失,
   * 不必重挂插件。
   */
  ctx.effect(() => attachLeftPanel(ctx, slots, settings, localeSource, pages, log), 'dsh-invest: left panel');

  /*
   * 导航组的页面落点：插件只 `register` / `show`，页面怎么进壳由这里接线。
   * 必须先接上（或先注册后接上）：`attachHost` 会把已经注册的页面补登记，所以
   * 两种顺序都成立。
   */
  ctx.effect(() => invest.nav.attachHost({
    setPage: (id, component) => { shell.setPage(id, component); },
    activate: (id) => { shell.navigate(id); },
  }), 'dsh-invest: nav host');
  /*
   * 打开面板先落哪一页：首页（没有首页插件时回 chart），之后回到上次那一页。
   * 必须排在 attachHost 之后：落点靠导航表，而页面要先登记进壳才切得过去。
   */
  ctx.effect(() => adoptLandingPath({ shell, nav: invest.nav }), 'dsh-invest: landing path');
  /*
   * 首次引导的四个宿主服务。全部可选：缺一个就只少「开始引导」，界面照常。
   * 用 `ctx.inject` 而不是静态 inject —— 它们都不是外壳核心，等它们会挡住整页。
   */
  try {
    const onboardingApi = createOnboardingApi();
    ctx.inject(['uiWorkspace', 'workspaces'], (injected) => {
      try {
        return attachOnboardingRuntime({
          uiWorkspace: injected.get('uiWorkspace'),
          workspaces: injected.get('workspaces'),
        }, onboardingApi, (message) => log.warn(message));
      } catch (error) {
        log.warn(`引导接线失败(首次引导不可用):${error instanceof Error ? error.message : String(error)}`);
        return undefined;
      }
    });
    /*
     * 草稿初始化面（conversation/sessions）在旧宿主上不存在，所以单独注入：
     * 到了就补进 runtime，没到就继续走 `startSession` + 输入框确认。
     */
    try {
      ctx.inject(['conversation', 'sessions'], (injected) => attachOnboardingDraft({
        conversation: injected.get('conversation'),
        sessions: injected.get('sessions'),
      }));
    } catch {
      // 没有这两项只是少一条预填路径。
    }
  } catch (error) {
    log.warn(`引导接线失败(首次引导不可用):${error instanceof Error ? error.message : String(error)}`);
  }

  /*
   * 核心自带的两个一级页面。自选不在这里：它由 dsh-invest-watchlist 注册自己的
   * 页面，核心不认识那个可选插件（也就不会替它画一张空表）。
   *
   * 页面组件本身不 import Vela（图表页在 effect 里动态加载），所以这里不会让
   * 插件激活时执行图表库。
   */
  ctx.effect(() => {
    const disposeChart = invest.nav.register({
      id: 'chart',
      order: 10,
      /*
       * 图表页不保活：隐藏的 Vela 不会自己停,实时尾巴与重画都还在跑。之前给它
       * 开了保活,结果在自选页上主线程被图表页的帧处理抢走 —— 切走就卸载。
       */
      keepAlive: false,
      title: () => translateWith(localeSource, NAMESPACE, 'nav.chart'),
      description: () => translateWith(localeSource, NAMESPACE, 'nav.chartDescription'),
      icon: (size, selected) => selected
        ? createElement(ChartNavFill, { size })
        : createElement(CandlestickChart, { size, strokeWidth: 1.8, 'aria-hidden': true }),
      component: ChartTabsPage,
      popover: (props) => createElement(ChartQuickSwitch, props),
    });
    const disposeStrategy = invest.nav.register({
      id: 'strategy',
      order: 30,
      title: () => translateWith(localeSource, NAMESPACE, 'nav.strategy'),
      description: () => translateWith(localeSource, NAMESPACE, 'nav.strategyDescription'),
      icon: (size, selected) => selected
        ? createElement(StrategyNavFill, { size })
        : createElement(Wallet, { size, strokeWidth: 1.8, 'aria-hidden': true }),
      /* 只有这一页需要页面栈：Executor Session 压栈要 `pages`。其余一级页面保持零入参。 */
      component: (props) => createElement(TradingWorkspacePage, {
        t: props.t,
        ...(props.locale === undefined ? {} : { locale: props.locale }),
        pages,
        // 会话列表走这个数据面的推送；没有 mux 时页面退回一次 HTTP 读取。
        ...(invest.data === undefined ? {} : { data: invest.data }),
        // 数据页的「打开目录」：宿主 Remote 缺席时按钮照常画，点击给出可读失败。
        revealPath: revealInstalledPath,
      }),
    });
    return () => {
      disposeStrategy();
      disposeChart();
    };
  }, 'dsh-invest: nav pages');
  /*
   * 富自选视图由 dsh-invest-watchlist 注册;图表侧栏与主表共用这一份视图。
   * 没有视图时侧栏退回标的列表(仍读同一份自选文档)。
   */
  setWatchlistPanelProvider(() => invest.watchlist.panelView());
  setPageInvest(invest);

  /*
   * 服务面:子插件通过 `ctx.invest` 拿到窗口/widget/数据视图的注册表。
   *
   * 提供不出去**不阻塞本插件** —— 界面照常,只是没有子插件能挂上来。所以它不抛,
   * 只报一句:一个 `provide` 失败就把整个 tab 干掉是不成比例的。
   */
  if (typeof ctx.provide !== 'function') {
    log.warn('ctx.provide 不可用,子插件拿不到 ctx.invest(界面不受影响)。');
  } else {
    try {
      ctx.provide('invest', invest);
      log.info(`服务面 ctx.invest 已就绪(能力:${invest.features.join(' / ')})。`);
    } catch (error) {
      log.warn(`ctx.invest 注册被拒(子插件挂不上来):${String(error)}`);
    }
  }

  /*
   * 窗口层挂进 `shell.overlay` —— 宿主唯一的**帧级浮层**
   * (`position: absolute; inset: 0; z-index: 20; pointer-events: none`,子元素 opt-in)。
   *
   * 为什么是它:浮窗需要一个不占任何列、又在所有列之上的承载面,而这是宿主提供的唯一一个
   * (见 docs/architecture/04-window-manager.md §1)。**整页画布**走 `main` 那条路,
   * 与这里互不影响。
   *
   * 作用域:这一层画的是**全局**窗口(跨会话常驻的盯盘类)。会话作用域的窗口由
   * 会话作用域的承载面画(右侧栏 tab 的正文里,那里有 `sessionId`)—— 同一个组件,
   * 两个作用域,而不是两套渲染。
   */
  const rafScheduler: FrameScheduler = {
    request: (callback) => requestAnimationFrame(callback),
    cancel: (handle) => { cancelAnimationFrame(handle); },
  };
  ctx.effect(() => slots.inject('shell.overlay', () => {
    // 二次挂载守卫:与正文席位同一条理由(见文件头)。
    if (entrySeated(ctx, 'shell.overlay', WINDOW_LAYER_ID)) return undefined;
    return slots.register(
      { name: 'shell.overlay', id: WINDOW_LAYER_ID, locale: NAMESPACE },
      () => createElement(Fragment, null,
        createElement(WindowLayer, {
          ctx,
          invest,
          scope: globalScope(),
          t: (key, params) => translateWith(localeSource, NAMESPACE, key, params),
          scheduler: rafScheduler,
        }),
        /*
         * 批准框与窗口层同一个席位:它只在后台会话要面板、且用户选了「先问我」
         * 时出现,所以常驻在这里没有代价。它自己 portal 到 body(见组件注释)。
         */
        createElement(SessionApprovalDialog, {
          t: (key, params) => translateWith(localeSource, NAMESPACE, key, params),
        }),
      ),
    );
  }), 'dsh-invest: window layer');

  /*
   * 详情浮层：与窗口层并列的第二个 `shell.overlay` 席位。实例懒创建；创建后
   * View 常驻，关闭只 `hidden`（见 overlay.tsx）。单独一席而不是塞进窗口层，
   * 是因为它们的生命周期与 z-index 都不同：浮层要盖住窗口层。
   */
  ctx.effect(() => slots.inject('shell.overlay', () => {
    if (entrySeated(ctx, 'shell.overlay', DETAIL_OVERLAY_ID)) return undefined;
    return slots.register(
      { name: 'shell.overlay', id: DETAIL_OVERLAY_ID, locale: NAMESPACE },
      () => createElement(InstrumentDetailOverlay, { face: instrumentDetail }),
    );
  }), 'dsh-invest: detail overlay');

  /*
   * 通知宿主:插件级唯一的 toaster。与上面两席并列、z-index 更高(见 styles.ts),
   * 所以详情浮层打开时通知也在最上面。
   */
  ctx.effect(() => slots.inject('shell.overlay', () => {
    if (entrySeated(ctx, 'shell.overlay', TOAST_HOST_ID)) return undefined;
    return slots.register(
      { name: 'shell.overlay', id: TOAST_HOST_ID, locale: NAMESPACE },
      () => createElement(InvestToastHost, {
        t: (key, params) => translateWith(localeSource, NAMESPACE, key, params),
        subscribeLocale: (listener) => localeSource.subscribe(listener),
      }),
    );
  }), 'dsh-invest: toast host');

  /*
   * 切会话(`uiWorkspace.openSession`):后台会话要面板时,要么把人切过去,要么
   * 至少说出「这个部署做不到」。所以它必须是**可选**注入 —— 精简外壳没有这个
   * 服务时,插件照常加载,只是那条路走 `blocked-session`。
   */
  ctx.inject(['uiWorkspace'], (injected) => {
    setUiWorkspace(injected.get('uiWorkspace') as UiWorkspaceFace | undefined);
    return () => setUiWorkspace(undefined);
  });

  /* Plugins 列表导航:同样是可选服务，缺了只少一个菜单入口。 */
  ctx.inject(['pluginNavigation'], (injected) => {
    setPluginNavigation(injected.get('pluginNavigation') as PluginNavigationFace | undefined);
    return () => setPluginNavigation(undefined);
  });

  /*
   * 已连接的 agent session 的标题/运行状态：执行会话日志里只有 id，名字在宿主
   * 会话目录里。可选服务，缺了标题就只显示 id —— 不阻塞插件激活。
   */
  ctx.inject(['sessions'], (injected) => installSessionDirectory(injected.get('sessions')));

  /*
   * 语言:注册字典 + 把服务面交给界面。两者都在延迟注入里,所以一个没装语言插件的
   * 部署只是界面走英文(见 `i18n.ts` 的 fallbackTranslate),而不是整个 tab 不出现。
   */
  ctx.inject(['locale'], (injected) => {
    const face = localeFaceOf(injected.get('locale'));
    if (face === undefined) {
      log.warn('locale 到了但形状不符,界面回退到默认语言。');
      return;
    }
    localeSource.set(face);
    /*
     * Host 侧的问题面板没有 `ctx.locale`:把当前语言放进每次请求的头,Host 记住
     * 最后一次,审批文案就只出一种语言。语言切换时订阅会把它换掉。
     */
    const syncRequestLocale = (): void => {
      setRequestLocale(face.getSnapshot().active);
    };
    syncRequestLocale();
    const disposeLocaleSubscription = face.subscribe(syncRequestLocale);
    let disposeDictionaries = (): void => { /* 未注册成功时无事可撤 */ };
    try {
      disposeDictionaries = face.register(NAMESPACE, { zh: ALL_DICT_ZH, en: ALL_DICT_EN });
      log.info(`字典已注册(${NAMESPACE}: zh + en)。`);
    } catch (error) {
      // 命名空间已被占用(同页第二次挂载的残余注册)。不注册字典,但服务面照常可用。
      log.warn(`字典注册被拒(界面回退到默认语言):${String(error)}`);
    }
    return () => {
      disposeLocaleSubscription();
      setRequestLocale(undefined);
      localeSource.set(undefined);
      disposeDictionaries();
    };
  });

  /*
   * 偏好:Host 侧的 `dsh-invest` 命名空间由 host 半的 Config 提供(见 src/host/config.ts)。
   * `configForms` 缺席时 store 停在默认值,界面照常渲染 —— 而且完全不出现这张卡片。
   */
  ctx.inject(['configForms'], (injected) => {
    const forms = configFormsFaceOf(injected.get('configForms'));
    if (forms === undefined) {
      log.warn('configForms 到了但形状不符,偏好停在默认值。');
      return;
    }
    ctx.effect(() => settings.attach(forms.get(NAMESPACE)), 'dsh-invest: settings scope');
    ctx.effect(() => forms.whileServed([NAMESPACE], () => slots.inject('plugins.bundle.config', () => slots.register(
      { name: 'plugins.bundle.config', key: NAMESPACE, locale: NAMESPACE },
      makeSettingsCard(settings, localeSource, { update }),
    ))), 'dsh-invest: settings card');
  });

  /*
   * tab 类型 + 正文 + 标题。**只有一个** tab(投资):图表/自选/策略是它内部
   * 的三个一级页面,由导航组切换 —— 不再为策略开第二个固定页面 tab。
   *
   * 回调体必须**幂等**:服务重新出现时 cordis 可能再调一次,而上一次的 disposer
   * 未必已经跑。所以**两条账本分开探**:正文席位在的时候说明这份插件已经在这页上
   * 挂全了(直接返回);正文席位不在、类型却在册时,只补缺的正文与标题 —— 否则
   * 宿主的「同 id 已注册」会抛穿整条挂载链。
   */
  ctx.inject(['sidebarRightTabs'], function dshInvestSidebarTab(injected) {
    const tabs = injected.get('sidebarRightTabs') as SidebarRightTabsLike | undefined;
    if (tabs === undefined || typeof tabs.register !== 'function') {
      log.warn('sidebarRightTabs 到了但形状不符(没有 register),跳过 tab 注册。');
      return;
    }
    if (entrySeated(ctx, BODY_SLOT, TAB_ID)) return;

    /** 文案 key → 每次都按当前语言求值的标题函数(宿主会在语言切换后重新取)。 */
    const textOf = (key: string): (() => string) => () => translateWith(localeSource, NAMESPACE, key);
    /** tab 图标:与导航组的「图表」用同一个字形,让 tab 与页面互相对得上。 */
    const tabIcon = (props: { size?: number }): ReactElement =>
      createElement(TrendingUp, { size: props?.size ?? 16, 'aria-hidden': true });

    /** 这一席的撤除入口,按登记顺序反向清理。 */
    const disposers: Array<() => void> = [];

    if (!tabTypeSeated(tabs, TAB_ID)) {
      try {
        disposers.push(tabs.register({
          id: TAB_ID,
          kind: TAB_ID,
          priority: 'extension',
          title: textOf('tab.invest'),
          guide: [{
            order: 60,
            title: textOf('tab.invest'),
            description: textOf('sidebar.guideDescription'),
            icon: tabIcon,
          }],
        }));
      } catch (error) {
        /*
         * 兜底:旧宿主没有 `entries()`(探测只能放行),或探测之后宿主的账本
         * 先赢了。没有类型,正文与标题挂上去也没有意义;但异常绝不能穿出
         * 延迟注入 —— 那会让整条客户端启动链断掉,而不只是少一个 tab。
         */
        log.warn(`tab 类型注册被拒(多半是同 id 已注册),跳过正文与标题:${String(error)}`);
        return;
      }
    } else {
      log.info(`tab 类型已在册,只补缺的席位 (${TAB_ID})`);
    }

    /*
     * 正文组件收下宿主的会话标准 props(`sessionId` / `useSession` /
     * `useSessions`)并原样传给 `InvestTab` —— 它据此把会话 id 放进请求头、
     * 从会话列表拿到工作区,Host 才能选中这个会话的工作区。
     * props 在测试/旧宿主里可能整个缺席,所以参数是可选的。
     */
    if (!entrySeated(ctx, BODY_SLOT, TAB_ID)) {
      disposers.push(slots.inject(BODY_SLOT, () => {
        // 席位是延迟到的:声明可能在这一次注入之后才回来,那时另一份挂载
        // 可能已经先坐下了 —— 所以决定要在**触发时**做,不是在登记时。
        if (entrySeated(ctx, BODY_SLOT, TAB_ID)) return undefined;
        const body = (props?: TabSessionProps & { readonly renderSlot?: RenderSlot }): ReactElement => createElement(InvestTab, {
          localeSource,
          pages,
          sessionId: props?.sessionId,
          useSession: props?.useSession,
          useSessions: props?.useSessions,
          ...(props?.renderSlot === undefined ? {} : { renderSlot: props.renderSlot }),
        });
        /*
         * 子席位名是**全局**的:旧版 dsh-invest-home 自己在 `shell.overlay` 的条目里
         * 声明过同一个名字,新版把它挪到这一席。宿主对重复声明是抛错,而这份抛错
         * 会带走整个正文 —— 用户看到的是投资 tab 整块空白,没有任何说明。
         *
         * 少了这条声明只意味着 `renderSlot` 那条路不通;自己声明白的 home 版本
         * 照常工作,所以退回不带子席位的注册,把正文留住。
         */
        try {
          return slots.register(
            {
              name: BODY_SLOT,
              key: TAB_ID,
              locale: NAMESPACE,
              children: {
                'dsh-invest-home.tabs': { kind: 'list', scope: 'root' },
              },
            },
            body,
          );
        } catch (error) {
          log.warn(`正文席位的子席位声明被拒,退回不带子席位的注册:${String(error)}`);
          return slots.register({ name: BODY_SLOT, key: TAB_ID, locale: NAMESPACE }, body);
        }
      }));
    }

    /*
     * chip 上的图标 + 名字走**标题席位**,不是类型定义。
     *
     * 类型注册的字段里没有 `icon`(`icon` 只存在于 `guide` 的条目上,给胶囊用);
     * chip 的呈现归 `sidebar.right.pane.tab.title` 这一席。不注册这一席时,
     * 宿主用的是打开时捕获的纯文本标题 —— 能用,但没有图标。
     */
    if (!entrySeated(ctx, TITLE_SLOT, TAB_ID)) {
      disposers.push(slots.inject(TITLE_SLOT, () => {
        if (entrySeated(ctx, TITLE_SLOT, TAB_ID)) return undefined;
        return slots.register(
          { name: TITLE_SLOT, key: TAB_ID },
          () => InvestTabTitle(localeSource, 'tab.invest', tabIcon({ size: 16 })),
        );
      }));
    }

    if (disposers.length > 0) log.info(`右侧栏 tab 已就绪 (${TAB_ID}, build ${BUILD_STAMP} UTC)`);

    return () => {
      for (let index = disposers.length - 1; index >= 0; index -= 1) disposers[index]!();
    };
  });
}

/**
 * 按偏好挂/撤左侧栏全局面板。
 *
 * 订阅而不是采样一次:偏好可以在设置页里在线改(`volatile`),采样会把那一刻的
 * 选择冻到下次挂载。首次同步用 store 当前值 —— 还没读到 Host 分段时那是默认值,
 * 也就是「默认开」:一个读不到的配置不该让入口消失。
 * @param ctx - 客户端 context(二次挂载守卫要用账本)。
 * @param slots - 已再证形状的席位面。
 * @param settings - 偏好 store。
 * @param localeSource - 语言面持有者(入口标题跟随语言)。
 * @returns 撤掉订阅与已挂席位。
 */
function attachLeftPanel(
  ctx: ClientCtx,
  slots: SlotsLike,
  settings: InvestSettingsStore,
  localeSource: LocaleSource,
  pages: InvestPagesApi,
  log: InvestLogger,
): () => void {
  let detach: (() => void) | undefined;
  const sync = (): void => {
    const wanted = settings.getSnapshot().pinToSidebar;
    if (wanted === (detach !== undefined)) return;
    if (wanted) {
      detach = mountLeftPanel(ctx, slots, localeSource, pages, log);
      return;
    }
    detach?.();
    detach = undefined;
  };
  const unsubscribe = settings.subscribe(sync);
  sync();
  return () => {
    unsubscribe();
    detach?.();
    detach = undefined;
  };
}

/**
 * 挂上 `main` 与 `sidebar.panellist` 两席。
 *
 * 守卫按席位分别判:两次挂载之间可能只残留了其中一席(上一次的清理顺序不受我们
 * 控制),补上缺的那一席比整体跳过更能自愈。两席都在账本里时原样返回。
 * @param ctx - 客户端 context。
 * @param slots - 席位面。
 * @param localeSource - 语言面持有者。
 * @returns 撤销函数。
 */
function mountLeftPanel(ctx: ClientCtx, slots: SlotsLike, localeSource: LocaleSource, pages: InvestPagesApi, log: InvestLogger): () => void {
  const disposers: Array<() => void> = [];
  if (!entrySeated(ctx, MAIN_SLOT, PANEL_ID)) {
    disposers.push(slots.inject(MAIN_SLOT, () => slots.register(
      { name: MAIN_SLOT, key: PANEL_ID, locale: NAMESPACE },
      () => createElement(InvestTab, {
        localeSource,
        pages,
        surface: 'panel',
        ...panelSession(),
      }),
    )));
  }
  if (!entrySeated(ctx, PANELLIST_SLOT, PANEL_ID)) {
    disposers.push(slots.inject(PANELLIST_SLOT, () => slots.register(
      {
        name: PANELLIST_SLOT,
        id: PANEL_ID,
        order: PANEL_ORDER,
        locale: NAMESPACE,
        // thunk 才会跟随语言:宿主在语言切换后重新解析这一行。
        label: () => translateWith(localeSource, NAMESPACE, 'tab.invest'),
      },
      InvestPanelIcon,
    )));
  }
  log.info(`左侧栏入口已挂上 (${PANEL_ID})`);
  return () => {
    while (disposers.length > 0) disposers.pop()?.();
  };
}

/**
 * 全局面板没有会话 prop(`main` 席位是 root 作用域),所以借**最后一次在屏的会话**:
 * 请求头带上它,Host 就会用那个会话的 cwd 解析工作区。从没有会话在屏时就不带 ——
 * Host 退回环境变量/cwd 并告警,与 tab 在旧宿主上的降级路径同一条。
 * @returns 传给 {@link InvestTab} 的会话 props(可能为空)。
 */
function panelSession(): { sessionId?: string } {
  const sessionId = getShell()?.lastScreenSession();
  return sessionId === undefined ? {} : { sessionId };
}

/**
 * 左侧栏入口的图标。
 *
 * 与右侧栏 tab 同一个字形({@link TrendingUp}):两个入口指向同一块工作台,
 * 认得出它们是同一件事。尺寸由宿主给(窄栏与宽栏不同)。
 * @param props - 宿主给的图标尺寸。
 * @returns 图标节点。
 */
function InvestPanelIcon(props?: { size?: number }): ReactElement {
  return createElement(TrendingUp, { size: props?.size ?? 16, strokeWidth: 1.8, 'aria-hidden': true });
}

/**
 * chip 上的标题:图标 + 名字。
 * @param localeSource - 语言面持有者(标题跟随语言)。
 * @param titleKey - 标题的字典 key(现在只有「投资」那个 tab)。
 * @param icon - 行内图标元素(与 guide 条目同一个图标)。
 * @returns 标题节点。
 */
function InvestTabTitle(localeSource: LocaleSource, titleKey: string, icon: ReactElement): ReactElement {
  return createElement('span', {
    className: 'dsh-invest-tab-title',
    style: { color: 'var(--dsw-alias-label-tertiary)', display: 'flex', flex: 'none', gap: '6px' },
  },
  icon,
  translateWith(localeSource, NAMESPACE, titleKey));
}

/*
 * 面板可见性:子插件(自选视窗)与核心自己的定时器都该按它停表。放在公开入口是
 * 因为「隐藏就停」这条纪律必须只有一处实现。
 */
export { observePanelVisibility, type PanelVisibility } from './panel-visibility.ts';

/*
 * 会话面板 hover 的轻量 K 线：自选插件只负责卡片与位置，图与数据由核心这里给。
 * 预取在鼠标停留时先拉历史与 Vela；卡片挂载时复用同一条 promise。
 */
export { openExecutorSession } from './components/session-binding-chip.tsx';
export { openTradingWorkbench } from './session-navigation.ts';
export { currentInvestService } from './invest/current.ts';
export {
  useExecutorSessionList,
  useExecutorSessionPositions,
  useExecutorSessionView,
  type ExecutorSessionListOptions,
  type ExecutorSessionListReader,
  type ExecutorSessionListResult,
  type ExecutorSessionPositionsOptions,
  type ExecutorSessionPositionsResult,
  type ExecutorSessionViewReader,
  type ExecutorSessionViewSubscriber,
} from './executor-session-live.ts';
export {
  boundExecutorSessionOf,
  boundExecutorSessionsOf,
  executorSessionRowsOf,
} from './executor-session-binding.ts';
export {
  equitySeriesOf,
  equityStartOf,
  readExecutorSessionEquity,
  type ExecutorEquityPointView,
} from './executor-session-api.ts';
export {
  sessionIdOfSlot,
  useSessionWorkspaceOfSlot,
  type SessionSlotProps,
} from './slot-session.ts';
export {
  currentColorScheme,
  subscribeColorScheme,
  upDownColorsOf,
  type UpDownColors,
} from './color-scheme.ts';
export { QuoteHoverChart } from './components/quote-hover-chart.tsx';
export type {
  QuoteHoverChartLabels,
  QuoteHoverChartProps,
  QuoteHoverChartStatus,
  QuoteHoverFallbackPoint,
} from './components/quote-hover-chart.tsx';
export { loadQuoteChartData, preloadQuoteHoverChart } from './quote-chart-data.ts';
export type { QuoteChartData, QuoteChartIdentity, QuoteChartTarget } from './quote-chart-data.ts';

/*
 * 通用 symbol search 面板:图表/票据的 symbol search 之外的另一种目录搜索 UI。
 * 自选页的「添加标的」与首页头部搜索共用;自选用多选,首页用单选 + panel 容器。
 */
export { SymbolSearchPanel } from './components/symbol-search-panel.tsx';
export {
  createSourcesClient,
  loadSourceInfo,
  loadSourceInfos,
  loadSources,
  peekSources,
  resetSourcesStore,
  SOURCES_STORAGE_KEY as INVEST_SOURCES_STORAGE_KEY,
  type InvestSourceInfo,
  type SourcesClient,
  type SourcesLoad,
} from './sources-store.ts';
export { createSymbolCatalogApi, loadSymbolQuotes } from './symbol-catalog.ts';
export { quoteSparkUri, sparkDataUri, sparkXsOfQuote, type SparkOptions, type SparkPalette } from './spark.ts';
export { hydrateQuoteSparks, rememberQuoteSparks, stripQuoteSpark } from './quote-spark-history.ts';
export { isInverseInstrument, positionUnrealizedOf, positionValuationOf, type PositionValuation, type PositionValuationInput } from 'dsh-invest-executor';
export type { SymbolCatalogApiOptions, SymbolQuoteTarget } from './symbol-catalog.ts';

export type {
  SymbolCatalogIndex,
  SymbolCatalogPort,
  SymbolCatalogRow,
  SymbolManualParse,
  SymbolManualParser,
  SymbolSearchAddItem,
  SymbolSearchEntry,
  SymbolSearchGroup,
  SymbolSearchPanelProps,
  SymbolSearchResult,
  SymbolScopedSearch,
  SymbolScopedSearchPage,
  SymbolScopedSearchQuery,
  SymbolSourceInfo,
  SymbolStatusResult,
  SymbolWarmInfo,
  SymbolWarmResult,
} from './components/symbol-search-panel.tsx';

/*
 * 插件级通知：宿主没有通知服务，核心的 toast host 是 shell.overlay 上的全局
 * toaster。子插件（例如价格预警 outbox）只发请求，渲染与右下角位置归核心。
 */
export { dismissToast, showDetailToast, showToast, subscribeToasts, currentToasts } from './notifications.ts';
export type { ToastItem, ToastKind, ToastRequest } from './notifications.ts';

/*
 * 消息中心：首页右上角与图表页顶栏共用同一个弹窗与 store。子插件也可以从这里
 * 取 `outboxStore()` 订阅未读，但发布消息应走 `ctx.investOutbox`（宿主半）。
 */
export { OutboxPanel } from './outbox/panel.tsx';
export type { OutboxFilter, OutboxPanelProps } from './outbox/panel.tsx';
export { openOutbox } from './outbox/open.ts';
export { outboxStore, startOutbox } from './outbox/singleton.ts';
export { useOutbox, useOutboxUnread } from './outbox/hooks.ts';
export type { OutboxSnapshot } from './outbox/store.ts';
export { subscribeCatalogEvents } from './catalog-events.ts';
export type { CatalogEvent } from '../shared/invest/catalog.ts';

/*
 * 开一个创造模式任务：宿主建空白会话、选创造模式、把提示词预填进输入框。
 * 子插件的「让 agent 写一个页面」入口共用这一条路径，不再各自持有 `uiWorkspace`。
 */
export { startCreatorSession } from './navigation.ts';

/*
 * 通用 symbol picker：打开核心的 `SymbolSearchPanel` 并等一行选择。执行会话票据
 * 一直用它；自动化任务的「标的」字段也复用它，不再各写一份目录搜索弹窗。
 */
export { openSymbolPicker } from './symbol-picker.ts';
export { instrumentRefKey } from '../shared/invest/identity.ts';
export type { SymbolPickerOptions, SymbolSearchPick } from './symbol-picker.ts';

/*
 * 打开 symbol search 的唯一边界：窄屏压页面栈，宽屏挂弹窗。各入口只提供
 * `render` 与标题，不再各自判断宽度或拼页面栈参数。
 */
export {
  openSymbolSearchSurface,
  preferSymbolSearchPage,
  SYMBOL_SEARCH_PAGE_KIND,
  SYMBOL_SEARCH_PAGE_MAX_WIDTH,
  SymbolSearchSurfacePage,
} from './symbol-search/surface.tsx';
export type {
  OpenSymbolSearchOptions,
  SymbolSearchSurfaceCloseInfo,
  SymbolSearchSurfaceHandle,
  SymbolSearchSurfaceMode,
  SymbolSearchSurfacePageParams,
  SymbolSearchSurfaceRender,
  SymbolSearchSurfaceRenderProps,
} from './symbol-search/surface.tsx';
