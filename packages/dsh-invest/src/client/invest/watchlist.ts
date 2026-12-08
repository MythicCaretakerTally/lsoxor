/**
 * `ctx.invest.watchlist`:`dsh-invest-watchlist` 与第三方插件唯一允许挂进来的面。
 *
 * ## 为什么核心只提供注册表,不提供主表
 *
 * 自选的数据(文档/文件/行情)属于核心 —— 因为**只能有一份**。但主表的交互会一直
 * 变(列、分组、详情、导入导出),把它放进核心会让每一次界面迭代都变成核心发版。
 * 所以核心拥有**数据 + 扩展点**,`dsh-invest-watchlist` 是主表的唯一实现,
 * 其他插件只往这四个注册表里加东西,不拥有第二份自选数据。
 *
 * ## 四个注册表共用的三条纪律
 *
 * 1. **贡献 id 必须带命名空间**(`<plugin>:<local>`),否则两个插件都以为自己的
 *    `pe` 列注册成功了;
 * 2. **同 id 第二次注册抛错**,不静默覆盖(语义来自 `shared/registry.ts`);
 * 3. **disposer 幂等且做身份检查** —— HMR / 先装新的再卸旧的时序里,如果没有身份
 *    检查,A 的清理会把 B 后来注册的同 id 条目删掉。
 *
 * `requires` 不满足时抛 `unsupported feature`:**由调用方在 `ctx.effect` 里
 * try/catch 降级**。注册表不替调用方决定「跳过还是整页失败」。
 *
 * @module dsh-invest/client/invest/watchlist
 */

import type { ReactNode } from 'react';
import { createRegistry, type Registry } from '../../shared/registry.ts';
import { isQuoteFieldId } from '../../shared/invest/quote.ts';
import { instrumentRefKey } from '../../shared/invest/identity.ts';
import type { DetailContext, DetailTabContribution, InstrumentDetailSlotRegistry } from '../instrument/types.ts';
import {
  WATCHLIST_FEATURES,
  isWatchlistContributionId,
  type WatchlistChartTarget,
  type WatchlistGroup,
  type WatchlistItem,
  type WatchlistQuote,
} from '../../shared/watchlist.ts';

/** 单元格渲染时拿到的上下文。 */
export interface WatchlistCellProps {
  /** 这条 membership。 */
  readonly item: WatchlistItem;
  /** 它的行情;行情还没到时为 undefined。 */
  readonly quote?: WatchlistQuote;
  /** 它所在的分组。 */
  readonly group?: WatchlistGroup;
  /** 取名(由主表注入,跟随语言)。 */
  t(key: string, params?: Record<string, unknown>): string;
}

/** 一列。 */
export interface WatchlistColumnContribution {
  /** `<plugin>:<local>`。 */
  readonly id: string;
  /** 表头;写成 thunk 才会跟随语言。 */
  readonly title: string | (() => string);
  /** 初始宽度(界面会夹到 40–600)。 */
  readonly width: number;
  /** 对齐。缺省 `left`。 */
  readonly align?: 'left' | 'center' | 'right';
  /**
   * 设置面板里的分组。
   *
   * 缺省由 `data` 的字段推断；不要用 id 后缀猜 —— 第三方列叫 `x:price` 不该继承
   * 内建价格列的语义。
   */
  readonly category?: 'symbol' | 'price' | 'volume' | 'trend' | 'status' | 'ai' | 'other';
  /** 要求的能力;不满足时注册被拒。 */
  readonly requires?: readonly string[];
  /** 这一列依赖的行情字段;缺省 = 不需要行情。 */
  readonly data?: readonly string[];
  /** 渲染。**不许在这里 fetch** —— 数据由主表/核心给。 */
  cell(props: WatchlistCellProps): ReactNode;
}

/** 加入自选的入参:目录里的结构化投影。 */
export interface WatchlistAddInput {
  readonly venue: string;
  readonly ticker: string;
  readonly market?: string;
  readonly name?: string;
  readonly groupId: string;
}

