/**
 * 画布表面:平移/缩放/网格、卡片拖拽与缩放、框选、端口连线、辅助线与边。
 *
 * 这一层只管**手势与几何**,不知道数据、卡片类型或保存:文档从 props 来,每次落点
 * 回一个回调(页面把它写进文档并排队保存)。同一套手势在窄屏只读时被关掉,而不是
 * 分叉成两份实现。
 *
 * 坐标系只有一个:卡片坐标是**画布坐标**,视图(pan/zoom)只影响 `world` 的
 * `transform`。换机器/换窗口大小都不会把卡片挤到一起。
 *
 * @module dsh-invest-canvas/client/components/surface
 */

import {
  createElement,
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import { Maximize2, Minus, Plus, Settings2, Trash2 } from 'lucide-react';
import type { CanvasCard, CanvasEdge, CanvasSide, CanvasView, CanvasSnap } from '../../shared/canvas.ts';
import type { Translate } from '../card-contract.ts';
import type { Point } from '../geometry.ts';
import {
  clampZoom,
  edgeGeometry,
  intersects,
  nearestSide,
  rectOf,
  rectOfPoints,
  screenToCanvas,
  snapMove,
  snapToGrid,
  zoomAt,
} from '../geometry.ts';
import { DRAG_THRESHOLD } from '../constants.ts';

/** 表面要的回调。全部挂在 ref 上调用,所以它们换不换身份都不影响手势的生命周期。 */
export interface BoardCallbacks {
  readonly onSelect: (ids: readonly string[], additive: boolean) => void;
  readonly onSelectEdge: (id: string | null) => void;
  readonly onClearSelection: () => void;
  readonly onMove: (positions: ReadonlyMap<string, Point>) => void;
  readonly onResize: (id: string, w: number, h: number) => void;
  readonly onConnect: (from: string, to: string, fromSide: CanvasSide, toSide: CanvasSide) => void;
  readonly onDeleteCard: (id: string) => void;
  readonly onDeleteEdge: (id: string) => void;
  readonly onEdit: (id: string) => void;
  readonly onBringToFront: (id: string) => void;
  readonly onOpen: (id: string) => void;
  readonly onSetTitle: (id: string, title: string | null) => void;
  readonly onView: (view: CanvasView) => void;
}

/** 表面 props。 */
export interface BoardProps extends BoardCallbacks {
  readonly document: {
    readonly cards: readonly CanvasCard[];
    readonly edges: readonly CanvasEdge[];
    readonly view: CanvasView;
  };
  readonly snap: CanvasSnap;
  readonly selected: ReadonlySet<string>;
  readonly selectedEdge: string | null;
  /** 窄屏:只读浏览(卡片点开全屏),不编辑。 */
  readonly narrow: boolean;
  /** 每张卡的正文(页面按类型渲染)。 */
  readonly renderBody: (card: CanvasCard) => ReactNode;
  /** 这张卡的类型没有注册渲染器?画占位,不把整张画布判成坏。 */
  readonly missingTypes: ReadonlySet<string>;
  /** 类型注册表给出的最小尺寸(可大于共享模型的全局下限)。 */
  readonly minSizeOf: (card: CanvasCard) => { readonly w: number; readonly h: number };
  /** 类型标签(卡片标题缺省时显示)。 */
  readonly labelOf: (type: string) => string;
  readonly t: Translate;
}

type Gesture =
  | { readonly kind: 'pan'; readonly startX: number; readonly startY: number; readonly viewX: number; readonly viewY: number }
  | { readonly kind: 'drag'; readonly ids: readonly string[]; readonly start: Point; readonly origins: ReadonlyMap<string, Point>; readonly primary: string; readonly moved: boolean }
  | { readonly kind: 'resize'; readonly id: string; readonly start: Point; readonly originW: number; readonly originH: number }
  | { readonly kind: 'marquee'; readonly start: Point; readonly current: Point; readonly additive: boolean }
  | { readonly kind: 'connect'; readonly from: string; readonly fromSide: CanvasSide; readonly point: Point }
  | { readonly kind: 'pinch'; readonly distance: number; readonly zoom: number; readonly view: CanvasView; readonly center: Point };

/** 一条辅助线。 */
interface GuideLine {
  readonly axis: 'x' | 'y';
  readonly position: number;
  readonly from: number;
  readonly to: number;
}

interface PointerTrack {
  readonly x: number;
  readonly y: number;
}

function isEditingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return target.closest('input, textarea, select, button, a, [contenteditable="true"], [data-no-drag]') !== null;
}

