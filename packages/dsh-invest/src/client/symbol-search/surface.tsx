// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 通用 symbol search 的呈现入口：窄屏压页面栈，宽屏挂弹窗。
 *
 * 所有入口（首页头部、图表顶栏、自选「添加标的」、执行会话标的、下载选标的）
 * 都从这里打开面板，页面栈、关闭时机与选中回调的收尾只在这一份实现里。
 *
 * 调用方给一个 `render`：它拿到呈现模式、关闭动作和 `pick` 包装。单选必须在
 * `pick` 里交付，因为它先跑回调、再关闭 —— 回调如果自己压了详情页（过渡页被
 * 替换），就不能再退栈，否则会把刚打开的详情一起退掉。
 *
 * @module dsh-invest/client/symbol-search/surface
 */

import { useSyncExternalStore, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { currentInvestService } from '../invest/current.ts';
import type { InvestPagesApi, PageRenderProps } from '../invest/pages.ts';

/** 面板在宿主里的呈现方式。 */
export type SymbolSearchSurfaceMode = 'dialog' | 'panel';

/** 视口窄于此值时用页面栈整页；宽于它用弹窗。与首页头部搜索的判据一致。 */
export const SYMBOL_SEARCH_PAGE_MAX_WIDTH = 640;

/** 页面栈里承载 symbol search 的 kind。 */
export const SYMBOL_SEARCH_PAGE_KIND = 'symbol-search';

/** 当前视口宽度（没有 window 时 0）。 */
function viewportWidth(): number {
  try {
    return typeof window === 'undefined' ? 0 : window.innerWidth;
  } catch {
    return 0;
  }
}

/**
 * 这次该开整页还是弹窗。
 * @param width - 视口宽度；缺省读 `window.innerWidth`。
 * @returns 窄屏为 true。
 */
export function preferSymbolSearchPage(width: number = viewportWidth()): boolean {
  return width > 0 && width < SYMBOL_SEARCH_PAGE_MAX_WIDTH;
}

/** 关闭原因。`picked` 为真时调用方通常不该再把焦点还给触发器。 */
export interface SymbolSearchSurfaceCloseInfo {
  readonly mode: SymbolSearchSurfaceMode;
  readonly picked: boolean;
}

/** `render` 拿到的动作。 */
export interface SymbolSearchSurfaceRenderProps {
  readonly mode: SymbolSearchSurfaceMode;
  /** 关闭这一面（弹窗卸载；页面栈只在它还是栈顶时退栈）。 */
  readonly close: () => void;
  /**
   * 包装单选回调：先跑回调，再关闭这一面。
   *
   * 回调压了新页（例如打开标的详情）时过渡页已被替换，此时不再退栈。
   */
  readonly pick: <E>(callback: (entry: E) => void) => (entry: E) => void;
}

/** 画面板的回调。 */
export type SymbolSearchSurfaceRender = (props: SymbolSearchSurfaceRenderProps) => ReactElement;

/** 打开参数。 */
export interface OpenSymbolSearchOptions {
  /** 页面栈里承载这一面的 kind；缺省用 symbol search 的 kind。 */
  readonly kind?: string;
  /** 页面栈条目的标题（也是整页层的 aria-label）。 */
  readonly title: string;
  readonly render: SymbolSearchSurfaceRender;
  /** `auto` 缺省：按视口宽度与页面栈可用性选。 */
  readonly mode?: 'auto' | SymbolSearchSurfaceMode;
  /** 页面栈；缺省读当前工作台服务。 */
  readonly pages?: InvestPagesApi;
  /** 视口宽度；测试可注入。 */
  readonly width?: number;
  /** 关闭时恰好调用一次。 */
  readonly onClose?: (info: SymbolSearchSurfaceCloseInfo) => void;
}

/** 打开的句柄。 */
export interface SymbolSearchSurfaceHandle {
  readonly mode: SymbolSearchSurfaceMode;
  /** 替换内容（异步读到源/分组后重画）。 */
  update(render: SymbolSearchSurfaceRender): void;
  close(): void;
}

/** 页面参数：组件订阅 store，`update` 能在不退还栈的情况下换内容。 */
export interface SymbolSearchSurfacePageParams {
  readonly getRender: () => SymbolSearchSurfaceRender;
  readonly subscribe: (listener: () => void) => () => void;
  readonly isTop: () => boolean;
}

/** 页面栈里的 symbol search 正文。 */
export function SymbolSearchSurfacePage({
  params,
  back,
}: PageRenderProps<SymbolSearchSurfacePageParams>): ReactElement {
  const render = useSyncExternalStore(params.subscribe, params.getRender, params.getRender);
  const pick = <E,>(callback: (entry: E) => void): ((entry: E) => void) => (entry) => {
    callback(entry);
    if (params.isTop()) back();
  };
  return render({ mode: 'panel', close: back, pick });
}

/** 弹窗：挂到 body，避免工作台的 container-type 成为 fixed 后代的包含块。 */
function openDialog(options: OpenSymbolSearchOptions): SymbolSearchSurfaceHandle {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root: Root = createRoot(host);
  let render = options.render;
  let picked = false;
  let closed = false;
  const close = (): void => {
    if (closed) return;
    closed = true;
    // 调用点可能在 React 正在渲染/卸载父组件时关闭（首页整页卸载）；同步
    // unmount 会撞上 React 的渲染期。下一个微任务里再拆。
    const dispose = (): void => { root.unmount(); host.remove(); };
    if (typeof queueMicrotask === 'function') queueMicrotask(dispose);
    else setTimeout(dispose, 0);
    options.onClose?.({ mode: 'dialog', picked });
  };
  const actions: SymbolSearchSurfaceRenderProps = {
    mode: 'dialog',
    close,
    pick: (callback) => (entry) => {
      picked = true;
      callback(entry);
      close();
    },
  };
  const draw = (): void => {
    if (closed) return;
    root.render(render(actions));
  };
  draw();
  return {
    mode: 'dialog',
    update(next) {
      if (closed) return;
      render = next;
      draw();
    },
    close,
  };
}

/** 页面：压一页；栈顶被替换或系统返回都会走同一条关闭通知。 */
function openPage(pages: InvestPagesApi, options: OpenSymbolSearchOptions): SymbolSearchSurfaceHandle {
  let render = options.render;
  const listeners = new Set<() => void>();
  let closed = false;
  let picked = false;
  let pageId: string | undefined;
  const isTop = (): boolean => pageId !== undefined && pages.top()?.id === pageId;
  const finish = (): void => {
    if (closed) return;
    closed = true;
    unsubscribe();
    options.onClose?.({ mode: 'panel', picked });
  };
  const check = (): void => {
    if (pageId === undefined) return;
    if (pages.stack().some((entry) => entry.id === pageId)) return;
    finish();
  };
  const unsubscribe = pages.subscribe(check);
  const close = (): void => {
    if (isTop()) pages.back();
    else if (pageId !== undefined && !pages.stack().some((entry) => entry.id === pageId)) finish();
  };
  const pick = <E,>(callback: (entry: E) => void): ((entry: E) => void) => (entry) => {
    picked = true;
    callback(entry);
    if (isTop()) pages.back();
  };
  const wrap = (source: SymbolSearchSurfaceRender): SymbolSearchSurfaceRender =>
    (props) => source({ ...props, mode: 'panel', close, pick });
  let current = wrap(render);
  try {
    pageId = pages.open({
      kind: options.kind ?? SYMBOL_SEARCH_PAGE_KIND,
      params: {
        getRender: () => current,
        subscribe: (listener) => {
          listeners.add(listener);
          return () => { listeners.delete(listener); };
        },
        isTop,
      } satisfies SymbolSearchSurfacePageParams,
      title: options.title,
    });
  } catch (error) {
    unsubscribe();
    throw error;
  }
  return {
    mode: 'panel',
    update(next) {
      render = next;
      current = wrap(render);
      for (const listener of [...listeners]) {
        try { listener(); } catch { /* 订阅者抛错不该带走页面 */ }
      }
    },
    close,
  };
}

/**
 * 打开 symbol search。
 *
 * 窄屏（且页面栈在当前席位真的会渲染）压一页，其余情况挂弹窗；页面 kind 未注册
 * 时也退回弹窗。
 * @param options - 标题、渲染回调与关闭通知。
 * @returns 句柄：`update` 换内容，`close` 关闭。
 */
export function openSymbolSearchSurface(options: OpenSymbolSearchOptions): SymbolSearchSurfaceHandle {
  const pages = options.pages ?? currentInvestService()?.pages;
  const usable = pages !== undefined
    && (typeof pages.hasSeat !== 'function' || pages.hasSeat(pages.seat()));
  const wanted = options.mode ?? 'auto';
  const page = wanted === 'panel' || (wanted === 'auto' && usable && preferSymbolSearchPage(options.width));
  if (page && pages !== undefined && usable) {
    try {
      return openPage(pages, options);
    } catch {
      /* 没有注册这个 kind：退回弹窗 */
    }
  }
  return openDialog(options);
}
