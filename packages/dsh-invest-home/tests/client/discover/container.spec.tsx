// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 发现页 masonry 容器:10 个期望位置(3 张已装 / 7 个待安装)、末尾「自定义首页」、
 * 全禁用空态、无 config 的默认布局、四类卡槽与五态数据。
 *
 * 断言的是渲染结果与订阅行为(哪些 dataset 被订阅、占位卡一次都不订阅),不碰
 * provider 内部,也不伪造数据。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, type ComponentType, type ReactElement } from 'react';
import type { InvestDataApi, UseQuoteBatch } from 'dsh-invest/client/service';
import type {
  HomeCardData,
  HomeCardProps,
  HomeCardSeed,
  HomeCardTarget,
  HomeCardView,
} from '../../../src/shared/cards.ts';
import { HOME_CARD_SEED } from '../../../src/shared/catalog.ts';
import { fullCardId } from '../../../src/shared/card-id.ts';
import type { HomeLayoutSnapshot } from '../../../src/host/registry.ts';
import {
  DiscoverContainer,
  type DiscoverContainerProps,
} from '../../../src/client/discover/container.tsx';
import { DICT_ZH } from '../../../src/client/i18nZh.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';

/** 三个真的装了客户端组件的东财卡(Task 20 的那三张)。 */
const REGISTERED = ['hot-stocks', 'hot-sectors', 'limit-up'] as const;
const REGISTERED_DATASETS = ['eastmoney:hot-stocks', 'eastmoney:hot-sectors', 'eastmoney:limit-up'] as const;

/** 测试里的 local 对应的完整卡 id。 */
function fullOf(local: string): string {
  const seed = HOME_CARD_SEED.find((one) => one.local === local);
  if (seed === undefined) throw new Error(`unknown local ${local}`);
  return fullCardId(seed.provider, seed.local);
}

/** 三个已装卡各自的可打开目标。 */
const TARGETS: Readonly<Record<string, HomeCardTarget>> = {
  'hot-stocks': { kind: 'instrument', venue: 'eastmoney.sh.stock', ticker: '600519' },
  'hot-sectors': { kind: 'detail' },
  'limit-up': { kind: 'page', pageId: 'limit-up' },
  'data-center': { kind: 'page', pageId: 'data-center' },
};

interface FakeData {
  readonly api: InvestDataApi;
  readonly subscribe: ReturnType<typeof vi.fn>;
  readonly refresh: ReturnType<typeof vi.fn>;
  emit(dataset: string, event: { readonly data: unknown; readonly asOf: number; readonly stale?: true }): void;
  emitError(dataset: string, error: unknown): void;
}

interface Handler {
  readonly onData: (event: { readonly data: unknown; readonly asOf: number; readonly stale?: true }) => void;
  readonly onError?: (error: unknown) => void;
}

/** 一份只有推送的数据面替身。 */
function makeData(): FakeData {
  const handlers = new Map<string, Set<Handler>>();
  const subscribe = vi.fn((
    dataset: string,
    _params: unknown,
    onData: Handler['onData'],
    onError?: (error: unknown) => void,
  ) => {
    const entry: Handler = { onData, ...(onError === undefined ? {} : { onError }) };
    const set = handlers.get(dataset) ?? new Set<Handler>();
    handlers.set(dataset, set);
    set.add(entry);
    return () => { set.delete(entry); };
  });
  const refresh = vi.fn();
  return {
    api: {
      subscribe: subscribe as unknown as InvestDataApi['subscribe'],
      refresh: refresh as unknown as InvestDataApi['refresh'],
      peek: vi.fn(),
      scene: {
        subscribe: subscribe as unknown as InvestDataApi['subscribe'],
        refresh: refresh as unknown as InvestDataApi['refresh'],
        peek: vi.fn(),
      },
      status: () => 'live' as const,
    },
    subscribe,
    refresh,
    emit(dataset, event) {
      for (const entry of [...(handlers.get(dataset) ?? [])]) entry.onData(event);
    },
    emitError(dataset, error) {
      for (const entry of [...(handlers.get(dataset) ?? [])]) entry.onError?.(error);
    },
  };
}