/** 画布表面。 */
export function Board(props: BoardProps): ReactElement {
  const { document, snap, narrow, t } = props;
  const propsRef = useRef(props);
  propsRef.current = props;
  const boardRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<CanvasView>(document.view);
  viewRef.current = document.view;
  const docRef = useRef(props.document);
  docRef.current = props.document;
  const pointersRef = useRef<Map<number, PointerTrack>>(new Map());
  const gestureRef = useRef<Gesture | null>(null);
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const [guides, setGuides] = useState<readonly GuideLine[]>([]);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const spaceRef = useRef(false);
  const [hoverTarget, setHoverTarget] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState('');

  const updateGesture = useCallback((next: Gesture | null) => {
    gestureRef.current = next;
    setGesture(next);
  }, []);

  const localPoint = useCallback((clientX: number, clientY: number): Point => {
    const rect = boardRef.current?.getBoundingClientRect();
    return { x: clientX - (rect?.left ?? 0), y: clientY - (rect?.top ?? 0) };
  }, []);

  const canvasPoint = useCallback((clientX: number, clientY: number): Point => {
    const local = localPoint(clientX, clientY);
    return screenToCanvas(local.x, local.y, viewRef.current);
  }, [localPoint]);

  /** 命中一张卡(按层叠从上到下)。 */
  const cardAt = useCallback((point: Point, exclude?: string): CanvasCard | undefined => {
    const cards = [...docRef.current.cards].sort((a, b) => b.z - a.z);
    for (const card of cards) {
      if (card.id === exclude) continue;
      const rect = rectOf(card);
      if (point.x >= rect.left && point.x <= rect.left + rect.width
        && point.y >= rect.top && point.y <= rect.top + rect.height) return card;
    }
    return undefined;
  }, []);

  /* ── 滚轮:ctrl/meta 缩放,否则平移(Figma 式) ── */
  useEffect(() => {
    const element = boardRef.current;
    if (element === null) return undefined;
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      const local = localPoint(event.clientX, event.clientY);
      if (event.ctrlKey || event.metaKey) {
        const factor = Math.exp(-event.deltaY * 0.0015);
        propsRef.current.onView(zoomAt(viewRef.current, local, viewRef.current.zoom * factor));
        return;
      }
      propsRef.current.onView({
        ...viewRef.current,
        x: viewRef.current.x - event.deltaX,
        y: viewRef.current.y - event.deltaY,
      });
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => { element.removeEventListener('wheel', onWheel); };
  }, [localPoint]);

  /* ── 空格:按下时背景拖动变成平移 ── */
  useEffect(() => {
    const down = (event: KeyboardEvent): void => {
      if (event.code !== 'Space' || event.repeat) return;
      if (isEditingTarget(event.target)) return;
      event.preventDefault();
      spaceRef.current = true;
      setSpaceHeld(true);
    };
    const up = (): void => {
      if (!spaceRef.current) return;
      spaceRef.current = false;
      setSpaceHeld(false);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', up);
    };
  }, []);

  /* ── 手势生命周期:move/up 挂 window,指针移出画布也不丢 ── */
  useEffect(() => {
    if (gesture === null) return undefined;

    const onMove = (event: PointerEvent): void => {
      pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const active = gestureRef.current;
      const latest = propsRef.current;
      if (active === null) return;

      if (active.kind === 'pinch') {
        const points = [...pointersRef.current.values()];
        if (points.length < 2) return;
        const [a, b] = points as [PointerTrack, PointerTrack];
        const distance = Math.hypot(a.x - b.x, a.y - b.y);
        const center = localPoint((a.x + b.x) / 2, (a.y + b.y) / 2);
        const zoom = clampZoom(active.zoom * (distance / Math.max(active.distance, 1)));
        const anchored = zoomAt(active.view, active.center, zoom);
        latest.onView({
          zoom,
          x: anchored.x + (center.x - active.center.x),
          y: anchored.y + (center.y - active.center.y),
        });
        return;
      }
      if (active.kind === 'pan') {
        latest.onView({
          zoom: viewRef.current.zoom,
          x: active.viewX + (event.clientX - active.startX),
          y: active.viewY + (event.clientY - active.startY),
        });
        return;
      }
      if (active.kind === 'marquee') {
        updateGesture({ ...active, current: canvasPoint(event.clientX, event.clientY) });
        return;
      }
      if (active.kind === 'connect') {
        const point = canvasPoint(event.clientX, event.clientY);
        const target = cardAt(point, active.from);
        setHoverTarget(target?.id ?? null);
        updateGesture({ ...active, point });
        return;
      }
      if (active.kind === 'drag') {
        const point = canvasPoint(event.clientX, event.clientY);
        const dx = point.x - active.start.x;
        const dy = point.y - active.start.y;
        if (!active.moved
          && Math.abs(dx) * viewRef.current.zoom + Math.abs(dy) * viewRef.current.zoom < DRAG_THRESHOLD) return;
        const primary = docRef.current.cards.find((card) => card.id === active.primary);
        const origin = active.origins.get(active.primary);
        if (primary === undefined || origin === undefined) return;
        const others = docRef.current.cards
          .filter((card) => !active.ids.includes(card.id))
          .map((card) => rectOf(card));
        const proposed = {
          left: origin.x + dx,
          top: origin.y + dy,
          width: primary.w,
          height: primary.h,
        };
        const snapped = snap.enabled
          ? snapMove(proposed, others, {
            grid: snap.size,
            threshold: 6 / Math.max(viewRef.current.zoom, 0.3),
          })
          : { dx: 0, dy: 0, guides: [] as const };
        const finalDx = proposed.left + snapped.dx - origin.x;
        const finalDy = proposed.top + snapped.dy - origin.y;
        const positions = new Map<string, Point>();
        for (const id of active.ids) {
          const start = active.origins.get(id);
          if (start !== undefined) positions.set(id, { x: Math.round(start.x + finalDx), y: Math.round(start.y + finalDy) });
        }
        setGuides(snapped.guides);
        latest.onMove(positions);
        if (!active.moved) updateGesture({ ...active, moved: true });
        return;
      }
      if (active.kind === 'resize') {
        const point = canvasPoint(event.clientX, event.clientY);
        const card = docRef.current.cards.find((one) => one.id === active.id);
        if (card === undefined) return;
        const min = latest.minSizeOf(card);
        const rawW = Math.max(min.w, active.originW + (point.x - active.start.x));
        const rawH = Math.max(min.h, active.originH + (point.y - active.start.y));
        const width = snap.enabled ? snapToGrid(rawW, snap.size) : Math.round(rawW);
        const height = snap.enabled ? snapToGrid(rawH, snap.size) : Math.round(rawH);
        latest.onResize(active.id, Math.max(min.w, width), Math.max(min.h, height));
      }
    };

    const onUp = (event: PointerEvent): void => {
      pointersRef.current.delete(event.pointerId);
      const active = gestureRef.current;
      const latest = propsRef.current;
      if (active === null) return;
      if (active.kind === 'pinch') {
        updateGesture(null);
        return;
      }
      if (active.kind === 'marquee') {
        const rect = rectOfPoints(active.start, active.current);
        const hits = docRef.current.cards
          .filter((card) => intersects(rect, rectOf(card)))
          .map((card) => card.id);
        if (hits.length > 0) latest.onSelect(hits, active.additive);
        else latest.onClearSelection();
        updateGesture(null);
        return;
      }
      if (active.kind === 'connect') {
        const point = canvasPoint(event.clientX, event.clientY);
        const target = cardAt(point, active.from);
        if (target !== undefined) {
          latest.onConnect(active.from, target.id, active.fromSide, nearestSide(rectOf(target), point));
        }
        setHoverTarget(null);
        updateGesture(null);
        return;
      }
      updateGesture(null);
      setGuides([]);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [gesture === null, canvasPoint, cardAt, localPoint, snap.enabled, snap.size, updateGesture]);

  /** 记录一次指针并按需开始双指缩放;返回 true 表示这一下被缩放手势吃掉了。 */
  const trackPointer = (event: ReactPointerEvent<HTMLElement>): boolean => {
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointersRef.current.size !== 2) return false;
    const points = [...pointersRef.current.values()];
    const [a, b] = points as [PointerTrack, PointerTrack];
    const center = localPoint((a.x + b.x) / 2, (a.y + b.y) / 2);
    updateGesture({
      kind: 'pinch',
      distance: Math.hypot(a.x - b.x, a.y - b.y),
      zoom: viewRef.current.zoom,
      view: { ...viewRef.current },
      center,
    });
    return true;
  };

  const onBoardPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    boardRef.current?.focus({ preventScroll: true });
    if (event.button === 1) {
      // 中键:任何位置都能平移(卡片上的 pointerdown 会冒泡到这里)。
      event.preventDefault();
      updateGesture({ kind: 'pan', startX: event.clientX, startY: event.clientY, viewX: viewRef.current.x, viewY: viewRef.current.y });
      return;
    }
    if (trackPointer(event)) return;
    if (event.target !== event.currentTarget) return;
    if (event.button !== 0) return;
    const local = localPoint(event.clientX, event.clientY);
    const point = screenToCanvas(local.x, local.y, viewRef.current);
    if (narrow || spaceRef.current || event.metaKey) {
      updateGesture({ kind: 'pan', startX: event.clientX, startY: event.clientY, viewX: viewRef.current.x, viewY: viewRef.current.y });
      return;
    }
    updateGesture({ kind: 'marquee', start: point, current: point, additive: event.shiftKey });
  };

  const beginCard = (event: ReactPointerEvent<HTMLDivElement>, card: CanvasCard): void => {
    if (event.button !== 0) return;
    boardRef.current?.focus({ preventScroll: true });
    if (isEditingTarget(event.target)) return;
    event.stopPropagation();
    const additive = event.shiftKey || event.metaKey || event.ctrlKey;
    let ids: string[];
    if (additive) {
      ids = propsRef.current.selected.has(card.id)
        ? [...propsRef.current.selected].filter((id) => id !== card.id)
        : [...propsRef.current.selected, card.id];
      propsRef.current.onSelect(ids, false);
      if (!ids.includes(card.id)) return;
    } else if (!propsRef.current.selected.has(card.id)) {
      ids = [card.id];
      propsRef.current.onSelect(ids, false);
    } else {
      ids = [...propsRef.current.selected];
    }
    propsRef.current.onBringToFront(card.id);
    const origins = new Map<string, Point>();
    for (const id of ids) {
      const one = docRef.current.cards.find((entry) => entry.id === id);
      if (one !== undefined) origins.set(id, { x: one.x, y: one.y });
    }
    updateGesture({
      kind: 'drag',
      ids,
      start: canvasPoint(event.clientX, event.clientY),
      origins,
      primary: card.id,
      moved: false,
    });
  };

  const onBoardKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Delete' || event.key === 'Backspace') {
      if (isEditingTarget(event.target)) return;
      if (propsRef.current.selectedEdge !== null) {
        event.preventDefault();
        propsRef.current.onDeleteEdge(propsRef.current.selectedEdge);
        return;
      }
      const ids = [...propsRef.current.selected];
      if (ids.length === 0) return;
      event.preventDefault();
      for (const id of ids) propsRef.current.onDeleteCard(id);
      return;
    }
    if (event.key === 'Escape') {
      if (gestureRef.current !== null) {
        updateGesture(null);
        setHoverTarget(null);
        setGuides([]);
      } else {
        propsRef.current.onClearSelection();
      }
    }
  };

  const view = document.view;
  const gridSize = Math.max(4, snap.size) * view.zoom;
  const showGrid = view.zoom > 0.4;

  return createElement('div', {
    className: 'dsh-invest-canvas-board',
    ref: boardRef,
    onPointerDown: onBoardPointerDown,
    onKeyDown: onBoardKeyDown,
    tabIndex: 0,
    role: 'application',
    'aria-label': t('board.label'),
    'data-narrow': narrow ? 'true' : 'false',
    'data-space': spaceHeld ? 'true' : 'false',
    style: {
      backgroundImage: showGrid
        ? 'radial-gradient(circle, var(--canvas-dot) 1px, transparent 1px)'
        : 'none',
      backgroundSize: `${gridSize}px ${gridSize}px`,
      backgroundPosition: `${view.x}px ${view.y}px`,
    } as never,
  },
  createElement('div', {
    className: 'dsh-invest-canvas-world',
    style: { transform: `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.zoom})`, transformOrigin: '0 0' } as never,
  },
  createElement('svg', { className: 'dsh-invest-canvas-edge-layer', width: 1, height: 1, 'aria-hidden': true },
    createElement('defs', null,
      createElement('marker', {
        id: 'dsh-invest-canvas-arrow',
        viewBox: '0 0 10 10',
        refX: 9,
        refY: 5,
        markerWidth: 6,
        markerHeight: 6,
        orient: 'auto-start-reverse',
        markerUnits: 'strokeWidth',
      }, createElement('path', { className: 'dsh-invest-canvas-arrowhead', d: 'M 0 0 L 10 5 L 0 10 z' }))),
    document.edges.map((edge) => {
      const from = document.cards.find((card) => card.id === edge.from);
      const to = document.cards.find((card) => card.id === edge.to);
      if (from === undefined || to === undefined) return null;
      const geometry = edgeGeometry(rectOf(from), rectOf(to), edge.fromSide, edge.toSide);
      const selected = props.selectedEdge === edge.id;
      return createElement('g', {
        key: edge.id,
        className: 'dsh-invest-canvas-edge',
        'data-selected': selected ? 'true' : 'false',
        onPointerDown: (event: ReactPointerEvent<SVGGElement>) => {
          event.stopPropagation();
          if (narrow) return;
          propsRef.current.onSelectEdge(edge.id);
          propsRef.current.onSelect([], false);
        },
      },
      createElement('path', { className: 'dsh-invest-canvas-edge-hit', d: geometry.path }),
      createElement('path', {
        className: 'dsh-invest-canvas-edge-line',
        d: geometry.path,
        markerEnd: 'url(#dsh-invest-canvas-arrow)',
      }),
      edge.label === undefined
        ? null
        : createElement('text', {
          className: 'dsh-invest-canvas-edge-label',
          x: geometry.label.x,
          y: geometry.label.y,
          textAnchor: 'middle',
        }, edge.label),
      selected && !narrow
        ? createElement('g', {
          className: 'dsh-invest-canvas-edge-delete',
          transform: `translate(${geometry.label.x}, ${geometry.label.y + 10})`,
          onPointerDown: (event: ReactPointerEvent<SVGGElement>) => {
            event.stopPropagation();
            propsRef.current.onDeleteEdge(edge.id);
          },
        },
        createElement('circle', { r: 9 }),
        createElement('path', { d: 'M -3 -3 L 3 3 M 3 -3 L -3 3' }))
        : null);
    })),
  document.cards.map((card) => renderCard({
    props,
    card,
    gesture,
    hoverTarget,
    editingTitle,
    titleDraft,
    setTitleDraft,
    setEditingTitle,
    beginCard,
    trackPointer,
    updateGesture,
    canvasPoint,
    t,
  })),
  gesture?.kind === 'connect' ? createElement(ConnectGhost, { gesture, cards: document.cards }) : null),
  gesture?.kind === 'marquee'
    ? createElement('div', {
      className: 'dsh-invest-canvas-marquee',
      style: {
        left: Math.min(gesture.start.x, gesture.current.x) * view.zoom + view.x,
        top: Math.min(gesture.start.y, gesture.current.y) * view.zoom + view.y,
        width: Math.abs(gesture.current.x - gesture.start.x) * view.zoom,
        height: Math.abs(gesture.current.y - gesture.start.y) * view.zoom,
      } as never,
    })
    : null,
  guides.map((guide, index) => createElement('div', {
    key: `${guide.axis}-${index}`,
    className: 'dsh-invest-canvas-guide',
    'data-axis': guide.axis,
    style: guide.axis === 'x'
      ? {
        left: guide.position * view.zoom + view.x,
        top: guide.from * view.zoom + view.y,
        height: Math.max(1, (guide.to - guide.from) * view.zoom),
      } as never
      : {
        top: guide.position * view.zoom + view.y,
        left: guide.from * view.zoom + view.x,
        width: Math.max(1, (guide.to - guide.from) * view.zoom),
      } as never,
  })));
}

