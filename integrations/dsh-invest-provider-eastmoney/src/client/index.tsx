// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器半入口:把东财自己的卡片与详情注册到首页的席位。
 *
 * 通用卡（热门股票 / 热门板块 / 涨停聚焦 / 主力资金 / 财经日历 / 人气榜）已收归
 * 首页：这里只注册东财私有数据口径的那几张。卡片组件按卡 id 对齐(直接取自
 * `../shared/datasets.ts`)。首页的容器按同一个 id 从 `dsh-invest-home.cards` 取组件、
 * 从 `dsh-invest-home.card-details` 取详情 —— 两边写错一个字的表现是「装了但卡片一直
 * 显示组件未加载」,所以 id 只存一份。
 *
 * 静态 `inject` 只有 `slots`(外壳核心服务);首页与核心都只 `import type`,运行期
 * 由宿主的外部模块提供 —— value-import 会把它们的浏览器半打进本产物,变成两份状态。
 *
 * @module dsh-invest-provider-eastmoney/client
 */

import type { ComponentType } from 'react';
import type {
  HomeCardDetailProps,
  HomeCardDetailsSlotName,
  HomeCardsSlotName,
  HomeCardProps,
} from 'dsh-invest-home/client/service';
import { fullCardId } from 'dsh-invest-home/card-id';
import type {
  InstrumentDetailFace,
  InvestDataApi,
  LocaleFace,
} from 'dsh-invest/client/service';
import { registerEastmoneyExecutorUi } from './executor-ui.tsx';
import { registerIntradayTab } from './intraday-tab.tsx';
import { registerRankings } from './rankings.ts';
import { setLocaleFace, translateNow } from './locale.ts';
import {
  DATA_CENTER_CARD,
  LHB_DATASET,
  LOCKUP_DATASET,
  MA_DATASET,
  ST_RISK_DATASET,
} from '../shared/datasets.ts';
import { DataCenterCard } from './cards/data-center.tsx';
import {
  LhbCard,
  LhbDetail,
  LockupCard,
  LockupDetail,
  StRiskCard,
  StRiskDetail,
} from './cards/name-lists.tsx';
import { SignalCard, SignalDetail } from './cards/signal-lists.tsx';
import { MaCard, MaDetail } from './cards/ma.tsx';
import { ensureStyles } from './styles.ts';

/** Cordis 插件名(= 包名,也是 ModuleLoader id)。 */
export const name = 'dsh-invest-provider-eastmoney';

/** 静态依赖:只有外壳核心服务 `slots`。 */
export const inject = ['slots'];

/** 卡片组件席位;类型来自首页的公开契约,值仍只写一次。 */
const HOME_CARDS_SLOT: HomeCardsSlotName = 'dsh-invest-home.cards';

/** 卡片详情组件席位。 */
const HOME_CARD_DETAILS_SLOT: HomeCardDetailsSlotName = 'dsh-invest-home.card-details';

/** 首页席位面的最小形状(只声明用到的方法)。 */
interface SlotsLike {
  inject(name: string, fn: () => (() => void) | void): () => void;
  register(spec: Record<string, unknown>, component: unknown): () => void;
  entries?(name: string): unknown;
}

/** 注入回来的服务容器（只用到 `get`）。 */
interface Injected {
  get(name: string): unknown;
}

/** 浏览器插件 context 的最小切面。 */
interface ClientCtx {
  readonly fiber?: { readonly name?: string };
  effect(fn: () => (() => void) | void, label?: string): unknown;
  slots?: SlotsLike;
  inject?(deps: readonly string[], fn: (injected: Injected) => (() => void) | void): (() => void) | undefined;
}

/** `ctx.invest`：详情 tab 只需要详情槽与数据推送两面。 */
interface WatchlistLike {
  readonly features?: readonly string[];
  registerColumn?(column: unknown): () => void;
}

interface InvestLike {
  readonly features: readonly string[];
  readonly data: InvestDataApi;
  readonly instrumentDetail?: InstrumentDetailFace;
  readonly watchlist?: WatchlistLike;
}

/** `ctx.locale`：只读活动语言。 */
interface LocaleLike {
  getSnapshot(): { readonly active: string };
  subscribe(listener: () => void): () => void;
}

/** 一个组件注册项。 */
interface ComponentSpec<P> {
  readonly local: string;
  readonly Component: ComponentType<P>;
}

/**
 * 卡片(顺序只影响注册顺序,显示顺序由首页布局决定)。
 *
 * 通用卡（热门股票 / 热门板块 / 涨停聚焦 / 主力资金 / 财经日历）已收归首页，这里只留
 * 东财自己的数据卡：数据形状是东财的报表口径，没有第二家。
 */
