// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 拖拽排序:120ms / 5px 激活、插入位置线、松手才 commit、容器乐观排序与失败回滚。
 *
 * 指针几何在 jsdom 里没有真实布局,所以 hook 的用例直接给每行 `top`/`height`;
 * 容器的用例让 DOM 量的零矩形把卡拖到末尾 —— 这两条都不依赖像素级渲染。
 */

import { act, createElement, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InvestDataApi } from 'dsh-invest/client/service';
import type { HomeCardView } from '../../../src/shared/cards.ts';
import type { HomeLayoutPatch, HomeLayoutSnapshot } from '../../../src/host/registry.ts';
import {
  useCardDrag,
  type CardDragController,
  type DragRow,
} from '../../../src/client/discover/drag.ts';
import { DiscoverContainer } from '../../../src/client/discover/container.tsx';
import { DICT_ZH } from '../../../src/client/i18nZh.ts';
import { fullCardId } from '../../../src/shared/card-id.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;
let latest: CardDragController | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  latest = undefined;
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** 一行探针几何。 */
interface ProbeRow extends DragRow {
  readonly top: number;
  readonly height: number;
}

/** 三行,每行 20px 高。 */
const ROWS: readonly ProbeRow[] = [
  { id: 'a', top: 0, height: 20 },
  { id: 'b', top: 20, height: 20 },
  { id: 'c', top: 40, height: 20 },
];

/** 一个指针坐标(React 的 PointerEvent 结构兼容)。 */
function point(clientX: number, clientY: number): { clientX: number; clientY: number } {
  return { clientX, clientY };
}

/** 把 hook 的控制面暴露给用例;渲染出的属性用来断言拖拽中的状态。 */
function Probe(props: {
  readonly rows: readonly ProbeRow[];
  onCommit(rows: readonly ProbeRow[]): void;
}): ReactElement {
  const drag = useCardDrag({ rows: props.rows, onCommit: props.onCommit });
  latest = drag;
  return createElement('div', {
    'data-dragging': drag.draggingId ?? '',
    'data-target': drag.targetIndex === undefined ? '' : String(drag.targetIndex),
  });
}

/** 装一个 hook 探针。 */
function mountProbe(onCommit: (rows: readonly ProbeRow[]) => void): void {
  mounted = mount(createElement(Probe, { rows: ROWS, onCommit }));
}

/** 探针上的拖拽状态。 */
function probeState(): { readonly dragging: string; readonly target: string } {
  const node = mounted?.query('[data-dragging]');
  return {
    dragging: node?.getAttribute('data-dragging') ?? '',
    target: node?.getAttribute('data-target') ?? '',
  };
}

describe('useCardDrag:激活阈值', () => {
  it('does not start a drag below 5px and never commits before activation', async () => {
    const onCommit = vi.fn();
    mountProbe(onCommit);

    await flush(() => { latest?.onPointerDown('b', point(0, 25)); });
    await flush(() => { latest?.onPointerMove(point(0, 28)); });
    expect(latest?.draggingId).toBeUndefined();
    expect(probeState().dragging).toBe('');

    await flush(() => { latest?.onPointerUp(point(0, 28)); });
    expect(onCommit).not.toHaveBeenCalled();
    expect(latest?.draggingId).toBeUndefined();
  });

  it('starts after 5px of movement', async () => {
    const onCommit = vi.fn();
    mountProbe(onCommit);

    await flush(() => { latest?.onPointerDown('a', point(0, 5)); });
    await flush(() => { latest?.onPointerMove(point(0, 10)); });
    expect(latest?.draggingId).toBe('a');
  });

  it('starts after a 120ms hold without movement', async () => {
    vi.useFakeTimers();
    const onCommit = vi.fn();
    mountProbe(onCommit);

    await flush(() => { latest?.onPointerDown('b', point(0, 25)); });
    await act(async () => { await vi.advanceTimersByTimeAsync(119); });
    expect(latest?.draggingId).toBeUndefined();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(latest?.draggingId).toBe('b');
    await flush(() => { latest?.onPointerUp(point(0, 25)); });
    expect(onCommit).toHaveBeenCalledTimes(1);
  });
});

describe('useCardDrag:插入位置与提交', () => {
  it('shows the insertion target while moving but commits only on pointer up', async () => {
    const onCommit = vi.fn((_rows: readonly ProbeRow[]) => undefined);
    mountProbe(onCommit);

    await flush(() => { latest?.onPointerDown('a', point(0, 5)); });
    await flush(() => { latest?.onPointerMove(point(0, 55)); });
    expect(probeState()).toEqual({ dragging: 'a', target: '3' });
    expect(onCommit).not.toHaveBeenCalled();

    await flush(() => { latest?.onPointerUp(point(0, 55)); });
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit.mock.calls[0]?.[0].map((row) => row.id)).toEqual(['b', 'c', 'a']);
    expect(latest?.draggingId).toBeUndefined();
    expect(latest?.targetIndex).toBeUndefined();
  });

  it('keeps the order when the pointer returns to the grabbed row', async () => {
    const onCommit = vi.fn((_rows: readonly ProbeRow[]) => undefined);
    mountProbe(onCommit);

    await flush(() => { latest?.onPointerDown('b', point(0, 25)); });
    await flush(() => { latest?.onPointerMove(point(0, 15)); });
    await flush(() => { latest?.onPointerUp(point(0, 15)); });
    expect(onCommit.mock.calls[0]?.[0].map((row) => row.id)).toEqual(['a', 'b', 'c']);
  });

  it('cancels without committing', async () => {
    const onCommit = vi.fn();
    mountProbe(onCommit);

    await flush(() => { latest?.onPointerDown('a', point(0, 5)); });
    await flush(() => { latest?.onPointerMove(point(0, 55)); });
    await flush(() => { latest?.onPointerCancel(); });
    expect(onCommit).not.toHaveBeenCalled();
    expect(latest?.draggingId).toBeUndefined();
  });
});