interface CardRenderInput {
  readonly props: BoardProps;
  readonly card: CanvasCard;
  readonly gesture: Gesture | null;
  readonly hoverTarget: string | null;
  readonly editingTitle: string | null;
  readonly titleDraft: string;
  readonly setTitleDraft: (value: string) => void;
  readonly setEditingTitle: (value: string | null) => void;
  readonly beginCard: (event: ReactPointerEvent<HTMLDivElement>, card: CanvasCard) => void;
  readonly trackPointer: (event: ReactPointerEvent<HTMLElement>) => boolean;
  readonly updateGesture: (next: Gesture | null) => void;
  readonly canvasPoint: (clientX: number, clientY: number) => Point;
  readonly t: Translate;
}

function renderCard(input: CardRenderInput): ReactElement {
  const { props, card, t } = input;
  const selected = props.selected.has(card.id);
  const missing = props.missingTypes.has(card.type);
  const hovered = input.hoverTarget === card.id;
  const editing = input.editingTitle === card.id;

  const commitTitle = (): void => {
    const value = input.titleDraft.trim();
    props.onSetTitle(card.id, value === '' ? null : value);
    input.setEditingTitle(null);
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (input.trackPointer(event)) return;
    if (props.narrow) {
      props.onSelect([card.id], false);
      return;
    }
    input.beginCard(event, card);
  };

  return createElement('div', {
    key: card.id,
    className: 'dsh-invest-canvas-card',
    'data-selected': selected ? 'true' : 'false',
    'data-disabled': card.enabled ? 'false' : 'true',
    'data-target': hovered ? 'true' : 'false',
    'data-type': card.type,
    style: { left: card.x, top: card.y, width: card.w, height: card.h, zIndex: card.z } as never,
    onPointerDown,
    onClick: props.narrow
      ? (event: { stopPropagation(): void }) => { event.stopPropagation(); props.onOpen(card.id); }
      : undefined,
  },
  createElement('header', { className: 'dsh-invest-canvas-card-head' },
    createElement('span', { className: 'dsh-invest-canvas-card-type' }, missing ? '?' : card.type.slice(0, 2).toUpperCase()),
    editing
      ? createElement('input', {
        className: 'dsh-invest-canvas-card-title-input',
        value: input.titleDraft,
        autoFocus: true,
        onChange: (event: { target: { value: string } }) => input.setTitleDraft(event.target.value),
        onBlur: commitTitle,
        onKeyDown: (event: { key: string; preventDefault(): void; stopPropagation(): void }) => {
          if (event.key === 'Enter') { event.preventDefault(); commitTitle(); }
          if (event.key === 'Escape') { event.preventDefault(); input.setEditingTitle(null); }
          event.stopPropagation();
        },
      })
      : createElement('span', {
        className: 'dsh-invest-canvas-card-title',
        title: card.title ?? props.labelOf(card.type),
        onDoubleClick: props.narrow ? undefined : () => {
          input.setTitleDraft(card.title ?? '');
          input.setEditingTitle(card.id);
        },
      }, card.title === undefined || card.title === '' ? props.labelOf(card.type) : card.title),
    createElement('span', { className: 'dsh-invest-canvas-card-spacer' }),
    card.enabled ? null : createElement('span', { className: 'dsh-invest-canvas-card-off' }, t('card.disabled')),
    props.narrow ? null : createElement('span', { className: 'dsh-invest-canvas-card-actions' },
      createElement('button', {
        type: 'button',
        className: 'dsh-invest-canvas-icon',
        'aria-label': t('card.settings'),
        title: t('card.settings'),
        onClick: (event: { stopPropagation(): void }) => { event.stopPropagation(); props.onEdit(card.id); },
      }, createElement(Settings2, { size: 13 })),
      createElement('button', {
        type: 'button',
        className: 'dsh-invest-canvas-icon',
        'aria-label': t('card.delete'),
        title: t('card.delete'),
        onClick: (event: { stopPropagation(): void }) => { event.stopPropagation(); props.onDeleteCard(card.id); },
      }, createElement(Trash2, { size: 13 })))),
  createElement('div', { className: 'dsh-invest-canvas-card-body' },
    missing
      ? createElement('div', { className: 'dsh-invest-canvas-missing' },
        createElement('div', { className: 'dsh-invest-canvas-missing-title' }, t('card.typeMissing')),
        createElement('div', { className: 'dsh-invest-canvas-missing-hint' }, t('card.typeMissingHint', { type: card.type })))
      : props.renderBody(card)),
  props.narrow || input.gesture?.kind === 'connect' && input.gesture.from === card.id
    ? null
    : createElement('div', { className: 'dsh-invest-canvas-ports' },
      (['left', 'right', 'top', 'bottom'] as const).map((side) => createElement('button', {
        key: side,
        type: 'button',
        className: 'dsh-invest-canvas-port',
        'data-side': side,
        'aria-label': `${t('card.connect')} (${side})`,
        title: t('card.connect'),
        onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => {
          event.stopPropagation();
          event.preventDefault();
          input.updateGesture({
            kind: 'connect',
            from: card.id,
            fromSide: side,
            point: input.canvasPoint(event.clientX, event.clientY),
          });
        },
      }))),
  props.narrow
    ? null
    : createElement('div', {
      className: 'dsh-invest-canvas-resize',
      'data-no-drag': 'true',
      onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => {
        event.stopPropagation();
        event.preventDefault();
        input.updateGesture({
          kind: 'resize',
          id: card.id,
          start: input.canvasPoint(event.clientX, event.clientY),
          originW: card.w,
          originH: card.h,
        });
      },
    }));
}