/** 主表写操作面(交给行动作)。 */
export interface WatchlistApi {
  /** 新增 membership(服务端分配 id/order/addedAt)。 */
  add(items: readonly WatchlistAddInput[]): Promise<void>;
  /** 按 membership id 删除。 */
  remove(itemIds: readonly string[]): Promise<void>;
  /** 改 membership 的 groupId。 */
  move(itemIds: readonly string[], groupId: string): Promise<void>;
  /** 删除一只标的的所有 membership。 */
  removeInstrument(instrument: { readonly venue: string; readonly market?: string; readonly ticker: string }): Promise<void>;
}

/** 一个行动作(右键菜单 / 行菜单)。 */
export interface WatchlistRowActionContribution {
  /** `<plugin>:<local>`。 */
  readonly id: string;
  /** 菜单文案;写成 thunk 才会跟随语言。 */
  readonly label: string | (() => string);
  /** 要求的能力。 */
  readonly requires?: readonly string[];
  /** 这一行是否显示该动作;缺省都显示。 */
  when?(item: WatchlistItem): boolean;
  /** 执行。抛错由调用方隔离。 */
  run(item: WatchlistItem, api: WatchlistApi): void | Promise<void>;
}

/** 详情页的一个 tab。 */
export interface WatchlistDetailTabContribution {
  /** `<plugin>:<local>`。 */
  readonly id: string;
  /** tab 文案;写成 thunk 才会跟随语言。 */
  readonly title: string | (() => string);
  /** 要求的能力。 */
  readonly requires?: readonly string[];
  /** 渲染。 */
  render(props: { item: WatchlistItem; quote?: WatchlistQuote }): ReactNode;
}

/** 图表「投资」tab 的侧栏宿主提供给自选面板的上下文。 */
export interface WatchlistPanelApi {
  /** 当前会话 id(面板里的请求带同一个会话头)。 */
  readonly sessionId?: string;
  /** 当前会话工作区;缺席时会话头仍能定位工作区,只有连会话都没有才按全局自选。 */
  readonly workspace?: string;
  /** 点击一行时切换图表标的:结构化身份(名字/资产类别)一路带过去,不拼串。 */
  onSelectChart(target: WatchlistChartTarget): void;
  /**
   * Vela 面板标题栏的插槽。标题与面板操作按钮之外不要再往这里挂控件 ——
   * 自选自己的分组栏与工具栏画在 body 顶部,header 保持一行。
   */
  readonly headerSlot?: HTMLElement;
  /**
   * Vela 的底部 dock strip。内置视图已不再用它(详情画在面板内部),留给第三方
   * 面板视图停靠自己的横条;用不到就直接忽略。
   */
  dockStrip?(element: HTMLElement): () => void;
  /**
   * 面板此刻是否最大化。最大化的面板盖住了主图,详情才有必要画自己的图表;
   * 并排时主图就在旁边,再画一张是重复的。
   */
  panelMaximized?(): boolean;
  /** 最大化状态变化;返回取消订阅。 */
  onPanelMaximizedChange?(listener: () => void): () => void;
}

/** 一个可以挂进核心图表侧栏的富自选视图。 */
export interface WatchlistPanelView {
  /** `<plugin>:<local>`。 */
  readonly id: string;
  /** 面板第一次真正可见;此时 Vela 的 strip/dock 布局已经就绪。 */
  onOpen?(): void;
  /**
   * 把视图挂到 `container`。
   * @returns 卸载函数;面板销毁时调用。
   */
  mount(container: HTMLElement, api: WatchlistPanelApi): () => void;
}

/** 主表会发布的事件。 */
export type WatchlistEvent = 'select' | 'add' | 'remove' | 'move' | 'import';

/** 注册表快照(只读)。 */
export interface WatchlistRegistrations {
  readonly columns: readonly WatchlistColumnContribution[];
  readonly rowActions: readonly WatchlistRowActionContribution[];
  readonly detailTabs: readonly WatchlistDetailTabContribution[];
}

