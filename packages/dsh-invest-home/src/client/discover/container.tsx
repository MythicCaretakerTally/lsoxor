// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 发现页的 masonry 卡片容器(默认发现面)。
 *
 * 它只做四件事,**不**写任何卡片特例:
 *
 *  1. **顺序**:按布局行(`config.cards`)的顺序取目录视图(`config.catalog`),
 *     只画启用行;目录里已经没有的 id(卸载的插件)跳过 —— 行仍留在库里。
 *  2. **合并**:宿主算好的可用性(`available` / `reason`)决定是占位、真卡还是
 *     「卡片组件未加载」;客户端组件账本按卡 id 对齐。
 *  3. **卡槽**:每张卡一个 8px 网格跨度的槽(`useMasonrySpan`),布局跨度来自行
 *     (`data-span` + CSS,窄容器由容器查询压成一列)。
 *  4. **尾巴**:末尾整行「自定义首页」(Task 16 接弹窗)与全禁用空态。
 *
 * 数据面归 `useCardData`:真卡拿到五态 `HomeCardData`,占位卡与组件缺失卡一次都
 * 不订阅。没有 `config` 时退到 seed 默认布局并全部画成占位 —— 这是「布局还没到」
 * 的诚实画面,不是伪造数据。
 *
 * @module dsh-invest-home/client/discover/container
 */

import type { HomeOpenTarget } from '../../shared/cards.ts';
import {
  createElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
} from 'react';
import type { InvestDataApi, RenderSlot } from 'dsh-invest/client/service';
import type {
  HomeCardProps,
  HomeCardView,
} from '../../shared/cards.ts';
import { HOME_CARD_SEED, seedOwnerOf } from '../../shared/catalog.ts';
import { fullCardId } from '../../shared/card-id.ts';
import { HOME_CARDS_SLOT } from '../constants.ts';
import type { HomeBoard } from '../../shared/boards.ts';
import type { HomeLayoutPatch, HomeLayoutSnapshot } from '../../host/registry.ts';
import { CardFrame } from './card-frame.tsx';
import { CustomizeDialog } from './customize-dialog.tsx';
import { useCardDrag } from './drag.ts';
import { DiscoverFeed } from './feed.tsx';
import { interpolate } from '../i18n.ts';
import { DICT_EN } from '../i18nEn.ts';
import { DICT_ZH, type DictKey } from '../i18nZh.ts';
import { useMasonrySpan } from './masonry.ts';
import { useCardData } from './use-card-data.ts';

/** 容器 props;与 {@link import('./shell.tsx').DiscoverSurfaceProps} 兼容并多一个自定义入口。 */
export interface DiscoverContainerProps {
  /** 发现 tab 是否活跃;为假时卡片停止 demand 数据。 */
  readonly active: boolean;
  /** 哪一个卡片面;只影响文案(默认发现页)。 */
  readonly board?: HomeBoard;
  /** 面级文案;缺省用本包字典里发现页那几句。 */
  readonly copy?: {
    readonly customize: string;
    readonly customizeTitle: string;
    readonly allHidden: string;
    readonly allHiddenHint: string;
  };
  /** 浏览器数据面(只有 WS 推送)。 */
  readonly data: InvestDataApi;
  /** 宿主 renderSlot。 */
  readonly renderSlot?: RenderSlot;
  /**
   * 卡片组件席位的名字。发现页与热榜各有一个(list);缺省发现页。
   *
   * 必须由外壳给:宿主按**这一席**的 children 声明校验 `renderSlot`,用错名字会
   * 抛 `slot ... is not declared by this entry's children`。
   */
  readonly cardsSlot?: string;
  /** 布局快照;缺席时用 seed 默认布局(全部占位)。 */
  readonly config?: HomeLayoutSnapshot;
  /** 单卡组件账本,按卡 id 取;缺席时全部按「组件未加载」画。 */
  readonly components?: ReadonlyMap<string, ComponentType<HomeCardProps>>;
  /**
   * 当前注册了详情组件的卡 id。
   *
   * `target.kind === 'detail'` 只声明「我想进详情」,不保证详情组件真的在;没有这条
   * 集合时无法把「声明了 target 但没人实现详情」的标题画成不可点,所以由外壳把
   * `HOME_CARD_DETAILS_SLOT` 的 id 传进来。缺席按空集(一律不可点)。
   */
  readonly detailIds?: ReadonlySet<string>;
  readonly locale?: string;
  readonly sessionId?: string;
  readonly workspace?: string;
  /** 打开卡片详情;没有详情/target 时返回 false,容器据此回退到 target。 */
  openCardDetail(cardId: string, view?: HomeCardView): boolean;
  /** 打开标的详情。`name` 是 header 的显示名(板块这类没有目录的标的靠它)。 */
  openInstrument(target: HomeOpenTarget, template?: string, name?: string): boolean;
  /** 切到一级导航页。 */
  openPage(pageId: string): boolean;
  /** 「自定义首页」;缺省只打开弹窗(旧的注入回调仍会被调用)。 */
  readonly onCustomize?: () => void;
  /** 布局写入口(来自外壳的 `useHomeLayout.save`);缺席时不能拖拽/保存。 */
  readonly onSaveLayout?: (patch: HomeLayoutPatch) => Promise<HomeLayoutSnapshot>;
  /** 恢复默认(来自外壳的 `useHomeLayout.reset`);缺席时弹窗不画这个按钮。 */
  readonly onResetLayout?: (baseRevision?: number) => Promise<HomeLayoutSnapshot>;
  /** 是否在卡片末尾画出 7×24 信息流;只有外壳开启(直接挂容器测试不受影响)。 */
  readonly showFeed?: boolean;
}

