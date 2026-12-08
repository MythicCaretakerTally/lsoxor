// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器半入口:「我的」一级页面、条目席位与首批条目。
 *
 * ## 「我的」是导航面
 *
 * 页面自己**不认识**任何条目:条目由插件往 `dsh-invest-me.items` 席位注入,页面
 * 只读账本、投影状态、按去处压栈或切一级页面。首批三个条目也走同一条公开路径
 * (priority 1000),所属插件用同 id 的低 priority 注册即可接管。
 *
 * ## 静态 inject 只有 `slots`
 *
 * 与首页同一条判据:`slots` 是外壳核心服务,任何部署都有;`locale`、`invest`、
 * 都可能晚到或不存在,一律动态注入 + 形状再证。缺了只降级。
 *
 * @module dsh-invest-me/client
 */

import { createElement, type ReactElement } from 'react';
import { CircleUserRound } from 'lucide-react';
import type { InvestNavPageProps } from 'dsh-invest/client/service';
import {
  ME_ITEMS_SLOT,
  ME_NAV_ID,
  ME_BUNDLE_PACKAGE,
  ME_NAV_ORDER,
  ME_SEED_PRIORITY,
  ME_SLOT_OWNER_ID,
  NAMESPACE,
  OVERLAY_SLOT,
} from './constants.ts';
import { readEntries, meEntryOf, meTextOf } from '../entries.ts';
import { MePage } from './components/me-page.tsx';
import { registerSeedPages } from './seed/pages.ts';
import { createAboutStatusSource } from './seed/about-status.ts';
import { seedEntries } from './seed/entries.ts';
import { DICT_EN, DICT_ZH, createLocaleSource, translateWith, type LocaleSource } from './i18n.ts';
import { createValueStore, type ValueStore } from './store.ts';
import {
  asRecord,
  localeFaceOf,
  navOf,
  pagesOf,
  reportOf,
  pluginNavigationOf,
  slotsOf,
  updateOf,
} from './services.ts';
import { ensureStyles } from './styles.ts';
import type {
  ClientCtx,
  InvestNavRegistry,
  InvestPagesApi,
  InvestUpdateFace,
  LocaleFace,
  PluginNavigationFace,
  SlotsLike,
} from './types.ts';

/** Cordis 插件名。 */
export const name = 'dsh-invest-me';

/** 静态依赖:只有外壳核心服务。 */
export const inject = ['slots'];

/** 已经挂过本插件的**宿主**。 */
const mountedHosts = new WeakSet<object>();

/** 读 options.id / options.key 判断某条目是否已在账本里(二次挂载守卫)。 */
function entrySeated(slots: SlotsLike, slot: string, id: string): boolean {
  for (const entry of readEntries(slots, slot)) {
    const options = asRecord(asRecord(entry)?.['options']);
    if (options?.['id'] === id || options?.['key'] === id) return true;
  }
  return false;
}

/** 「我的」图标:未选中是描边的人,选中是实心的人(与首页的选中态同一做法)。 */
function meIcon(size: number, selected: boolean): ReactElement {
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
      d: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 4.2a3.4 3.4 0 1 1 0 6.8 3.4 3.4 0 0 1 0-6.8Zm0 15a7.7 7.7 0 0 1-5.6-2.4c.9-2 3-3.4 5.6-3.4s4.7 1.4 5.6 3.4A7.7 7.7 0 0 1 12 21.2Z',
    }));
  }
  return createElement(CircleUserRound, {
    size,
    strokeWidth: 1.75,
    'aria-hidden': 'true',
    style: { flex: 'none' },
  });
}

/** 一句异常文本(只用于诊断)。 */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 声明 `dsh-invest-me.items` 席位。
 *
 * 挂到宿主的 `shell.overlay` 上:那是一个 list 席位(宿主一定有),条目本身返回
 * `null`,只把子席位写进 `children` 表。宿主的席位核心要求「先声明后注册」,
 * 而「我的」不是宿主画的席位 —— 与首页同一招。
 */
function declareMeSlots(ctx: ClientCtx, slots: SlotsLike, warn: (message: string) => void): void {
  try {
    ctx.effect(() => slots.inject(OVERLAY_SLOT, () => {
      if (entrySeated(slots, OVERLAY_SLOT, ME_SLOT_OWNER_ID)) return undefined;
      try {
        return slots.register({
          name: OVERLAY_SLOT,
          id: ME_SLOT_OWNER_ID,
          children: {
            [ME_ITEMS_SLOT]: { kind: 'list', scope: 'root' },
          },
        }, () => null);
      } catch (error) {
        warn(`「我的」席位声明被拒(下游注入不可用):${messageOf(error)}`);
        return undefined;
      }
    }), 'dsh-invest-me: me slots');
  } catch (error) {
    warn(`「我的」席位注入失败(下游注入不可用):${messageOf(error)}`);
  }
}