/** `ctx.invest.watchlist`。 */
export interface WatchlistRegistry {
  /** 能力清单(见 {@link WATCHLIST_FEATURES})。 */
  readonly features: readonly string[];
  registerColumn(contribution: WatchlistColumnContribution): () => void;
  registerRowAction(contribution: WatchlistRowActionContribution): () => void;
  registerDetailTab(contribution: WatchlistDetailTabContribution): () => void;
  /**
   * 注册富自选视图(核心「投资」tab 的侧栏用)。
   * 同一个 id 再注册会抛错;返回幂等 disposer。
   */
  registerPanelView(view: WatchlistPanelView): () => void;
  /** 最后注册的富自选视图(没有时 undefined)。 */
  panelView(): WatchlistPanelView | undefined;
  /**
   * 订阅一种事件。
   * @param event - 事件名。
   * @param listener - 监听器;抛错会被隔离。
   * @returns 幂等的取消函数。
   */
  on(event: WatchlistEvent, listener: (payload: unknown) => void): () => void;
  /** 发布事件(主表用;第三方也可以发,但只该发自己拥有的语义)。 */
  emit(event: WatchlistEvent, payload?: unknown): void;
  /** 当前注册内容。 */
  snapshot(): WatchlistRegistrations;
  /** 注册表变化(注册/注销)时通知。 */
  subscribe(listener: () => void): () => void;
}

/** 构造参数。 */
export interface WatchlistRegistryOptions {
  /** 覆盖能力清单(测试用,模拟老核心)。 */
  readonly features?: readonly string[];
  /** 诊断出口。 */
  readonly warn?: (message: string) => void;
  /**
   * 核心详情的 tab 注册表。给了就把旧 `registerDetailTab` 同时桥过去，
   * 让已发布的自选 tab 在新详情页里立刻可见。
   */
  readonly coreDetailTabs?: Pick<InstrumentDetailSlotRegistry, 'registerTab'>;
}

/** 注册项里必须带 `requires` 三个字面字段的共同形状。 */
interface RequiresHolder {
  readonly id: string;
  readonly requires?: readonly string[];
}

/**
 * 取名字的当前字符串。
 * @param value - 字符串或 thunk。
 * @returns 字符串。
 */
export function watchlistText(value: string | (() => string)): string {
  return typeof value === 'function' ? value() : value;
}

/**
 * 旧自选 tab → 核心详情 tab。
 *
 * 旧契约拿到的是 membership + 行情，核心只给目标 + quoteHint；这里造一条最小
 * membership 让老渲染函数继续工作。`requires` 不转交：旧注册表已经按
 * `WATCHLIST_FEATURES` 验过，核心的能力词表是另一套。
 * @param contribution - 旧 tab。
 * @returns 核心 tab。
 */
function coreTabOf(contribution: WatchlistDetailTabContribution): DetailTabContribution {
  return {
    id: contribution.id,
    title: contribution.title,
    templates: '*',
    render: (ctx: DetailContext) => {
      const quote = ctx.quoteHint;
      const item = {
        id: instrumentRefKey({ venue: ctx.target.venue ?? ctx.target.provider ?? '', ticker: ctx.target.ticker, ...(ctx.target.market === undefined ? {} : { market: ctx.target.market }) }),
        venue: ctx.target.venue ?? ctx.target.provider ?? '',
        ticker: ctx.target.ticker,
        ...(ctx.target.market === undefined ? {} : { market: ctx.target.market }),
        groupId: 'default',
        order: 0,
        addedAt: 0,
      };
      return contribution.render({
        item,
        ...(quote?.price === undefined ? {} : {
          quote: {
            key: instrumentRefKey({ venue: ctx.target.venue ?? ctx.target.provider ?? '', ticker: ctx.target.ticker, ...(ctx.target.market === undefined ? {} : { market: ctx.target.market }) }),
            price: quote.price,
            prevClose: quote.price,
            pct: quote.changePct ?? 0,
            chg: 0,
            providerId: ctx.target.provider ?? 'core:detail',
            asOf: 0,
            fetchedAt: 0,
            stale: false,
          },
        }),
      });
    },
  };
}

/**
 * 造一个自选扩展注册表。
 * @param options - 能力清单覆盖与诊断出口。
 * @returns 注册表。
 */
