// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器半入口:核心「投资」tab 里的「资产」一级页面、`asset:overview` 窗口、
 * 语言/偏好/命令/快捷键。
 *
 * ## 一级页面,不是独立 tab
 *
 * 资产页通过 `ctx.invest.nav.register` 挂进核心的导航组(与自选页同形):插件只加
 * 一项,不拥有导航条。所以本包**不注册**右侧栏 tab。
 *
 * ## 静态 inject 只有 `slots`
 *
 * 与核心同一条判据:`slots` 是外壳核心服务,任何部署都有;`locale`、`configForms`、
 * `invest`、`commands`、`shortcuts`、`notifications` 都可能晚到或不存在,一律
 * 动态注入 + 形状再证。缺了只降级。
 *
 * @module dsh-invest-asset/client
 */

import { createElement, useMemo, useSyncExternalStore, type ReactElement } from 'react';
import { PieChart } from 'lucide-react';
import type {
  InvestNavPageProps,
  InvestScope,
  InvestWorkbenchServiceLike,
  WindowComponentProps,
} from 'dsh-invest/client/service';
import { openExecutorSession, openTradingWorkbench } from 'dsh-invest/client';
import {
  ASSET_NAV_ID,
  ASSET_WINDOW_ID,
  EXECUTOR_SESSION_PAGE,
  LIVE_EXECUTOR_SESSION_ID,
  NAMESPACE,
  SETTINGS_SLOT,
  SESSION_PANEL_SECTION_SLOT,
  SESSION_TRADING_SECTION_ID,
  SESSION_TRADING_SECTION_ORDER,
} from './constants.ts';
import { makeSettingsCard } from './components/settings-card.tsx';
import { SessionTradingSection, type SessionTradingSectionProps } from './components/session-trading-section.tsx';
import { AssetSurface } from './components/asset-surface.tsx';
import { createInvestAssetService } from './invest-asset.ts';
import { createLiveSessionApi } from './live-session-api.ts';
import { makeAssetWindow } from './window.tsx';
import {
  boundTranslate,
  createLocaleSource,
  translateWith,
  DICT_EN,
  DICT_ZH,
  type LocaleSource,
} from './i18n.ts';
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
import { createAssetSettings, type AssetSettingsStore } from './settings.ts';
import { ensureStyles } from './styles.ts';
import type {
  ClientCtx,
  CommandsLike,
  NotificationsLike,
  SlotsLike,
} from './types.ts';

/** Cordis 插件名。 */
export const name = 'dsh-invest-asset';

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

/**
 * 已经挂过本插件的**宿主**。
 *
 * 与 watchlist 同一条理由:runner 会为每一次注册分配新的 shadowing priority,
 * 席位账本自带的同 id 去重跨两次挂载永远不触发。这里拿 `ctx.slots` 当键:同一页的
 * 第二次挂载共享同一个 slots 服务,而不同页/不同宿主替身各有自己的 slots 对象。
 */
const mountedHosts = new WeakSet<object>();

/** 资产图标(行内图标库组件,不依赖宿主图标包)。 */
function assetIcon(size: number, selected: boolean): ReactElement {
  if (selected) {
    return createElement('svg', {
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      fill: 'currentColor',
      'aria-hidden': 'true',
      focusable: 'false',
      style: { flex: 'none' },
    },
    createElement('path', { d: 'M11 2.05A10 10 0 1 0 21.95 13H11a2 2 0 0 1-2-2V2.05Z' }),
    createElement('path', { d: 'M13 2.05V10a1 1 0 0 0 1 1h7.95A10 10 0 0 0 13 2.05Z' }));
  }
  return createElement(PieChart, {
    size,
    strokeWidth: 1.75,
    'aria-hidden': 'true',
    style: { flex: 'none' },
  });
}