/**
 * 注册首批条目(低优先级兜底)。
 *
 * 每次只注册一类去处:页面条目由 invest 注入持有,插件详情条目由
 * pluginNavigation 注入持有。对应能力不在时那一条不出现 —— 列表里不会留下
 * 「有行、点了却没有去处」的条目。
 */
function registerSeedEntries(
  slots: SlotsLike,
  entries: ReturnType<typeof seedEntries>,
  only: 'page' | 'plugin',
  pagesStore: ValueStore<InvestPagesApi | undefined>,
  pluginStore: ValueStore<PluginNavigationFace | undefined>,
  warn: (message: string) => void,
): () => void {
  let disposed = false;
  try {
    const disposeInject = slots.inject(ME_ITEMS_SLOT, () => {
      const disposers: Array<() => void> = [];
      for (const entry of entries) {
        if (entrySeated(slots, ME_ITEMS_SLOT, entry.id)) continue;
        const descriptor = meEntryOf(entry.component);
        const target = descriptor?.target;
        if (target?.kind !== only) continue;
        if (only === 'plugin' && pluginStore.getSnapshot() === undefined) continue;
        if (only === 'page' && target.kind === 'page') {
          let registered = false;
          try {
            registered = pagesStore.getSnapshot()?.registration(target.pageKind) !== undefined;
          } catch {
            registered = false;
          }
          if (!registered) continue;
        }
        const title = meTextOf(descriptor?.title, entry.id);
        try {
          disposers.push(slots.register({
            name: ME_ITEMS_SLOT,
            id: entry.id,
            order: entry.order,
            priority: ME_SEED_PRIORITY,
            label: () => meTextOf(descriptor?.title, title),
          }, entry.component));
        } catch (error) {
          warn(`首批条目 ${entry.id} 注册被拒:${messageOf(error)}`);
        }
      }
      return () => {
        for (const dispose of disposers.splice(0).reverse()) {
          try {
            dispose();
          } catch {
            /* 已清理 */
          }
        }
      };
    });
    return () => {
      if (disposed) return;
      disposed = true;
      disposeInject();
    };
  } catch (error) {
    warn(`首批条目注入失败:${messageOf(error)}`);
    return () => { /* 没注册成功,不需要撤销 */ };
  }
}

/**
 * 造导航页组件。
 * @param deps - 席位、语言面、两个晚到注册表与上报口。
 * @returns 导航页组件。
 */
function makeMeNavPage(deps: {
  readonly slots: SlotsLike;
  readonly localeSource: LocaleSource;
  readonly navStore: ValueStore<InvestNavRegistry | undefined>;
  readonly pagesStore: ValueStore<InvestPagesApi | undefined>;
  readonly pluginStore: ValueStore<PluginNavigationFace | undefined>;
  readonly report?: (event: string, fields: Record<string, string | number | boolean>) => void;
}): (props: InvestNavPageProps) => ReactElement {
  return function MeNavPage(props: InvestNavPageProps): ReactElement {
    return createElement(MePage, {
      slots: deps.slots,
      localeSource: deps.localeSource,
      navStore: deps.navStore,
      pagesStore: deps.pagesStore,
      pluginStore: deps.pluginStore,
      ...(props.locale === undefined ? {} : { locale: props.locale }),
      ...(props.sessionId === undefined ? {} : { sessionId: props.sessionId }),
      ...(props.workspace === undefined ? {} : { workspace: props.workspace }),
      ...(deps.report === undefined ? {} : { report: deps.report }),
    });
  };
}

/**
 * 浏览器半入口。
 * @param ctx - 浏览器插件上下文。
 */