/** 一个卡槽的 props。 */
interface CardSlotProps {
  readonly view: HomeCardView;
  readonly active: boolean;
  readonly data: InvestDataApi;
  readonly renderSlot?: RenderSlot;
  readonly cardsSlot: string;
  readonly component: ComponentType<HomeCardProps> | undefined;
  readonly locale?: string;
  readonly sessionId?: string;
  readonly workspace?: string;
  /** 这张卡正在被拖动(样式与可断言状态用)。 */
  readonly dragging?: boolean;
  /** 当前注册了详情组件的卡 id(决定 `target.kind === 'detail'` 的标题是否可点)。 */
  readonly detailIds?: ReadonlySet<string>;
  readonly t: (key: DictKey) => string;
  onDragStart?(event: ReactPointerEvent<HTMLElement>): void;
  onHandleActivate?(): void;
  /** 同 local 多 variant 时切换；缺席不画按钮。 */
  onSelectVariant?(id: string): void;
  openCardDetail(cardId: string, view?: HomeCardView): boolean;
  openInstrument(target: HomeOpenTarget, template?: string, name?: string): boolean;
  openPage(pageId: string): boolean;
}

/** 没有组件账本时的空表(同一引用,避免无意义的重渲染)。 */
const NO_COMPONENTS: ReadonlyMap<string, ComponentType<HomeCardProps>> = new Map();

/**
 * 没有布局快照时的默认视图:10 个位置全部占位。
 *
 * 不向宿主现取目录(容器是浏览器半,没有目录读取面)也不假装插件已装 ——
 * `available: false` 会让每个槽画「待安装数据源」。
 * @returns 一份可渲染的默认快照。
 */
function buildDefaultConfig(): HomeLayoutSnapshot {
  const cards = HOME_CARD_SEED.map((seed) => ({
    local: seed.local,
    selected: fullCardId(seedOwnerOf(seed), seed.local),
    enabled: true,
    span: seed.defaultSpan,
  }));
  const catalog: HomeCardView[] = HOME_CARD_SEED.map((seed, position) => ({
    ...seed,
    id: fullCardId(seedOwnerOf(seed), seed.local),
    variants: [],
    available: false,
    reason: 'no-provider',
    provider: seed.provider,
    enabled: true,
    position,
    span: seed.defaultSpan,
  }));
  return {
    board: 'discover',
    revision: 0,
    persisted: false,
    status: 'ready',
    cards,
    catalog,
  };
}

/** 默认布局只造一次(纯数据)。 */
const DEFAULT_CONFIG: HomeLayoutSnapshot = buildDefaultConfig();

/**
 * 把布局行 × 目录拼成按显示顺序排列的视图。
 * @param config - 布局快照;缺省用 seed 默认布局。
 * @returns 只含启用且有目录元数据的行。
 */