const CARDS: readonly ComponentSpec<HomeCardProps>[] = [
  { local: 'ma', Component: MaCard },
  // 静态入口:没有 dataset,也不注册详情;整卡与入口都切到一级页。
  { local: 'data-center', Component: DataCenterCard },
  { local: 'st-risk', Component: StRiskCard },
  { local: 'lockup', Component: LockupCard },
  { local: 'lhb', Component: LhbCard },
  { local: 'monitor', Component: SignalCard },
  { local: 'anomaly', Component: SignalCard },
  { local: 'ipo-calendar', Component: SignalCard },
];


/** 详情,与卡片同 id 对齐。 */
const DETAILS: readonly ComponentSpec<HomeCardDetailProps>[] = [
  { local: 'ma', Component: MaDetail },
  { local: 'st-risk', Component: StRiskDetail },
  { local: 'lockup', Component: LockupDetail },
  { local: 'lhb', Component: LhbDetail },
  { local: 'monitor', Component: SignalDetail },
  { local: 'anomaly', Component: SignalDetail },
  { local: 'ipo-calendar', Component: SignalDetail },
];

/** 已经挂过本插件的席位面(同一页第二次挂载不再重复注册)。 */
const mounted = new WeakSet<object>();

/** `ctx.invest` 的形状再证：特征表、数据面与详情面缺一个就不注册 tab。 */
function investOf(value: unknown): InvestLike | undefined {
  const face = asRecord(value);
  if (face === null || !Array.isArray(face['features'])) return undefined;
  const data = asRecord(face['data']);
  if (data === null || typeof data['subscribe'] !== 'function') return undefined;
  return value as InvestLike;
}

/** `ctx.locale` 的形状再证：只要活动语言与订阅。 */
function localeOf(value: unknown): LocaleFace | undefined {
  const face = asRecord(value);
  if (face === null) return undefined;
  if (typeof face['getSnapshot'] !== 'function' || typeof face['subscribe'] !== 'function') return undefined;
  return value as LocaleFace;
}

/** 把未知值收窄成普通对象(数组不算)。 */
function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

/** 取席位面;核心服务缺席时什么都不做(不阻塞启动链)。 */
function slotsOf(ctx: ClientCtx): SlotsLike | undefined {
  const slots = ctx.slots;
  if (slots === undefined) return undefined;
  if (typeof slots.inject !== 'function' || typeof slots.register !== 'function') return undefined;
  return slots;
}

/**
 * 账本里是否已经坐着这个 id。
 *
 * 跨两次挂载时 runner 会给每次注册分配新的 priority,席位自带的同 id 去重不会触发;
 * 只有读原始账本才能挡住「同一张卡画两遍」。失败开放:探测不到就照常注册。
 * @param slots - 席位面。
 * @param name - 席位名。
 * @param id - 条目 id。
 * @returns 已在账本里时为 true。
 */
function isSeated(slots: SlotsLike, name: string, id: string): boolean {
  let entries: unknown;
  try {
    entries = slots.entries?.(name);
  } catch {
    return false;
  }
  if (!Array.isArray(entries)) return false;
  for (const entry of entries) {
    const options = asRecord(asRecord(entry)?.['options']);
    if (options?.['id'] === id || options?.['key'] === id) return true;
  }
  return false;
}

/**
 * 逐项注册;单项失败不影响其余项,返回撤销全部成功项的 disposer。
 * @param slots - 席位面。
 * @param slot - 席位名。
 * @param specs - 组件注册项。
 * @returns 撤销函数。
 */
function registerAll<P>(slots: SlotsLike, slot: string, specs: readonly ComponentSpec<P>[], owner: string): () => void {
  const disposers: Array<() => void> = [];
  for (const spec of specs) {
    const id = fullCardId(owner, spec.local);
    if (isSeated(slots, slot, id)) continue;
    try {
      disposers.push(slots.register({ name: slot, id }, spec.Component));
    } catch {
      // 一个 id 撞了(或席位没声明)不该挡住另外两个。
    }
  }
  return () => {
    for (const dispose of [...disposers].reverse()) {
      try {
        dispose();
      } catch {
        // 宿主可能已经先清理了;清理链不能因此中断。
      }
    }
  };
}

/**
 * 把一段注册挂进 effect 生命周期;`slots.inject` 在席位声明之后才跑。
 * @param ctx - 浏览器 context。
 * @param slots - 席位面。
 * @param slot - 席位名。
 * @param specs - 组件注册项。
 * @param label - effect 的诊断名。
 */
function injectSlot<P>(
  ctx: ClientCtx,
  slots: SlotsLike,
  slot: string,
  specs: readonly ComponentSpec<P>[],
  label: string,
  owner: string,
): void {
  ctx.effect(() => {
    try {
      return slots.inject(slot, () => registerAll(slots, slot, specs, owner));
    } catch {
      return () => {};
    }
  }, label);
}

