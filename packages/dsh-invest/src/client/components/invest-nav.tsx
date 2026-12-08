// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 一级导航组：左侧竖排（宽）/ 底部横排（窄），以及它的自定义弹层宿主。
 *
 * 导航条只认 {@link InvestNavRegistry} 里的条目，不认任何具体页面 —— 核心注册
 * 图表/策略，自选页由 `dsh-invest-watchlist` 注册。顺序与显隐来自一份**全局**
 * 偏好（浏览器 `localStorage`，与图表布局同一层，见 `nav-storage.ts`）。
 *
 * 布局分档在样式表里（`data-layout`），这里刻意不按宽度分支渲染：同一份 DOM 在
 * 宽档是竖排、窄档是底部横排，切宽度不 remount、不丢焦点。
 *
 * 导航条是**浮层**：它盖在 tab 页面内容之上，不占页面的布局。页面自己决定让不让位，
 * 见 {@link NavGeometry} 与 `--dsh-invest-nav-inset-*`。
 *
 * 长按任意导航按钮（桌面也可右键 / Shift+F10）打开 {@link NavEditor}。
 *
 * @module dsh-invest/client/components/invest-nav
 */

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
  type CSSProperties,
  type MutableRefObject,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from 'react';
import { MenuSurface } from '@deepseek-ai/dsh-client-ui-primitives';
import type { NavPreferenceInput, NavPreferenceRow } from '../../shared/nav.ts';
import { mergeNavPreferences } from '../../shared/nav.ts';
import type { InvestNavEntry, InvestNavRegistry } from '../invest/nav.ts';
import {
  NAV_GEOMETRY_NONE,
  navGeometryOf,
  navPopoverPlacement,
  sameNavGeometry,
  sameNavPopoverPlacement,
  type NavGeometry,
  type NavPopoverPlacement,
} from '../invest/nav-geometry.ts';
import type { Translate } from '../i18n.ts';
import { readNavPreferences, writeNavPreferences } from '../nav-storage.ts';
import { NavEditor, type NavEditorRow } from './nav-editor.tsx';

/**
 * 宽档下限：面板宽度超过它才用左侧竖排。
 *
 * 取 720 而不是更小的值，是因为竖栏本身要吃掉 60px：默认右侧栏约 600px 时，
 * 600 - 60 = 540 仍会把 Vela 挤进手机布局（桌面端看到手机工具栏，是一次可见的
 * 回归）。窄侧栏与默认侧栏因此统一走底部横排；全屏/拖宽的侧栏才出现左侧竖栏。
 */
const BOTTOM_MAX_WIDTH = 720;

/**
 * 矮档上限：手机横屏这类「够宽但很矮」的面板也走底部横排。
 *
 * 只看宽度会把 844×390 判成宽屏，而那里最缺的正是高度 —— 底部一条 56px 的
 * 导航比左侧一条 60px 的竖栏更划算。平板竖屏(768×1024)不会被它命中。
 */
const BOTTOM_MAX_HEIGHT = 520;

/** 竖栏自动收起时，指针进入左缘多少像素内把它滑出来。 */
const NAV_HOT_ZONE_PX = 28;

/** 指针离开导航（和它的悬停浮层）后多久收起；留一点余量避免划过就闪。 */
const NAV_HIDE_DELAY_MS = 320;

/**
 * 宽档导航「先亮一下」的时长。
 *
 * 自动收起之后，导航在收起态只剩一条 3px 提示；第一次打开、或从底部换到左侧时
 * 先完整显示几秒，别让人不知道那里还有一条导航。
 */
const NAV_PEEK_MS = 3000;

/**
 * 只有能悬停的精细指针才自动收起竖栏。
 *
 * 触摸屏没有「移到左缘」这个动作：收起后入口就只剩一条 3px 的提示线，等于把导航
 * 藏起来。粗指针/无悬停环境保持常驻，页面按旧规则让出竖栏。
 */
const HOVER_POINTER_QUERY = '(hover: hover) and (pointer: fine)';

/** 长按打开自定义弹层的阈值。 */
const LONG_PRESS_MS = 550;

/** 手指/鼠标移动超过它就不再算长按（留给点击/滚动）。 */
const LONG_PRESS_CANCEL_PX = 8;

/**
 * 悬停多久才展开浮层。
 *
 * 指针扫过导航条时不该每掠过一个按钮就发一次图库请求，所以先等这一小段；
 * 数据是展开后才异步取的（见 ChartQuickSwitch）。
 */
const POPOVER_OPEN_MS = 150;

/**
 * 指针离开按钮/浮层后多久收起。
 *
 * 留这段是因为「从按钮挪进浮层」要经过一条不属于任何一方的空隙；立刻关会让
 * 浮层在鼠标到达之前消失。点击空白处仍然立即关。
 */
const POPOVER_CLOSE_MS = 220;

/** 导航组的两档形态。 */
type NavLayout = 'rail' | 'bottom';

