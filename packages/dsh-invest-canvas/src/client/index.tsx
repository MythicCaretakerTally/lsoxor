// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器半入口:把「画布」挂进核心的导航组(与首页/图表/自选同级),并声明两张子席位。
 *
 * ## 为什么是导航组的一级页面
 *
 * 画布是**看和摆**的地方,不是某一支标的的附属面。它不绑会话、不绑标的:每张卡片
 * 自己声明订阅,所以它属于工作台本身,和首页一样是打开投资面板就会看到的一级入口。
 *
 * ## 静态 inject 只有 `slots`
 *
 * 与首页同一条判据:`slots` 是外壳核心服务,任何部署都有;`invest` / `locale` 可能晚到
 * 或不存在,一律动态注入 + 形状再证。缺了只降级(没有导航页/回退默认语言)。
 *
 * ## 两类扩展点
 *
 *  · `dsh-invest-canvas.types`  —— 卡片类型(组件上的 `.cardType` 是描述符);
 *  · `dsh-invest-canvas.agents` —— agent 自定义卡的渲染器。
 *
 * 内置六种卡片也走**同一条**注册路径(priority 0),所以下游用更小的 priority 就能
 * 换掉其中任何一个。
 *
 * @module dsh-invest-canvas/client
 */

import { createElement, type ReactElement } from 'react';
import { PanelsTopLeft } from 'lucide-react';
import { CANVAS_NAV_ID, CANVAS_TYPES_SLOT, NAMESPACE } from './constants.ts';
import { CanvasPage, type CanvasPageProps } from './components/canvas-page.tsx';
import { BUILTIN_CARD_TYPES } from './cards/builtin.tsx';
import { DICT_EN, DICT_ZH, createLocaleSource, translateWith, type LocaleSource } from './i18n.ts';
import { entrySeated, registerCanvasSlot, declareCanvasSlots } from './slots.ts';
import {
  asRecord,
  dataFaceOf,
  localeFaceOf,
  navOf,
  openFaceOf,
  quotesFaceOf,
  slotsOf,
} from './services.ts';
import { ensureStyles } from './styles.ts';
import type { ClientCtx, InvestNavPageProps, SlotsLike } from './types.ts';

/** Cordis 插件名。 */
export const name = 'dsh-invest-canvas';

/** 静态依赖:只有外壳核心服务。 */
export const inject = ['slots'];

/** 已经挂过本插件的宿主。 */
const mountedHosts = new WeakSet<object>();

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 画布图标:一块画板 + 两个节点。 */
function canvasIcon(size: number, selected: boolean): ReactElement {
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
    createElement('path', {
      d: 'M3 4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V4Zm4 4a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Zm10 9a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Zm-9.4-5.2 4.9 4.4 1.2-1.4-4.9-4.4-1.2 1.4Z',
      fillRule: 'evenodd',
    }));
  }
  return createElement(PanelsTopLeft, { size, strokeWidth: 1.75, 'aria-hidden': 'true', style: { flex: 'none' } });
}

/**
 * 造导航页组件。
 * @param deps - 席位与宿主面的持有者。
 * @returns 页面组件。
 */
function makeCanvasNavPage(deps: CanvasPageProps): (props: InvestNavPageProps) => ReactElement {
  return function CanvasNavPage(props: InvestNavPageProps): ReactElement {
    return createElement(CanvasPage, {
      ...deps,
      ...(props.locale === undefined ? {} : { locale: props.locale }),
      ...(props.sessionId === undefined ? {} : { sessionId: props.sessionId }),
      ...(props.workspace === undefined ? {} : { workspace: props.workspace }),
      ...(props.navGeometry === undefined ? {} : { navGeometry: props.navGeometry }),
    });
  };
}

/**
 * 注册内建卡片类型(同一条席位路径,priority 0)。
 * @param ctx - 插件 context。
 * @param slots - 席位面。
 * @param warn - 诊断出口。
 */
