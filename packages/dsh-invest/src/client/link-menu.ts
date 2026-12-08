/**
 * 工作台链接的**右键菜单**：把「去哪打开」摊成一次明确选择。
 *
 * 左键仍按偏好走（`external-link.ts` 的 `openExternalLink`）；右键是用户的**明确
 * 指定**，所以每一项要么真的做到，要么画成不可用 —— 不做「点下去偷偷换个去处」。
 *
 * ## 为什么用宿主的 contextMenus，而不是自绘一个菜单
 *
 * 宿主的 `contextMenus` 服务（DSH 0.2.3-alpha.2）就是为「插件贡献自己的
 * 目标族」设计的（逐字 *"External plugins extend this map with their own target
 * families."*）；我们注册一个**自己的 kind**（`dsh-invest.link`），宿主那个通用的
 * `url` 菜单（`ui-open-in-app` 的「在侧栏打开 / 系统浏览器 / 复制链接」）就不会被我们
 * 污染，反过来也不劫持聊天里的链接。弹层、焦点、键盘、Toast 都用宿主同一套。
 *
 * @module dsh-invest/client/link-menu
 */

import { createElement, type ReactElement } from 'react';
import { AppWindow, Copy, SquareArrowOutUpRight } from 'lucide-react';
import { describeError } from '../shared/errors.ts';
import type { ClientCtx } from './types.ts';
import { asRecord, entrySeated, slotsOf } from './services.ts';
import {
  canOpenInApp,
  openInSystemBrowser,
  openLinkInApp,
  type ExternalLinkMenuRequest,
} from './external-link.ts';

/** 我们注册的目标族。带命名空间，避免与宿主或其他插件的 kind 相撞。 */
export const LINK_MENU_TARGET = 'dsh-invest.link';

/**
 * 菜单项图标在宿主 `contextMenu.icon` 席位上的 key。
 *
 * 宿主只按 key 找渲染器（`ui-open-in-app` 也是这么注册它的 reveal/copy/sidebar 图标的），
 * 所以动作与渲染器共用同一组常量，改一处不会只改一半（只改动作 = 图标静默消失）。
 */
export const LINK_MENU_ICONS = {
  inApp: 'dsh-invest.link.in-app',
  browser: 'dsh-invest.link.browser',
  copy: 'dsh-invest.link.copy',
} as const;

/** key → 图标组件；宿主渲染菜单项时按 `action.icon.key` 找它。 */
const LINK_MENU_ICON_VIEWS: Record<string, () => ReactElement> = {
  [LINK_MENU_ICONS.inApp]: () => createElement(AppWindow, { size: 14, 'aria-hidden': true }),
  [LINK_MENU_ICONS.browser]: () => createElement(SquareArrowOutUpRight, { size: 14, 'aria-hidden': true }),
  [LINK_MENU_ICONS.copy]: () => createElement(Copy, { size: 14, 'aria-hidden': true }),
};

/** 目标快照（menu 打开时捕获，之后的导航不影响这一次选择）。 */
export interface LinkMenuTarget {
  readonly url: string;
  readonly title?: string;
}

/** 宿主 `MenuAction` 里我们用到的那部分。 */
export interface LinkMenuAction {
  readonly id: string;
  readonly label: string;
  /** 宿主按 key 从 `contextMenu.icon` 席位取渲染器。 */
  readonly icon?: { readonly key: string };
  readonly disabled?: boolean;
  /** `run` 拒绝时宿主展示这句。 */
  readonly failureLabel?: string;
  run?(): void | Promise<void>;
}

/** 宿主 `contextMenus` 服务里我们用到的那部分。 */
export interface ContextMenusLike {
  register(contribution: {
    readonly id: string;
    readonly target: string;
    readonly order: number;
    resolve(target: unknown): readonly LinkMenuAction[];
  }): () => void;
  open(target: unknown, point: { readonly x: number; readonly y: number }): void;
  notify(text: string, success?: boolean): void;
}

/** 菜单文案与操作面（由 `apply` 注入；测试直接喂替身）。 */
export interface LinkMenuOptions {
  readonly t: (key: string) => string;
  /** 复制到剪贴板；失败要抛（宿主会显示 `failureLabel`）。 */
  readonly copy?: (text: string) => Promise<void>;
  /** 诊断出口（形状不符时）。 */
  readonly warn?: (message: string) => void;
}

/** 当前页面上的菜单服务；宿主没装/卸载后为 undefined。 */
let face: ContextMenusLike | undefined;

/**
 * 把一段文本写进剪贴板。
 *
 * 不可用（WebView 没给异步剪贴板、非安全上下文）时抛错，让菜单显示「复制失败」
 * 而不是静默什么也没发生。
 * @param text - 要复制的文本。
 */
async function copyText(text: string): Promise<void> {
  const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard;
  if (clipboard === undefined || typeof clipboard.writeText !== 'function') {
    throw new Error('clipboard unavailable');
  }
  await clipboard.writeText(text);
}

/** 从宿主传来的值里收窄目标；形状不认时 undefined。 */
export function linkMenuTargetOf(value: unknown): LinkMenuTarget | undefined {
  const record = asRecord(value);
  const url = record?.['url'];
  if (typeof url !== 'string' || url.trim() === '') return undefined;
  const title = record?.['title'];
  return { url, ...(typeof title === 'string' && title.trim() !== '' ? { title } : {}) };
}