/**
 * 量容器宽度，决定竖排还是底部横排。
 *
 * 为什么不用容器查询：`container-type` 会让元素成为所有 `position: fixed` 后代的
 * 包含块，而自选页的三个弹层（添加/动态分组/表格设置）是页面内联的 fixed 覆盖层
 * —— 被换掉包含块就会缩进面板里。这里只写一个 `data-layout` 属性，不动包含块，
 * 也不产生视口断点。
 * @param ref - 页面与导航的共同父元素。
 * @param onNarrow - 量到形态变化时回报（引导据此决定弹窗还是整页）。
 * @returns 当前形态（宽度还没量到时按宽档）。
 */
function useNavLayout(ref: RefObject<HTMLDivElement | null>, onNarrow?: (narrow: boolean) => void): NavLayout {
  const [layout, setLayout] = useState<NavLayout>('rail');
  useLayoutEffect(() => {
    const node = ref.current;
    if (node === null) return undefined;
    const measure = (): void => {
      const box = node.getBoundingClientRect();
      const narrow = box.width > 0 && box.width <= BOTTOM_MAX_WIDTH;
      const short = box.height > 0 && box.height <= BOTTOM_MAX_HEIGHT;
      const next: NavLayout = narrow || short ? 'bottom' : 'rail';
      setLayout((current) => (current === next ? current : next));
      onNarrow?.(next === 'bottom');
    };
    measure();
    // jsdom/旧内核没有 ResizeObserver：宽度不会变，量一次就够。
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => { observer.disconnect(); };
  }, [ref, onNarrow]);
  return layout;
}

/**
 * 指针是不是「能悬停的精细指针」。
 *
 * 初始值同步读 media query，避免宽档先画一帧常驻导航再弹走。旧内核没有
 * `matchMedia` 时按「不能悬停」处理：宁可不收起，也不能把导航藏掉。
 * @returns 能悬停的鼠标/触控板为 true。
 */
function useFinePointer(): boolean {
  const [fine, setFine] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia(HOVER_POINTER_QUERY).matches;
  });
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const query = window.matchMedia(HOVER_POINTER_QUERY);
    const sync = (): void => { setFine(query.matches); };
    sync();
    if (typeof query.addEventListener === 'function') {
      query.addEventListener('change', sync);
      return () => { query.removeEventListener('change', sync); };
    }
    query.addListener(sync);
    return () => { query.removeListener(sync); };
  }, []);
  return fine;
}

/**
 * 读全局导航偏好。
 *
 * `localStorage` 是同步的，所以首次渲染就能拿到已保存的顺序 —— 没有 loading，
 * 也不会先画一遍默认顺序再跳。读不到（隐私模式/被禁用）时 `unavailable` 为
 * true：界面仍按注册顺序显示，编辑器禁用保存并说明原因。
 */
function useNavPreferences(): {
  readonly pages: readonly NavPreferenceRow[];
  readonly unavailable: boolean;
  readonly saving: boolean;
  readonly saveError: string | null;
  readonly save: (pages: readonly NavPreferenceInput[]) => Promise<boolean>;
} {
  const [initial] = useState(() => readNavPreferences());
  const [pages, setPages] = useState(initial.pages);
  const [unavailable] = useState(!initial.available);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const save = useCallback(async (next: readonly NavPreferenceInput[]): Promise<boolean> => {
    setSaving(true);
    setSaveError(null);
    // 写入是同步的；保留 async 签名只是为了让编辑器不用区分存储实现。
    const result = writeNavPreferences(next);
    setSaving(false);
    if (!result.ok) {
      setSaveError(result.message);
      return false;
    }
    setPages(result.pages);
    return true;
  }, []);

  return { pages, unavailable, saving, saveError, save };
}

/** 导航组入参。 */
export interface InvestNavProps {
  /** 已经按偏好过滤/排序的页面。 */
  readonly entries: readonly InvestNavEntry[];
  /** 当前页面 id（与壳的 `snapshot.path` 同值）。 */
  readonly active: string;
  /** 切页；由页面壳接到 `shell.navigate`。 */
  readonly onSelect: (id: string) => void;
  /** 长按（或右键 / Shift+F10）打开自定义弹层。 */
  readonly onLongPress?: (trigger: HTMLElement) => void;
  /** 界面装饰词的翻译函数（导航组的 aria-label）。 */
  readonly t: Translate;
  /** 本页所属会话：浮层里的自选分组要按同一个作用域读。 */
  readonly sessionId?: string;
  /** 本页所属工作区：同上。 */
  readonly workspace?: string;
  /** 让外层量导航条矩形用的引用。 */
  readonly elementRef?: MutableRefObject<HTMLElement | null>;
  /** 应用容器（浮层定位的参照系），由 {@link InvestApp} 传入。 */
  readonly containerRef?: RefObject<HTMLDivElement | null>;
  /** 导航条当前形态：浮层据此决定放在右侧还是上方。 */
  readonly dock?: NavLayout;
  /**
   * 被整页（页面栈）盖住：不可点、不可聚焦，也不画。
   *
   * 整页是模态的，导航条留在它下面只会让键盘 Tab 摸到看不见的按钮。
   */
  readonly covered?: boolean;
  /** 宽档自动收起且当前是收起态：悬停浮层必须一起收掉，不能留在原地。 */
  readonly collapsed?: boolean;
  /** 指针/焦点进入导航或它的浮层：取消收起。 */
  readonly onReveal?: () => void;
  /** 指针/焦点离开导航与浮层：安排收起。 */
  readonly onDismiss?: () => void;
  /** 键盘焦点是否在导航（含浮层）里；自动收起要等焦点离开才动。 */
  readonly onFocusWithinChange?: (inside: boolean) => void;
  /** 悬停/点击浮层开合；开着时导航不能被指针移动带收。 */
  readonly onPopoverOpenChange?: (open: boolean) => void;
}