function registerBuiltinCards(ctx: ClientCtx, slots: SlotsLike, warn: (message: string) => void): void {
  try {
    ctx.effect(() => slots.inject(CANVAS_TYPES_SLOT, () => {
      const disposers: Array<() => void> = [];
      for (const entry of BUILTIN_CARD_TYPES) {
        if (entrySeated(slots, CANVAS_TYPES_SLOT, entry.id)) continue;
        try {
          disposers.push(registerCanvasSlot(slots, {
            name: CANVAS_TYPES_SLOT,
            id: entry.id,
            order: entry.component.cardType?.order,
            priority: entry.component.cardType?.priority ?? 0,
            component: entry.component,
          }));
        } catch (error) {
          warn(`内置卡片类型注册被拒(${entry.id}):${messageOf(error)}`);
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
    }), 'dsh-invest-canvas: builtin card types');
  } catch (error) {
    warn(`内置卡片类型注入失败:${messageOf(error)}`);
  }
}

/**
 * 浏览器半入口。
 * @param ctx - 浏览器插件上下文。
 */
export function apply(ctx: ClientCtx): void {
  ensureStyles();
  const slots = slotsOf(ctx);
  if (slots === undefined) {
    console.warn('[dsh-invest-canvas] slots 形状不符,画布未注册。');
    return;
  }
  if (mountedHosts.has(slots)) {
    console.info('[dsh-invest-canvas] 本页已挂载过本插件,跳过重复注册。');
    return;
  }
  if (typeof ctx.inject !== 'function') {
    console.warn('[dsh-invest-canvas] ctx.inject 不可用,画布未注册。');
    return;
  }
  mountedHosts.add(slots);
  ctx.effect(() => () => { mountedHosts.delete(slots); }, 'dsh-invest-canvas: mount guard');

  const localeSource: LocaleSource = createLocaleSource();
  const warn = (message: string): void => { console.warn(`[dsh-invest-canvas] ${message}`); };

  declareCanvasSlots(ctx, slots, warn);
  registerBuiltinCards(ctx, slots, warn);

  // 语言:注册字典 + 把服务面交给界面。缺了走本地默认语言。
  ctx.inject(['locale'], (injected) => {
    const face = localeFaceOf(injected.get('locale'));
    if (face === undefined) {
      warn('locale 形状不符,界面回退默认语言。');
      return;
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

  // 导航组:画布是「首页 / 图表 / 自选」之间的一级页面。
  ctx.inject(['invest'], (injected) => {
    const invest = injected.get('invest');
    const nav = navOf(invest);
    if (nav === undefined) {
      warn('invest 形状不符,画布挂不进导航组。');
      return;
    }
    const features = asRecord(invest)?.['features'];
    if (Array.isArray(features) && !features.includes('nav')) {
      warn('核心没有 nav 能力面:画布挂不进导航组。');
      return;
    }

    let disposeNav: (() => void) | undefined;
    try {
      disposeNav = nav.register({
        id: CANVAS_NAV_ID,
        order: 5,
        title: () => translateWith(localeSource, 'nav.title'),
        description: () => translateWith(localeSource, 'nav.description'),
        icon: (size: number, selected: boolean) => canvasIcon(size, selected),
        component: makeCanvasNavPage({
          slots,
          localeSource,
          ...(dataFaceOf(asRecord(invest)?.['data']) === undefined ? {} : { data: dataFaceOf(asRecord(invest)?.['data']) }),
          ...(quotesFaceOf(asRecord(invest)?.['quotes']) === undefined ? {} : { quotes: quotesFaceOf(asRecord(invest)?.['quotes']) }),
          open: openFaceOf(invest),
        }),
      });
      console.info(`[dsh-invest-canvas] 画布已注册到导航组(${CANVAS_NAV_ID})。`);
    } catch (error) {
      warn(`画布注册被拒:${messageOf(error)}`);
    }
    return () => {
      if (typeof disposeNav === 'function') disposeNav();
    };
  });
}

export type { CanvasPageProps };
