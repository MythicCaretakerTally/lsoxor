// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 发现面外壳:选出一个发现面、兜住它、把布局与打开动作交给它,并管着详情栈。
 *
 * 四层责任,刻意不混:
 *
 *  1. **席位选择** —— 读 `dsh-invest-home.discover` 账本,priority 最低的一条生效。
 *  2. **布局控制面** —— 快照由 {@link useHomeLayout} 内部订阅,不经过 prop;默认面
 *     拿到 `config`,替换面也可以自己用 `data` 订阅自己要的数据。
 *  3. **详情栈** —— 卡片 id 的 push/pop;详情组件按 id 从
 *     `dsh-invest-home.card-details` 取(priority 最低),没有组件时按卡片的
 *     `target` 回退到标的详情/一级页。栈归外壳而不是发现面:替换面也调同一个
 *     `openCardDetail`,行为不该随版式换。
 *  4. **逃生口** —— `?dsh-invest-home=default` 与本地 `SurfaceBoundary` 都只改本地
 *     选择,不写盘。
 *
 * ## 默认面怎么认
 *
 * **按 priority 认,不按 id 认**:single 席位本来就可以没有 id,拿「无 id」当默认面
 * 会把一个无 id 的下游替换面误认成默认面。默认面是 priority 1000 的条目
 * ({@link DEFAULT_DISCOVER_SURFACE_PRIORITY}),priority 更低的条目一律是替换面
 * (可以带 id 也可以不带)。`?default` 与错误回退都按这个优先级找回默认面。
 *
 * ## 详情打开时发现面仍在,但 `active: false`
 *
 * 发现面不卸载(标题按钮、拖拽状态都留着,pop 后焦点才能回到原处),但会收到
 * `active: false` —— 卡片据此释放自己的 dataset 订阅。滚动位置在 push 前记录、
 * pop 后在 `useLayoutEffect` 里写回;焦点回到打开它的卡片标题。同一时间外壳为
 * 栈顶详情保持一份 `useCardData` demand,所以详情拿到的是同一份数据视图。
 *
 * @module dsh-invest-home/client/discover/shell
 */

import type { HomeOpenTarget } from '../../shared/cards.ts';
import {
  createElement,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ComponentType,
  type ReactElement,
} from 'react';
import type { InvestDataApi, RenderSlot } from 'dsh-invest/client/service';
import type { HomeCardProps, HomeCardView } from '../../shared/cards.ts';
import type { InvestPagesApi } from 'dsh-invest/client/service';
import type { HomeLayoutPatch, HomeLayoutSnapshot } from '../../host/registry.ts';
import type { HomeBoard } from '../../shared/boards.ts';
import { DEFAULT_HOME_BOARD } from '../../shared/boards.ts';
import {
  HOME_CARDS_SLOT,
  HOME_CARD_DETAILS_SLOT,
  HOME_DISCOVER_SLOT,
} from '../constants.ts';
import { DICT_EN } from '../i18nEn.ts';
import { DICT_ZH, type DictKey } from '../i18nZh.ts';
import { asRecord } from '../services.ts';
import { SurfaceBoundary } from '../surface-boundary.tsx';
import { readComponents, readSurface, useSlotEntries, type HomeSurface } from '../slots.ts';
import type { SlotsLike } from '../types.ts';
import type { HomeCardDetailProps } from './detail-props.ts';
import { useHomeLayout, type HomeLayoutState } from './use-layout.ts';

/**
 * 默认发现面的兜底优先级,同时是**默认面的身份标记**。
 *
 * 比下游的 `0` 高:任何人都能用更低的 priority 整页替换;卸载后自动回到这里。
 * 默认面带不带 id 都不影响识别 —— 识别只看这个数。
 */
export const DEFAULT_DISCOVER_SURFACE_PRIORITY = 1000;

/**
 * 一个发现面收到的环境。
 *
 * **默认面**(priority 1000)额外收 `config` / `components`:它是卡片容器,需要布局
 * 行与单卡组件账本。**替换面**(priority 更低)是整页实现,自己决定版式与要订阅
 * 什么,不收这两项 —— 即使它没有 id 也一样。
 */