/**
 * 把「分时」tab 注册进核心的标的详情插槽。
 *
 * 与卡片是两条注入：`invest` 缺席只少这一个 tab；`locale` 晚到只让标题先用
 * 默认语言。语言面要单独跟，是因为 tab 标题（`title()`）没有 `DetailContext`。
 * @param ctx - 浏览器半 context。
 */
function registerIntraday(ctx: ClientCtx): void {
  if (typeof ctx.effect !== 'function' || typeof ctx.inject !== 'function') return;
  ctx.effect(() => {
    let disposeTab: (() => void) | undefined;
    const offLocale = ctx.inject?.(['locale'], (injected) => {
      setLocaleFace(localeOf(injected.get('locale')));
    });
    const offInvest = ctx.inject?.(['invest'], (injected) => {
      const invest = investOf(injected.get('invest'));
      if (invest === undefined) return;
      if (!invest.features.includes('instrumentDetailSlots')) return;
      const detail = invest.instrumentDetail;
      if (detail === undefined || typeof detail.slots?.registerTab !== 'function') return;
      disposeTab?.();
      disposeTab = undefined;
      try {
        disposeTab = registerIntradayTab(detail, invest.data);
      } catch {
        // 旧宿主或同 id 已经坐着：少一个 tab，不影响卡片。
      }
    });
    return () => {
      offInvest?.();
      offLocale?.();
      disposeTab?.();
      disposeTab = undefined;
      setLocaleFace(undefined);
    };
  }, 'eastmoney:intraday-tab');
}

/**
 * 注册自选参考列；核心或自选面缺席只少两列。
 * @param ctx - 浏览器半 context。
 */
function registerColumns(ctx: ClientCtx): void {
  if (typeof ctx.inject !== 'function') return;
  ctx.inject(['invest'], (injected) => {
    const invest = investOf(injected.get('invest'));
    if (invest === undefined || !invest.features.includes('watchlist')) return;
    const watchlist = invest.watchlist;
    if (
      watchlist === undefined
      || typeof watchlist.registerColumn !== 'function'
      || !Array.isArray(watchlist.features)
      || !watchlist.features.includes('watchlist:columns')
    ) {
      return;
    }
    const disposers: Array<() => void> = [];
    const cell = (field: string) => ({ quote }: { quote?: { cells?: Readonly<Record<string, number | string>> } }) => {
      const value = quote?.cells?.[field];
      return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
    };
    const add = (column: unknown): void => {
      try {
        const dispose = watchlist.registerColumn?.(column);
        if (dispose !== undefined) disposers.push(dispose);
      } catch {
        // 旧宿主或同 id 已经坐着：少一列，不影响其余。
      }
    };
    const turnover = cell('turnover');
    const pe = cell('pe');
    add({
      id: 'eastmoney:turnover',
      title: () => translateNow()('column.turnover'),
      width: 72,
      align: 'right',
      data: ['turnover'],
      requires: ['watchlist:columns'],
      cell: ({ quote }: { quote?: { cells?: Readonly<Record<string, number | string>> } }) => {
        const value = turnover({ quote });
        return value === undefined ? '—' : `${value.toFixed(2)}%`;
      },
    });
    add({
      id: 'eastmoney:pe',
      title: () => translateNow()('column.pe'),
      width: 68,
      align: 'right',
      data: ['pe'],
      requires: ['watchlist:columns'],
      cell: ({ quote }: { quote?: { cells?: Readonly<Record<string, number | string>> } }) => {
        const value = pe({ quote });
        return value === undefined ? '—' : value.toFixed(2);
      },
    });
    return () => {
      for (const dispose of disposers.reverse()) {
        try {
          dispose();
        } catch {
          // 清理链不能中断。
        }
      }
    };
  });
}

/**
 * 浏览器半入口。
 * @param ctx - 浏览器插件 context。
 */
export function apply(ctx: ClientCtx): void {
  ensureStyles();
  registerEastmoneyExecutorUi(ctx as ClientCtx & { effect?: (fn: () => () => void, label?: string) => void });
  registerIntraday(ctx);
  registerColumns(ctx);
  const slots = slotsOf(ctx);
  if (slots === undefined) return;
  if (mounted.has(slots)) return;
  if (typeof ctx.effect !== 'function') return;
  mounted.add(slots);
  ctx.effect(() => () => { mounted.delete(slots); }, 'eastmoney:mount-guard');
  const owner = ctx.fiber?.name ?? name;
  injectSlot(ctx, slots, HOME_CARDS_SLOT, CARDS, 'eastmoney:cards', owner);
  injectSlot(ctx, slots, HOME_CARD_DETAILS_SLOT, DETAILS, 'eastmoney:card-details', owner);
  registerRankings(ctx, slots);
}