/** 全局作用域(窗口入口的回退)。 */
function globalScope(): InvestScope {
  return { kind: 'global', workspaceId: null, sessionId: null };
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
      named = (ctx.logger as (name?: string) => { warn?(message: string): void; info?(message: string): void })('dsh-invest-asset');
    } catch {
      named = undefined;
    }
  }
  return {
    warn: (message) => { if (named?.warn) named.warn(message); else console.warn(`[dsh-invest-asset] ${message}`); },
    info: (message) => { if (named?.info) named.info(message); else console.info(`[dsh-invest-asset] ${message}`); },
  };
}

export function apply(ctx: ClientCtx): void {
  const log = logOf(ctx);
  ensureStyles();
  const slots: SlotsLike | undefined = slotsOf(ctx);
  if (slots === undefined) {
    log.warn('slots 形状不符,资产页未注册。');
    return;
  }
  if (mountedHosts.has(slots)) {
    log.info('本页已挂载过本插件,跳过重复注册。');
    return;
  }
  if (typeof ctx.inject !== 'function') {
    log.warn('ctx.inject 不可用,资产页未注册。');
    return;
  }
  mountedHosts.add(slots);
  ctx.effect(() => () => { mountedHosts.delete(slots); }, 'dsh-invest-asset: mount guard');

  const localeSource: LocaleSource = createLocaleSource();
  const settings: AssetSettingsStore = createAssetSettings();
  const investHolder = createValueStore<InvestWorkbenchServiceLike>();
  const notificationsHolder = createValueStore<NotificationsLike>();
  const layoutHolder = createValueStore<{ openRightbar(track: boolean, fullscreen: boolean): void }>();

  const SessionTradingSectionEntry = (props: Record<string, unknown>): ReactElement => {
    const invest = useSyncExternalStore(investHolder.subscribe, investHolder.getSnapshot, investHolder.getSnapshot);
    return createElement(SessionTradingSection, {
      ...(props as unknown as SessionTradingSectionProps),
      localeSource,
      ...(invest?.data === undefined ? {} : { data: invest.data }),
      ...(invest?.quotes === undefined ? {} : { quotes: invest.quotes }),
      ...(invest?.portfolios === undefined ? {} : { portfolios: invest.portfolios }),
      ...(invest?.history === undefined ? {} : { history: invest.history }),
      openSession: openExecutorSession,
      openWorkbench: openTradingWorkbench,
    });
  };
  ctx.effect(() => {
    if (entrySeated(slots, SESSION_PANEL_SECTION_SLOT, SESSION_TRADING_SECTION_ID)) return undefined;
    return slots.inject(SESSION_PANEL_SECTION_SLOT, () => slots.register(
      {
        name: SESSION_PANEL_SECTION_SLOT,
        id: SESSION_TRADING_SECTION_ID,
        order: SESSION_TRADING_SECTION_ORDER,
        label: () => translateWith(localeSource, 'sessionPanel.trading.title'),
      },
      (props: Record<string, unknown>) => createElement(SessionTradingSectionEntry, props),
    ));
  }, 'dsh-invest-asset: session trading');

  /*
   * 对外服务面：自选页的「持仓」页签订阅它。provide 失败只意味着下游看不到持仓，
   * 资产页本身仍然完整，所以只报一句、不抛。
   */
  if (typeof ctx.provide !== 'function') {
    log.warn('ctx.provide 不可用,investAsset 未提供(自选页的持仓页签拿不到数据)。');
  } else {
    try {
      ctx.provide('investAsset', createInvestAssetService({
        portfolios: () => investHolder.getSnapshot()?.portfolios,
      }));
    } catch (error) {
      log.warn(`investAsset 注册被拒(自选页的持仓页签拿不到数据):${String(error)}`);
    }
  }

  const t = (key: string, params?: Record<string, string | number>): string =>
    translateWith(localeSource, key, params);
  const notify = (message: string): void => {
    const notifications = notificationsHolder.getSnapshot();
    try {
      notifications?.notify({ title: t('nav.title'), body: message, level: 'success' });
    } catch {
      /* 通知是可选面 */
    }
  };

  /**
   * 打开资产页。
   *
   * 必须先展开右侧栏:sidebar-right 的 `openTab` 只作用于**已 adopt 的会话**,
   * 而会话是在展开时 adopt 的。顺序反了的表现是「命令执行了,面板没出现」。
   */
  const openAssets = (): void => {
    const invest = investHolder.getSnapshot();
    if (invest === undefined) return;
    if (!invest.features.includes('nav')) {
      // 老核心没有导航组:窗口是唯一入口;没有窗口能力时只能什么都不做。
      if (invest.features.includes('windowType')) {
        try {
          invest.openWindow({ typeId: ASSET_WINDOW_ID }, globalScope());
        } catch {
          /* 窗口层不可用 */
        }
      }
      return;
    }
    try {
      layoutHolder.getSnapshot()?.openRightbar(true, false);
    } catch {
      /* 布局服务缺席:继续尝试切页 */
    }
    /*
     * 展开右侧栏是 React 状态更新;`show` 在 adopt 之前调用会被静默丢弃。
     * 50ms 足够一次提交,又短到用户感知不到。
     */
    setTimeout(() => {
      try {
        invest.nav.show(ASSET_NAV_ID);
      } catch {
        /* 宿主没有导航组:只是少一个入口 */
      }
    }, 50);
  };

  /**
   * 资产一级页面。
   *
   * 会话/工作区由核心的页面壳随渲染传下来(它在 tab 根里已经解析过这两样),
   * 这里不再自己读 `useSession`/`useSessions`。
   * @param props - 导航组宿主给的环境。
   * @returns 资产页。
   */
  function AssetsPage(props: InvestNavPageProps): ReactElement {
    const invest = investHolder.getSnapshot();
    const preferences = invest !== undefined && invest.features.includes('preferences')
      ? invest.preferences
      : undefined;
    const liveSession = useMemo(() => createLiveSessionApi({
      sessionId: () => props.sessionId,
      workspace: () => props.workspace,
    }), [props.sessionId, props.workspace]);
    return createElement(AssetSurface, {
      localeSource,
      settings,
      visible: true,
      liveSession,
      ...(props.sessionId === undefined ? {} : { sessionId: props.sessionId }),
      ...(invest?.portfolios === undefined ? {} : { portfolios: invest.portfolios }),
      ...(invest?.quotes === undefined ? {} : { quotes: invest.quotes }),
      ...(props.workspace === undefined ? {} : { workspace: props.workspace }),
      ...(preferences === undefined ? {} : {
        onConnectAccount: () => { preferences.open('trading', props.seat ?? 'tab'); },
      }),
      onOpenExecutorSession: () => {
        const current = investHolder.getSnapshot();
        current?.pages?.open({
          kind: EXECUTOR_SESSION_PAGE,
          params: { executorSessionId: LIVE_EXECUTOR_SESSION_ID },
        });
      },
      onNotify: (message) => notify(message),
      onOpenInstrument: (target) => {
        const invest = investHolder.getSnapshot();
        if (invest?.instrumentDetail === undefined) return;
        void invest.instrumentDetail.open(target);
      },
      onRestartGuide: () => { investHolder.getSnapshot()?.onboarding.request(); },
    });
  }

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
    ctx.effect(() => settings.attach(forms.get(NAMESPACE)), 'dsh-invest-asset: settings scope');
    ctx.effect(() => forms.whileServed([NAMESPACE], () => slots.inject(SETTINGS_SLOT, () => slots.register(
      { name: SETTINGS_SLOT, key: NAMESPACE, locale: NAMESPACE },
      makeSettingsCard(settings, localeSource),
    ))), 'dsh-invest-asset: settings card');
  });

  // 布局:openAssets 需要右侧栏先展开(见 openAssets 的注释)。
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

  // 命令与快捷键:缺了页面照常工作。
  ctx.inject(['commandUi'], (injected) => {
    const commandUi = commandUiOf(injected.get('commandUi'));
    if (commandUi === undefined) return;
    try {
      return commandUi.register({
        name: 'assets',
        label: () => t('command.open'),
        available: () => true,
        ui: { kind: 'action', run: () => openAssets() },
      });
    } catch (error) {
      log.warn(`/assets 命令注册被拒:${String(error)}`);
      return;
    }
  });
  ctx.inject(['commands'], (injected) => {
    const commands: CommandsLike | undefined = commandsOf(injected.get('commands'));
    if (commands === undefined) return;
    try {
      return commands.register({
        name: 'assets',
        description: t('command.open'),
        run: openAssets,
      });
    } catch (error) {
      log.warn(`commands.register 被拒:${String(error)}`);
      return;
    }
  });
  ctx.inject(['shortcuts'], (injected) => {
    const shortcuts = shortcutsOf(injected.get('shortcuts'));
    if (shortcuts === undefined) return;
    try {
      return shortcuts.register({
        id: 'dsh-invest-asset.open',
        label: () => t('shortcut.open'),
        aliases: ['assets', '资产'],
        // 不声明默认键位:宿主的 register 在默认值重叠时直接抛错,而 ui-workspace 是
        // required entry —— 本插件先占了它要用的键,uiWorkspace 服务就永远不就位,
        // 整页 web boot 失败。冲突检查遍历全部 profile,只避开当前平台没有用。
        // 命令仍会出现在「设置 → 快捷键」里,由用户自行绑定。
        defaults: {},
        regions: ['page', 'editable', 'terminal'],
        modals: [],
        resolve: () => ({ status: 'handled', run: openAssets }),
      });
    } catch (error) {
      log.warn(`快捷键注册被拒:${String(error)}`);
      return;
    }
  });

  // 核心工作台:窗口类型 + 一级页面。核心太老(没有 windowType/nav)就只少窗口/页面。
  ctx.inject(['invest'], (injected) => {
    const invest = investOf(injected.get('invest'));
    if (invest === undefined) {
      log.warn('invest 形状不符,窗口与导航页未接。');
      return;
    }
    investHolder.set(invest);
    const disposers: Array<() => void> = [];
    /*
     * 每次注入都重新注册:`ctx.inject` 在依赖变化时会先跑上一轮的 disposer 再重跑，
     * 所以「旧注册已被撤掉」是常态。不再用 WeakSet 记账——那把锁不会随 disposer
     * 释放，重跑时会让窗口类型静默消失。
     */
    if (invest.features.includes('windowType')) {
      try {
        disposers.push(invest.registerWindowType({
          id: ASSET_WINDOW_ID,
          title: () => boundTranslate(localeSource.getSnapshot())('window.title'),
          singleton: true,
          instrumentAware: false,
          geometry: { w: 860, h: 600 },
          component: makeAssetWindow({
            localeSource,
            settings,
            ...(invest.portfolios === undefined ? {} : { portfolios: invest.portfolios }),
            ...(invest.quotes === undefined ? {} : { quotes: invest.quotes }),
            onNotify: (message) => notify(message),
          }),
        }));
      } catch (error) {
        log.warn(`窗口类型注册被拒:${String(error)}`);
      }
    }
    if (invest.features.includes('nav')) {
      try {
        disposers.push(invest.nav.register({
          id: ASSET_NAV_ID,
          order: 25,
          title: () => t('nav.title'),
          description: () => t('nav.description'),
          icon: (size, selected) => assetIcon(size, selected),
          component: AssetsPage,
        }));
      } catch (error) {
        log.warn(`资产页面注册被拒:${String(error)}`);
      }
    } else {
      log.warn('核心没有 nav 能力面:资产页挂不进导航组。');
    }
    return () => {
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