/** 取出条目的当前标题（thunk 跟随语言）。 */
function titleOf(entry: InvestNavEntry): string {
  return typeof entry.title === 'function' ? entry.title() : entry.title;
}

/**
 * 导航组。
 * @param props - 见 {@link InvestNavProps}。
 * @returns 导航条；一个条目都没有时什么都不画（旧核心/精简部署）。
 */
export function InvestNav({
  entries,
  active,
  onSelect,
  onLongPress,
  t,
  sessionId,
  workspace,
  elementRef,
  containerRef,
  dock = 'rail',
  covered = false,
  collapsed = false,
  onReveal,
  onDismiss,
  onFocusWithinChange,
  onPopoverOpenChange,
}: InvestNavProps): ReactElement | null {
  const timer = useRef<number | undefined>(undefined);
  const origin = useRef<{ x: number; y: number } | undefined>(undefined);
  /** 这一次 pointerdown 已经变成长按：随后的 click 不能再切页。 */
  const longPressed = useRef(false);
  /**
   * 最近一次指针是触摸：触摸点按后浏览器仍可能补发 mouseenter/mouseleave，
   * 不挡住的话刚点开的浮层会被那条 mouseleave 在 220ms 后关掉。
   */
  const touchPointer = useRef(false);

  const popoverElementId = useId();
  const [openPopoverId, setOpenPopoverId] = useState<string | null>(null);
  const [openReason, setOpenReason] = useState<'hover' | 'point' | 'keyboard'>('hover');
  const [placement, setPlacement] = useState<NavPopoverPlacement | null>(null);
  const navRef = useRef<HTMLElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const openTimer = useRef<number | undefined>(undefined);
  const closeTimer = useRef<number | undefined>(undefined);

  /*
   * 把节点写给外层。用回调 ref 而不是直接把 RefObject 交给 JSX：仓库的 React 类型
   * 还停在 RefObject<T> 不接受 null 的那一版，直接传会得到一个只为类型服务的断言。
   */
  const attachElement = useCallback((node: HTMLElement | null): void => {
    navRef.current = node;
    if (elementRef !== undefined) elementRef.current = node;
  }, [elementRef]);

  const clearOpenTimer = useCallback((): void => {
    if (openTimer.current === undefined) return;
    window.clearTimeout(openTimer.current);
    openTimer.current = undefined;
  }, []);

  const clearCloseTimer = useCallback((): void => {
    if (closeTimer.current === undefined) return;
    window.clearTimeout(closeTimer.current);
    closeTimer.current = undefined;
  }, []);

  const closePopover = useCallback((restoreFocus = false): void => {
    clearOpenTimer();
    clearCloseTimer();
    setOpenPopoverId(null);
    if (restoreFocus) triggerRef.current?.focus();
  }, [clearCloseTimer, clearOpenTimer]);

  const openPopover = useCallback((
    id: string,
    trigger: HTMLButtonElement,
    reason: 'hover' | 'point' | 'keyboard',
  ): void => {
    clearOpenTimer();
    clearCloseTimer();
    triggerRef.current = trigger;
    setOpenReason(reason);
    setOpenPopoverId(id);
  }, [clearCloseTimer, clearOpenTimer]);

  const cancelClose = useCallback((): void => { clearCloseTimer(); }, [clearCloseTimer]);

  const scheduleClose = useCallback((): void => {
    clearOpenTimer();
    clearCloseTimer();
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = undefined;
      setOpenPopoverId(null);
    }, POPOVER_CLOSE_MS);
  }, [clearCloseTimer, clearOpenTimer]);

  /*
   * 鼠标扫过时先等一小段再展开；图库读取在展开后才发生。用
   * mouseenter/mouseleave 而不是 pointer 事件，触摸就不会被当成悬停 ——
   * 手机上第一次点按应该直接切页，而不是先被一个悬停浮层挡住。
   */
  const scheduleOpen = (entry: InvestNavEntry, trigger: HTMLButtonElement): void => {
    if (entry.popover === undefined) return;
    /* 按住不放是在走长按（自定义导航），别让悬停抢先把浮层推到它上面。 */
    if (origin.current !== undefined) return;
    clearCloseTimer();
    if (openPopoverId === entry.id) return;
    clearOpenTimer();
    openTimer.current = window.setTimeout(() => {
      openTimer.current = undefined;
      openPopover(entry.id, trigger, 'hover');
    }, POPOVER_OPEN_MS);
  };

  /*
   * inert 走 DOM 属性，不靠 JSX：宿主 React 版本不一定把它作为自家 prop 渲染出来。
   * 与页面壳的同一条做法（见 ShellBody）。
   */
  useLayoutEffect(() => {
    const element = elementRef?.current;
    if (element != null) element.inert = covered;
    // 元素可能晚于这次挂载才出现（空注册表之后才注册页面），那时补一次。
  }, [elementRef, covered, entries.length]);

  const cancelTimer = useCallback((): void => {
    if (timer.current === undefined) return;
    window.clearTimeout(timer.current);
    timer.current = undefined;
  }, []);

  useEffect(() => () => {
    cancelTimer();
    clearOpenTimer();
    clearCloseTimer();
  }, [cancelTimer, clearCloseTimer, clearOpenTimer]);

  /*
   * 整个面板让位（页面栈盖上来）时浮层也要收：它是挂在导航旁边的兄弟节点，
   * 不跟着 `data-nav-covered` 一起隐藏，留着就会浮在整页上面。
   */
  useEffect(() => {
    if (covered) closePopover(false);
  }, [covered, closePopover]);

  /*
   * 自动收起时同理：导航条滑走了，浮层不能独自留在原地。用 layout effect，
   * 免得收起的第一帧浮层还悬在半空。
   */
  useLayoutEffect(() => {
    if (collapsed) closePopover(false);
  }, [collapsed, closePopover]);

  /*
   * 告诉外层「悬停浮层开着」：指针移到页面内容上时外层会安排收起，而浮层
   * 本身不是导航条的后代，必须让外层把这段交互算作「还在导航里」。
   */
  const previousPopoverOpen = useRef(false);
  useEffect(() => {
    const open = openPopoverId !== null;
    if (previousPopoverOpen.current === open) return;
    previousPopoverOpen.current = open;
    onPopoverOpenChange?.(open);
    if (open) onReveal?.();
    else onDismiss?.();
  }, [openPopoverId, onDismiss, onPopoverOpenChange, onReveal]);

  const focusInside = useCallback((target: EventTarget | null): boolean => {
    if (!(target instanceof Node)) return false;
    if (navRef.current?.contains(target) === true) return true;
    return popoverRef.current?.contains(target) === true;
  }, []);

  /*
   * 只有「键盘可见」的焦点才拦自动收起：鼠标点一下按钮也会 focusin，若把它当成
   * 键盘焦点，导航就再也不会在鼠标离开时收起了。:focus-visible 正是浏览器的
   * 「这次焦点该画环」判据，和用户此刻用鼠标还是键盘一致。
   */
  const enterFocus = useCallback((event: React.FocusEvent<HTMLElement>): void => {
    const target = event.target;
    let keyboard = false;
    try {
      keyboard = target instanceof HTMLElement && target.matches(':focus-visible');
    } catch {
      keyboard = false;
    }
    onFocusWithinChange?.(keyboard);
    onReveal?.();
  }, [onFocusWithinChange, onReveal]);

  const leaveFocus = useCallback((event: React.FocusEvent<HTMLElement>): void => {
    if (focusInside(event.relatedTarget)) return;
    onFocusWithinChange?.(false);
    onDismiss?.();
  }, [focusInside, onDismiss, onFocusWithinChange]);

  /* 条目被隐藏/卸载时不能继续停在一个已经不存在的内容上。 */
  useEffect(() => {
    if (openPopoverId === null) return;
    const entry = entries.find((one) => one.id === openPopoverId);
    if (entry?.popover === undefined) closePopover(false);
  }, [entries, openPopoverId, closePopover]);

  const resolveContainer = useCallback((): Element | null => {
    if (containerRef?.current !== null && containerRef?.current !== undefined) return containerRef.current;
    return navRef.current?.parentElement ?? null;
  }, [containerRef]);

  const measure = useCallback((): void => {
    const trigger = triggerRef.current;
    const container = resolveContainer();
    if (trigger === null || container === null) return;
    const app = container.getBoundingClientRect();
    const box = trigger.getBoundingClientRect();
    const next = navPopoverPlacement(dock, {
      left: box.left - app.left,
      top: box.top - app.top,
      width: box.width,
      height: box.height,
    }, { width: app.width, height: app.height });
    setPlacement((current) => (sameNavPopoverPlacement(current, next) ? current : next));
  }, [dock, resolveContainer]);

  /*
   * 跟随锚点：导航条自己会换档（竖栏↔横栏）、底部横栏会横向滚动、容器也会被
   * 拖宽拖窄。三类变化都只改「按钮在容器里的位置」，所以一次测量就够，用 rAF
   * 把连续的 resize/scroll 合成一帧，不在滚动事件里同步读布局。
   */
  useLayoutEffect(() => {
    if (openPopoverId === null) {
      setPlacement((current) => (current === null ? current : null));
      return undefined;
    }
    let frame = 0;
    const schedule = (): void => {
      if (frame !== 0) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        measure();
      });
    };
    measure();
    const container = resolveContainer();
    const trigger = triggerRef.current;
    const observer = typeof ResizeObserver === 'undefined'
      ? undefined
      : new ResizeObserver(schedule);
    if (observer !== undefined) {
      if (container !== null) observer.observe(container);
      if (trigger !== null) observer.observe(trigger);
    }
    window.addEventListener('resize', schedule);
    // scroll 不冒泡，但捕获阶段能收到导航条内部的滚动。
    document.addEventListener('scroll', schedule, true);
    return () => {
      if (frame !== 0) window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener('resize', schedule);
      document.removeEventListener('scroll', schedule, true);
    };
  }, [measure, openPopoverId, resolveContainer]);

  /*
   * 点击空白处关闭。触发按钮自己不算空白 —— 那一下的 click 还要负责开/关。
   */
  useEffect(() => {
    if (openPopoverId === null) return undefined;
    const onPointerDown = (event: Event): void => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (popoverRef.current?.contains(target) === true) return;
      if (triggerRef.current?.contains(target) === true) return;
      closePopover(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => { document.removeEventListener('pointerdown', onPointerDown, true); };
  }, [closePopover, openPopoverId]);

  /* Esc 关闭并把焦点还给触发按钮 —— 否则焦点会落在刚卸载的浮层里。 */
  useEffect(() => {
    if (openPopoverId === null) return undefined;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      closePopover(true);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => { document.removeEventListener('keydown', onKeyDown); };
  }, [closePopover, openPopoverId]);

  /*
   * 悬停打开不抢焦点；点击打开才把焦点送进列表。否则鼠标只是划过导航条，
   * 键盘焦点就跳走了。
   */
  useEffect(() => {
    if (openPopoverId === null || openReason === 'hover') return;
    const surface = popoverRef.current;
    if (surface === null) return;
    const target = surface.querySelector<HTMLElement>('.dsh-invest-nav-popover-item[data-active="true"]')
      ?? surface.querySelector<HTMLElement>('.dsh-invest-nav-popover-item');
    target?.focus({ preventScroll: true });
  }, [openPopoverId, openReason, placement]);

  const start = (event: React.PointerEvent<HTMLButtonElement>): void => {
    touchPointer.current = event.pointerType === 'touch';
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (onLongPress === undefined) return;
    origin.current = { x: event.clientX, y: event.clientY };
    longPressed.current = false;
    cancelTimer();
    const button = event.currentTarget;
    timer.current = window.setTimeout(() => {
      timer.current = undefined;
      longPressed.current = true;
      closePopover(false);
      onLongPress(button);
    }, LONG_PRESS_MS);
  };

  const move = (event: React.PointerEvent<HTMLButtonElement>): void => {
    if (event.pointerType === 'mouse') touchPointer.current = false;
    const from = origin.current;
    if (from === undefined) return;
    if (Math.abs(event.clientX - from.x) > LONG_PRESS_CANCEL_PX
      || Math.abs(event.clientY - from.y) > LONG_PRESS_CANCEL_PX) {
      cancelTimer();
    }
  };

  const end = (): void => {
    origin.current = undefined;
    cancelTimer();
  };

  if (entries.length === 0) return null;

  const popoverEntry = openPopoverId === null
    ? undefined
    : entries.find((entry) => entry.id === openPopoverId && entry.popover !== undefined);

  return (
    <>
      <nav
        ref={attachElement}
        className="dsh-invest-nav"
        aria-label={t('nav.label')}
        data-covered={covered ? 'true' : 'false'}
        onFocusCapture={enterFocus}
        onBlurCapture={leaveFocus}
        {...(covered ? { 'aria-hidden': true } : {})}
      >
        {entries.map((entry) => {
          const label = titleOf(entry);
          const selected = entry.id === active;
          const hasPopover = entry.popover !== undefined;
          return (
            <button
              key={entry.id}
              type="button"
              className="dsh-invest-nav-item"
              data-nav-id={entry.id}
              aria-current={selected ? 'page' : undefined}
              aria-haspopup={hasPopover ? 'dialog' : undefined}
              aria-expanded={hasPopover ? openPopoverId === entry.id : undefined}
              aria-controls={hasPopover ? popoverElementId : undefined}
              /*
               * 文字标签在窄档永远显示（图标下文字），但英文长标签会截断 —— title
               * 与 aria-label 保证全名仍可读到，不是把信息藏进悬停。
               */
              title={label}
              aria-label={label}
              aria-keyshortcuts={onLongPress === undefined ? undefined : 'Shift+F10'}
              onPointerDown={start}
              onPointerMove={move}
              onPointerUp={end}
              onPointerCancel={end}
              onMouseEnter={(event) => {
                if (touchPointer.current) return;
                onReveal?.();
                scheduleOpen(entry, event.currentTarget);
              }}
              onMouseLeave={() => {
                end();
                if (!hasPopover || touchPointer.current) return;
                scheduleClose();
              }}
              onContextMenu={(event) => {
                // 移动端长按会弹系统菜单；导航按钮上没有别的右键语义，直接换成自定义弹层。
                if (onLongPress === undefined) return;
                event.preventDefault();
                closePopover(false);
                onLongPress(event.currentTarget);
              }}
              onKeyDown={(event) => {
                if (hasPopover && (event.key === 'ArrowRight' || event.key === 'ArrowDown')) {
                  event.preventDefault();
                  openPopover(entry.id, event.currentTarget, 'keyboard');
                  return;
                }
                if (onLongPress === undefined) return;
                if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
                event.preventDefault();
                closePopover(false);
                onLongPress(event.currentTarget);
              }}
              onClick={(event) => {
                if (longPressed.current) {
                  longPressed.current = false;
                  return;
                }
                if (hasPopover && openPopoverId === entry.id) {
                  /* 当前页上的那次点击是「再点一下」：展开/收起，而不是无动作。 */
                  if (selected) {
                    closePopover(true);
                    return;
                  }
                  closePopover(false);
                } else if (hasPopover && selected) {
                  openPopover(entry.id, event.currentTarget, 'point');
                  return;
                }
                onSelect(entry.id);
              }}
            >
              <span className="dsh-invest-nav-icon" aria-hidden="true">
                {entry.icon?.(18, entry.id === active)}
              </span>
              <span className="dsh-invest-nav-label">{label}</span>
            </button>
          );
        })}
      </nav>
      {popoverEntry !== undefined && placement !== null ? (
        <MenuSurface
          ref={popoverRef}
          id={popoverElementId}
          className="dsh-invest-nav-popover"
          data-dock={dock}
          role="dialog"
          aria-label={titleOf(popoverEntry)}
          style={{
            left: `${placement.left}px`,
            width: `${placement.width}px`,
            maxHeight: `${placement.maxHeight}px`,
            ...(placement.top === null
              ? { bottom: `${placement.bottom ?? 0}px` }
              : { top: `${placement.top}px` }),
          }}
          onMouseEnter={() => {
            cancelClose();
            onReveal?.();
          }}
          onMouseLeave={() => {
            scheduleClose();
            onDismiss?.();
          }}
          onFocusCapture={enterFocus}
          onBlurCapture={leaveFocus}
        >
          {popoverEntry.popover?.({
            t,
            active: popoverEntry.id === active,
            close: () => { closePopover(false); },
            navigate: () => { onSelect(popoverEntry.id); },
            ...(sessionId === undefined ? {} : { sessionId }),
            ...(workspace === undefined ? {} : { workspace }),
          })}
        </MenuSurface>
      ) : null}
    </>
  );
}

