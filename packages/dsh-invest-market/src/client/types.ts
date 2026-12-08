/**
 * 本包对宿主（DSH + 核心）的结构重述。
 *
 * 全部是类型：运行期不 import 核心，避免第二份注册表。形状证不过就返回
 * `undefined`，由调用方降级，而不是抛错把整页拖下去。
 *
 * @module dsh-invest-market/client/types
 */

import type { ReactNode } from 'react';
import type {
  InstrumentDetailFace,
  InvestDataApi,
  InvestHistoryApi,
  InvestNavEntry,
  InvestPagesApi,
} from 'dsh-invest/client/service';
import type { DictKey, LocaleSource } from './i18n.ts';

/** 语言快照。 */
export interface LocaleSnapshot {
  active: string;
  revision?: number;
}

/** 语言服务面（与核心/宿主同形的最小集）。 */
export interface LocaleFace {
  register(namespace: string, dicts: Record<string, Record<string, string>>): () => void;
  bind(namespace: string): (key: string, params?: Record<string, string | number>) => string;
  getSnapshot(): LocaleSnapshot;
  subscribe(listener: () => void): () => void;
}

/** `ctx.invest.nav`（只用到注册）。 */
export interface MarketNav {
  register(entry: InvestNavEntry): () => void;
}

/** `ctx.invest`（只声明本页用到的面）。 */
export interface MarketInvestService {
  readonly features: readonly string[];
  readonly data: InvestDataApi;
  readonly nav: MarketNav;
  /** 标的详情面；旧宿主可能没有，缺了只让卡片不可点/没有成分股 tab。 */
  readonly instrumentDetail?: InstrumentDetailFace;
  /** 核心的页面栈（D-18）；旧宿主可能没有，缺了详情退回窗口级浮层。 */
  readonly pages?: InvestPagesApi;
  /** 行情历史面（spark / trends）；旧宿主可能没有，缺了保留载荷缓存。 */
  readonly history?: InvestHistoryApi;
}

/** 浏览器半的 ctx 最小切面。 */
export interface ClientCtx {
  effect(fn: () => (() => void) | void, label?: string): unknown;
  inject?(
    deps: readonly string[],
    fn: (injected: { get(name: string): unknown }) => (() => void) | void,
  ): { dispose?: () => void } | void;
  /** cordis 内建日志服务；缺席时静默（本包不写 console）。 */
  logger?: unknown;
}

/** 一次「打开标的详情」的请求（分类页与壳共用）。 */
export interface OpenInstrumentTarget {
  /** 行情 venue；已知就直传，页面/详情不再拆 id。 */
  readonly venue?: string;
  /** 源侧 ticker（不含 venue / 市场段）；必填，下游不再拆 id。 */
  readonly ticker: string;
  /** 规范市场键（`spot` / `linear-usdt` / …）。 */
  readonly market?: string;
  /** 显式模板：指数页用 `index`，个股用 `stock`。 */
  readonly template?: string;
  /** 模板判定用的类别（字符串，避免把核心的 AssetClass 类型带进子插件）。 */
  readonly assetClass?: string;
  readonly name?: string;
  readonly price?: number;
  readonly changePct?: number;
}

/** 行情页的十个分类，顺序就是 tablist 的顺序。 */
export type MarketCategoryId =
  | 'global'
  | 'a-share'
  | 'hk'
  | 'us'
  | 'crypto'
  | 'etf'
  | 'futures'
  | 'gold'
  | 'convertible'
  | 'all';

/**
 * 这一分类当前能画多少。
 *
 * `full` = 页内每一块都有数据源；`partial` = 只有部分资产/模块有；`none` = 还没有
 * 任何 provider 覆盖。全部分类页按它画徽标。
 */
export type CategoryCoverage = 'full' | 'partial' | 'none';

/** 一个分类的纯数据（不 import React 组件，测试与文档直接读它）。 */
export interface CategoryMeta {
  readonly id: MarketCategoryId;
  readonly titleKey: DictKey;
  readonly summaryKey: DictKey;
  readonly coverage: CategoryCoverage;
  /** 这一页实际订阅的 id（dataset 或场景）；空 = 不订阅任何数据。 */
  readonly datasets: readonly string[];
}

/** 一个分类页收到的环境。 */
export interface MarketTabProps {
  readonly data: InvestDataApi;
  readonly localeSource: LocaleSource;
  /** 一键刷新的 nonce：变化时每页重新订阅自己的 dataset。 */
  readonly nonce: number;
  /** 本页是否正在显示（相邻页会挂载但 active=false）。 */
  readonly active: boolean;
  /** 当前分类（全部分类页用它标出所在位置）。 */
  readonly activeId: MarketCategoryId;
  /** 全部分类：注册表（由壳传入，避免页面反向 import 注册表造成环）。 */
  readonly categories: readonly MarketCategory[];
  /** 切到另一个分类（全部分类页用）。 */
  readonly selectTab: (id: MarketCategoryId) => void;
  /** 本页最新一帧的时间；页头用它显示「更新于」。 */
  readonly onDataTime?: (asOf: number | undefined) => void;
  readonly onOpenInstrument?: (target: OpenInstrumentTarget) => void;
  readonly onRestartGuide?: () => void;
  readonly now?: () => number;
}

/** 分类注册表里的一项：纯数据 + icon + 页面组件。 */
export interface MarketCategory extends CategoryMeta {
  readonly icon: (size: number) => ReactNode;
  readonly component: (props: MarketTabProps) => ReactNode;
}