function joinedViews(config: HomeLayoutSnapshot | undefined): HomeCardView[] {
  const snapshot = config ?? DEFAULT_CONFIG;
  const byLocal = new Map(snapshot.catalog.map((view) => [view.local, view]));
  const views: HomeCardView[] = [];
  snapshot.cards.forEach((row, position) => {
    if (!row.enabled) return;
    const view = byLocal.get(row.local);
    // 已卸载插件的残留行:行留着(顺序/启停还在),渲染时跳过。
    if (view === undefined) return;
    views.push({ ...view, enabled: row.enabled, position, span: row.span });
  });
  return views;
}

/** 按语言取字典;缺语言时按中文(与 CardFrame 的缺省一致)。 */
function dictionaryFor(locale: string | undefined): Readonly<Record<DictKey, string>> {
  return locale !== undefined && locale.toLowerCase().startsWith('en') ? DICT_EN : DICT_ZH;
}

/**
 * 一个卡槽:外框 + 真卡/占位/组件缺失 + 数据订阅。
 * @param props - 视图、数据面、组件与打开动作。
 * @returns 网格里的一个卡槽。
 */
function CardSlot(props: CardSlotProps): ReactElement {
  const {
    view, active, data, renderSlot, cardsSlot, component, locale, sessionId, workspace, t, dragging, detailIds,
    onDragStart, onHandleActivate, onSelectVariant,
    openCardDetail, openInstrument, openPage,
  } = props;
  const slotRef = useRef<HTMLDivElement | null>(null);

  // 占位卡与组件缺失卡不订阅:没有消费者时占一条 WS 订阅是纯浪费。只给真的要
  // 取数的卡挂观察目标,占位卡连一个 IntersectionObserver 都不建。
  // 旧宿主没有 `resolved` 时按声明的 dataset 兜底，行为与改造前一致。
  const resolved = view.resolved ?? (view.dataset === undefined
    ? undefined
    : {
      id: view.dataset.id,
      ...(view.dataset.params === undefined ? {} : { params: view.dataset.params }),
      via: 'dataset' as const,
    });
  const wantsData = view.available && component !== undefined && resolved !== undefined;
  const cardData = useCardData({
    data,
    ...(wantsData ? { dataset: view.dataset, resolved, targetRef: slotRef } : {}),
    // 旧值阈值按 dataset 的有效间隔算(60s 轮询的卡不该 15s 就标旧)。
    ...(view.minIntervalMs === undefined ? {} : { minIntervalMs: view.minIntervalMs }),
    active: active && wantsData,
    ...(locale === undefined ? {} : { locale }),
  });
  const rowSpan = useMasonrySpan(slotRef, true);

  const target = view.target;
  const hasDetail = detailIds?.has(view.id) === true;
  /*
   * 可点 = 标题有人接。详情组件优先;instrument/page 的 target 自己就能打开;
   * `kind === 'detail'` 只是声明,详情组件没注册时标题退回 `<h3>`(点击不装死)。
   */
  const openable = view.available && component !== undefined
    && (hasDetail || (target !== undefined && target.kind !== 'detail'));

  const open = (): void => {
    // 先问详情栈:详情组件优先于 target(设计 §10.1 的打开顺序)。返回 false 才回退。
    if (openCardDetail(view.id, view)) return;
    if (target === undefined) return;
    if (target.kind === 'instrument') {
      openInstrument(target, target.template, target.name);
      return;
    }
    if (target.kind === 'page') openPage(target.pageId);
  };

  let body: ReactElement;
  if (!view.available) {
    body = createElement('div', { className: 'dsh-invest-home-card-placeholder' },
      createElement('div', { className: 'dsh-invest-home-card-placeholder-title' },
        t('card.placeholder.title')),
      createElement('div', { className: 'dsh-invest-home-card-placeholder-hint' },
        interpolate(t('card.placeholder.hint'), { provider: view.provider ?? view.id })));
  } else if (component === undefined) {
    body = createElement('div', { className: 'dsh-invest-home-card-missing' },
      createElement('div', { className: 'dsh-invest-home-card-missing-title' },
        t('card.componentMissing')),
      createElement('div', { className: 'dsh-invest-home-card-missing-hint' },
        t('card.componentMissingHint')));
  } else {
    const owner = {
      id: view.id,
      local: view.local,
      card: view,
      data: cardData,
      active,
      open,
      openInstrument: (target: HomeOpenTarget, template?: string, name?: string): void => {
        openInstrument(target, template, name);
      },
      openPage: (pageId: string): void => { openPage(pageId); },
      ...(locale === undefined ? {} : { locale }),
      ...(sessionId === undefined ? {} : { sessionId }),
      ...(workspace === undefined ? {} : { workspace }),
    };
    body = renderSlot === undefined
      ? createElement(component, owner as HomeCardProps)
      : renderSlot(cardsSlot, owner, { only: view.id }) as ReactElement;
  }

  return createElement('div', {
    ref: slotRef,
    className: 'dsh-invest-home-masonry-item',
    'data-card-id': view.id,
    'data-card-local': view.local,
    'data-span': view.span,
    'data-card-state': cardData.status,
    'data-dragging': dragging === true ? 'true' : 'false',
    style: { gridRowEnd: `span ${rowSpan}` },
  }, createElement(CardFrame, {
    card: view,
    openable,
    data: cardData,
    onOpen: open,
    ...(onDragStart === undefined ? {} : { onDragStart }),
    ...(onHandleActivate === undefined ? {} : { onHandleActivate }),
    ...(onSelectVariant === undefined ? {} : { onSelectVariant }),
    ...(locale === undefined ? {} : { locale }),
  }, body));
}