/** 导航组 + 页面 + 自定义弹层的组合入参。 */
export interface InvestAppProps {
  /** 一级页面注册表。 */
  readonly nav: InvestNavRegistry;
  /** 当前页面 id。 */
  readonly active: string;
  /** 切页。 */
  readonly onSelect: (id: string) => void;
  /** 界面装饰词的翻译函数。 */
  readonly t: Translate;
  /** 本页所属会话；导航浮层（自选分组）与页面拿到同一份作用域。 */
  readonly sessionId?: string;
  /** 本页所属工作区；同上。 */
  readonly workspace?: string;
  /** 当前页面的节点。 */
  readonly children: ReactNode;
  /** 布局翻到窄档（底部导航）时回报；引导用它选整页而不是弹窗。 */
  readonly onNarrowChange?: (narrow: boolean) => void;
  /**
   * 导航条几何变了（首次量到、换档、尺寸变化）。
   *
   * 由页面壳转成 `navGeometry` 传给页面：CSS 自定义属性在 {@link InvestApp} 自己身上，
   * 这个回调是给需要按矩形排版的 JS 用的。
   */
  readonly onNavGeometry?: (geometry: NavGeometry) => void;
  /** 被整页盖住：导航条让位（见 {@link InvestNavProps.covered}）。 */
  readonly covered?: boolean;
}

