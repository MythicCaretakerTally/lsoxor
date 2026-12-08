// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 卡片拖拽排序的指针状态机(容器只负责渲染插入线).
 *
 * 激活条件刻意是**两个入口**:按住 120ms,或移动超过 5px。只有前者会吞掉一次点击
 * (触摸端想打开自定义首页时不该被拖拽抢走),后者让鼠标用户不必等。
 *
 * 三条交互纪律:
 *
 *  1. **把手独占**:`onPointerDown` 只由卡片把手调用;卡片 body 的点击/选择不受影响。
 *  2. **移动中不 commit**:拖拽只是状态与插入线;松手那一刻才算一次排序命令。
 *  3. **提交失败由调用方回滚**:这里只把 Promise 的拒绝吞掉(避免未处理拒绝),
 *     不保存任何「上一份顺序」—— 顺序的权威在容器/宿主快照。
 *
 * 指针捕获落在把手上;按下后 hook 自己在 window 上收 move/up,所以调用方**不需要**
 * 把 `onPointerMove` / `onPointerUp` 接到元素上(它们保留给测试与自定义抓取面)。
 *
 * @module dsh-invest-home/client/discover/drag
 */

import { useEffect, useRef, useState } from 'react';

/** 长按多久进入拖拽。 */
export const DRAG_ACTIVATION_MS = 120;

/** 移动多少像素进入拖拽。 */
export const DRAG_ACTIVATION_PX = 5;

/** 一行参与排序的最小形状;几何量不给时按 `data-card-id` 从 DOM 量。 */
export interface DragRow {
  readonly id: string;
  /** 卡片顶端的视口 y(px);与 `height` 一起给出时不再量 DOM。 */
  readonly top?: number;
  /** 卡片高度(px)。 */
  readonly height?: number;
}

/** 一个指针坐标(React 的 PointerEvent 与原生 PointerEvent 都满足它)。 */
export interface DragPoint {
  readonly clientX: number;
  readonly clientY: number;
  readonly pointerId?: number;
}

/** hook 选项。 */
export interface CardDragOptions<T extends DragRow> {
  /** 当前顺序(可见卡片);拖拽期间以最新一次渲染为准。 */
  readonly rows: readonly T[];
  /** 松手时收到重排后的行(同一个数组里的对象引用保持不变)。 */
  onCommit(rows: readonly T[]): void | Promise<void>;
}

/** 拖拽控制面。 */
export interface CardDragController {
  /** 正在拖的卡片 id;未激活时 undefined。 */
  readonly draggingId: string | undefined;
  /** 插入位置(0..rows.length);未激活时 undefined。 */
  readonly targetIndex: number | undefined;
  onPointerDown(id: string, event: DragPoint): void;
  onPointerMove(event: DragPoint): void;
  onPointerUp(event: DragPoint): void;
  onPointerCancel(): void;
}

/** 一次按下的状态(激活前也在这里)。 */
interface Gesture {
  readonly id: string;
  readonly index: number;
  readonly startX: number;
  readonly startY: number;
  readonly pointerId: number | undefined;
  active: boolean;
  target: number;
  timer: ReturnType<typeof setTimeout> | undefined;
  detach: () => void;
}