/**
 * 把可见卡的新顺序摊回**完整目录顺序**。
 *
 * 保存的 order 必须是目录 id 的完整排列(宿主判据);禁用卡没参与拖拽,所以占住
 * 它们原来的位置,只把被拖的那几格按新顺序填回去。
 * @param catalogIds - 目录顺序(宿主 join 出来的顺序)。
 * @param visibleIds - 可见卡拖拽后的 id 顺序。
 * @returns 完整 order。
 */
function mergeVisibleOrder(catalogIds: readonly string[], visibleIds: readonly string[]): string[] {
  const visible = new Set(visibleIds);
  const queue = [...visibleIds];
  return catalogIds.map((id) => (visible.has(id) ? queue.shift() ?? id : id));
}

/**
 * 把乐观顺序盖在视图数组上;不在 pending 里的 id 按原顺序补在后面。
 * @param views - 按快照顺序的可见卡。
 * @param pending - 乐观的 id 顺序;undefined 表示以快照为准。
 * @returns 渲染顺序。
 */
function withPendingOrder(
  views: readonly HomeCardView[],
  pending: readonly string[] | undefined,
): HomeCardView[] {
  if (pending === undefined) return [...views];
  const byLocal = new Map(views.map((view) => [view.local, view]));
  const ordered: HomeCardView[] = [];
  for (const local of pending) {
    const view = byLocal.get(local);
    if (view !== undefined) ordered.push(view);
  }
  const known = new Set(ordered.map((view) => view.local));
  for (const view of views) {
    if (!known.has(view.local)) ordered.push(view);
  }
  return ordered;
}

/** 没有外壳保存回调时的兜底:弹窗会把它显示成一次失败说明,而不是假保存。 */
function saveUnavailable(): Promise<HomeLayoutSnapshot> {
  return Promise.reject(new Error('布局保存不可用'));
}

/** 拖拽插入位置线。 */
function dragLine(key: string): ReactElement {
  return createElement('div', {
    key,
    className: 'dsh-invest-home-drag-line',
    'aria-hidden': 'true',
  });
}

/**
 * 发现页卡片容器。
 * @param props - 数据面、布局、组件账本与打开动作。
 * @returns masonry 卡片网格 + 末尾自定义入口(或全禁用空态)。
 */