/** 三张目录卡(全为占位,不订阅数据)。 */
function viewOf(local: string, name: string, position: number): HomeCardView {
  return {
    id: fullCardId('dsh-invest-provider-eastmoney', local),
    local,
    variants: [],
    name: { zh: name, en: name },
    description: { zh: name, en: name },
    available: false,
    reason: 'no-provider',
    provider: 'probe',
    enabled: true,
    position,
    span: 1,
  };
}

/** 一份三张卡、全部启用的布局。 */
function snapshotOf(revision = 1): HomeLayoutSnapshot {
  const ids = [
    ['hot-stocks', '热门股票'],
    ['hot-sectors', '热门板块'],
    ['limit-up', '涨停聚焦'],
  ] as const;
  return {
    revision,
    persisted: true,
    status: 'ready',
    cards: ids.map(([local]) => ({
      local,
      selected: fullCardId('dsh-invest-provider-eastmoney', local),
      enabled: true,
      span: 1 as const,
    })),
    catalog: ids.map(([local, name], position) => viewOf(local, name, position)),
  };
}

/** 一份只用于渲染容器的数据面。 */
function fakeData(): InvestDataApi {
  return {
    subscribe: vi.fn(() => () => undefined) as unknown as InvestDataApi['subscribe'],
    refresh: vi.fn(),
    peek: vi.fn(),
    scene: {
      subscribe: vi.fn(() => () => undefined) as unknown as InvestDataApi['subscribe'],
      refresh: vi.fn(),
      peek: vi.fn(),
    },
    status: () => 'live' as const,
  };
}

/** 容器里某张卡的拖拽把手。 */
function handleOf(cardId: string): HTMLButtonElement | null {
  return (mounted?.query(`article[data-card-local="${cardId}"] button.dsh-invest-home-card-handle`)
    ?? null) as HTMLButtonElement | null;
}

/** 当前 masonry 的卡顺序。 */
function slotOrder(): string[] {
  return (mounted?.queryAll('.dsh-invest-home-masonry-item') ?? [])
    .map((slot) => slot.getAttribute('data-card-local') ?? '');
}

/** 在容器里按下第一张卡的把手。 */
async function grabFirstCard(): Promise<void> {
  await flush(() => {
    handleOf('hot-stocks')?.dispatchEvent(new MouseEvent('pointerdown', {
      bubbles: true,
      clientX: 0,
      clientY: 0,
    }));
  });
}

/** 在 window 上派发一个指针事件(hook 在按下后自己收移动/抬起)。 */
async function pointerOnWindow(type: 'pointermove' | 'pointerup', clientY: number): Promise<void> {
  await flush(() => {
    window.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: 0, clientY }));
  });
}

/** 容器 props。 */
function containerProps(
  config: HomeLayoutSnapshot,
  onSaveLayout: (patch: HomeLayoutPatch) => Promise<HomeLayoutSnapshot>,
): ReactElement {
  return createElement(DiscoverContainer, {
    active: true,
    data: fakeData(),
    config,
    components: new Map(),
    locale: 'zh',
    openCardDetail: () => false,
    openInstrument: () => false,
    openPage: () => false,
    onSaveLayout,
  });
}

describe('DiscoverContainer:拖拽排序', () => {
  it('shows an insertion line, optimistically reorders and saves the full order', async () => {
    const config = snapshotOf();
    const onSaveLayout = vi.fn(async () => snapshotOf(2));
    mounted = mount(containerProps(config, onSaveLayout));
    expect(slotOrder()).toEqual([
      'hot-stocks',
      'hot-sectors',
      'limit-up',
    ]);

    await grabFirstCard();
    await pointerOnWindow('pointermove', 100);
    expect(mounted.query('.dsh-invest-home-drag-line')).not.toBeNull();
    expect(slotOrder()).toEqual([
      'hot-stocks',
      'hot-sectors',
      'limit-up',
    ]);

    await pointerOnWindow('pointerup', 100);
    expect(onSaveLayout).toHaveBeenCalledWith({
      baseRevision: 1,
      order: ['hot-sectors', 'limit-up', 'hot-stocks'],
    });
    expect(mounted.query('.dsh-invest-home-drag-line')).toBeNull();
    // 保存还没推回新快照时先按新顺序画(乐观),不是等下一帧。
    expect(slotOrder()).toEqual([
      'hot-sectors',
      'limit-up',
      'hot-stocks',
    ]);
  });

  it('rolls the order back and says so when the save fails', async () => {
    const config = snapshotOf();
    const onSaveLayout = vi.fn(async () => { throw new Error('409'); });
    mounted = mount(containerProps(config, onSaveLayout));

    await grabFirstCard();
    await pointerOnWindow('pointermove', 100);
    await pointerOnWindow('pointerup', 100);

    expect(onSaveLayout).toHaveBeenCalledTimes(1);
    expect(slotOrder()).toEqual([
      'hot-stocks',
      'hot-sectors',
      'limit-up',
    ]);
    expect(mounted.text()).toContain(DICT_ZH['cards.reorderFailed']);
  });

  it('does not wire dragging when the surface has no save path', async () => {
    mounted = mount(createElement(DiscoverContainer, {
      active: true,
      data: fakeData(),
      config: snapshotOf(),
      components: new Map(),
      locale: 'zh',
      openCardDetail: () => false,
      openInstrument: () => false,
      openPage: () => false,
    }));

    await grabFirstCard();
    await pointerOnWindow('pointermove', 100);
    expect(mounted.query('.dsh-invest-home-drag-line')).toBeNull();
  });
});