export function createWatchlistRegistry(options: WatchlistRegistryOptions = {}): WatchlistRegistry {
  const features: readonly string[] = [...(options.features ?? WATCHLIST_FEATURES)];
  const coreDetailTabs = options.coreDetailTabs;
  const warn = options.warn ?? (() => { /* 没有诊断出口时静默 */ });
  const listeners = new Set<() => void>();
  const eventListeners = new Map<WatchlistEvent, Set<(payload: unknown) => void>>();
  const columns: Registry<WatchlistColumnContribution> = createRegistry('自选列', warn);
  const rowActions: Registry<WatchlistRowActionContribution> = createRegistry('自选行动作', warn);
  const detailTabs: Registry<WatchlistDetailTabContribution> = createRegistry('自选详情页', warn);
  const panelViews: Registry<WatchlistPanelView> = createRegistry('自选面板视图', warn);

  const notify = (): void => {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        warn(`自选注册表: 订阅者抛错,已隔离(${String(error)})`);
      }
    }
  };

  columns.subscribe(notify);
  rowActions.subscribe(notify);
  detailTabs.subscribe(notify);
  panelViews.subscribe(notify);

  /**
   * 公共校验:命名空间、必需函数、能力。
   *
   * 抛错而不是 warn:注册是**代码路径**,不是用户输入。一个拼错的 id 或一个
   * 缺失的 `cell` 应该在 `apply` 时立刻炸,而不是等用户切到那列才白屏。
   */
  const accept = (what: string, contribution: RequiresHolder): void => {
    if (!isWatchlistContributionId(contribution.id)) {
      throw new Error(`${what}: id '${contribution.id}' 没有命名空间(应为 <plugin>:<local>)`);
    }
    const missing = (contribution.requires ?? []).filter((feature) => !features.includes(feature));
    if (missing.length > 0) {
      throw new Error(`unsupported feature: ${what} '${contribution.id}' 需要 ${missing.join(',')}`);
    }
  };

  return {
    features,
    registerColumn(contribution) {
      accept('自选列', contribution);
      if (typeof contribution.cell !== 'function') {
        throw new TypeError(`自选列 '${contribution.id}' 缺少 cell()`);
      }
      if (!Number.isFinite(contribution.width) || contribution.width <= 0) {
        throw new TypeError(`自选列 '${contribution.id}' 的 width 必须是正数`);
      }
      if (
        contribution.data !== undefined
        && (
          !Array.isArray(contribution.data)
          || contribution.data.length > 16
          || contribution.data.some((field) => !isQuoteFieldId(field))
        )
      ) {
        throw new TypeError(`自选列 '${contribution.id}' 的 data 必须是 ≤16 个合法字段 id`);
      }
      return columns.register(contribution);
    },
    registerRowAction(contribution) {
      accept('自选行动作', contribution);
      if (typeof contribution.run !== 'function') {
        throw new TypeError(`自选行动作 '${contribution.id}' 缺少 run()`);
      }
      return rowActions.register(contribution);
    },
    registerDetailTab(contribution) {
      accept('自选详情页', contribution);
      if (typeof contribution.render !== 'function') {
        throw new TypeError(`自选详情页 '${contribution.id}' 缺少 render()`);
      }
      const disposeOld = detailTabs.register(contribution);
      let disposeCore: (() => void) | undefined;
      if (coreDetailTabs !== undefined) {
        try {
          disposeCore = coreDetailTabs.registerTab(coreTabOf(contribution));
        } catch (error) {
          // 桥接失败不能把旧 DetailPanel 的 tab 也一起弄丢。
          warn(`自选详情页 '${contribution.id}' 未桥接到核心详情:${String(error)}`);
        }
      }
      return () => {
        disposeCore?.();
        disposeOld();
      };
    },
    registerPanelView(view) {
      accept('自选面板视图', view);
      if (typeof view.mount !== 'function') {
        throw new TypeError(`自选面板视图 '${view.id}' 缺少 mount()`);
      }
      return panelViews.register(view);
    },
    panelView() {
      return panelViews.list().at(-1);
    },
    on(event, listener) {
      let set = eventListeners.get(event);
      if (set === undefined) {
        set = new Set();
        eventListeners.set(event, set);
      }
      set.add(listener);
      return () => {
        const current = eventListeners.get(event);
        if (current === undefined) return;
        current.delete(listener);
        if (current.size === 0) eventListeners.delete(event);
      };
    },
    emit(event, payload) {
      const set = eventListeners.get(event);
      if (set === undefined) return;
      for (const listener of [...set]) {
        try {
          listener(payload);
        } catch (error) {
          warn(`自选注册表: '${event}' 的监听器抛错,已隔离(${String(error)})`);
        }
      }
    },
    snapshot: () => ({
      columns: columns.list(),
      rowActions: rowActions.list(),
      detailTabs: detailTabs.list(),
    }),
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
