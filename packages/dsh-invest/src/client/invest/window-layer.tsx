// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 窗口层:把工作空间里的窗口画出来,并处理拖动与缩放。
 *
 * ## 这个文件为什么长这样
 *
 * 既有实现为此返工过三处,最后固化成一个模式:**ref + 直写 DOM + 每帧一次 + 松手提交**。
 * 四段都在这里,缺一段就退化:
 *
 * | 段 | 在哪 | 缺了会怎样 |
 * |---|---|---|
 * | ref + 直写 DOM | {@link applyGeometry} | 每帧 `setState` ⇒ 每帧重渲染所有窗口 |
 * | 每帧一次 | `frame-batch.ts` | 一次指针移动写一次 DOM ⇒ 每帧多次布局 |
 * | 松手提交 | `pointerup` 分支 | 拖动期间就往 store 写 ⇒ 每帧一次全工作台通知 |
 * | abort 路径 | `pointercancel` 分支 | 拖拽状态永久卡住,窗口停在半路且没提交 |
 *
 * ## 三条具体的决定
 *
 * 1. **拖动用 window 级监听,不在元素上 capture。** 在容器上 capture 会重定向派生的
 *    click 并杀死窗口内部的按钮 —— 这是既有实现注释里逐字记下的一条。
 * 2. **量不到帧就不夹。** 帧尺寸来自本层自己的 `clientWidth/Height`;量到 0(还没布局、
 *    或被 display:none 遮着)时若照样夹取,每个窗口都会被甩到角上。
 * 3. **最小化 = 收成一条标题栏,而不是消失。** 没有任务栏时消失就再也拿不回来。
 *    实际的任务栏是 [U-08](../../../../docs/architecture/04-window-manager.md#u-08) 的未做项。
 *
 * ## 调度器是**必填 prop**
 *
 * 与 `frame-batch.ts` 同一条理由:给它一个默认值,就等于把"每帧最多写一次"这条性质
 * 从单元测试里搬走(它只能在真浏览器里被验证)。由挂载方注入一次,所有窗口共用。
 *
 * @module dsh-invest/client/invest/window-layer
 */

import {
  createElement,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from 'react';
// 宿主原语:**真实 value import**,不是类型边。它同时是 peer 声明的诚实来源 ——
// 只声明 peer 而不使用,预检就会开始读我们却换不到任何东西(见 package.json 与
// COMPATIBILITY.md §1)。运行期由宿主模块表解析,产物里只留一行 require。
import { IconCloseOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives';
import type { Translate } from '../i18n.ts';
import type { ClientCtx } from '../types.ts';
import { InvestErrorBoundary } from '../components/error-boundary.tsx';
import { createFrameBatcher, type FrameScheduler } from '../frame-batch.ts';
import { clampToFrame, resizeWindow, type FrameSize, type ResizeHandle } from './geometry.ts';
import { displayedInstrument, type InvestWorkbenchService } from './service.ts';
import type { ChartInstrument } from '../../shared/document.ts';
import { scopeKey, type InvestScope } from './scope.ts';
import type { InvestWindow, WindowGeometry } from './types.ts';

/** 八个缩放把手(顺序无关,只用于渲染)。 */
const HANDLES: readonly ResizeHandle[] = ['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'];

/** 窗口层的 props。 */
export interface WindowLayerProps {
  /** 浏览器半的 cordis 上下文。 */
  readonly ctx: ClientCtx;
  /** 工作空间服务面。 */
  readonly invest: InvestWorkbenchService;
  /** 画哪个作用域的窗口。 */
  readonly scope: InvestScope;
  /** 本层自己的文案(标题栏的按钮、孤儿窗口的说明)。 */
  readonly t: Translate;
  /** 帧调度器(见文件头:必填、无默认值)。 */
  readonly scheduler: FrameScheduler;
  /**
   * 帧尺寸覆盖(测试用)。
   *
   * 生产上**不要传**:让组件自己去量本层的 `clientWidth/Height` ——
   * 那才是窗口几何的参照系。
   */
  readonly frame?: FrameSize;
}

/** 量一层元素的尺寸;量不到返回 `null`(见文件头第 2 条)。 */
function measure(element: HTMLElement | null): FrameSize | null {
  if (element === null) return null;
  const width = element.clientWidth;
  const height = element.clientHeight;
  return width > 0 && height > 0 ? { width, height } : null;
}

/**
 * 量出帧尺寸:挂载时量一次,之后跟着 `ResizeObserver` 走。
 *
 * 为什么不把窗口几何存进 store 再算:帧尺寸是**渲染期**的输入,不是持久状态。
 * 把它写进 store 会让每次浏览器缩放都变成一次全工作台通知(而几何本身没变)。
 * @param ref - 本层元素的 ref。
 * @param override - 显式覆盖(测试用)。
 * @returns 帧尺寸;量不到时为 `null`。
 */
function useMeasuredFrame(
  ref: RefObject<HTMLDivElement | null>,
  override: FrameSize | undefined,
): FrameSize | null {
  const [frame, setFrame] = useState<FrameSize | null>(override ?? null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (override !== undefined) {
      setFrame(override);
      return;
    }
    setFrame(measure(element));
    // 老环境(以及只提供部分 DOM 的测试替身)没有它:那就只量这一次。
    if (typeof ResizeObserver !== 'function' || element === null) return;
    const observer = new ResizeObserver(() => { setFrame(measure(element)); });
    observer.observe(element);
    return () => { observer.disconnect(); };
  }, [ref, override]);
  return frame;
}

/**
 * 窗口层。
 * @param props - 见 {@link WindowLayerProps}。
 * @returns 浮层节点。
 */
export function WindowLayer(props: WindowLayerProps): ReactNode {
  const { ctx, invest, scope, t, scheduler, frame: override } = props;
  const rootRef = useRef<HTMLDivElement>(null);
  const frame = useMeasuredFrame(rootRef, override);
  // 快照来自服务面:`subscribe` 与 `getSnapshot` 都是稳定的,所以不会被 React 反复重订阅。
  const snapshot = useSyncExternalStore(invest.subscribe, () => invest.getSnapshot(scope));

  return createElement('div', {
    ref: rootRef,
    className: 'dsh-invest-window-layer',
    'data-dsh-invest-window-layer': scopeKey(scope),
  }, snapshot.windows.map((win) => createElement(WindowFrame, {
    key: win.id,
    ctx,
    invest,
    scope,
    t,
    scheduler,
    frame,
    win,
    activeInstrument: snapshot.activeInstrument,
  })));
}

/** 一个窗口的 props。 */
interface WindowFrameProps {
  readonly ctx: ClientCtx;
  readonly invest: InvestWorkbenchService;
  readonly scope: InvestScope;
  readonly t: Translate;
  readonly scheduler: FrameScheduler;
  readonly frame: FrameSize | null;
  readonly win: InvestWindow;
  readonly activeInstrument: ChartInstrument | null;
}

/**
 * 一个窗口。
 *
 * 拖动与缩放共用一条代码路径,只在"怎么从起点算出新几何"上分叉 ——
 * 两条路径各自实现一遍的后果是 abort、批处理、提交这三件事里总有一件在一边漏掉。
 * @param props - 见 {@link WindowFrameProps}。
 * @returns 窗口节点。
 */
function WindowFrame(props: WindowFrameProps): ReactNode {
  const { ctx, invest, scope, t, scheduler, frame, win, activeInstrument } = props;
  const ref = useRef<HTMLDivElement>(null);

  /** 提交后的几何;拖动期间它是**起点**,不随指针变。 */
  const committed: WindowGeometry = frame === null ? win.geometry : clampToFrame(win.geometry, frame);

  /** 直写 DOM:位置与尺寸不走 React(见文件头第一段)。 */
  const applyGeometry = (next: WindowGeometry, visible: boolean): void => {
    const element = ref.current;
    if (element === null) return;
    element.style.left = `${next.x}px`;
    element.style.top = `${next.y}px`;
    element.style.width = `${next.w}px`;
    // 收成标题栏的最小化窗口不写高度 —— 写了会把它撑回原高。
    element.style.height = visible ? `${next.h}px` : '';
  };

  const startDrag = (event: { button: number; clientX: number; clientY: number; preventDefault?: () => void }, kind: 'move' | ResizeHandle): void => {
    // 只响应主键:右键与中键在窗口管理器里另有语义(菜单/关闭),不该顺手开始拖。
    if (event.button !== 0) return;
    event.preventDefault?.();
    invest.focusWindow(win.id, scope);

    const origin = committed;
    const startX = event.clientX;
    const startY = event.clientY;
    let latest = origin;
    let done = false;
    const batcher = createFrameBatcher<WindowGeometry>(
      (value) => { applyGeometry(value, win.visible); },
      scheduler,
    );

    const schedule = (next: WindowGeometry): void => {
      latest = next;
      batcher.schedule(next);
    };

    const nextGeometry = (moveX: number, moveY: number): WindowGeometry => {
      const raw = kind === 'move'
        ? { ...origin, x: origin.x + moveX, y: origin.y + moveY }
        : resizeWindow(origin, kind, moveX, moveY);
      return frame === null ? raw : clampToFrame(raw, frame);
    };

    const onMove = (move: { clientX: number; clientY: number }): void => {
      schedule(nextGeometry(move.clientX - startX, move.clientY - startY));
    };

    /** 收尾:摘掉监听。两条路径(提交/中止)都必须经过它。 */
    const stop = (): void => {
      if (done) return;
      done = true;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onCommit);
      window.removeEventListener('pointercancel', onAbort);
      window.removeEventListener('lostpointercapture', onAbort);
    };

    const onCommit = (): void => {
      stop();
      // 先把最后一个位置落地,再写 store —— 反过来会让松手瞬间回到上一帧。
      batcher.flush();
      invest.updateWindow(win.id, { geometry: latest }, scope);
    };

    const onAbort = (): void => {
      stop();
      // 中断:丢掉待提交值,并把视觉恢复成已提交的那一份(拖拽这件事没发生过)。
      batcher.cancel();
      applyGeometry(origin, win.visible);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onCommit);
    window.addEventListener('pointercancel', onAbort);
    window.addEventListener('lostpointercapture', onAbort);
  };

  const geometry = committed;
  const descriptor = invest.registrations().windowTypes.find((item) => item.id === win.typeId);
  const instrument = displayedInstrument(win, activeInstrument);

  return createElement('div', {
    ref,
    className: win.visible ? 'dsh-invest-window' : 'dsh-invest-window dsh-invest-window-collapsed',
    // 位置与尺寸只在首帧由 React 写上;之后一律由 applyGeometry 直写。
    style: { left: `${geometry.x}px`, top: `${geometry.y}px`, width: `${geometry.w}px`, height: win.visible ? `${geometry.h}px` : undefined },
    'data-dsh-invest-window': win.id,
    'data-dsh-invest-window-z': String(win.z),
    'data-dsh-invest-window-visible': String(win.visible),
    'data-instrument-venue': instrument?.venue ?? '',
    'data-instrument-market': instrument?.market ?? '',
    'data-instrument-ticker': instrument?.ticker ?? '',
    // 焦点:点窗口任何地方都提到最上(标题栏上再额外开始拖动)。
    onPointerDown: () => { invest.focusWindow(win.id, scope); },
  }, [
    createElement('div', {
      key: 'title',
      className: 'dsh-invest-window-title',
      onPointerDown: (event: { button: number; clientX: number; clientY: number; preventDefault?: () => void }) => { startDrag(event, 'move'); },
    }, [
      createElement('span', { key: 'text', className: 'dsh-invest-window-title-text' }, win.title),
      createElement('button', {
        key: 'close',
        type: 'button',
        className: 'dsh-invest-window-close',
        'aria-label': t('window.close'),
        // 标题栏上的交互元素必须**自己吃掉 pointerdown**,否则事件冒泡到标题栏
        // 就会顺手开始一次拖动 —— 表现是"点关闭的时候窗口先动了一下",或者更糟:
        // 按钮的 click 被拖动路径改写。这条与"别在容器上 capture"是同一个坑的两面。
        onPointerDown: (event: { stopPropagation?: () => void }) => { event.stopPropagation?.(); },
        onClick: () => { invest.closeWindow(win.id, scope); },
        // 关闭图走宿主原语(见 import 处的说明)。`aria-label` 仍是唯一的无障碍名:
        // 图标自带 aria-hidden,所以文本从 `×` 换成图标对用例断言无影响。
      }, createElement(IconCloseOutlineRegular, { key: 'icon' })),
    ]),
    win.visible
      ? createElement('div', { key: 'body', className: 'dsh-invest-window-body' },
        // 每个窗口一个边界:一个子插件的渲染异常只该弄坏它自己那一格。
        createElement(InvestErrorBoundary, { t },
          descriptor === undefined
            // 类型在窗口打开之后被注销:保留它(用户的数据还在),并把情况说清楚。
            ? createElement('p', null, t('window.orphan'))
            : createElement(descriptor.component as never, {
              ctx,
              invest,
              win,
              scope,
              setTitle: (title: string) => { invest.updateWindow(win.id, { title }, scope); },
            })))
      : null,
    ...HANDLES.map((handle) => createElement('div', {
      key: handle,
      className: 'dsh-invest-window-handle',
      'data-handle': handle,
      onPointerDown: (event: { button: number; clientX: number; clientY: number; preventDefault?: () => void }) => { startDrag(event, handle); },
    })),
  ]);
}