/**
 * 一次右键的菜单项。
 *
 * 「在应用内打开」只在真的能放下时可用（页面栈挂在 main 席位，或宿主有浏览器 tab）；
 * 「在浏览器打开」永远可用（一次显式点击就是一次用户手势，弹窗拦截放行）。
 * @param target - 这次右键的链接。
 * @param options - 文案与剪贴板。
 * @param notify - 复制结果的反馈（宿主 Toast）。
 * @returns 菜单项；地址不是 http(s) 时为空。
 */
export function linkMenuActions(
  target: LinkMenuTarget,
  options: LinkMenuOptions,
  notify: (text: string, success?: boolean) => void,
): readonly LinkMenuAction[] {
  const { url, title } = target;
  const inApp = canOpenInApp();
  return [
    {
      id: 'in-app',
      label: options.t('linkMenu.inApp'),
      icon: { key: LINK_MENU_ICONS.inApp },
      disabled: !inApp,
      ...(inApp ? { run: () => { openLinkInApp(url, title); } } : {}),
    },
    {
      id: 'browser',
      label: options.t('linkMenu.browser'),
      icon: { key: LINK_MENU_ICONS.browser },
      run: () => { openInSystemBrowser(url); },
    },
    {
      id: 'copy',
      label: options.t('linkMenu.copy'),
      icon: { key: LINK_MENU_ICONS.copy },
      failureLabel: options.t('linkMenu.copyFailed'),
      run: async () => {
        await (options.copy ?? copyText)(url);
        notify(options.t('linkMenu.copied'), true);
      },
    },
  ];
}

/**
 * 在右键位置弹出宿主的共享菜单。
 *
 * 没有 `contextMenus` 服务（老宿主/精简外壳）时返回 `false`：调用方保留浏览器原生
 * 菜单，而不是弹一个空菜单或什么都不做。
 * @param request - 地址、标题与视口坐标。
 * @returns 是否真的弹出了。
 */
export function openLinkMenu(request: ExternalLinkMenuRequest): boolean {
  const menu = face;
  if (menu === undefined) return false;
  const target = linkMenuTargetOf({ url: request.url, title: request.title });
  if (target === undefined) return false;
  try {
    menu.open({ kind: LINK_MENU_TARGET, value: target }, request.point);
    return true;
  } catch {
    return false;
  }
}

/**
 * 把三个图标注册到宿主的 `contextMenu.icon` 席位（keyed、inline）。
 *
 * 与菜单本身分开：图标只负责「长什么样」，菜单项的 key 才是契约；两边共用
 * {@link LINK_MENU_ICONS}。
 * @param ctx - 浏览器半 context。
 * @param warn - 诊断出口。
 */
function registerLinkMenuIcons(ctx: ClientCtx, warn?: (message: string) => void): void {
  const slots = slotsOf(ctx);
  if (slots === undefined || typeof ctx.effect !== 'function') return;
  ctx.effect(() => slots.inject('contextMenu.icon', () => {
    const disposers: Array<() => void> = [];
    for (const [key, Icon] of Object.entries(LINK_MENU_ICON_VIEWS)) {
      if (entrySeated(ctx, 'contextMenu.icon', key)) continue;
      try {
        disposers.push(slots.register({ name: 'contextMenu.icon', key }, Icon));
      } catch (error) {
        warn?.(`链接菜单图标注册被拒:${describeError(error)}`);
      }
    }
    return () => {
      while (disposers.length > 0) disposers.pop()?.();
    };
  }), 'dsh-invest: link menu icons');
}

/**
 * 接上宿主的 `contextMenus` 并注册我们的目标族。
 *
 * 动态注入：宿主没有这个服务时只是少一个右键菜单，左键与页面照常。
 * @param ctx - 浏览器半 context。
 * @param options - 文案、剪贴板与诊断出口。
 */
export function installLinkContextMenu(ctx: ClientCtx, options: LinkMenuOptions): void {
  registerLinkMenuIcons(ctx, options.warn);
  if (typeof ctx.inject !== 'function') return;
  ctx.inject(['contextMenus'], (injected) => {
    const raw = asRecord(injected.get('contextMenus'));
    if (raw === null || typeof raw['register'] !== 'function' || typeof raw['open'] !== 'function') {
      options.warn?.('contextMenus 到了但形状不符,链接右键菜单不可用。');
      return;
    }
    const menu = raw as unknown as ContextMenusLike;
    const notify = (text: string, success?: boolean): void => {
      try {
        menu.notify(text, success);
      } catch {
        /* 反馈失败不影响动作本身 */
      }
    };
    let dispose: () => void;
    try {
      dispose = menu.register({
        id: 'dsh-invest.link',
        target: LINK_MENU_TARGET,
        order: 100,
        resolve: (value) => {
          const target = linkMenuTargetOf(value);
          return target === undefined ? [] : linkMenuActions(target, options, notify);
        },
      });
    } catch (error) {
      options.warn?.(`链接右键菜单注册被拒:${describeError(error)}`);
      return;
    }
    face = menu;
    return () => {
      try {
        dispose();
      } catch {
        /* 注册早已撤销 */
      }
      if (face === menu) face = undefined;
    };
  });
}