/** 从 DOM 量一个卡槽的纵向几何(容器给的行为空时用)。 */
function measuredRect(id: string): { readonly top: number; readonly height: number } | undefined {
  if (typeof document === 'undefined') return undefined;
  try {
    const slots = document.querySelectorAll<HTMLElement>('.dsh-invest-home-masonry-item[data-card-id]');
    for (const slot of slots) {
      if (slot.getAttribute('data-card-id') !== id) continue;
      const rect = slot.getBoundingClientRect();
      return { top: rect.top, height: rect.height };
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/** 把一行拖到 `insertion`(原数组里的插入下标)之后的新数组。 */
function reorder<T>(rows: readonly T[], from: number, insertion: number): T[] {
  const next = [...rows];
  const moved = next.splice(from, 1)[0];
  if (moved === undefined) return next;
  const at = insertion > from ? insertion - 1 : insertion;
  next.splice(Math.max(0, Math.min(at, next.length)), 0, moved);
  return next;
}

/**
 * 订阅一次拖拽。
 * @param options - 当前行与提交回调。
 * @returns 拖拽状态与指针入口。
 */
export function useCardDrag<T extends DragRow>(options: CardDragOptions<T>): CardDragController {
  const { rows, onCommit } = options;
  const [draggingId, setDraggingId] = useState<string | undefined>(undefined);
  const [targetIndex, setTargetIndex] = useState<number | undefined>(undefined);
  const gestureRef = useRef<Gesture | undefined>(undefined);
  const rowsRef = useRef<readonly T[]>(rows);
  const commitRef = useRef<CardDragOptions<T>['onCommit']>(onCommit);
  // 最新值放在 ref 里:window 监听器只注册一次,不该在每帧重挂。
  rowsRef.current = rows;
  commitRef.current = onCommit;

  /** 指针 y 落在哪两行之间(0..rows.length)。 */
  function targetFor(clientY: number): number {
    const current = rowsRef.current;
    for (let index = 0; index < current.length; index += 1) {
      const row = current[index];
      if (row === undefined) continue;
      const geometry = row.top !== undefined && row.height !== undefined
        ? { top: row.top, height: row.height }
        : measuredRect(row.id);
      if (geometry === undefined) continue;
      if (clientY < geometry.top + geometry.height / 2) return index;
    }
    return current.length;
  }

  /** 摘掉 window 监听与激活计时器(不碰 React 状态)。 */
  function detachGesture(): void {
    const gesture = gestureRef.current;
    if (gesture === undefined) return;
    if (gesture.timer !== undefined) {
      clearTimeout(gesture.timer);
      gesture.timer = undefined;
    }
    gesture.detach();
    gestureRef.current = undefined;
  }

  /** 进入拖拽态。 */
  function activate(gesture: Gesture, point: DragPoint | undefined): void {
    if (gesture.active) return;
    gesture.active = true;
    if (gesture.timer !== undefined) {
      clearTimeout(gesture.timer);
      gesture.timer = undefined;
    }
    const target = point === undefined ? gesture.index : targetFor(point.clientY);
    gesture.target = target;
    setDraggingId(gesture.id);
    setTargetIndex(target);
  }

  /** 按下后自己收移动/抬起:指针捕获在把手上,事件仍会冒到 window。 */
  function listen(gesture: Gesture): void {
    const mine = (event: PointerEvent): boolean => gesture.pointerId === undefined
      || event.pointerId === gesture.pointerId;
    const onMove = (event: PointerEvent): void => {
      if (!mine(event)) return;
      handleMove(event);
    };
    const onUp = (event: PointerEvent): void => {
      if (!mine(event)) return;
      handleUp(event);
    };
    const onCancel = (): void => { handleCancel(); };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    gesture.detach = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
    };
  }

  /** 移动:尚未激活时只判断阈值;激活后只更新插入线。 */
  function handleMove(point: DragPoint): void {
    const gesture = gestureRef.current;
    if (gesture === undefined) return;
    if (!gesture.active) {
      const dx = point.clientX - gesture.startX;
      const dy = point.clientY - gesture.startY;
      if (Math.hypot(dx, dy) < DRAG_ACTIVATION_PX) return;
      activate(gesture, point);
      return;
    }
    const target = targetFor(point.clientY);
    gesture.target = target;
    setTargetIndex(target);
  }

  /** 松手:只有激活过才提交;失败由 onCommit 的调用方处理。 */
  function handleUp(point: DragPoint): void {
    const gesture = gestureRef.current;
    if (gesture === undefined) return;
    const active = gesture.active;
    const target = active ? targetFor(point.clientY) : gesture.target;
    const from = gesture.index;
    detachGesture();
    setDraggingId(undefined);
    setTargetIndex(undefined);
    if (!active) return;
    const next = reorder(rowsRef.current, from, target);
    try {
      void Promise.resolve(commitRef.current(next)).catch(() => undefined);
    } catch {
      /* 同步抛错的提交与异步拒绝同义:顺序由调用方回滚 */
    }
  }

  /** 取消(pointercancel / 页签切走):不提交。 */
  function handleCancel(): void {
    detachGesture();
    setDraggingId(undefined);
    setTargetIndex(undefined);
  }

  // 卸载时撤掉 window 监听与计时器;不 setState(组件已经不在了)。
  useEffect(() => () => { detachGesture(); }, []);

  return {
    draggingId,
    targetIndex,
    onPointerDown(id, event) {
      detachGesture();
      const index = rowsRef.current.findIndex((row) => row.id === id);
      if (index < 0) return;
      const gesture: Gesture = {
        id,
        index,
        startX: event.clientX,
        startY: event.clientY,
        pointerId: event.pointerId,
        active: false,
        target: index,
        timer: undefined,
        detach: () => undefined,
      };
      gestureRef.current = gesture;
      if (event.pointerId !== undefined) {
        // React 的 PointerEvent 有 currentTarget;DragPoint 只要求坐标,这里窄一次。
        const capture = (event as unknown as {
          readonly currentTarget?: { setPointerCapture?(pointerId: number): void } | null;
        }).currentTarget;
        try {
          capture?.setPointerCapture?.(event.pointerId);
        } catch {
          /* 旧浏览器 / jsdom 没有指针捕获 */
        }
      }
      gesture.timer = setTimeout(() => {
        gesture.timer = undefined;
        if (gestureRef.current === gesture) activate(gesture, undefined);
      }, DRAG_ACTIVATION_MS);
      listen(gesture);
    },
    onPointerMove: handleMove,
    onPointerUp: handleUp,
    onPointerCancel: handleCancel,
  };
}