export interface DiscoverSurfaceProps {
  /** 哪一个卡片面(发现页 / 热榜);替换面可以据此换版式。 */
  readonly board?: HomeBoard;
  /** 卡片组件席位的名字(发现页 / 热榜各一个 list)。 */
  readonly cardsSlot?: string;
  /** 面级文案(自定义入口 / 全禁用空态);默认面用,替换面可以忽略。 */
  readonly copy?: {
    readonly customize: string;
    readonly customizeTitle: string;
    readonly allHidden: string;
    readonly allHiddenHint: string;
  };
  /**
   * 内容区是否活跃:发现 tab 不是当前 tab、或详情栈开着时为 false。为假时发现面
   * 必须停掉自己的订阅/动画(详情的数据 demand 由外壳自己保持)。
   */
  readonly active: boolean;
  /** 宿主语言;本地化日期/数字时用,不要读 `navigator`。 */
  readonly locale?: string;
  readonly sessionId?: string;
  readonly workspace?: string;
  /** 浏览器数据面(只有 WS 推送,没有一次性读取)。 */
  readonly data: InvestDataApi;
  /** 宿主 renderSlot。 */
  readonly renderSlot?: RenderSlot;
  /**
   * push 卡片详情。有详情组件时进栈;没有时按 `target` 回退到标的详情/一级页;
   * 两者都没有时返回 false(调用方据此不把标题画成按钮)。
   */
  openCardDetail(cardId: string, view?: HomeCardView): boolean;
  /** 打开标的详情;没有标的详情服务时返回 false。`name` 是 header 的显示名。 */
  openInstrument(target: HomeOpenTarget, template?: string, name?: string): boolean;
  /** 切到一级导航页;没有导航壳时返回 false。 */
  openPage(pageId: string): boolean;
  /** 当前布局(只有默认面收)。 */
  readonly config?: HomeLayoutSnapshot;
  /** 单卡组件账本,按卡 id 取(只有默认面收)。 */
  readonly components?: ReadonlyMap<string, ComponentType<HomeCardProps>>;
  /**
   * 当前注册了详情组件的卡 id。
   *
   * `target.kind === 'detail'` 只是声明;默认容器据此决定标题是按钮还是 `<h3>`,
   * 避免「标题可点但 openCardDetail 返回 false」。替换面可以忽略。
   */
  readonly detailIds?: ReadonlySet<string>;
  /** 布局写入口(只有默认面收):弹窗保存与拖拽排序共用同一条 PUT。 */
  readonly onSaveLayout?: (patch: HomeLayoutPatch) => Promise<HomeLayoutSnapshot>;
  /** 恢复默认(只有默认面收):`POST /reset`。 */
  readonly onResetLayout?: (baseRevision?: number) => Promise<HomeLayoutSnapshot>;
  /** 默认卡片容器是否在末尾画 7×24 信息流。 */
  readonly showFeed?: boolean;
}

/** 一个卡片面(发现页 / 热榜)外壳的 props。 */
export interface DiscoverShellProps extends Omit<DiscoverSurfaceProps, 'config' | 'components' | 'openCardDetail'> {
  /** 哪一个面;缺省发现页。 */
  readonly board?: HomeBoard;
  /** 席位面;缺席时只剩默认占位。 */
  readonly slots?: SlotsLike;
  /** 宿主页面栈；缺席时详情按 target 回退（老核心）。 */
  readonly pages?: InvestPagesApi;
}

/** 一个面的席位名与文案 key(发现页与热榜共用同一套实现,只换这些)。 */
export interface BoardNames {
  readonly surface: string;
  readonly cards: string;
  readonly customizeKey: DictKey;
  readonly allHiddenKey: DictKey;
  readonly allHiddenHintKey: DictKey;
}

/** 发现面的席位与文案 key；旧 hotboard 行也按发现面读取。 */
const BOARD_NAMES = {
  discover: {
    surface: HOME_DISCOVER_SLOT,
    cards: HOME_CARDS_SLOT,
    customizeKey: 'cards.customize',
    allHiddenKey: 'cards.allHidden',
    allHiddenHintKey: 'cards.allHiddenHint',
  },
} as const;

/**
 * 一个面的席位与文案 key。
 * @param board - 面。
 * @returns 名字与 key。
 */
export function boardNamesOf(_board: HomeBoard): BoardNames {
  return BOARD_NAMES.discover;
}