/**
 * 造导航条几何的 CSS 自定义属性。
 *
 * 写在 app 根上，页面子树直接继承 —— 子插件不必 import 核心的运行期代码。
 * @param geometry - 当前几何。
 * @returns 可直接交给 `style` 的自定义属性。
 */
function navGeometryStyle(geometry: NavGeometry): CSSProperties {
  return {
    '--dsh-invest-nav-width': `${geometry.rect?.width ?? 0}px`,
    '--dsh-invest-nav-height': `${geometry.rect?.height ?? 0}px`,
    '--dsh-invest-nav-inset-top': `${geometry.inset.top}px`,
    '--dsh-invest-nav-inset-right': `${geometry.inset.right}px`,
    '--dsh-invest-nav-inset-bottom': `${geometry.inset.bottom}px`,
    '--dsh-invest-nav-inset-left': `${geometry.inset.left}px`,
  } as CSSProperties;
}

/**
 * 页面与导航组的共同父元素：量宽度、写 `data-layout`、画两半，并托管自定义弹层。
 * @param props - 见 {@link InvestAppProps}。
 * @returns 页面壳。
 */
export function InvestApp({
  nav,
  active,
  onSelect,
  t,
  sessionId,
  workspace,
  children,
  onNarrowChange,
  onNavGeometry,
  covered = false,
}: InvestAppProps): ReactElement {
  const ref = useRef<HTMLDivElement | null>(null);
  const navRef = useRef<HTMLElement | null>(null);
  const layout = useNavLayout(ref, onNarrowChange);
  const entries = useSyncExternalStore(nav.subscribe, nav.list, nav.list);
  const { pages, unavailable, saving, saveError, save } = useNavPreferences();
  const [editorOpen, setEditorOpen] = useState(false);
  const triggerRef = useRef<HTMLElement | null>(null);
  const [geometry, setGeometry] = useState<NavGeometry>(NAV_GEOMETRY_NONE);
  const finePointer = useFinePointer();
  /*
   * 宽档 + 能悬停的指针：竖栏自动收起，页面不再为它让左边距。触摸设备没有
   * 「移到左缘」这个动作，保持常驻并按旧规则让位。
   */
  const autoHide = layout === 'rail' && finePointer;
  const [revealed, setRevealed] = useState(false);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const hideTimer = useRef<number | undefined>(undefined);
  /** 计时器触发时不一定拿得到最新 state，editor 开合用 ref 读。 */
  const editorOpenRef = useRef(editorOpen);
  editorOpenRef.current = editorOpen;
  /** 指针当前是否在导航条或左缘热区里（只由 pointer 事件更新，不触发渲染）。 */
  const pointerInside = useRef(false);
  /** 键盘焦点是否在导航（含悬停浮层）里；有焦点时不能被指针挪走。 */
  const focusInside = useRef(false);

  const cancelHide = useCallback((): void => {
    if (hideTimer.current === undefined) return;
    window.clearTimeout(hideTimer.current);
    hideTimer.current = undefined;
  }, []);

  const reveal = useCallback((): void => {
    cancelHide();
    setRevealed(true);
  }, [cancelHide]);

  /*
   * 收起只安排一次：指针在页面里持续移动不该每次 pointermove 都把计时器续命，
   * 否则只要鼠标在动，导航就永远收不起来。
   */
  const dismiss = useCallback((): void => {
    if (!autoHide || editorOpen) return;
    if (pointerInside.current || focusInside.current) {
      cancelHide();
      return;
    }
    if (hideTimer.current !== undefined) return;
    hideTimer.current = window.setTimeout(() => {
      hideTimer.current = undefined;
      setRevealed(false);
    }, NAV_HIDE_DELAY_MS);
  }, [autoHide, cancelHide, editorOpen]);

  /*
   * 进入宽档（首次挂载或从底部换到左侧）先亮几秒再收：收起态的提示线太安静，
   * 直接隐藏会让人不知道导航在哪。亮着的时候指针/焦点进来会正常取消这次计时。
   */
  const schedulePeek = useCallback((): void => {
    cancelHide();
    setRevealed(true);
    hideTimer.current = window.setTimeout(() => {
      hideTimer.current = undefined;
      if (pointerInside.current || focusInside.current || editorOpenRef.current) return;
      setRevealed(false);
    }, NAV_PEEK_MS);
  }, [cancelHide]);

  useEffect(() => () => { cancelHide(); }, [cancelHide]);

  useLayoutEffect(() => {
    pointerInside.current = false;
    focusInside.current = false;
    if (!autoHide) {
      cancelHide();
      setRevealed(true);
      return;
    }
    // 换档发生在绘制前：这一帧就应该是「亮着」的，而不是先画一帧常驻/隐藏。
    schedulePeek();
  }, [autoHide, cancelHide, schedulePeek]);

  useEffect(() => {
    if (editorOpen) reveal();
  }, [editorOpen, reveal]);

  /** 指针是否落在左缘热区或导航条矩形里。收起时导航条在屏幕外，只看热区。 */
  const pointerOverGroup = useCallback((event: React.PointerEvent<HTMLDivElement>): boolean => {
    const app = ref.current;
    if (app === null) return false;
    if (event.clientX - app.getBoundingClientRect().left <= NAV_HOT_ZONE_PX) return true;
    const element = navRef.current;
    if (element === null) return false;
    const box = element.getBoundingClientRect();
    return event.clientX >= box.left && event.clientX <= box.right
      && event.clientY >= box.top && event.clientY <= box.bottom;
  }, []);

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (!autoHide || event.pointerType === 'touch') return;
    // 按住拖拽时不把导航拉出来，免得挡住画布/表格里的落点。
    if (event.buttons !== 0) return;
    const inside = pointerOverGroup(event);
    pointerInside.current = inside;
    if (inside) {
      reveal();
      return;
    }
    if (!popoverOpen) dismiss();
  };

  const onPointerEnter = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (!autoHide || event.pointerType === 'touch') return;
    const inside = pointerOverGroup(event);
    pointerInside.current = inside;
    if (inside) reveal();
  };

  const onPointerLeave = (): void => {
    pointerInside.current = false;
    dismiss();
  };

  const handlePopoverOpenChange = useCallback((open: boolean): void => {
    setPopoverOpen(open);
    if (open) reveal();
    else dismiss();
  }, [dismiss, reveal]);

  const handleFocusWithinChange = useCallback((inside: boolean): void => {
    focusInside.current = inside;
    if (!inside) dismiss();
  }, [dismiss]);

  /*
   * 导航条是浮层，页面要按它的真实矩形让位，所以这里量的是**元素本身**而不是
   * 再算一遍常量：底部横栏的高度含安全区与 padding，写死 56 在 iPhone 上就会
   * 差一条 home indicator。
   *
   * 依赖里的 `entries.length` 是给「空注册表时整个导航条不画、之后才出现」那一
   * 刻用的：元素还不在 DOM 里时 ResizeObserver 观察不到它，只能靠这个重跑。
   */
  useLayoutEffect(() => {
    const app = ref.current;
    const element = navRef.current;
    if (app === null || element === null) {
      setGeometry((current) => (current === NAV_GEOMETRY_NONE ? current : NAV_GEOMETRY_NONE));
      return undefined;
    }
    const measure = (): void => {
      const appBox = app.getBoundingClientRect();
      const box = element.getBoundingClientRect();
      const next = navGeometryOf(layout, {
        left: box.left - appBox.left,
        top: box.top - appBox.top,
        width: box.width,
        height: box.height,
      }, { width: appBox.width, height: appBox.height }, autoHide);
      setGeometry((current) => (sameNavGeometry(current, next) ? current : next));
    };
    measure();
    // jsdom/旧内核没有 ResizeObserver：尺寸不会变，量一次就够。
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(app);
    observer.observe(element);
    return () => { observer.disconnect(); };
  }, [layout, entries.length, autoHide]);

  // 先量到再通知页面壳：不在渲染期回调，避免一次提交里出现自我触发的更新链。
  useLayoutEffect(() => {
    onNavGeometry?.(geometry);
  }, [geometry, onNavGeometry]);

  const ordered = useMemo(() => mergeNavPreferences(entries, pages), [entries, pages]);
  const byId = useMemo(() => new Map(entries.map((entry) => [entry.id, entry])), [entries]);
  const visibleEntries = useMemo(
    () => ordered.flatMap((page) => {
      if (!page.visible) return [];
      const entry = byId.get(page.id);
      return entry === undefined ? [] : [entry];
    }),
    [ordered, byId],
  );
  const editorRows = useMemo<readonly NavEditorRow[]>(
    () => ordered.flatMap((page) => {
      const entry = byId.get(page.id);
      return entry === undefined ? [] : [{ entry, visible: page.visible }];
    }),
    [ordered, byId],
  );

  /*
   * 当前页被用户在自定义里隐藏时，切到第一个可见页面。不这么做的话，页面还在
   * 画、导航条上却没有任何一项是高亮的 —— 用户会以为当前页丢了。
   * 空的可见列表由 `mergeNavPreferences` 的 fail-open 兜住，不会走到这里。
   */
  useEffect(() => {
    if (visibleEntries.length === 0) return;
    if (visibleEntries.some((entry) => entry.id === active)) return;
    const first = visibleEntries[0];
    if (first !== undefined) onSelect(first.id);
  }, [visibleEntries, active, onSelect]);

  const openEditor = (trigger: HTMLElement): void => {
    triggerRef.current = trigger;
    setEditorOpen(true);
  };

  // 关闭后把焦点还给触发它的导航按钮（手柄/勾选都可能在弹层里，DOM 已经卸载）。
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !editorOpen) triggerRef.current?.focus();
    wasOpen.current = editorOpen;
  }, [editorOpen]);

  return createElement(
    'div',
    {
      ref,
      className: 'dsh-invest-app',
      'data-layout': layout,
      /* 整页打开时导航条让位；样式表据此连 transitional 帧都不画它。 */
      'data-nav-covered': covered ? 'true' : 'false',
      /* 宽档自动收起：收起时页面左边距为 0，指针到左缘再把它滑出来。 */
      'data-nav-autohide': autoHide ? 'true' : 'false',
      'data-nav-revealed': autoHide ? (revealed ? 'true' : 'false') : 'true',
      style: navGeometryStyle(geometry),
      onPointerMove,
      onPointerEnter,
      onPointerLeave,
      // 弹层打开期间把它变成不可滚动的视口：sheet 的滑入/聚焦都不该让外层冒滚动条。
      'data-editor-open': editorOpen ? 'true' : 'false',
    },
    createElement(InvestNav, {
      entries: visibleEntries,
      active,
      t,
      onSelect,
      ...(sessionId === undefined ? {} : { sessionId }),
      ...(workspace === undefined ? {} : { workspace }),
      onLongPress: openEditor,
      elementRef: navRef,
      containerRef: ref,
      dock: layout,
      covered,
      collapsed: autoHide && !revealed,
      onReveal: reveal,
      onDismiss: dismiss,
      onFocusWithinChange: handleFocusWithinChange,
      onPopoverOpenChange: handlePopoverOpenChange,
    }),
    createElement('div', { className: 'dsh-invest-app-body' }, children),
    editorOpen
      ? createElement(NavEditor, {
          rows: editorRows,
          t,
          saving,
          unavailable,
          ...(saveError === null ? {} : { error: saveError }),
          onCancel: () => { setEditorOpen(false); },
          onConfirm: async (next: readonly NavPreferenceInput[]) => {
            const ok = await save(next);
            if (ok) setEditorOpen(false);
          },
        })
      : null,
  );
}
