// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 子插件的**类型入口**(type-only barrel)。
 *
 * 子插件这样用:
 *
 * ```ts
 * import type { InvestWorkbenchServiceLike, WatchlistItem } from 'dsh-invest/client/service'
 * ```
 *
 * 它存在的唯一理由是给「只许 `import type` 核心」这条纪律一个稳定路径:
 * `dsh-invest/client` 是**运行期**入口(value-import 会把核心打进子插件产物),
 * 而这里全部是 `export type`,编译后一行都不剩。
 *
 * ⚠️ 本文件**不许**出现任何值导出。构建期由 `scripts/build.mjs` 的纯度门与
 * `tests/build/watchlist-entry.spec.ts` 一起拦它 —— 一旦有人在这里加一个函数,
 * 子插件就可能静默拿到第二份核心状态(两份注册表、两次 UI 注册)。
 *
 * @module dsh-invest/client/service
 */

export type * from './invest/types.ts';
export type * from './update/types.ts';
export type * from '../shared/update.ts';
export type * from './instrument/types.ts';
export type * from './invest/nav.ts';
export type * from './invest/nav-geometry.ts';
export type * from './invest/pages.ts';
export type * from './invest/preferences.ts';
export type * from './invest/watchlist.ts';
export type * from './invest/scope.ts';
export type * from './types.ts';
export type * from '../shared/watchlist.ts';
export type * from '../shared/watchlist-fields.ts';
export type * from '../shared/market/ids.ts';
export type * from '../shared/invest/identity.ts';
export type * from '../shared/chart-contributions/types.ts';
export type * from '../shared/log.ts';
export type * from '../shared/observability.ts';
/*
 * dataset 的客户端面：卡片用 `DatasetEvent` 渲染、用 `DataError` 说明失败，
 * `LocalizedText` 是标题/描述的形状。仍然全走 `export type *` —— 本文件只允许
 * 这一种写法，见 tests/build/watchlist-entry.spec.ts 的纯度判据。
 */
export type * from '../shared/invest/dataset.ts';
export type * from '../shared/market/result.ts';
export type * from '../shared/locale.ts';
/*
 * `InvestDataApi`（`ctx.invest.data`）：数据的浏览器面只有推送，没有 `read`。
 * 子插件用它消费 dataset，用 `DatasetEvent` / `DataError` 渲染与说明失败。
 */
export type * from './data-api.ts';
/*
 * 组合订阅的语义 need 与 hook 状态：子插件只 import type，
 * 运行期的 hook 由 slot standard props 注入。
 */
export type * from './mux/needs.ts';
export type * from './use-data-need.ts';
/*
 * 组合订阅：资产页只 `import type`，运行期门面由 `ctx.invest.portfolios` 提供。
 */
export type * from './portfolios-api.ts';
/*
 * 报价订阅：资产页把持仓标的交给 `ctx.invest.quotes`，现价由这条推送补。
 */
export type * from './quotes-api.ts';
export type * from '../shared/invest/quote.ts';
export type * from './watchlist-document-api.ts';
export type * from './history/api.ts';
export type * from '../shared/trading/portfolio.ts';