/** 可控的 IntersectionObserver:逐卡触发进出视口。 */
class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = [];

  readonly observed: Element[] = [];
  disconnected = false;
  private readonly callback: IntersectionObserverCallback;

  constructor(callback: IntersectionObserverCallback, _options?: IntersectionObserverInit) {
    this.callback = callback;
    FakeIntersectionObserver.instances.push(this);
  }

  observe(node: Element): void {
    this.observed.push(node);
  }

  unobserve(): void {
    /* 用例不关心单项取消 */
  }

  disconnect(): void {
    this.disconnected = true;
  }

  enter(): void {
    this.fire(true);
  }

  leave(): void {
    this.fire(false);
  }

  private fire(isIntersecting: boolean): void {
    this.callback(
      [{ isIntersecting } as IntersectionObserverEntry],
      this as unknown as IntersectionObserver,
    );
  }
}

/** 找到观察某张卡的观察器(观察目标就是那个卡槽)。 */
function observerOf(cardId: string): FakeIntersectionObserver | undefined {
  return FakeIntersectionObserver.instances.find((one) => {
    const node = one.observed[0];
    return node instanceof Element && node.getAttribute('data-card-local') === cardId;
  });
}

/** 按 seed 拼一条 joined 视图。 */
function viewOf(
  seed: HomeCardSeed,
  position: number,
  options: {
    readonly available: boolean;
    readonly enabled: boolean;
    readonly span: 1 | 2;
    readonly target?: HomeCardTarget;
  },
): HomeCardView {
  return {
    id: fullCardId(seed.provider, seed.local),
    local: seed.local,
    variants: [],
    name: seed.name,
    description: seed.description,
    defaultOrder: seed.defaultOrder,
    defaultSpan: seed.defaultSpan,
    ...(seed.dataset === undefined ? {} : { dataset: seed.dataset }),
    provider: seed.provider,
    available: options.available,
    ...(options.available ? {} : { reason: 'no-provider' as const }),
    ...(options.target === undefined ? {} : { target: options.target }),
    enabled: options.enabled,
    position,
    span: options.span,
  };
}

/** 一份 10 行的布局快照(默认全部启用)。 */
function snapshotOf(options: {
  readonly available?: ReadonlySet<string>;
  readonly disabled?: ReadonlySet<string>;
  readonly spans?: Readonly<Record<string, 1 | 2>>;
  readonly extraRows?: readonly { readonly local: string; readonly selected: string }[];
} = {}): HomeLayoutSnapshot {
  const available = options.available ?? new Set<string>();
  const disabled = options.disabled ?? new Set<string>();
  const cards = HOME_CARD_SEED.map((seed) => ({
    local: seed.local,
    selected: fullCardId(seed.provider, seed.local),
    enabled: !disabled.has(seed.local),
    span: options.spans?.[seed.local] ?? seed.defaultSpan,
  }));
  for (const row of options.extraRows ?? []) cards.push({ local: row.local, selected: row.selected, enabled: true, span: 1 });
  const catalog = HOME_CARD_SEED.map((seed, position) => viewOf(seed, position, {
    available: available.has(seed.local),
    enabled: !disabled.has(seed.local),
    span: options.spans?.[seed.local] ?? seed.defaultSpan,
    ...(TARGETS[seed.local] === undefined ? {} : { target: TARGETS[seed.local] }),
  }));
  return { revision: 1, persisted: true, status: 'ready', cards, catalog };
}

/** 把一组 id 投影成组件账本。 */
function componentsOf(
  ids: readonly string[],
  component: ComponentType<HomeCardProps>,
): ReadonlyMap<string, ComponentType<HomeCardProps>> {
  return new Map(ids.map((id) => [id, component]));
}

/** 让容器渲染五种状态的可断言文本(与卡片作者的字典 key 对齐)。 */
function StateBody(props: HomeCardProps): ReactElement {
  const data: HomeCardData = props.data;
  switch (data.status) {
    case 'static':
      return createElement('span', { 'data-state': 'static' }, 'static');
    case 'loading':
      return createElement('span', { 'data-state': 'loading' }, DICT_ZH['card.loading']);
    case 'empty':
      return createElement('span', { 'data-state': 'empty' }, DICT_ZH['card.empty']);
    case 'ready':
      return createElement('span', { 'data-state': 'ready' },
        `值:${JSON.stringify(data.value)}${data.stale === true ? `(${DICT_ZH['card.stale']})` : ''}`);
    case 'error':
      return createElement('div', null,
        createElement('span', { 'data-state': 'error' }, data.message),
        createElement('button', { type: 'button', 'data-retry': 'true', onClick: data.retry },
          DICT_ZH['card.retry']));
  }
}

let mounted: Mounted | undefined;

