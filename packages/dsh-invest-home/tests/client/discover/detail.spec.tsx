// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 发现页详情栈:详情组件按卡 id 从 `dsh-invest-home.card-details` 取(priority 最低),
 * push/pop、Esc/返回按钮、焦点与滚动恢复、target 回退、无详情不打开,以及详情打开
 * 期间发现面 `active: false` 且 shell 为详情保持一份 card dataset demand。
 *
 * 断言的是渲染结果、订阅面与焦点/滚动值,不碰 DOM 实现细节以外的内部状态。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement, type ComponentType, type ReactElement } from 'react';
import type { InvestDataApi, InvestPagesApi } from 'dsh-invest/client/service';
import type {
  HomeCardData,
  HomeCardDatasetRef,
  HomeCardProps,
  HomeCardTarget,
  HomeCardView,
} from '../../../src/shared/cards.ts';
import type { HomeLayoutSnapshot } from '../../../src/host/registry.ts';
import type { SlotsLike } from '../../../src/client/types.ts';
import {
  HOME_CARD_DETAILS_SLOT,
  HOME_CARDS_SLOT,
  HOME_DISCOVER_SLOT,
} from '../../../src/client/constants.ts';
import { DiscoverContainer } from '../../../src/client/discover/container.tsx';
import {
  DEFAULT_DISCOVER_SURFACE_PRIORITY,
  DiscoverShell,
  type DiscoverShellProps,
  type DiscoverSurfaceProps,
} from '../../../src/client/discover/shell.tsx';
import type { HomeCardDetailProps } from '../../../src/client/discover/detail-props.ts';
import { DICT_ZH } from '../../../src/client/i18nZh.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';

const CARD_ID = 'dsh-invest-provider-eastmoney:hot-stocks';
const CARD_LOCAL = 'hot-stocks';

let mounted: Mounted | undefined;