/** 一个席位条目的 priority(缺失 / 非数字按 0,与席位读取面同一套规则)。 */
function priorityOf(entry: unknown): number {
  const options = asRecord(asRecord(entry)?.['options']);
  const value = options?.['priority'];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/**
 * 在账本里找默认面:priority 恰好是 1000 的那些条目里 priority 最低的(就是它们
 * 自己),与 id 无关。
 *
 * 不能直接取 `readSurface` 的赢家:逃生口要在替换面赢着的时候仍然找到默认面。
 * @param entries - 发现面席位账本。
 * @returns 默认面;没有注册时 undefined。
 */
function readDefaultSurface<P>(entries: readonly unknown[]): HomeSurface<P> | undefined {
  return readSurface<P>(entries.filter((entry) => priorityOf(entry) === DEFAULT_DISCOVER_SURFACE_PRIORITY));
}

/** 从 URL 读逃生口参数(只在本次页面生命周期内有效)。 */
function forceDefaultFromUrl(): boolean {
  try {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('dsh-invest-home') === 'default';
  } catch {
    return false;
  }
}

/** 占位里那句可断言的状态说明(每种状态都有字,不存在转圈到底)。 */
function layoutStatusText(layout: HomeLayoutState): string {
  if (layout.snapshot !== undefined) {
    return layout.status === 'unavailable'
      ? `布局同步不可用(revision ${layout.snapshot.revision})`
      : `布局已同步(revision ${layout.snapshot.revision})`;
  }
  return layout.status === 'unavailable' ? '布局同步不可用,显示占位' : '正在同步布局…';
}

/**
 * 布局没有快照、但仍然 fail open 到 seed 默认布局时,画在卡片网格上方的状态条。
 *
 * 与占位那句不同:这里卡片是真的画出来了,说的是「这十张是默认布局」而不是
 * 「只剩占位」。
 */
function layoutBannerText(layout: HomeLayoutState): string {
  return layout.status === 'unavailable'
    ? '布局同步不可用,显示默认布局'
    : '正在同步布局,先显示默认布局';
}

/** 默认面的占位内容:首帧之前、布局失败、默认面自己抛错时都用它。 */
function placeholderOf(layout: HomeLayoutState): ReactElement {
  return createElement('div', { className: 'dsh-invest-home-discover-placeholder' },
    createElement('div', { className: 'dsh-invest-home-discover-placeholder-title' }, '默认卡片容器'),
    createElement('div', {
      className: 'dsh-invest-home-discover-placeholder-status',
      role: 'status',
    }, layoutStatusText(layout)));
}

/** 首页的滚动容器(HomePage 的根节点);详情栈只记录/恢复它的位置。 */
const HOME_ROOT_SELECTOR = '.dsh-invest-home-root';

/**
 * 找滚动容器。
 *
 * 优先取外壳自己的祖先:同一套工作台可能同时挂在两个席位(右栏 tab 与左栏面板),
 * 全局查第一个会把滚动写到另一个席位的根上。没有祖先时(测试/精简宿主)退回文档里
 * 的那个,失败开放。
 * @param node - 外壳的 DOM 节点。
 * @returns 滚动容器;找不到时 null(调用方据此跳过)。
 */
function scrollRootOf(node: HTMLElement | null): HTMLElement | null {
  const ancestor = node?.closest(HOME_ROOT_SELECTOR);
  if (ancestor instanceof HTMLElement) return ancestor;
  if (typeof document === 'undefined') return null;
  const found = document.querySelector(HOME_ROOT_SELECTOR);
  return found instanceof HTMLElement ? found : null;
}

/**
 * 打开详情的那个控件:卡片标题(没有标题时退回卡片本身)。
 *
 * 不按 `options.id` 查账本 —— 账本里没有 DOM;按容器给卡槽写的 `data-card-id`
 * 找,与卡片外框的结构约定一致。焦点只可能还给还挂在页面上的元素。
 * @param root - 发现面的 DOM 根。
 * @param cardId - 卡 id。
 * @returns 可聚焦元素;找不到时 null。
 */
function openerOf(root: ParentNode | null, cardId: string): HTMLElement | null {
  if (root === null) return null;
  for (const node of root.querySelectorAll('[data-card-id]')) {
    if (node.getAttribute('data-card-id') !== cardId) continue;
    const title = node.querySelector('.dsh-invest-home-card-title');
    if (title instanceof HTMLElement) return title;
    if (node instanceof HTMLElement) return node;
  }
  return null;
}

/**
 * 一个卡片面的外壳。
 * @param props - 席位面、环境与打开动作。
 * @returns 选中的发现面(详情打开时换成栈顶),或可回退的默认占位。
 */
export function DiscoverShell(props: DiscoverShellProps): ReactElement {
  const { data, slots } = props;
  const board = props.board ?? DEFAULT_HOME_BOARD;
  const names = boardNamesOf(board);
  // 逃生口只属于发现页(URL 参数是发现面专用的);面内回退两个面都有。
  const [urlDefault] = useState(() => board === DEFAULT_HOME_BOARD && forceDefaultFromUrl());
  const [overrideDefault, setOverrideDefault] = useState(false);

  const discoverEntries = useSlotEntries(slots, names.surface);
  const cardEntries = useSlotEntries(slots, names.cards);
  const detailEntries = useSlotEntries(slots, HOME_CARD_DETAILS_SLOT);
  /*
   * `readComponents` 的投影不知道单卡 props(它服务于任意 list 席位);这里按
   * `HOME_CARDS_SLOT` 的注册契约收窄一次 —— 卡片组件都吃 `HomeCardProps`。
   */
  const components = useMemo(
    () => readComponents(cardEntries) as unknown as ReadonlyMap<string, ComponentType<HomeCardProps>>,
    [cardEntries],
  );
  /** 详情账本:同一个卡 id 取 priority 最低的组件(`readComponents` 已含这条规则)。 */
  const details = useMemo(
    () => readComponents(detailEntries) as unknown as ReadonlyMap<string, ComponentType<HomeCardDetailProps>>,
    [detailEntries],
  );
  const layout = useHomeLayout({ data, board, active: props.active });

  /** 给默认面判断「`target.kind === 'detail'` 的标题能不能点」。 */
  const detailIds = useMemo(() => new Set(details.keys()), [details]);

  /**
   * 打开一张卡的详情。
   *
   * 解析顺序是设计里定死的:① 有详情组件 → push;② 卡的 target 是 instrument →
   * 核心的标的详情;③ 是 page → 一级导航页;④ 都没有 → 返回 false。标题能不能点
   * 由调用方按 `detailIds` / target 判断,不靠「先点一下看看返回值」。详情组件
   * 第一优先,所以同一张卡注册了详情组件时不会再走 target。
   */
  const openCardDetail = useCallback((cardId: string, known?: HomeCardView): boolean => {
    /*
     * 容器把自己正在画的那一份视图递进来:布局推送可能正在重连(例如连续进出
     * 详情页),那一刻 `snapshot` 会回到 undefined —— 用快照查表会让一次正常的
     * 点击无声无息地什么都不做。快照只作为替换面调用时的退路。
     */
    const card = known ?? layout.snapshot?.catalog.find((view) => view.id === cardId);
    const component = details.get(cardId);
    if (card !== undefined && component !== undefined) {
      if (props.pages === undefined) return false;
      props.pages.open({
        kind: 'home-card',
        // 把外壳手里这一份视图带过去:页面不用再等一次布局快照,也不会在
        // 「快照还没到」的那一帧里把已有详情画成「暂无详情」。
        params: { cardId, card },
        title: card.name[props.locale === 'en' ? 'en' : 'zh'],
        sharedId: `card-${cardId}-title`,
      });
      return true;
    }
    const target = card?.target;
    if (target?.kind === 'instrument') return props.openInstrument(target, target.template, target.name);
    if (target?.kind === 'page') return props.openPage(target.pageId);
    if (target?.kind === 'stack') {
      if (props.pages === undefined) return false;
      const title = typeof target.title === 'function' ? target.title() : target.title;
      props.pages.open({
        kind: target.pageKind,
        params: target.params ?? {},
        ...(title === undefined ? {} : { title }),
      });
      return true;
    }
    return false;
  }, [details, layout.snapshot, props.pages, props.openInstrument, props.openPage]);

  const winner = useMemo(() => readSurface<DiscoverSurfaceProps>(discoverEntries), [discoverEntries]);
  const defaultSurface = useMemo(
    () => readDefaultSurface<DiscoverSurfaceProps>(discoverEntries),
    [discoverEntries],
  );
  // 默认面按组件身份比对:readSurface 只给 { id, component },而默认面的身份是
  // priority 1000 的那一次注册;同一个组件不会在两个 priority 上各注册一次。
  const winnerIsDefault = winner !== undefined && defaultSurface !== undefined
    && winner.component === defaultSurface.component;

  const forced = urlDefault || overrideDefault;
  const showDefault = forced || winnerIsDefault;
  const surface = forced ? defaultSurface : winner;

  const surfaceProps: DiscoverSurfaceProps = {
    active: props.active,
    ...(props.locale === undefined ? {} : { locale: props.locale }),
    ...(props.sessionId === undefined ? {} : { sessionId: props.sessionId }),
    ...(props.workspace === undefined ? {} : { workspace: props.workspace }),
    data,
    /*
     * 刻意不透传 `props.renderSlot`:它是**发现 tab** 那一席的绑定,而宿主把 owner
     * props 排在 entry kit 之后 —— 透传会顶掉发现面自己那一席的绑定(那里才声明了
     * `dsh-invest-home.cards`)。走宿主 renderSlot 时由宿主注入正确的那份;不走宿主
     * 时发现面本来就拿不到,容器按组件账本直接画卡。
     */
    detailIds,
    cardsSlot: names.cards,
    // 信息流只属于发现页:它是内容流,不是卡片面的一部分。
    showFeed: board === DEFAULT_HOME_BOARD,
    openCardDetail,
    openInstrument: props.openInstrument,
    openPage: props.openPage,
  };

  const dict = props.locale !== undefined && props.locale.toLowerCase().startsWith('en') ? DICT_EN : DICT_ZH;
  const copy = {
    customize: dict[names.customizeKey],
    customizeTitle: dict[names.customizeKey],
    allHidden: dict[names.allHiddenKey],
    allHiddenHint: dict[names.allHiddenHintKey],
  };
  const surfaceLabel = board === DEFAULT_HOME_BOARD ? '发现面出错,已回退默认' : '热榜出错,已回退默认';
  const actionText = board === DEFAULT_HOME_BOARD ? '使用默认发现面' : '使用默认热榜';

  let surfaceNode: ReactElement;
  let surfaceName: string;
  if (!showDefault && surface !== undefined) {
    surfaceName = surface.id === '' ? 'replacement' : surface.id;
    surfaceNode = createElement(SurfaceBoundary, {
      // 换了一个替换面就重开边界:旧面的异常状态不该困住新面。
      key: surface.id,
      label: surfaceLabel,
      actionText,
      onFallback: () => { setOverrideDefault(true); },
    }, props.renderSlot === undefined
      ? createElement(surface.component, surfaceProps)
      : props.renderSlot(names.surface, surfaceProps) as ReactElement);
  } else if (surface !== undefined && layout.snapshot !== undefined) {
    surfaceName = 'default';
    surfaceNode = createElement(SurfaceBoundary, {
      // 默认面(Task 15 的容器)抛错时回退到占位,而不是把整页带走。
      key: 'default',
      label: surfaceLabel,
      fallback: placeholderOf(layout),
    }, props.renderSlot === undefined
      ? createElement(surface.component, {
        ...surfaceProps,
        board,
        copy,
        config: layout.snapshot,
        components,
        onSaveLayout: layout.save,
        onResetLayout: layout.reset,
      })
      : props.renderSlot(names.surface, {
        ...surfaceProps,
        board,
        copy,
        config: layout.snapshot,
        components,
        onSaveLayout: layout.save,
        onResetLayout: layout.reset,
      }) as ReactElement);
  } else if (surface !== undefined) {
    /*
     * 布局控制数据集还没有快照(首帧之前,或 WS 被代理拦掉/宿主的 control
     * provider 不可用):fail open 到 seed 默认布局。容器自己会用 `HOME_CARD_SEED`
     * 画出十个位置与末尾「自定义首页」,弹窗因为没有写入口而只读。
     *
     * 不给 `config` 是有意的:十张卡全部按「待安装数据源」画,这不是假数据 ——
     * 它说的是「布局还没到」,而不是「你的布局长这样」。占位只留给「连默认面都
     * 没有注册」这一种情况。
     */
    surfaceName = 'default';
    surfaceNode = createElement('div', { className: 'dsh-invest-home-discover-fallback' },
      createElement('div', {
        className: 'dsh-invest-home-discover-notice',
        role: 'status',
      }, layoutBannerText(layout)),
      createElement(SurfaceBoundary, {
        key: 'default',
        label: surfaceLabel,
        fallback: placeholderOf(layout),
      }, createElement(surface.component, {
        ...surfaceProps,
        board,
        copy,
        components,
      })));
  } else {
    /*
     * 默认面要等首帧快照:没有布局行就无从渲染卡片。首帧之前/失败之后都给一个
     * 带可断言文本的占位;替换面不会走到这里。
     */
    surfaceName = 'default';
    surfaceNode = placeholderOf(layout);
  }

  return createElement('div', {
    className: 'dsh-invest-home-discover',
    'data-surface': surfaceName,
    'data-layout-status': layout.status,
  },
  createElement('div', { className: 'dsh-invest-home-discover-main' }, surfaceNode));
}