/** 拉线时从端口到指针的虚线。 */
function ConnectGhost({ gesture, cards }: { readonly gesture: Extract<Gesture, { kind: 'connect' }>; readonly cards: readonly CanvasCard[] }): ReactElement | null {
  const from = cards.find((card) => card.id === gesture.from);
  if (from === undefined) return null;
  const geometry = edgeGeometry(rectOf(from), { left: gesture.point.x, top: gesture.point.y, width: 0, height: 0 }, gesture.fromSide, 'left');
  return createElement('svg', { className: 'dsh-invest-canvas-connect-ghost', width: 1, height: 1 },
    createElement('path', { d: geometry.path }));
}

/** 缩放控件。 */
export function ZoomControls(props: {
  readonly zoom: number;
  readonly onZoom: (zoom: number) => void;
  readonly onFit: () => void;
  readonly labels: { readonly zoomIn: string; readonly zoomOut: string; readonly fit: string };
}): ReactElement {
  return createElement('div', { className: 'dsh-invest-canvas-zoom' },
    createElement('button', {
      type: 'button',
      className: 'dsh-invest-canvas-zoom-btn',
      'aria-label': props.labels.zoomOut,
      title: props.labels.zoomOut,
      onClick: () => props.onZoom(clampZoom(props.zoom / 1.2)),
    }, createElement(Minus, { size: 14 })),
    createElement('span', { className: 'dsh-invest-canvas-zoom-value' }, `${Math.round(props.zoom * 100)}%`),
    createElement('button', {
      type: 'button',
      className: 'dsh-invest-canvas-zoom-btn',
      'aria-label': props.labels.zoomIn,
      title: props.labels.zoomIn,
      onClick: () => props.onZoom(clampZoom(props.zoom * 1.2)),
    }, createElement(Plus, { size: 14 })),
    createElement('button', {
      type: 'button',
      className: 'dsh-invest-canvas-zoom-btn',
      'aria-label': props.labels.fit,
      title: props.labels.fit,
      onClick: props.onFit,
    }, createElement(Maximize2, { size: 14 })));
}