export function apply(ctx: ClientCtx): void {
  ensureStyles();
  const slots = slotsOf(ctx);
  if (slots === undefined) {
    console.warn('[dsh-invest-me] slots 形状不符,「我的」未注册。');
    return;
  }
  if (mountedHosts.has(slots)) {
    console.info('[dsh-invest-me] 本页已挂载过本插件,跳过重复注册。');
    return;
  }
  if (typeof ctx.inject !== 'function') {
    console.warn('[dsh-invest-me] ctx.inject 不可用,「我的」未注册。');
    return;
  }
  mountedHosts.add(slots);
  ctx.effect(() => () => { mountedHosts.delete(slots); }, 'dsh-invest-me: mount guard');

  const localeSource = createLocaleSource();
  const t = (key: string, params?: Record<string, string | number>): string =>
    translateWith(localeSource, key, params);
  const warn = (message: string): void => { console.warn(`[dsh-invest-me] ${message}`); };

  const navStore = createValueStore<InvestNavRegistry | undefined>(undefined);
  const pagesStore = createValueStore<InvestPagesApi | undefined>(undefined);
  const updateStore = createValueStore<InvestUpdateFace | undefined>(undefined);
  const pluginStore = createValueStore<PluginNavigationFace | undefined>(undefined);
  const seeds = seedEntries(t, createAboutStatusSource(updateStore, t), ME_BUNDLE_PACKAGE);

  declareMeSlots(ctx, slots, warn);

  // 语言:注册字典 + 把服务面交给界面。缺了走本地默认语言。
  ctx.inject(['locale'], (injected) => {
    const face: LocaleFace | undefined = localeFaceOf(injected.get('locale'));
    if (face === undefined) {
      warn('locale 形状不符,界面回退默认语言。');
      return undefined;
    }
    localeSource.set(face);
    let disposeDictionaries = (): void => { /* 未注册成功时无事可撤 */ };
    try {
      disposeDictionaries = face.register(NAMESPACE, { zh: DICT_ZH, en: DICT_EN });
    } catch (error) {
      warn(`字典注册被拒(界面回退默认语言):${messageOf(error)}`);
    }
    return () => {
      localeSource.set(undefined);
      disposeDictionaries();
    };
  });

  ctx.inject(['pluginNavigation'], (injected) => {
    const face = pluginNavigationOf(injected.get('pluginNavigation'));
    if (face === undefined) {
      warn('pluginNavigation 形状不符,「设置」打不开插件详情页。');
      return undefined;
    }
    pluginStore.set(face);
    const disposeSeed = registerSeedEntries(slots, seeds, 'plugin', pagesStore, pluginStore, warn);
    return () => {
      disposeSeed();
      pluginStore.set(undefined);
    };
  });

  ctx.inject(['invest'], (injected) => {
    const invest = injected.get('invest');
    const nav = navOf(invest);
    const pages = pagesOf(invest);
    const update = updateOf(invest);
    const report = reportOf(invest);
    navStore.set(nav);
    pagesStore.set(pages);
    updateStore.set(update);

    let disposeNav: (() => void) | undefined;
    if (nav === undefined) {
      warn('invest 没有 nav 能力面:「我的」挂不进导航组。');
    } else if (nav.has(ME_NAV_ID)) {
      // 二次挂载 / 另一个接线先注册了:不抢,也不撤销别人的那一项。
      warn('导航组里已经有「我的」,跳过注册。');
    } else {
      try {
        disposeNav = nav.register({
          id: ME_NAV_ID,
          order: ME_NAV_ORDER,
          title: () => t('nav.title'),
          icon: (size: number, selected: boolean) => meIcon(size, selected),
          component: makeMeNavPage({
            slots,
            localeSource,
            navStore,
            pagesStore,
            pluginStore,
            ...(report === undefined ? {} : { report }),
          }),
        });
        console.info(`[dsh-invest-me] 「我的」已注册到导航组(${ME_NAV_ID})。`);
      } catch (error) {
        warn(`「我的」注册被拒:${messageOf(error)}`);
      }
    }

    let disposePages = (): void => { /* 没有页面栈时无事可撤 */ };
    let disposeSeedEntries = (): void => { /* 没有页面栈时也没有条目 */ };
    if (pages === undefined) {
      warn('invest 没有 pages 能力面:首批二级页与条目都不注册。');
    } else {
      disposePages = registerSeedPages({ pages, updateStore, translate: t, warn });
      disposeSeedEntries = registerSeedEntries(slots, seeds, 'page', pagesStore, pluginStore, warn);
    }

    return () => {
      disposeSeedEntries();
      disposePages();
      if (typeof disposeNav === 'function') disposeNav();
      navStore.set(undefined);
      pagesStore.set(undefined);
      updateStore.set(undefined);
    };
  });
}

export type { InvestNavPageProps };
export { ME_ITEMS_SLOT, ME_NAV_ID, ME_NAV_ORDER, NAMESPACE };