export function DiscoverContainer(props: DiscoverContainerProps): ReactElement {
  const { config, components, locale } = props;
  const t = (key: DictKey): string => dictionaryFor(locale)[key];
  const cardsSlot = props.cardsSlot
    ?? HOME_CARDS_SLOT;
  const copy = props.copy ?? {
    customize: t('cards.customize'),
    customizeTitle: t('cards.customize.title'),
    allHidden: t('cards.allHidden'),
    allHiddenHint: t('cards.allHiddenHint'),
  };
  const ledger = components ?? NO_COMPONENTS;
  const [pendingVisible, setPendingVisible] = useState<readonly string[] | undefined>(undefined);
  const [reorderFailed, setReorderFailed] = useState(false);
  const [customizeOpen, setCustomizeOpen] = useState(false);

  // 新快照一到就以快照为准;乐观顺序只活在一次保存的窗口里。
  useEffect(() => { setPendingVisible(undefined); }, [config]);

  const joined = useMemo(() => joinedViews(config), [config]);
  const views = useMemo(() => withPendingOrder(joined, pendingVisible), [joined, pendingVisible]);

  const saveLayout = props.onSaveLayout;
  const commitOrder = useCallback((next: readonly HomeCardView[]): void => {
    if (config === undefined || saveLayout === undefined) return;
    const visibleLocals = next.map((view) => view.local);
    const order = mergeVisibleOrder(config.catalog.map((view) => view.local), visibleLocals);
    setPendingVisible(visibleLocals);
    setReorderFailed(false);
    void saveLayout({ baseRevision: config.revision, order }).catch(() => {
      // 失败(含 409):撤掉乐观顺序,等下一帧或用户重试。
      setPendingVisible(undefined);
      setReorderFailed(true);
    });
  }, [config, saveLayout]);

  const drag = useCardDrag({ rows: views, onCommit: commitOrder });
  const dragging = drag.draggingId !== undefined && drag.targetIndex !== undefined;

  const slots: ReactElement[] = [];
  views.forEach((view, index) => {
    if (dragging && drag.targetIndex === index) slots.push(dragLine(`line-${index}`));
    slots.push(createElement(CardSlot, {
      key: view.id,
      view,
      active: props.active,
      data: props.data,
      ...(props.renderSlot === undefined ? {} : { renderSlot: props.renderSlot }),
      cardsSlot,
      component: ledger.get(view.id),
      ...(locale === undefined ? {} : { locale }),
      ...(props.sessionId === undefined ? {} : { sessionId: props.sessionId }),
      ...(props.workspace === undefined ? {} : { workspace: props.workspace }),
      ...(props.detailIds === undefined ? {} : { detailIds: props.detailIds }),
      dragging: drag.draggingId === view.id,
      ...(saveLayout === undefined
        ? {}
        : { onDragStart: (event: ReactPointerEvent<HTMLElement>) => { drag.onPointerDown(view.id, event); } }),
      onHandleActivate: () => { setCustomizeOpen(true); },
      ...(saveLayout === undefined ? {} : {
        onSelectVariant: (id: string) => {
          void saveLayout({
            ...(config === undefined ? {} : { baseRevision: config.revision }),
            cards: { [view.local]: { selected: id } },
          }).catch(() => { setReorderFailed(true); });
        },
      }),
      t,
      openCardDetail: props.openCardDetail,
      openInstrument: props.openInstrument,
      openPage: props.openPage,
    }));
  });
  if (dragging && drag.targetIndex === views.length) slots.push(dragLine('line-end'));

  return createElement('section', {
    className: 'dsh-invest-home-discover-cards',
    'data-board': props.board ?? 'discover',
    'data-active': props.active ? 'true' : 'false',
    'data-dragging': drag.draggingId === undefined ? 'false' : 'true',
    'data-drag-target': drag.targetIndex === undefined ? '' : String(drag.targetIndex),
    'aria-label': t('cards.label'),
  },
  views.length === 0
    ? createElement('div', { className: 'dsh-invest-home-discover-empty', role: 'status' },
      createElement('div', { className: 'dsh-invest-home-discover-empty-title' }, copy.allHidden),
      createElement('div', { className: 'dsh-invest-home-discover-empty-hint' }, copy.allHiddenHint))
    : createElement('div', { className: 'dsh-invest-home-masonry' }, slots),
  reorderFailed
    ? createElement('p', {
      className: 'dsh-invest-home-discover-reorder-error',
      role: 'status',
    }, t('cards.reorderFailed'))
    : null,
  props.showFeed === true
    ? createElement(DiscoverFeed, {
      data: props.data,
      active: props.active,
      ...(locale === undefined ? {} : { locale }),
    })
    : null,
  createElement('button', {
    type: 'button',
    className: 'dsh-invest-home-discover-customize',
    onClick: () => {
      props.onCustomize?.();
      setCustomizeOpen(true);
    },
  }, copy.customize),
  createElement(CustomizeDialog, {
    open: customizeOpen,
    snapshot: config,
    title: copy.customizeTitle,
    ...(locale === undefined ? {} : { locale }),
    onClose: () => { setCustomizeOpen(false); },
    onSave: saveLayout ?? saveUnavailable,
    ...(props.onResetLayout === undefined ? {} : { onReset: props.onResetLayout }),
  }));
}