beforeEach(() => {
  mounted = undefined;
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** 基础 props。 */
function propsOf(
  data: InvestDataApi,
  config: HomeLayoutSnapshot | undefined,
  components: ReadonlyMap<string, ComponentType<HomeCardProps>>,
  detailIds?: ReadonlySet<string>,
): DiscoverContainerProps {
  return {
    active: true,
    data,
    config,
    components,
    ...(detailIds === undefined ? {} : { detailIds }),
    locale: 'zh',
    openCardDetail: vi.fn(() => true),
    openInstrument: vi.fn(() => true),
    openPage: vi.fn(() => true),
  };
}

/** 在 act 里推进假时钟。 */
async function advance(ms: number): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

/** 数一下文本完全等于给定串的元素(标题/占位文案都是叶子节点)。 */
function countText(view: Mounted, text: string): number {
  return view.queryAll('*').filter((node) => node.textContent === text).length;
}

/** 按名字找一个按钮。 */
function buttonNamed(view: Mounted, name: string): HTMLButtonElement | undefined {
  return view.queryAll('button').find((one) => one.textContent === name) as HTMLButtonElement | undefined;
}

describe('DiscoverContainer:布局', () => {
  it('renders ten cards, seven installation placeholders and the customize tile', () => {
    const data = makeData();
    mounted = mount(createElement(DiscoverContainer, propsOf(
      data.api,
      snapshotOf({ available: new Set(REGISTERED) }),
      componentsOf(REGISTERED.map(fullOf), StateBody),
    )));

    expect(mounted.queryAll('article.dsh-invest-home-card')).toHaveLength(10);
    // 标题只出现一次:外框的 head 容器与标题按钮的 textContent 相同,按标题选择器数。
    expect(mounted.queryAll('.dsh-invest-home-card-title').filter((node) => node.textContent === '热门股票'))
      .toHaveLength(1);
    expect(countText(mounted, DICT_ZH['card.placeholder.title'])).toBe(7);
    expect(buttonNamed(mounted, DICT_ZH['cards.customize'])).toBeDefined();
    expect(mounted.query('.dsh-invest-home-discover-cards')?.getAttribute('data-active')).toBe('true');
    // 顺序来自 config.cards(seed 顺序),不是目录的排序。
    expect(mounted.queryAll('.dsh-invest-home-masonry-item').map((slot) => slot.getAttribute('data-card-local')))
      .toEqual(HOME_CARD_SEED.map((seed) => seed.local));
  });

  it('subscribes only the three real cards, after the mount debounce', async () => {
    vi.useFakeTimers();
    const data = makeData();
    mounted = mount(createElement(DiscoverContainer, propsOf(
      data.api,
      snapshotOf({ available: new Set(REGISTERED) }),
      componentsOf(REGISTERED.map(fullOf), StateBody),
    )));

    expect(data.subscribe).not.toHaveBeenCalled();
    await advance(300);
    expect(data.subscribe).toHaveBeenCalledTimes(3);
    const ids = data.subscribe.mock.calls.map((call) => call[0] as string).sort();
    expect(ids).toEqual([...REGISTERED_DATASETS].sort());
    // 订阅面是五参数:最后一个 onStatus 不能丢。
    expect(data.subscribe.mock.calls[0]).toHaveLength(5);
  });

  it('subscribes only visible cards, releasing them on scroll-out and re-subscribing on return', async () => {
    vi.useFakeTimers();
    FakeIntersectionObserver.instances = [];
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
    const data = makeData();
    mounted = mount(createElement(DiscoverContainer, propsOf(
      data.api,
      snapshotOf({ available: new Set(REGISTERED) }),
      componentsOf(REGISTERED.map(fullOf), StateBody),
    )));

    // 一张卡都还没进入视口:300ms 防抖之后也不许订阅。
    await advance(300);
    expect(data.subscribe).not.toHaveBeenCalled();

    const hotStocks = observerOf('hot-stocks');
    expect(hotStocks).toBeDefined();
    await flush(() => { hotStocks?.enter(); });
    await advance(300);
    expect(data.subscribe).toHaveBeenCalledTimes(1);
    expect(data.subscribe.mock.calls[0]?.[0]).toBe('eastmoney:hot-stocks');

    await flush(() => { data.emit('eastmoney:hot-stocks', { data: { n: 1 }, asOf: 5 }); });
    expect(mounted.text()).toContain('值:{"n":1}');

    // 滚出视口:退订,已经画出来的画面留着。之后的新帧不再进来。
    await flush(() => { hotStocks?.leave(); });
    await flush(() => { data.emit('eastmoney:hot-stocks', { data: { n: 2 }, asOf: 6 }); });
    expect(mounted.text()).toContain('值:{"n":1}');
    expect(mounted.text()).not.toContain('值:{"n":2}');

    // 滚回来:重新订阅(store 的 1s 宽限决定要不要真退)。
    await flush(() => { hotStocks?.enter(); });
    await advance(300);
    expect(data.subscribe).toHaveBeenCalledTimes(2);
  });

  it('switching a variant saves the selected full id for the local', async () => {
    const data = makeData();
    const base = snapshotOf({ available: new Set(['hot-stocks']) });
    const config: HomeLayoutSnapshot = {
      ...base,
      catalog: base.catalog.map((view) => view.local === 'hot-stocks'
        ? {
          ...view,
          variants: [
            { id: fullOf('hot-stocks'), owner: 'a', ownerLabel: { zh: '甲', en: 'A' }, name: view.name, available: true },
            { id: 'other:hot-stocks', owner: 'other', ownerLabel: { zh: '乙', en: 'B' }, name: view.name, available: true },
          ],
        }
        : view),
    };
    const onSaveLayout = vi.fn(async () => config);
    mounted = mount(createElement(DiscoverContainer, {
      ...propsOf(data.api, config, componentsOf([fullOf('hot-stocks')], StateBody)),
      onSaveLayout,
    }));

    await flush(() => {
      (mounted?.query('[data-card-local="hot-stocks"] .dsh-invest-home-card-variant') as HTMLButtonElement | null)?.click();
    });
    const items = Array.from(document.querySelectorAll('[role="menuitem"]'));
    await flush(() => { (items[1] as HTMLButtonElement | undefined)?.click(); });
    expect(onSaveLayout).toHaveBeenCalledWith({
      baseRevision: 1,
      cards: { 'hot-stocks': { selected: 'other:hot-stocks' } },
    });
  });

  it('renders only enabled rows and skips ids the catalog no longer knows', async () => {
    vi.useFakeTimers();
    const data = makeData();
    mounted = mount(createElement(DiscoverContainer, propsOf(
      data.api,
      snapshotOf({
        available: new Set(REGISTERED),
        disabled: new Set(['hot-stocks', 'today']),
        extraRows: [{ local: 'ghost', selected: 'ghost:card' }],
      }),
      componentsOf(REGISTERED.map(fullOf), StateBody),
    )));

    expect(mounted.queryAll('article.dsh-invest-home-card')).toHaveLength(8);
    expect(countText(mounted, DICT_ZH['card.placeholder.title'])).toBe(6);
    expect(mounted.query('[data-card-id="ghost:card"]')).toBeNull();
    await advance(300);
    expect(data.subscribe).toHaveBeenCalledTimes(2);
  });

  it('renders the all-hidden state with the customize tile and subscribes nothing', () => {
    const data = makeData();
    mounted = mount(createElement(DiscoverContainer, propsOf(
      data.api,
      snapshotOf({ disabled: new Set(HOME_CARD_SEED.map((seed) => seed.local)) }),
      new Map(),
    )));

    expect(mounted.queryAll('article.dsh-invest-home-card')).toHaveLength(0);
    expect(countText(mounted, DICT_ZH['cards.allHidden'])).toBe(1);
    expect(buttonNamed(mounted, DICT_ZH['cards.customize'])).toBeDefined();
    expect(data.subscribe).not.toHaveBeenCalled();
  });

  it('renders the seeded placeholder layout when no config is given', () => {
    const data = makeData();
    mounted = mount(createElement(DiscoverContainer, propsOf(data.api, undefined, new Map())));

    expect(mounted.queryAll('article.dsh-invest-home-card')).toHaveLength(10);
    expect(countText(mounted, DICT_ZH['card.placeholder.title'])).toBe(10);
    expect(buttonNamed(mounted, DICT_ZH['cards.customize'])).toBeDefined();
    expect(data.subscribe).not.toHaveBeenCalled();
  });

  it('marks each slot with its layout span and a measured 8px row span', () => {
    const data = makeData();
    mounted = mount(createElement(DiscoverContainer, propsOf(
      data.api,
      snapshotOf({ available: new Set(REGISTERED), spans: { 'hot-stocks': 2 } }),
      componentsOf(REGISTERED.map(fullOf), StateBody),
    )));

    const slots = mounted.queryAll('.dsh-invest-home-masonry-item');
    expect(slots).toHaveLength(10);
    const hot = mounted.query('.dsh-invest-home-masonry-item[data-card-local="hot-stocks"]');
    const sector = mounted.query('.dsh-invest-home-masonry-item[data-card-local="hot-sectors"]');
    expect(hot?.getAttribute('data-span')).toBe('2');
    expect(sector?.getAttribute('data-span')).toBe('1');
    expect(hot?.getAttribute('style')).toContain('grid-row-end');
  });
});

describe('DiscoverContainer:renderSlot', () => {
  it('卡片槽存在时交给宿主 renderSlot，而不是自己 createElement', () => {
    const data = makeData();
    const config = snapshotOf({ available: new Set(['hot-stocks']) });
    const renderSlot = vi.fn(() => createElement('div', { 'data-host-card': '1' }));
    mounted = mount(createElement(DiscoverContainer, {
      ...propsOf(data.api, config, new Map([[fullOf('hot-stocks'), (() => null) as unknown as ComponentType<HomeCardProps>]])),
      renderSlot,
    }));
    expect(renderSlot).toHaveBeenCalledWith(
      'dsh-invest-home.cards',
      expect.objectContaining({ id: fullOf('hot-stocks') }),
      { only: fullOf('hot-stocks') },
    );
    expect(mounted.query('[data-host-card]')).not.toBeNull();
  });
});

describe('DiscoverContainer:卡片状态', () => {
  it('maps the store to loading/ready/empty/error and retries in place', async () => {
    vi.useFakeTimers();
    const data = makeData();
    mounted = mount(createElement(DiscoverContainer, propsOf(
      data.api,
      snapshotOf({ available: new Set(['hot-stocks']) }),
      componentsOf([fullOf('hot-stocks')], StateBody),
    )));

    expect(mounted.text()).toContain(DICT_ZH['card.loading']);
    await advance(300);
    expect(data.subscribe).toHaveBeenCalledTimes(1);
    expect(data.subscribe.mock.calls[0]?.[0]).toBe('eastmoney:hot-stocks');
    expect(data.subscribe.mock.calls[0]?.[1]).toEqual({ limit: 20 });

    await flush(() => { data.emit('eastmoney:hot-stocks', { data: { n: 1 }, asOf: 5 }); });
    expect(mounted.text()).toContain('值:{"n":1}');
    expect(mounted.query('.dsh-invest-home-masonry-item[data-card-state="ready"]')).not.toBeNull();

    await flush(() => { data.emit('eastmoney:hot-stocks', { data: null, asOf: 6 }); });
    expect(mounted.text()).toContain(DICT_ZH['card.empty']);
    expect(mounted.query('.dsh-invest-home-masonry-item[data-card-state="empty"]')).not.toBeNull();

    await flush(() => {
      data.emitError('eastmoney:hot-stocks', { code: 'rate-limited', message: '限速', retryable: true });
    });
    expect(mounted.text()).toContain('限速');
    expect(mounted.query('.dsh-invest-home-masonry-item[data-card-state="error"]')).not.toBeNull();
    const retry = buttonNamed(mounted, DICT_ZH['card.retry']);
    expect(retry).toBeDefined();

    await flush(() => { retry?.click(); });
    expect(data.refresh).toHaveBeenCalledWith('eastmoney:hot-stocks', { limit: 20 });
    expect(mounted.text()).toContain(DICT_ZH['card.loading']);
  });

  it('passes static to cards that declare no dataset and never subscribes them', async () => {
    vi.useFakeTimers();
    const data = makeData();
    mounted = mount(createElement(DiscoverContainer, propsOf(
      data.api,
      snapshotOf({ available: new Set(['data-center']) }),
      componentsOf([fullOf('data-center')], StateBody),
    )));

    expect(mounted.text()).toContain('static');
    expect(mounted.query('.dsh-invest-home-masonry-item[data-card-state="static"]')).not.toBeNull();
    await advance(300);
    expect(data.subscribe).not.toHaveBeenCalled();
  });

  it('renders a component-missing card without subscribing it', async () => {
    vi.useFakeTimers();
    const data = makeData();
    mounted = mount(createElement(DiscoverContainer, propsOf(
      data.api,
      snapshotOf({ available: new Set(['hot-stocks']) }),
      new Map(),
    )));

    expect(mounted.text()).toContain(DICT_ZH['card.componentMissing']);
    await advance(300);
    expect(data.subscribe).not.toHaveBeenCalled();
  });
});

describe('DiscoverContainer:打开动作', () => {
  it('does not make a detail-target title a button when no detail component exists', () => {
    const data = makeData();
    mounted = mount(createElement(DiscoverContainer, propsOf(
      data.api,
      snapshotOf({ available: new Set(['hot-sectors']) }),
      componentsOf([fullOf('hot-sectors')], StateBody),
    )));

    // `target.kind === 'detail'` 只是声明;详情组件没注册时标题退回 <h3>,点击不装死。
    expect(buttonNamed(mounted, '热门板块')).toBeUndefined();
    expect(mounted.query(
      '.dsh-invest-home-masonry-item[data-card-local="hot-sectors"] h3.dsh-invest-home-card-title',
    )?.textContent).toBe('热门板块');
  });

  it('makes a detail-target title a button once its detail component is registered', () => {
    const data = makeData();
    mounted = mount(createElement(DiscoverContainer, propsOf(
      data.api,
      snapshotOf({ available: new Set(['hot-sectors']) }),
      componentsOf([fullOf('hot-sectors')], StateBody),
      new Set([fullOf('hot-sectors')]),
    )));

    expect(buttonNamed(mounted, '热门板块')).toBeDefined();
  });

  it('tries openCardDetail first, then falls back to instrument/page targets', async () => {
    const seen: HomeCardProps[] = [];
    function RecordingBody(props: HomeCardProps): ReactElement {
      seen.push(props);
      return createElement('div', { 'data-card-body': props.id },
        createElement('button', {
          type: 'button',
          'data-open-instrument': 'true',
          onClick: () => { props.openInstrument({ venue: 'probe', ticker: 'probe' }, 'stock'); },
        }, 'open instrument'),
        createElement('button', {
          type: 'button',
          'data-open-page': 'true',
          onClick: () => { props.openPage('probe:page'); },
        }, 'open page'));
    }

    const data = makeData();
    const openInstrument = vi.fn(() => true);
    const openPage = vi.fn(() => true);
    // 详情栈说「这次没有详情可开」:容器必须回退到卡片的 target。
    const openCardDetail = vi.fn(() => false);
    const onCustomize = vi.fn();
    const available = [...REGISTERED, 'data-center'];
    mounted = mount(createElement(DiscoverContainer, {
      ...propsOf(
        data.api,
        snapshotOf({ available: new Set(available) }),
        componentsOf(available.map(fullOf), RecordingBody),
        new Set([fullOf('hot-sectors')]),
      ),
      openInstrument,
      openPage,
      openCardDetail,
      onCustomize,
    }));

    await flush(() => { buttonNamed(mounted!, '热门股票')?.click(); });
    // 容器把自己正在画的那份视图一起递进去:布局快照重连时点开也能工作。
    expect(openCardDetail).toHaveBeenCalledWith(fullOf('hot-stocks'), expect.objectContaining({ local: 'hot-stocks' }));
    // 卡片 target 没有名字:第三段明确传 undefined,不猜显示名。
    expect(openInstrument).toHaveBeenCalledWith({ kind: 'instrument', venue: 'eastmoney.sh.stock', ticker: '600519' }, undefined, undefined);

    await flush(() => { buttonNamed(mounted!, '热门板块')?.click(); });
    expect(openCardDetail).toHaveBeenCalledWith(fullOf('hot-sectors'), expect.objectContaining({ local: 'hot-sectors' }));

    await flush(() => { buttonNamed(mounted!, '涨停聚焦')?.click(); });
    expect(openCardDetail).toHaveBeenCalledWith(fullOf('limit-up'), expect.objectContaining({ local: 'limit-up' }));
    expect(openPage).toHaveBeenCalledWith('limit-up');

    const hot = mounted.query('[data-card-local="hot-stocks"]');
    await flush(() => {
      (hot?.querySelector('button[data-open-instrument]') as HTMLButtonElement | null)?.click();
    });
    expect(openInstrument).toHaveBeenCalledWith({ venue: 'probe', ticker: 'probe' }, 'stock', undefined);

    await flush(() => {
      (hot?.querySelector('button[data-open-page]') as HTMLButtonElement | null)?.click();
    });
    expect(openPage).toHaveBeenCalledWith('probe:page');

    await flush(() => { buttonNamed(mounted!, DICT_ZH['cards.customize'])?.click(); });
    expect(onCustomize).toHaveBeenCalledTimes(1);

    expect(seen.at(-1)?.active).toBe(true);
    expect(seen.at(-1)?.locale).toBe('zh');
  });
});