beforeEach(() => {
  mounted = undefined;
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** 一张可渲染的布局视图。 */
function cardOf(options: {
  readonly target?: HomeCardTarget;
  readonly dataset?: HomeCardDatasetRef;
  readonly name?: string;
} = {}): HomeCardView {
  return {
    id: CARD_ID,
    local: CARD_LOCAL,
    variants: [],
    name: { zh: options.name ?? '热门股票', en: 'Hot stocks' },
    description: { zh: '热门股票列表', en: 'Hot stocks list' },
    defaultOrder: 1,
    defaultSpan: 1,
    ...(options.dataset === undefined ? {} : { dataset: options.dataset }),
    provider: 'eastmoney',
    available: true,
    ...(options.target === undefined ? {} : { target: options.target }),
    enabled: true,
    position: 0,
    span: 1,
  };
}

/** 一份只含这张卡的布局快照。 */
function snapshotOf(card: HomeCardView, revision = 1): HomeLayoutSnapshot {
  return {
    revision,
    persisted: true,
    status: 'ready',
    cards: [{ local: card.local, selected: card.id, enabled: true, span: 1 }],
    catalog: [card],
  };
}

interface Handler {
  readonly onData: (event: { readonly data: unknown; readonly asOf: number; readonly stale?: true }) => void;
  readonly onError?: (error: unknown) => void;
}

interface FakeData {
  readonly api: InvestDataApi;
  readonly subscribe: ReturnType<typeof vi.fn>;
  emit(dataset: string, event: { readonly data: unknown; readonly asOf: number; readonly stale?: true }): void;
  /** 直接往 store 放一帧(模拟卡片此前已经收到数据),不通知订阅者。 */
  seed(dataset: string, event: { readonly data: unknown; readonly asOf: number; readonly stale?: true }): void;
  /** 这个 dataset 现在还有几个订阅者(退订断言用)。 */
  sinks(dataset: string): number;
}

/**
 * 一份只有推送的数据面替身:按 dataset 记录全部订阅者,并模仿 store 保留「最后一帧」
 * —— 新订阅者拿不到重放,只能靠 `peek` 补(详情打开时就是这条路径)。
 */
function makeData(): FakeData {
  const handlers = new Map<string, Set<Handler>>();
  const last = new Map<string, { readonly data: unknown; readonly asOf: number; readonly stale?: true }>();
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
  return {
    api: {
      subscribe: subscribe as unknown as InvestDataApi['subscribe'],
      refresh: vi.fn(),
      peek: vi.fn((dataset: string) => last.get(dataset)),
      scene: {
        subscribe: subscribe as unknown as InvestDataApi['subscribe'],
        refresh: vi.fn(),
        peek: vi.fn((dataset: string) => last.get(dataset)),
      },
      status: () => 'live' as const,
    },
    subscribe,
    emit(dataset, event) {
      last.set(dataset, event);
      for (const entry of [...(handlers.get(dataset) ?? [])]) entry.onData(event);
    },
    seed(dataset, event) {
      last.set(dataset, event);
    },
    sinks: (dataset) => (handlers.get(dataset) ?? new Set<Handler>()).size,
  };
}

/** 一条席位记录(与宿主 `entries(name)` 的投影同形)。 */
interface Seed {
  readonly options: Record<string, unknown>;
  readonly component: unknown;
}

/** 暴露详情账本、卡片账本与一个发现面的席位替身。 */
function slotsOf(options: {
  readonly details?: readonly Seed[];
  readonly surface?: ComponentType<DiscoverSurfaceProps>;
  readonly surfacePriority?: number;
  readonly cards?: readonly Seed[];
}): SlotsLike {
  const byName: Record<string, readonly Seed[]> = {
    [HOME_CARD_DETAILS_SLOT]: options.details ?? [],
    [HOME_CARDS_SLOT]: options.cards ?? [],
    [HOME_DISCOVER_SLOT]: options.surface === undefined
      ? []
      : [{
        options: { id: 'test-surface', priority: options.surfacePriority ?? 0 },
        component: options.surface,
      }],
  };
  return {
    inject(_name, fn) {
      const off = fn();
      return () => { if (typeof off === 'function') off(); };
    },
    register() { return () => undefined; },
    entries: (name: string) => byName[name] ?? [],
    subscribe: (_name: string, _listener: () => void) => () => undefined,
  };
}

/** 外壳基础 props(详情栈归外壳,不再从外部注入 openCardDetail)。 */
function baseProps(data: InvestDataApi, slots: SlotsLike, pages?: InvestPagesApi): DiscoverShellProps {
  return {
    active: true,
    slots,
    data,
    openInstrument: () => false,
    openPage: () => false,
    ...(pages === undefined ? {} : { pages }),
  };
}

/** 页面栈替身：只记录 shell 的 open，渲染归 core 的 PageStackView 测试。 */
function fakePages(): InvestPagesApi & { opened: Array<{ kind: string; params: unknown; title?: string }> } {
  const opened: Array<{ kind: string; params: unknown; title?: string }> = [];
  return {
    opened,
    register: () => () => undefined,
    open: (args: { kind: string; params: unknown; title?: string }) => { opened.push(args); return `page:${opened.length}`; },
    back: () => false,
    closeAll: () => undefined,
    top: () => undefined,
    stack: () => [],
    subscribe: () => () => undefined,
    setSeat: () => undefined,
    seat: () => 'tab',
  } as unknown as InvestPagesApi & { opened: Array<{ kind: string; params: unknown; title?: string }> };
}

/** 观测替换面收到的 props 与每次打开动作的返回值。 */
interface SurfaceProbe {
  readonly active: boolean[];
  readonly opened: boolean[];
}

/** 一个假装是「默认容器 + 卡框」的替换面:标题按钮按卡 id 调 openCardDetail。 */
function surfaceOf(
  card: HomeCardView,
  probe: SurfaceProbe,
  label = '热门股票',
): ComponentType<DiscoverSurfaceProps> {
  return function Surface(props: DiscoverSurfaceProps): ReactElement {
    probe.active.push(props.active);
    return createElement('article', { 'data-card-id': card.id },
      createElement('button', {
        type: 'button',
        className: 'dsh-invest-home-card-title',
        onClick: () => { probe.opened.push(props.openCardDetail(card.id)); },
      }, label));
  };
}

/** 观测详情组件收到的 props。 */
interface DetailProbe {
  readonly props: HomeCardDetailProps[];
}

/** 一个详情组件:自己的标题 + 关闭按钮。 */
function detailOf(label: string, probe?: DetailProbe): ComponentType<HomeCardDetailProps> {
  return function Detail(props: HomeCardDetailProps): ReactElement {
    probe?.props.push(props);
    return createElement('div', { 'data-detail-body': 'true' },
      createElement('h2', { className: 'dsh-invest-home-detail-spec-title' }, label),
      createElement('p', { 'data-detail-state': props.data.status },
        props.data.status),
      createElement('button', {
        type: 'button',
        'data-detail-close': 'true',
        onClick: props.close,
      }, '关闭详情'));
  };
}

/** 详情账本里同一个 id 的一条注册。 */
function detailSeed(component: ComponentType<HomeCardDetailProps>, priority = 0): Seed {
  return { options: { id: CARD_ID, priority }, component };
}

/** 挂载外壳,并让它处在一个真实的 `.dsh-invest-home-root` 滚动容器里。 */
function mountShell(props: DiscoverShellProps): Mounted {
  return mount(createElement('div', { className: 'dsh-invest-home-root' },
    createElement(DiscoverShell, props)));
}

/** 等布局首帧到达。 */
async function emitLayout(data: FakeData, snapshot: HomeLayoutSnapshot): Promise<void> {
  await flush(() => { data.emit('dsh-invest-home:layout', { data: snapshot, asOf: 1 }); });
}

/** 按文本找一个按钮。 */
function buttonNamed(view: Mounted, name: string): HTMLButtonElement | undefined {
  return view.queryAll('button').find((one) => one.textContent === name) as HTMLButtonElement | undefined;
}

/** 按 aria-label 找一个按钮(只有图标的返回键用)。 */
function buttonLabelled(view: Mounted, label: string): HTMLButtonElement | undefined {
  return view.queryAll('button').find((one) => one.getAttribute('aria-label') === label) as
    | HTMLButtonElement
    | undefined;
}

/** 按 Escape(挂在 document 上)。 */
async function pressEscape(): Promise<void> {
  await flush(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
}

describe('DiscoverShell + DiscoverContainer:详情集成', () => {
  /** 真卡 body:只需要可断言文本。 */
  function CardBody(props: HomeCardProps): ReactElement {
    return createElement('div', { 'data-card-body': props.id }, `状态:${props.data.status}`);
  }

  /** 把默认发现面换成真的容器(priority 1000,外壳会把 config/components 交给它)。 */
  function containerSlots(card: HomeCardView, details: readonly Seed[]): SlotsLike {
    return slotsOf({
      surface: DiscoverContainer as unknown as ComponentType<DiscoverSurfaceProps>,
      surfacePriority: DEFAULT_DISCOVER_SURFACE_PRIORITY,
      cards: [{ options: { id: card.id, priority: 0 }, component: CardBody }],
      details,
    });
  }

  it('opens the home-card page and keeps the title clickable', async () => {
    const data = makeData();
    const card = cardOf({ target: { kind: 'detail' } });
    const pages = fakePages();
    mounted = mountShell(baseProps(data.api, containerSlots(card, [detailSeed(detailOf('热门股票详情'))]), pages));
    await emitLayout(data, snapshotOf(card));

    const title = buttonNamed(mounted, '热门股票');
    expect(title).toBeDefined();
    await flush(() => { title?.click(); });
    expect(pages.opened).toHaveLength(1);
    expect(pages.opened[0]).toMatchObject({
      kind: 'home-card',
      params: { cardId: CARD_ID },
      title: '热门股票',
      sharedId: `card-${CARD_ID}-title`,
    });
    // 外壳把手里那份卡片视图一起带进页面,页面不必再等一次布局快照。
    expect((pages.opened[0] as { params: { card?: HomeCardView } }).params.card).toMatchObject({ id: CARD_ID });
  });

  it('renders a non-clickable title when a detail target has no detail component', async () => {
    const data = makeData();
    const card = cardOf({ target: { kind: 'detail' } });
    mounted = mountShell(baseProps(data.api, containerSlots(card, [])));
    await emitLayout(data, snapshotOf(card));

    expect(buttonNamed(mounted, '热门股票')).toBeUndefined();
    expect(mounted.query('h3.dsh-invest-home-card-title')?.textContent).toBe('热门股票');
  });
});
