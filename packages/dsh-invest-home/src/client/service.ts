// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 首页对下游插件的**纯类型**契约入口:`import type { ... } from 'dsh-invest-home/client/service'`。
 *
 * 与核心的 `dsh-invest/client/service` 同一条纪律:这里**不许**出现任何值导出。
 * 子插件 value-import 本路径会把首页的整份浏览器半打进自己的产物(两份 React 树、
 * 两份注册表)。`scripts/build.mjs` 的自检与 provider 包的类型检查一起守这条。
 *
 * @module dsh-invest-home/client/service
 */

import type {
  HOME_CARD_DETAILS_SLOT,
  HOME_CARDS_SLOT,
  HOME_DISCOVER_SLOT,
  HOME_RANKINGS_SLOT,
  HOME_TABS_SLOT,
} from './constants.ts';

export type { Translate } from './i18n.ts';
export type { SlotsLike, LocaleFace } from './types.ts';
export type {
  InvestHomeAccountProps,
  InvestHomeAccountProtocol,
  InvestHomeAccountSnapshot,
  InvestHomeAccountStatus,
  InvestHomeUser,
} from './account.ts';
export type { InvestHomeTabProps } from './tab.ts';
export type { HomeSurface, HomeTab } from './slots.ts';

/** 榜单的纯类型契约(描述符、列、行、面板 props)。只 type 导出。 */
export type {
  RankingColumn,
  RankingEntry,
  RankingFeedState,
  RankingInstrument,
  RankingPanelComponent,
  RankingPanelProps,
  RankingRow,
} from './rankings/types.ts';
/*
 * 发现面的契约:外壳/外框 props(下游替换面与卡片详情组件按它们对齐)与
 * `ctx.investHome` 的完整服务面。仍然全部是 `export type` —— 本文件禁止值导出。
 */
export type { CardFrameProps } from './discover/card-frame.ts';
/**
 * 卡片详情组件的契约。
 *
 * Task 20 的东财详情按它实现并注册到 `dsh-invest-home.card-details`(id = 卡 id);
 * 与 `HomeCardProps` 一样,下游只 `import type`,不 value-import 本包。
 */
export type { HomeCardDetailProps } from './discover/detail-props.ts';
export type { DiscoverShellProps, DiscoverSurfaceProps } from './discover/shell.tsx';
export type { HomeLayoutController, HomeLayoutState } from './discover/use-layout.ts';
/**
 * 搜索协议(下游 provider 实现 `InvestHomeSearchProvider`,结果用 `HomeSearchResult`)。
 *
 * 浮层把 `code === 'warming'` 的错误画成「标的库正在准备」:社区源要表达「索引还
 * 没建好」时抛一个带该字段的错误即可,不必 value-import 本包(本文件没有值导出)。
 */
export type {
  HomeSearchResult,
  InvestHomeRegistry,
  InvestHomeSearchHub,
  InvestHomeSearchProvider,
  InvestHomeService,
  SearchUnavailableCode,
} from './types.ts';

/**
 * 发现页卡片与展示面的共享形状。
 *
 * 宿主注册面(`HomeCardRegistration` / `HomeCardTarget` / `LayoutRow`)与卡片组件
 * props(`HomeCardProps` / `HomeCardData` / `HomeCardView`)是同一份:数据源插件
 * 一半注册元数据、一半画组件,按 `id` 对齐,不能各自长出一个近似类型。
 */
export type {
  HomeCardData,
  HomeCardProps,
  HomeCardRegistration,
  HomeCardTarget,
  HomeCardView,
  HomeOpenTarget,
  LayoutRow,
} from '../shared/cards.ts';

/**
 * 卡片面(board):发现页与热榜共用同一套卡片模型(期望目录 → 宿主 join → 布局持久化
 * → 自定义弹窗 → masonry 容器)。
 *
 * 宿主侧的 `register` / `readLayout` / `resetLayout` 与布局控制 dataset 的
 * `params.board` 都按它分支;下游只 `import type`。
 */
export type { HomeBoard } from '../shared/boards.ts';

/**
 * 布局快照/补丁。
 *
 * **只取类型**:宿主服务文件同时含有运行期实现,子插件 value-import 它会把宿主半
 * 打进浏览器产物。`export type` 在产物里一行都不剩(本文件没有任何值导出)。
 */
export type { HomeLayoutPatch, HomeLayoutSnapshot } from '../host/registry.ts';

/**
 * 席位名的**字面量类型**。
 *
 * 它们是契约的一部分,但这里不能导出值(本文件禁止值导出)。下游可以写
 * `const NAME: HomeDiscoverSlotName = 'dsh-invest-home.discover'` —— 如果首页改了名字,
 * 下游的 typecheck 会当场红,而不是等运行期「注册了但没出现」。
 *
 * 类型从 `constants.ts` 的常量推导(`typeof`,见文件头的 type-only import),不抄第二份
 * 字面量;值仍然只在 constants.ts 存一份。tests/client/discover/slots.spec.ts 用类型赋值钉住两者一致。
 */
export type HomeTabsSlotName = typeof HOME_TABS_SLOT;
export type HomeDiscoverSlotName = typeof HOME_DISCOVER_SLOT;
export type HomeCardsSlotName = typeof HOME_CARDS_SLOT;
export type HomeCardDetailsSlotName = typeof HOME_CARD_DETAILS_SLOT;
/** 榜单席位名(`list`):一条榜一个条目。 */
export type HomeRankingsSlotName = typeof HOME_RANKINGS_SLOT;
