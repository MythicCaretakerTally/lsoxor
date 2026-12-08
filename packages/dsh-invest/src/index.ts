/**
 * dsh-invest —— host 半(预览版)。
 *
 * 职责(release 0.1.0 只做这几件,都是只读的):
 *  1. 持有「投资全生命周期」的阶段模型 —— 单一真源在 `src/shared/stages.ts`,
 *     浏览器半 import 同一份,所以两半不可能漂移;
 *  2. 导出入口配置 schema(`src/config.ts`),它同时驱动 cordis 的校验与
 *     Plugins 页的偏好表单;
 *  3. 在共享 webServer 上注册 /dsh-invest/* 只读路由(只允许 loopback),
 *     返回阶段模型 JSON,给后续接入真实持仓/行情/研究数据留出稳定的接缝。
 *
 * 浏览器半(exports "./client")由 client-modules 依据 package.json 的
 * `dsh.client` 声明加载,注册官方右侧栏 tab。
 *
 * 为什么 0.1.0 是静态的:本包当前的目标是**确立 npm 包名 `dsh-invest`**
 * 并验证双半插件的装载链路,而不是交付投资能力。所以:
 *  · 界面不读数据(host 路由挂了也不影响右侧栏渲染);
 *  · 不写任何用户数据、不碰凭据、不执行外部命令;
 *  · `apply` 里所有宿主服务都是**可选注入**(`ctx.inject`),缺了只少一条路由,
 *    不会让插件 pending —— 硬 inject 等待会挡住整条启动链。
 *
 * ## 阶段表的 locale 协议(这是一个**决定**,不是默认行为)
 *
 * `GET /dsh-invest/stages` 返回的文案是**双语**的(`{zh, en}` 两个字段都在),
 * 响应因此与语言无关:
 *  · 消费者不需要协商语言,也不需要发 `Accept-Language`;
 *  · 同一份响应能被不同语言的浏览器/进程共享缓存;
 *  · 加一种语言是**纯增量**改动,不会改已有字段的类型(把 `title: '发现'`
 *    改成按语言变化的值则会改)。
 *
 * 代价是响应体大一点(每种语言各一份),对一张 4 阶段、几十条文案的表可以忽略。
 * 响应里的 `locales` 声明了可用的语言集合,消费者按它选字段。
 * @module dsh-invest
 */

import { randomBytes, randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { readdir, readFile, rm } from 'node:fs/promises';
import { hostname } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { WebSocket as WsWebSocket, WebSocketServer } from 'ws';
import {
  type ConfigInput,
  resolveExperienceImprovement,
  resolveInjectInvestAction,
  resolvePrefs,
  resolveRestoreOnBoot,
  resolveSceneSelection,
  resolveUpdateChannel,
  type InvestPrefs,
} from './config.ts';
import { createLogger, type InvestLogger } from './shared/log.ts';
import { createInvestSchedule, hostTimersOf } from './host/schedule/index.ts';
import { resolveObservability, type ObservabilityStatus, type TelemetrySnapshot } from './shared/observability.ts';
import {
  createObservability,
  createOtelReporter,
  otelFaceOf,
  otlpHeadersFromEnv,
  parseOtlpEndpoint,
  provideTelemetry,
} from './host/observability/index.ts';
import { trackHttpActions } from './host/observability/actions.ts';
import { createBroker, thrownCode } from './host/actions/broker.ts';
import { validateArgs } from './host/actions/args.ts';
import { provideInvestActions } from './host/actions/invest-actions.ts';
import { createActionRegistry, type ActionRegistry } from './host/actions/registry.ts';
import { registerInvestActionTool, toolDescriptionWithHints, type ToolsLike } from './host/actions/tool.ts';
import {
  ACTION_TRACE_MAX_LIMIT,
  createActionCatalogSource,
  withActionTrace,
  type ActionCatalogPayload,
  type ActionTraceList,
} from './host/actions/catalog.ts';
import { hostsDir, removeOwnEndpoint, waitForOrigin, writeEndpoint } from './host/cli-endpoint.ts';
import { createBacktest, type Backtest } from './host/backtest/index.ts';
import { commitChartBacktest, readChartBacktest, runChartBacktest } from './host/backtest/route.ts';
import { registerChartBacktestActions } from './host/backtest/actions.ts';
import { createBacktestEngineRegistry, createBuiltinBacktestEngine } from './host/backtest/engines.ts';
import { acquireSharedChannel } from './host/channel/shared.ts';
import {
  createUpgradeHandler,
  type UpgradeServerLike,
  type UpgradeSocketLike,
} from './host/channel/server.ts';
import type { CommitResult, DocumentStore, LoadResult } from './host/document/index.ts';
import { createIndicatorEngineRegistry } from './shared/indicator/registry.ts';
import type { FeedErrorCode, HostFeed } from './host/feed/index.ts';
import { HTTP_ROUTE_INDEX } from './generated/http-route-index.ts';
import { handleBarsRoute } from './host/feed/route.ts';
import { createCatalogService, type CatalogService } from './host/catalog/service.ts';
import { catalogScheduleDeclaration } from './host/catalog/schedule.ts';
import { venueSymbolsOf } from './host/catalog/sources.ts';
import { handleCatalogRoute, type CatalogRouteDeps } from './host/catalog/routes.ts';
import { trafficTotal } from './host/feed/meter.ts';
import { marketOfKey, type MarketFamily } from './shared/invest/identity.ts';
import { createInvestDirectory, type InvestDirectory } from './host/invest/directory.ts';
import { provideInvest } from './host/invest/index.ts';
import { createInvestHub, type InvestHub } from './host/invest/hub/index.ts';
import { createInvestReads } from './host/invest/reads.ts';
import { createInvestMarketWatch } from './host/invest/market-watch.ts';
import { createInvestAlertStream } from './host/invest/alerts.ts';
import { createDatasetHub } from './host/invest/datasets/hub.ts';
import { createDatasetSnapshotStore } from './host/invest/datasets/snapshot-store.ts';
import { createDatasetReader } from './host/invest/datasets/read.ts';
import { createSceneRuntime } from './host/invest/scenes/runtime.ts';
import { createSceneArbiter } from './host/invest/scenes/arbiter.ts';
import { detailReports } from './host/detail/reports.ts';
import { barsReports } from './host/invest/bars-reports.ts';
import type { BarSelection } from './host/invest/bars-selection.ts';
import { createSceneStatsStore } from './host/invest/scenes/stats.ts';
import { handleSceneRoute, type SceneRouteDeps } from './host/invest/scenes/routes.ts';
import { handleDatasetRoute, type DatasetRouteDeps } from './host/invest/datasets/routes.ts';
import { createManifestLive } from './host/invest/live.ts';
import { openProxiedSocket } from './host/feed/proxy-socket.ts';
import { createInvestRouter, createRouterStats, type RouterStats } from './host/invest/router.ts';
import { createIntradayWatch, type IntradayWatch } from './host/invest/intraday-watch.ts';
import { createRouterQueryFacade } from './host/invest/feed-facade.ts';
import { handleRouterRoute } from './host/invest/routes.ts';
import { createInvestRuntime, type InvestRuntime, type InvestStats } from './host/invest/runtime.ts';
import { lakeStats } from './host/feed/lake-stats.ts';
import { createLakeRuntime, type LakeRuntime } from './host/lake/index.ts';
import { registerDownloadActions } from './host/lake/actions.ts';
import { createVenueRegistry } from './host/lake/venues/registry.ts';
import { createLakeVenueService, type InvestLakeVenues } from './host/lake/venues/service.ts';
import type { ManifestLakeFactory } from './host/invest/lake.ts';
import type { ConnectionSocket } from './shared/invest/stream.ts';
import type { EgressPort } from './shared/invest/manifest.ts';
import { createLakeReader } from './host/lake/venues/reader.ts';
import { handleLakeRoute, type LakeRouteDeps } from './host/lake/routes.ts';
import { createBarsDiskCache, type BarsDiskCache } from './host/feed/bars-cache.ts';
import {
  createInvestRuntime as createSettingsRuntime,
  type InvestRuntime as SettingsRuntime,
} from './host/settings/runtime.ts';
import { createRuntimeSources } from './host/sources/runtime.ts';
import { createMergedDetailRegistry } from './host/detail/merged.ts';
import { registerDetailActions } from './host/detail/actions.ts';
import { registerCatalogActions } from './host/catalog/actions.ts';
import { createDetailService, type DetailService } from './host/detail/service.ts';
import { createDetailDatasets } from './host/detail/datasets.ts';
import { createExecutorDatasets } from './host/trading/executor-datasets.ts';
import { executorSessionSummaryOf } from './host/trading/executor-session-summaries.ts';
import { handleDetailRoute } from './host/detail/routes.ts';
import { createDetailChartStore, type DetailChartStore } from './host/detail-chart-store.ts';
import { ChartsError, createChartsStore, type ChartsStore } from './host/charts/index.ts';
import { CLOUD_CAPABILITIES, CLOUD_UNAVAILABLE, type CloudProvider } from './host/cloud/index.ts';
import { BUILTIN_PROVIDERS } from './shared/settings.ts';
import { registerSettingsActions } from './host/actions/settings.ts';
import { registerChartDocumentActions } from './host/charts/actions.ts';
import { registerInvestSkills } from './host/skill.ts';
import { registerOnboardingActions } from './host/onboarding/actions.ts';
import { createOnboardingStore } from './host/onboarding/store.ts';
import { dshHome, globalCacheDir, globalInvestDir, investDir } from './host/paths.ts';
import { registerTradingActions } from './host/trading/actions.ts';
import { createFullAccessRule, createHumanApprovalRule, createRiskRuleRegistry, type RiskRuleRegistry } from './host/trading/risk.ts';
import { createTradingRuntime, type ExecutorProjection, type TradingRuntime } from './host/trading/runtime.ts';
import { createAccountsStore, createTradingStores, type TradingStores } from './host/trading/trading-stores.ts';
import { createCredentialSeam, createSeamCredentialStore, type CredentialStoreOptions, type ProviderCredentials } from './host/trading/credentials.ts';
import { createProcessWorkspaceCredentials, processWorkspaceRoot } from './host/trading/workspace-credentials.ts';
import { createProviderConfigRegistry, type ProviderConfigRegistry } from './host/invest/provider-config.ts';
import { handleProviderConfigRoute, projectProviderConfig } from './host/invest/provider-config-routes.ts';
import { handleProviderStatusRoute } from './host/invest/provider-status-routes.ts';
import { createVenueHealth } from './host/invest/venue-health.ts';
import type { ProviderUsageCounts } from './shared/provider-status.ts';
import { executorSchedulesDeclaration } from './host/trading/executor-schedule.ts';
import { lakeScheduleDeclaration } from './host/lake/schedule.ts';
import { createWebSocketAgent, parseProxyUrl } from './host/feed/proxy.ts';
import { createLiveBars, type LiveBars, type LiveBarEvent, type LiveSocket, type LiveTransport } from './host/feed/live.ts';
import { createWebSocketOpener } from './host/feed/ws.ts';
import { createLiveRegistry } from './host/feed/live-registry.ts';
import { MUX_PATH } from './shared/mux/wire.ts';
import { createMuxServer, type MuxSocket } from './host/mux/server.ts';
import { createMuxBroker, type MuxBroker, type MuxPlanner } from './host/mux/broker.ts';
import { createMuxSessionSubscriptions, type MuxSessionSubscriptions } from './host/mux/session-subscriptions.ts';
import { createAccountStreamSource, isAccountStreamKind } from './host/trading/executor-account-stream.ts';
import { createInjectionDelivery, recoverInjections, type InjectionDeliver } from './host/trading/inject-delivery.ts';
import { agentDenyOf } from './host/trading/wake-policy.ts';
import { createKindRegistry } from './host/mux/kinds/index.ts';
import { createMarketPlanners, MARKET_KIND_INFOS, type MarketKindId } from './host/mux/kinds/market.ts';
import { ALERTS_KIND_INFO, createAlertsPlanner } from './host/mux/kinds/alerts.ts';
import { OUTBOX_KIND_INFO, createOutboxPlanner } from './host/mux/kinds/outbox.ts';
import { createOutboxService, type OutboxHostService } from './host/outbox/service.ts';
import { handleOutboxRoute } from './host/outbox/routes.ts';
import { canUsePrivateCredential, createPrivatePlanners, PRIVATE_KIND_INFOS, type PrivateKindId } from './host/mux/kinds/private.ts';
import { createDatasetPlanner } from './host/mux/kinds/dataset.ts';
import { createCatalogPlanner } from './host/mux/kinds/catalog.ts';
import { createDetailPlanner } from './host/mux/kinds/detail.ts';
import { createExecutorPlanners, EXECUTOR_KIND_INFOS } from './host/mux/kinds/executor.ts';
import { createQuotesPlanner, QUOTES_KIND_INFO } from './host/mux/kinds/quotes.ts';
import { createPortfoliosPlanner, PORTFOLIOS_KIND_INFO } from './host/mux/kinds/portfolios.ts';
import { createWatchlistPlanner, WATCHLIST_KIND_INFO } from './host/mux/kinds/watchlist.ts';
import { changesLivePortfolios, changesPortfolios, createPortfolioSubscription } from './host/trading/portfolio-stream.ts';
import { createQuotesSubscription } from './host/quotes/subscription.ts';
import { createFeedQuoteSource } from './host/quotes/bar-quotes.ts';
import { createQuoteService, type QuoteService } from './host/quotes/service.ts';
import { registerQuoteActions } from './host/quotes/actions.ts';
import { createTickerAggregator } from './host/quotes/ticker-aggregator.ts';
import { muxHealthOf, type MuxHealth } from './host/mux/health.ts';
import { MUX_MAX_FRAME_BYTES } from './shared/mux/limits.ts';
import { leaseMux, type MuxBundle } from './host/mux/shared.ts';
import type { DetailConnect, DetailProviderInfo } from './shared/detail.ts';
import { paperLakeSymbolsOf } from './host/trading/paper-symbol.ts';
import { createPaperOrderFlow } from './host/trading/paper-order-flow.ts';
import { mergePaperInstrument, onlinePaperBarOf, onlinePaperInstrumentOf, onlinePaperSessionOf, paperBarFromQuote, type PaperQuote } from './host/trading/paper-online.ts';
import { SESSION_SIGNALS_DATASET_ID } from './shared/invest/session.ts';
import { handleTradingRoute } from './host/trading/routes.ts';
import { createAgentWakeup } from './host/trading/wakeup.ts';
import { createExecutorRegistry, createLazyExecutorRegistry, type ExecutorFactory, type ExecutorRegistry, type PaperBar, type PaperBarQuery, type PaperFundingQuery, type PaperFundingRecord, type PaperInstrument, type PaperInstrumentQuery, type PaperMarketSession } from './host/trading/executors.ts';
import { createExchangeService, type ExchangeService } from './host/trading/exchanges.ts';
import { createExchangeRegistry, type ExchangeAdapter, type InvestExchanges } from './host/trading/exchange-registry.ts';
import type { ExecutionMode, OrderInstrumentRef } from './shared/trading/index.ts';
import { instrumentKeyOf } from './shared/trading/index.ts';
import {
  type ActionCall, type ActionTarget, type ClaimableAdmission, type ComposeExecutor,
  type ExecutorAccount, type ExecutorReceipt, type Executor, type InboxItem,
  type OrderForm, type OrderFormPreview, type OrderFormPreviewRequest,
  type PendingExecutorEvent, type PumpAuthorize,
} from 'dsh-invest-executor';
import { createExecutorSessionApi, ExecutorApiError, type ExecutorHistoryPage, type ExecutorHistoryRequest, type ExecutorSessionApi, type ExecutorSessionLinkView, type ExecutorSessionSummaryView } from 'dsh-invest-executor-api';
import { createExecutorBridge, type ExecutorBridge } from 'dsh-invest-executor-bridge';
import type { ApprovalGate, RiskGate } from 'dsh-invest-executor-loop';
import type { ExecutorSessionHandle } from 'dsh-invest-executor-session';
import type { ExecutorSessionPersistence } from 'dsh-invest-executor-session-persistence';
import { createSqliteExecutorSessionPersistence } from 'dsh-invest-executor-session-persistence-sqlite';
import {
  isSessionLockedByOther,
  readSessionLockOwner,
  sessionDirectory,
} from 'dsh-invest-executor-session-persistence-jsonl';
import type { ReconcileReport } from './host/trading/executor-session-contract.ts';
import { adaptTradingExecutor } from './host/trading/executor-adapter.ts';
import { createExecutorSessionHost, type ExecutorSessionHost } from './host/trading/executor-session-host.ts';
import { pruneDeadLinks } from './host/trading/executor-link-view.ts';
import { buildExecutorSessionHeader, scheduleOfHeader } from './host/trading/executor-session-header.ts';
import { defaultPaperRiskLimits, strategySessionDefaults } from './host/trading/executor-session-create.ts';
import { recordStrategySession } from './host/trading/strategy-sessions.ts';
import { createExecutorSessionMarket, type ExecutorSessionMarket } from './host/trading/executor-session-market.ts';
import { createPineSignalWatch, type PineSignalWatch } from './host/trading/executor-session-pine.ts';
import { selectSignalPlot } from './host/trading/signal-script.ts';
import {
  DEFAULT_SESSION_SCRIPT_TIMEFRAME,
  SESSION_SCRIPT_MAX_CHARS,
  scriptValidationBars,
  type SeedSessionScript,
} from './host/trading/executor-session-scripts.ts';
import { canonicalTimeframe } from './shared/market/time.ts';
import { velaTimeframe } from './shared/invest/timeframe.ts';
import { timeframeMsOf } from './shared/timeframe.ts';
import { createLiveBarRecorder, type LiveBarRecorder } from './host/trading/live-bar-recorder.ts';
import { EQUITY_LIVE_POINTS, buildEquityHistory, pageEquity, positionMarksOf, type AccountEquityPoint, type EquityPage, type EquityQuery } from './host/trading/executor-session-equity.ts';
import { reconcileSession } from './host/trading/executor-session-reconcile.ts';
import { paperTradingAccountOf } from './host/trading/executor-session-paper-account.ts';
import { createExecutorRiskGate } from './host/trading/executor-session-risk.ts';
import { shouldWakeOnSubmit } from './host/trading/executor-session-contract.ts';
import { executorIdentityOf } from './host/trading/executor-host.ts';
import {
  DEFAULT_CLOCK_EVERY_MS,
  type ComposedAccount,
  type ExecutorEvent,
  type ExecutorSessionHeader,
} from 'dsh-invest-executor-session-format';
import { registerExecutorBridgeActions, type ExecutorSessionReads } from './host/trading/executor-actions.ts';
import { deliverTriggerFire } from './host/trading/executor-session-trigger-delivery.ts';
import { createExecutorApprovalBroker, type ExecutorApprovalBroker } from './host/trading/executor-approval-broker.ts';
import { legacyFactoryOf, type ExecutionKindRule, type OpenedExecution } from './host/trading/executor-host.ts';
import { createMarketObservationPort } from './host/trading/market-observation-host.ts';
import { createExecutorRouteHandler } from './host/trading/executor-api-host.ts';
import { createReadOnlySessionSource } from './host/trading/executor-session-source.ts';
import type { TriggerFireResult } from './host/trading/executor-session-triggers.ts';
import { createEgressFetch, type EgressFetch } from './host/feed/egress.ts';
import type { WakeupSink } from './host/trading/admission.ts';
import { handleWatchlistRoute, type WatchlistScopeHints } from './host/watchlist/routes.ts';
import { createWatchlistService, type WatchlistService } from './host/watchlist/service.ts';
import { createWatchlistStore } from './host/watchlist/store.ts';
import { watchWatchlistFile } from './host/watchlist/watch.ts';
import type { SettingsStore } from './host/settings/store.ts';
import { BUILD_STAMP, PLUGIN_VERSION } from './shared/about.ts';
import { createInvestUpdateService } from './host/update/index.ts';
import type { InvestUpdateSnapshot } from './shared/update.ts';
import { hostProviderOf, isHttpUrl, providerProxyOf, type InvestSettings, type ProxySettings } from './shared/settings.ts';
import { testProxyConnection } from './host/feed/egress.ts';
import { InvestStore, storageDomainFaceOf, type StorageStatus } from './host/storage/index.ts';
import {
  createWorkspaceResolver,
  sessionQueryOf,
  sessionsOf,
  workspaceRegistryOf,
  type SessionQueryLike,
  type SessionsLike,
  type WorkspaceHints,
  type WorkspaceRegistryLike,
} from './host/workspace.ts';
import type { ChartDocument, ChartOrigin } from './shared/document.ts';
import type { WatchlistHostService, WatchlistScope } from './shared/watchlist.ts';
import { watchlistFieldCatalog, type WatchlistFieldDecl } from './shared/watchlist-fields.ts';
import { describeError } from './shared/errors.ts';
import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from './shared/locale.ts';
import {
  LIVE_EXECUTOR_SESSION_ID,
  SESSION_HEADER,
  WORKSPACE_HEADER,
  decodeWorkspaceHeader,
  isLiveExecutorSession,
} from './shared/session.ts';
import { INVEST_IDENTITY, LIFECYCLE_STAGES } from './shared/stages.ts';
import {
  INVEST_API_VERSION,
  failure,
  type ActionRunContext,
  type ActionResult,
  type InvestActionInfo,
} from './shared/actions.ts';
import { browserUrlOf, type BrowserProbeResult } from './shared/browser.ts';
import { createBrowserProbe } from './host/browser/probe.ts';
import type { PluginSourceInfo } from './shared/sources.ts';

/** 插件名(loader 诊断用)。 */
export const name = 'dsh-invest';

/** 路由前缀。 */
export const ROUTE_PREFIX = '/dsh-invest';

/** 构建期生成的完整路由清单（404 响应与 verify 共用）。 */
export { HTTP_ROUTE_INDEX as ROUTE_INDEX };

/**
 * 入口配置 schema。
 *
 * 这个导出是**宿主契约的一部分**:harness 从插件模块上读 `Config` 来校验
 * loader 行的 `config:` 并派生 Plugins 页的表单。改名或去掉它,配置面就消失。
 */
export { Config } from './config.ts';

/**
 * 引擎契约的类型面,给子插件(`import type { IndicatorEngine } from 'dsh-invest'`)。
 *
 * 只导出类型,不导出任何实现:核心不 import 引擎。这也是许可证边界在类型层面的
 * 投影 —— AGPL 的运行时留在子插件里,核心只认识这份形状。
 */
export type {
  IndicatorBar,
  IndicatorEngineCapabilities,
  IndicatorEngineInfo,
  IndicatorMarker,
  IndicatorOutput,
  IndicatorPlot,
  IndicatorStrategyResult,
  IndicatorStrategyTrade,
  IndicatorWarning,
  IndicatorEngine,
} from './shared/indicator/engine.ts';

/**
 * 数据源插件需要的类型面。
 *
 * `dsh-invest` 的产物没有 `.d.ts`,子插件照 pine/watchlist 的先例把类型解析指到
 * 本文件,所以契约类型必须从这里 re-export。**只导出类型**:值仍在 host 半,
 * 插件产物里不会因此出现一行运行期 `import 'dsh-invest'`。
 */
export type { FeedBar, VenueSymbol } from './host/feed/index.ts';
export type { FeedTickersResult, Venue, VenueInit, VenueQuery, VenueTicker } from './host/feed/venues.ts';
export type {
  ProviderVenueCapabilities,
  VenueClock,
  VenueSession,
} from './shared/venue-clock.ts';
export type { PluginSourceInfo, ProviderVenueInfo } from './shared/sources.ts';

/**
 * 动作契约的类型面,给子插件往 `investActions` 注册宿主动作用。
 *
 * 子插件用 `import type { InvestAction } from 'dsh-invest'` 声明动作,再通过动态注入
 * 拿到 `ctx.investActions` 注册表;执行体永远在子插件里,核心只认识这份形状。
 * 只导出类型:运行期仍然是子插件自己注册,核心不会 import 它。
 */
export type {
  ActionErrorCode,
  ActionRunContext,
  ActionResult,
  InvestAction,
  InvestActionInfo,
} from './shared/actions.ts';

/**
 * CLI 侧的契约版本要能被**值**读到:子插件/CLI 拿它对端点上记录的 `apiVersion`
 * 做相等比较,只导出类型等于把比较逻辑留给每个调用方各写一遍。
 */
export { INVEST_API_VERSION } from './shared/actions.ts';
export type { EndpointRecord } from './host/cli-endpoint.ts';
export type { ActionRegistry } from './host/actions/registry.ts';
export type {
  DetailConnect,
  DetailErrorCode,
  DetailFetchJson,
  DetailHttpInit,
  DetailLive,
  DetailLivePorts,
  DetailPorts,
  DetailSocket,
  DetailProvider,
  DetailProviderInfo,
  DetailQuery,
  DetailResponse,
  DetailResult,
  DetailSection,
  DetailSource,
  DepthLevel,
  DepthSnapshot,
  InvestDetailsCatalog,
  NewsFeed,
  NewsItem,
  ProfileDocument,
  ProfileFact,
  ProfileSection,
} from './shared/detail.ts';
export type {
  ExchangeDescriptor,
  ExchangeCapabilityDescriptor,
  ExchangeCredentialField,
} from './shared/exchanges.ts';
export type {
  ExchangeCapabilitySettings,
  ExchangeConnectionSettings,
  ExchangeSourceSettings,
} from './shared/settings.ts';
export type {
  ExchangeAccountSpec,
  ExchangeAdapter,
  ExchangeCardsInput,
  ExchangeProbeCapability,
  ExchangeProbeInput,
  ExchangeProbeResult,
  ExchangeSourceSpec,
  InvestExchanges,
} from './host/trading/exchange-registry.ts';
export type { ExecutorAccountEvent, ExecutorFactory, ExecutorRegistry, ExecutorScope, ExecutorText, OrderForm, OrderFormEntry, OrderFormField, OrderFormFeed, OrderFormPreview, OrderFormPreviewRequest, OrderFormPrice, OrderFormQuantity, OrderFormSettlement, OrderModification, OrderPreview, TradingAccountSnapshot, PaperAccountData, PaperAccountFees, PaperBar, PaperBarQuery, PaperFundingQuery, PaperFundingRecord, PaperInstrument, PaperInstrumentQuery, PaperLeverageBracket, PaperMarketData, PaperOrderFlow, PaperOrderFlowTier, PaperMarketRef, PaperMarketSession, TradingEffect, TradingExecutor } from './host/trading/executors.ts';
export { paperPresetAccountData } from './host/trading/executors.ts';
/*
 * 凭据接缝的值与类型一起导出：provider 需要 `createCredentialSeam` /
 * `createSeamCredentialStore` 才能「自己读写」，只给类型等于逼每个 provider 重写一遍
 * 官方凭据域的适配。
 */
export {
  createCredentialSeam,
  createSeamCredentialStore,
  credentialKeyOf,
  maskSecret,
} from './host/trading/credentials.ts';
export type {
  CredentialFieldState,
  CredentialSeam,
  CredentialServiceLike,
  CredentialStoreFactory,
  CredentialStoreOptions,
  CredentialTarget,
  CredentialValues,
  ProviderCredentials,
  SeamCredentialStoreOptions,
} from './host/trading/credentials.ts';
export type {
  AccountState,
  CredentialField,
  ExecutionMode,
  HoldingView,
  OrderFill,
  OrderInstrumentRef,
  OrderIntent,
  OrderStatusView,
  OrderType,
  RestingOrder,
  TradingAccount,
  ExecutorSession,
} from './shared/trading/index.ts';
export { instrumentKeyOf, instrumentLabelOf } from './shared/trading/index.ts';
export type { InvestSourcesRegistry } from './host/sources/contracts.ts';
export type {
  ProviderConfigBackend,
  ProviderConfigField,
  ProviderConfigFieldKind,
  ProviderConfigPanel,
  ProviderConfigPanelProps,
  ProviderConfigPanelRegistry,
  ProviderConfigView,
  ProviderSecretState,
} from './shared/provider-config.ts';
export type { ProviderConfigRegistry } from './host/invest/provider-config.ts';
export type { EgressFetch, EgressResponse } from './host/feed/egress.ts';
export type { FetchImpl, FetchJson, FetchJsonInit } from './host/feed/index.ts';
/** 湖的 `BarPage` 是分页结果 `{ records, nextFrom }`；插件的 `HistoryFacet` 用 `InvestBarPage`（`{ bars }`）。 */
export type { BarSource, BarPage, BarRequest, MarketCalendar, VenueErrorKind } from './host/lake/venues/types.ts';
export type { VenueRegistry } from './host/lake/venues/registry.ts';
export type { InvestLakeVenues, LakeDriverFactory } from './host/lake/venues/service.ts';
export type { Bar, DataKind } from './host/lake/types.ts';
export type { InstrumentFile } from './host/lake/instrument.ts';
/**
 * 契约周期：`Timeframe` / `Resolution` 是规范化的 N+单位（`1m` / `1h` / `1y`），
 * `TimeframeInput` 还接受 Vela 写法（`60` / `D` / `Y`），`HistoryCaps.timeframes`
 * 等声明面用的就是它，由 provider 声明；核心在入口归一到 `Timeframe`。
 */
export type { Timeframe, TimeframeInput, Resolution } from './shared/market/time.ts';
export type {
  VenueManifest, MarketDecl, Facets, CatalogFacet, HistoryFacet, SnapshotFacet, DetailFacet, QuoteFacet, LakeFacet, LakeCaps, ExecutionFacet,
  CatalogCaps, HistoryCaps, SnapshotCaps, SnapshotTicker, SnapshotPage,
  HistoryQuery, BarPage as InvestBarPage,
  SymbolRow, SymbolGrammar, SymbolMatchContext, EgressPort, SocketLike, VenueInfo, MarketInfo, VenueCaps, CapabilityQuery,
  VenueId, MarketFamily, ContractSpec, InstrumentRef, SeriesKey, MarketKey,
} from './shared/invest/index.ts';
export type { InvestRuntime, InvestSeam, InvestStats, VenueHandle, InvestHostCtx } from './host/invest/runtime.ts';
export type {
  InvestLogger,
  LoggerHolderLike,
  LoggerSourceLike,
  LogCaptureLevel,
  LogLevel,
} from './shared/log.ts';
export type {
  InvestTelemetryFace,
  ObservabilityConfig,
  ObservabilityStatus,
  TelemetryCounters,
  TelemetryEventRecord,
  TelemetryFields,
  TelemetryLogRecord,
  TelemetryScalar,
  TelemetrySnapshot,
} from './shared/observability.ts';
export type { InvestErrorCode } from './shared/invest/errors.ts';
export type {
  ConnectionDriver, ConnectionInit, ConnectionSocket, StreamChannel,
  StreamFrame, StreamSpec, StreamState, StreamTicker, StreamTrade,
  StreamMarkPrice, StreamFundingRate, StreamLiquidation, StreamBidAsk,
  StreamBalance, StreamOrder, StreamPosition, StreamMyTrade,
} from './shared/invest/stream.ts';
export type { StreamCaps, StreamFacet } from './shared/invest/manifest.ts';
export type { QuoteBatch, QuoteCaps, QuoteRow, QuoteTarget } from './shared/invest/quote.ts';

/**
 * dataset 契约的类型面，给数据源插件（`ctx.invest.provideDataset(s)`）。
 *
 * 只导出类型：provider 的实现体在子插件里，核心不会因为这几个类型 import 到它的值。
 * `LocalizedText` 一并导出 —— `DatasetProvider.title` / `description` 就是这个形状，
 * 插件解析类型时不该再去猜第二份双语文本。
 */
export type {
  DatasetEvent,
  DatasetInfo,
  DatasetProvider,
  DatasetReadContext,
  DatasetSubscribeContext,
  DatasetSubscription,
} from './shared/invest/dataset.ts';
/**
 * 场景契约的类型面，给应用插件（声明场景）与数据源插件（自荐绑定）。
 *
 * 只有类型：核心不认识场景语义，运行时校验器由应用提供，核心只负责 join 与记账。
 */
export type {
  SceneBinding,
  SceneCandidateReport,
  SceneDeclaration,
  SceneInfo,
  SceneReport,
  SceneSample,
} from './shared/invest/scene.ts';
/**
 * 只读取数面的类型：`ctx.investReads.dataset` 与 `ctx.investReads.detail`。
 * 事件提醒与以后的数据 sdk 消费它；provider 的细节不外泄。
 */
export { createInvestAlertStream } from './host/invest/alerts.ts';
export type {
  InvestAlertEvent,
  InvestAlertEventType,
  InvestAlertStream,
  InvestAlertStreamHandle,
  InvestAlertStreamKey,
} from './shared/invest/alerts.ts';
export type {
  InvestOutboxService,
  OutboxEvent,
  OutboxKind,
  OutboxListResult,
  OutboxMessage,
  OutboxMessageInput,
  OutboxMessageRefs,
  OutboxReadResult,
  OutboxSeverity,
} from './shared/invest/outbox.ts';
export type {
  InvestMarketWatch,
  InvestMarketWatchBar,
  InvestMarketWatchEvent,
  InvestMarketWatchHandle,
  InvestMarketWatchRead,
  InvestMarketWatchSubject,
  MarketWatchSupport,
  MarketWatchTimeframe,
  MarketWatchTransport,
} from './shared/invest/market-watch.ts';
export type {
  InvestReadDetailQuery,
  InvestReadDetailSection,
  InvestReadOptions,
  InvestReadResult,
  InvestReadSubject,
  InvestReadsService,
} from './shared/invest/reads.ts';
export type { LocalizedText } from './shared/locale.ts';
export { createInvestSchedule } from './host/schedule/index.ts';
export type {
  DrivenSchedule,
  InvestScheduleService,
  ScheduleChild,
  ScheduleDetail,
  ScheduleOutcome,
  ScheduleRunView,
  ScheduleSettledInput,
  ScheduleStatus,
  ScheduleView,
} from './host/schedule/index.ts';


/**
 * 路由准入策略。浏览器消费的路由交给宿主验已认证的 peer;命令行只走
 * `/actions` 与 `/health`,凭独立令牌放行,其余一律 `required`。
 */
type RouteAuth = 'anonymous' | 'required' | 'deny';

/** 宿主 `auth` 选择器的入参(WebServer 的 WebAuthRequest 的最小切面)。 */
interface WebAuthRequestLike {
  readonly url: URL;
  readonly headers?: { get(name: string): string | null } | Readonly<Record<string, string | readonly string[] | undefined>>;
}

type RouteAuthRule = RouteAuth | ((request: WebAuthRequestLike) => RouteAuth);

/** 宿主 webServer 的最小结构切面(只用到 register / registerUpgrade / getOrigin)。 */
interface WebServerLike {
  register(route: {
    kind: 'prefix' | 'exact';
    path: string;
    handler: (req: HttpRequestLike, res: HttpResponseLike) => void;
    auth?: RouteAuthRule;
  }): () => void;
  /**
   * 升级路由。不是每个载体都有(老版本/受限部署),所以是可选的:缺了只少
   * mux 的升级接缝,HTTP 路由照常 —— 降级而不是抛错。
   */
  registerUpgrade?(route: {
    path: string;
    handler: (req: HttpRequestLike, socket: UpgradeSocketLike, head: unknown) => void;
    auth?: RouteAuthRule;
  }): () => void;
  /**
   * 本宿主实际监听的 origin(`http://127.0.0.1:1234`)。
   *
   * 可选:老版本/受限部署没有它 —— 那时 CLI 发现不了这个宿主(端点记录不写),
   * 但令牌门照常生效,现有界面也不受影响。它可能晚于 `register` 才可用(端口是
   * 异步监听的),所以取它要轮询,不能取一次就算。
   */
  getOrigin?(): string;
}

/** 请求对象最小切面(不引 @types/node,类型在构建期被 esbuild 擦除)。 */
interface HttpRequestLike {
  url?: string;
  method?: string;
  socket?: { remoteAddress?: string };
  /** Node 已把 header 名字小写;按小写键读取。 */
  headers?: Record<string, string | string[] | undefined>;
  /**
   * 请求体事件面(Node `IncomingMessage` 的子集)。GET 上没有它,所以是可选的:
   * 缺了只让 POST 回 400(而不是让整个处理器崩)。
   */
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
  /** 超限或中断时主动断开请求流 —— 不把一个我们根本不打算接受的 body 读完。 */
  destroy?(): void;
}

/** 响应对象最小切面。 */
interface HttpResponseLike {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
  /**
   * 连接关闭事件(Node `ServerResponse` 的 `close`)。可选:有的载体(测试替身、
   * 受限部署)没有它 —— 缺了只是拿不到取消信号,路由照常回结果。
   */
  on?(event: 'close', listener: () => void): unknown;
}

/** 宿主 ctx 的最小结构切面(只用到 effect / inject / provide / logger)。 */
interface HostCtx {
  effect(fn: () => (() => void) | void, label?: string): void;
  /**
   * cordis 内建的日志服务。**可选**:测试替身与受限部署可能没有它,那时退回 console。
   * 我们只做结构探测,不向宿主包要类型。
   */
  logger?: unknown;
  inject?(
    deps: readonly string[],
    fn: (injected: { get(name: string): unknown }) => (() => void) | void,
  ): { dispose?: () => void } | void;
  /**
   * 读一个服务。**可选**:测试替身与老宿主未必有;缺了必须退回 inject 的注入面。
   *
   * 与 `inject` 的回调参数不同,这里用的是**本插件自己的 ctx**,所以
   * `internal/get` 记下的 reader 名是 `dsh-invest`(见工具接线处的归因说明)。
   */
  get?(name: string, strict?: boolean): unknown;
  /**
   * cordis 事件订阅。**可选**:测试替身与受限部署可能没有;缺了只少一次
   * 延迟重注册,工具仍然在启动时注册。
   */
  on?(name: string, listener: (...args: unknown[]) => void): (() => void) | void;
  /**
   * 提供服务。不是每个载体都有(老版本/受限部署),所以是可选的:缺了只少一个
   * 服务面,引擎仍然可以注册进本地注册表。
   */
  provide?(name: string, value: unknown): unknown;
  /** 宿主的 timer 服务；可选，缺席时退回裸 setTimeout。 */
  timeout?(run: () => void, delayMs: number): () => void;
}

/** 写一个 JSON 响应。 */
function sendJson(res: HttpResponseLike, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  // 只读诊断接口:明确禁止缓存,免得界面看到过期的阶段表。
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body, null, 2));
}

/**
 * 判断请求是否来自本机。
 *
 * 与 dsh-git 同一条规矩:这层是安全边界。0.1.0 的路由只回静态阶段表(没有秘密),
 * 但接缝的形状现在就要对 —— 将来接上持仓/账户数据时,门必须已经在这里了。
 * 地址读不到时(`remoteAddress` 为 undefined,某些代理/测试环境)**拒绝**,
 * 不做「读不到就放行」的降级。
 */
export function isLoopback(req: HttpRequestLike): boolean {
  const address = req.socket?.remoteAddress ?? '';
  return address === '127.0.0.1'
    || address === '::1'
    || address === '::ffff:127.0.0.1'
    || address === '::ffff:7f00:1';
}

/** 请求体上限:一次提交只是整份文档的一个 patch,1 MB 已经远超真实需要。 */
const MAX_BODY_BYTES = 1024 * 1024;

/** 读完请求体的三种结论。 */
const EXECUTION_KIND_RULES: readonly ExecutionKindRule[] = [
  { pluginId: 'binance', marketType: 'linear-usdt', kind: 'perp' },
  { pluginId: 'binance', marketType: 'inverse-btc', kind: 'perp' },
  { pluginId: 'binance', marketType: 'spot', kind: 'spot' },
  { pluginId: 'longbridge', marketType: 'stock', kind: 'hk' },
  { pluginId: 'huatai', marketType: 'stock', kind: 'ashare' },
];

type BodyResult =
  | { status: 'ok'; text: string }
  | { status: 'too-large' }
  | { status: 'unreadable' };

/** 把一片 chunk 折成字节(Buffer 就是 Uint8Array;其余按 UTF-8 编)。 */
function chunkBytes(chunk: unknown): Uint8Array {
  if (chunk instanceof Uint8Array) return chunk;
  return new TextEncoder().encode(typeof chunk === 'string' ? chunk : String(chunk));
}

/** 取 header 的第一个值;Node 的 `set-cookie` 之类才可能是数组。 */
function firstHeader(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * 这次行情读取要不要喂给交易运行时。
 *
 * 默认要:实盘的标记价、保护单与触发器都靠这条路径推进。但**历史读取**(回测取
 * K 线)必须能关掉 —— 用一段回放的价格去触发真实保护单,是在拿过去改现在。
 * 只认 `observe=0`:写错取值时按默认(观察)处理,静默停掉观察比多观察一次危险得多。
 * @param rawUrl - 请求原始 url(可能带 query)。
 * @returns false = 只读,不产生任何运行时副作用。
 */
/**
 * 从请求头取出工作区线索。
 *
 * 头缺席(旧客户端/curl)不是错误:解析器会回退到环境变量/cwd 并告警。空串按
 * 缺席处理 —— 一个空会话 id 永远查不到会话,不该让解析器去查一次再告警。
 * @param req - 请求面。
 * @returns 只含本次真的声明了的字段。
 */
/**
 * 读 `/client-log` 的 JSON 请求体。
 *
 * 上限 64KB：这是一个诊断口，不是上传通道；没有上限时一次误发就能把内存吃掉。
 * @param req - 请求。
 * @returns 解析后的 JSON。
 */
function readClientLogBody(req: HttpRequestLike): Promise<unknown> {
  const on = typeof req.on === 'function' ? req.on.bind(req) : undefined;
  if (on === undefined) return Promise.reject(new Error('这个请求没有可读的请求体'));
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    let size = 0;
    let done = false;
    const fail = (message: string): void => {
      if (done) return;
      done = true;
      reject(new Error(message));
    };
    on('data', (chunk) => {
      if (done) return;
      const bytes = chunk instanceof Uint8Array ? chunk : new TextEncoder().encode(String(chunk));
      size += bytes.byteLength;
      if (size > 64 * 1024) {
        fail('请求体过大');
        return;
      }
      chunks.push(bytes);
    });
    on('end', () => {
      if (done) return;
      const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
      const merged = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.byteLength; }
      const text = new TextDecoder().decode(merged);
      done = true;
      if (text.trim() === '') {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(text));
      } catch (error) {
        reject(error);
      }
    });
    on('error', (error) => fail(error instanceof Error ? error.message : String(error)));
  });
}

function sessionHintOf(req: HttpRequestLike): WorkspaceHints {
  const value = firstHeader(req.headers?.[SESSION_HEADER]);
  const workspaceValue = firstHeader(req.headers?.[WORKSPACE_HEADER]);
  const sessionId = typeof value === 'string' ? value.trim() : '';
  const workspace = decodeWorkspaceHeader(workspaceValue) ?? '';
  return {
    ...(sessionId === '' ? {} : { sessionId }),
    ...(workspace === '' ? {} : { workspace }),
  };
}

/**
 * 请求头里声明的 agent session id。
 *
 * `WorkspaceHints.sessionId` 在解析后仍是 `unknown`（工作区解析器也接受别的形状），
 * 图库的 `open`/`active` 分桶只认字符串；这里收窄一次，类型与语义只写一处。
 */
function agentSessionOf(req: HttpRequestLike): string | undefined {
  const value = sessionHintOf(req).sessionId;
  return typeof value === 'string' ? value : undefined;
}

/**
 * 读请求体,带硬上限。
 *
 * 超限时立刻结算并**不再读**:继续读一个我们不会接受的 body,等于把内存交给请求方
 * 决定。断开连接由调用方在**发完 413 之后**做(见 `commitChart`)—— 反过来的话
 * 客户端只看得到连接被断,读不到 413。分片先按字节累积、最后一次性解码,所以多字节
 * 字符被切在两片之间也不会坏。
 */
function readBody(req: HttpRequestLike): Promise<BodyResult> {
  if (typeof req.on !== 'function') return Promise.resolve({ status: 'unreadable' });
  const on = req.on.bind(req);
  return new Promise((resolve) => {
    const chunks: Uint8Array[] = [];
    let size = 0;
    let settled = false;
    const settle = (result: BodyResult): void => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    on('data', (chunk: unknown) => {
      const bytes = chunkBytes(chunk);
      size += bytes.byteLength;
      if (size > MAX_BODY_BYTES) {
        settle({ status: 'too-large' });
        return;
      }
      chunks.push(bytes);
    });
    on('end', () => {
      const merged = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      settle({ status: 'ok', text: new TextDecoder().decode(merged) });
    });
    on('error', () => { settle({ status: 'unreadable' }); });
    on('aborted', () => { settle({ status: 'unreadable' }); });
  });
}

/** 一次提交的参数。 */
interface CommitArgs {
  patch: Partial<ChartDocument>;
  baseRevision: number;
}

/** 校验 `{ patch, baseRevision }`;不合规时给一句能指出问题的话。 */
function readCommitArgs(
  payload: unknown,
): { ok: true; args: CommitArgs } | { ok: false; message: string } {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    return { ok: false, message: '请求体必须是 JSON 对象' };
  }
  const record = payload as { patch?: unknown; baseRevision?: unknown };
  if (typeof record.patch !== 'object' || record.patch === null || Array.isArray(record.patch)) {
    return { ok: false, message: 'patch 必须是对象' };
  }
  const baseRevision = record.baseRevision;
  if (typeof baseRevision !== 'number' || !Number.isInteger(baseRevision) || baseRevision < 0) {
    return { ok: false, message: 'baseRevision 必须是非负整数' };
  }
  return { ok: true, args: { patch: record.patch as Partial<ChartDocument>, baseRevision } };
}

/**
 * 宿主动作面 —— `GET|POST /actions` 唯一读的东西。
 *
 * 与 `ActionRegistry` 分开:注册表是**进程内**的账本(还带 `register`/`subscribe`),
 * 这一面是 `apply` 按请求线装配出来的投影。`run()` 对未知名字回一个失败结果而不是
 * 抛:CLI 把 `action-unknown` 翻译成自己的退出码,不需要去读异常文本。
 */
export interface HostActionFace {
  /** 已注册动作的元数据(注册顺序)。 */
  manifest(): readonly InvestActionInfo[];
  /**
   * 执行一条动作。
   * @param name - 动作名。
   * @param args - 实参;这一层按动作声明的 schema 预校验。
   * @param context - 调用方的工作区与会话线索。
   * @returns 结果信封;名字不存在时为 `action-unknown`。
   */
  run(name: string, args: unknown, context: ActionRunContext): Promise<ActionResult>;
}

/**
 * 把进程内的动作注册表投影成 `/actions` 读的那一面。
 *
 * 过滤 `side` 放在这里而不是只放在路由里:`manifest()` 是出口,`run()` 是派发口,
 * 两个口子都必须只认宿主侧 —— 客户端动作需要一个在场页面,CLI 永远给不了。
 *
 * `run()` 对未知名字回失败信封而不是抛:`action-unknown` 是「这个名字不存在」,
 * 而 `script-error` 是「运行时炸了」,CLI 靠这个区别决定要不要重试。
 *
 * 参数预校验与带码错误的翻译**必须在**这里做一次,不能留给路由:路由只认得
 * HTTP,把一切抛错折成 `script-error`;而 `stale-revision`(冲突,退出 9)、
 * `bad-args`(用法,退出 2)、`engine-missing`(没有这个能力,退出 8)都是
 * 动作**自己**说的,把它们压成一个码会让 agent 丢掉据以决策的信息。
 * @param registry - 宿主动作注册表。
 * @returns 动作面。
 */
export function actionFaceOf(registry: ActionRegistry): HostActionFace {
  return {
    manifest: () => registry.list().filter((action) => action.side === 'host'),
    async run(name, args, context) {
      const action = registry.get(name);
      if (action === undefined || action.side !== 'host') {
        return failure('action-unknown', `没有这个宿主动作:${name}。`);
      }
      const invalid = validateArgs(action.args, args);
      if (invalid !== undefined) return failure('bad-args', invalid);
      try {
        return { ok: true, result: await action.run(args, context) };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return failure(thrownCode(error) ?? 'script-error', `${action.name} 执行失败:${message}`);
      }
    },
  };
}

/** 处理器需要的额外依赖。全部可选:缺席时对应路由降级,而不是让插件装不上。 */
export interface InvestHandlerExtras {
  /**
   * 观测层 logger 服务(apply 传入)。缺席时处理器退回 console 后备 ——
   * 测试与 verify 直接构造处理器时不需要真的 logger,但诊断仍然可读。
   */
  log?: unknown;
  /**
   * 1m 历史读成功后的旁路：让宿主确保分时的 1m watch（订阅并落盘）。
   * 缺席时只读历史，不起 watch。
   */
  watchIntraday?: (query: {
    readonly venue: string;
    readonly ticker: string;
    readonly market?: string;
    readonly type?: string;
    readonly workspace?: string;
  }) => void;
  /**
   * 单只报价（`/router/quote`）：走 provider 的 `quote` 切面，与自选/订阅同一条上游。
   *
   * 缺席时 Router 回落 `feed.tickers`（旧快照）—— 那条路只有三个源声明了 snapshot。
   */
  quotes?: (
    target: {
      readonly venue: string;
      readonly ticker: string;
      readonly market?: string;
    },
    workspace?: string,
  ) => Promise<{ readonly ticker: string; readonly price: number; readonly changePct?: number; readonly quoteVolume?: number; readonly open?: number; readonly high?: number; readonly low?: number; readonly prevClose?: number; readonly volume?: number } | undefined>;
  /**
   * 观测层快照(`/telemetry`)。缺席时该路由回 503。
   */
  telemetry?: (limit: number) => TelemetrySnapshot;
  /** `/health` 的观测段。 */
  observability?: () => ObservabilityStatus;
  /**
   * 内嵌探测（`GET /browser-probe?url=…`）：读目标站点的响应头，回答「这个页面
   * 能不能被 iframe 内嵌」。缺席时该路由回 503（老装配 / 单测替身）。
   */
  browserProbe?: (url: string) => Promise<BrowserProbeResult>;
  /** 消息中心（`/outbox*`）。缺席时路由回 503。 */
  outbox?: OutboxHostService;
  /**
   * 客户端诊断日志的落盘口。
   *
   * 浏览器里的 `console.warn` 在这套部署里没人看得见 —— 通道连不上时，唯一能
   * 拿到的证据就是「页面自己说它试过什么」。所以客户端把诊断 POST 到
   * `/dsh-invest/client-log`，这里负责按会话落到 `<workspace>/.dsh/invest/client.log`。
   * 返回 undefined 表示本部署不接（路由回 503，不假装写过）。
   */
  client?: (hints: WorkspaceHints, line: unknown) => Promise<void>;
  /**
   * 图库（多张图 + 索引）的按工作区懒获取。
   *
   * 入参是本次请求的工作区线索(`x-dsh-invest-session`)。**懒**是刻意的:apply
   * 期间不碰磁盘,第一次 `/charts*` 请求（或第一次 host 工具取用）才迁移/建目录
   * —— 插件加载不该因为一个只读目录变成会抛错的启动步骤。返回 undefined 表示
   * 本部署没有图库。
   */
  charts?: (
    hints: WorkspaceHints,
  ) => ChartsStore | undefined | Promise<ChartsStore | undefined>;
  /**
   * epoch 判定。宿主通道在活动页面上提供它;没有(或没接)时写请求不做 epoch 门,
   * 行为与之前一致。
   *
   * 第二个参数是请求头声明的**会话**:epoch 高水位按会话分开,所以 A 会话的新页面
   * 不能把 B 会话的合法写请求判成过期。
   */
  isCurrentEpoch?: (epoch: number, sessionId?: string) => boolean;
  /** 行情湖（可缺席；缺席时 `/lake/*` 回 503）。 */
  lake?: (hints: WorkspaceHints) => LakeRouteDeps | undefined | Promise<LakeRouteDeps | undefined>;
  /** 回测引擎注册表;缺席时回测路由回 503。 */
  backtestEngines?: import('./host/backtest/engines.ts').BacktestEngineRegistry;
  /** 按工作区根取回测执行体（图表页回测入口用它）；缺席时那条路由回 503。 */
  backtestFor?: (root: string) => Backtest;
  /** 按请求的工作区线索解析工作区根；缺席时图表页回测入口回 503。 */
  workspaceOf?: (hints: WorkspaceHints) => Promise<string>;
  /**
   * 执行器工厂实例化失败（按工作区）。`/health` 用它回答「为什么 executor-missing」——
   * 否则只有一行 console.warn，而部署里没人看得到。
   */
  executorHealth?: () => readonly {
    readonly root: string;
    readonly executor: string;
    readonly message: string;
  }[];
  /** 当前已注册的执行器工厂 id；空数组是「provider 没接上」的最直接证据。 */
  executorFactories?: () => readonly string[];
  /**
   * 行情缓存。没接上时 `/data/...` 落到既有的 404,而不是让插件装不上 ——
   * 行情是**可选能力**,与 `/chart` 的文档存储同一套降级策略。
   *
   * 可以是函数:设置是**按工作区**存的,所以行情实例也要按请求的工作区线索取。
   * 同步对象形态保留给既有调用方(测试、简化部署),两种都只用一次分派。
   */
  feed?: HostFeed | ((hints: WorkspaceHints) => HostFeed | Promise<HostFeed>);
  /**
   * 标的目录索引与预热器（`/catalog/*`）。
   *
   * 缺席时三条 catalog 路由不注册；自选弹窗按旧路径逐源加载。索引是缓存，
   * 与 `feed` 一样按请求的工作区线索取（预热用的是该工作区的行情面）。
   */
  catalog?: (hints: WorkspaceHints) => CatalogRouteDeps | undefined | Promise<CatalogRouteDeps | undefined>;
  /**
   * 设置存储的按工作区懒获取(与 documents 同一条纪律:apply 期间不碰磁盘)。
   * 缺席时 `/settings` 回 503,而不是 404 —— 「这个部署没接上」与「没这条路由」
   * 是两件事。
   */
  settings?: (
    hints: WorkspaceHints,
  ) => SettingsStore | undefined | Promise<SettingsStore | undefined>;
  /**
   * 检查更新。处理器不自己造 HTTP 客户端:代理设置是按工作区的,而这一层只认
   * 请求线索。缺席时回 503。
   */
  updateCheck?: (hints: WorkspaceHints, force: boolean) => InvestUpdateSnapshot | Promise<InvestUpdateSnapshot>;
  /**
   * 全局引导/画像存储。缺席时 `/onboarding` 与 `profile.*` 回 503/not-implemented。
   * 惰性函数是刻意与 settings 同一条纪律：apply 期间不碰磁盘。
   */
  onboarding?: () => import('./host/onboarding/store.ts').OnboardingStore | undefined;
  /** 运行时 skill 是否注册成功（`/onboarding` 用它回答 `skill` 字段）。 */
  skillAvailable?: () => boolean;
  /** 其他 DSH 插件注册的数据源元数据;设置页只读展示。 */
  pluginSources?: () => readonly PluginSourceInfo[];
  /** 单个源的元数据；`/sources/:id` 用它避免为一条源投影整表。 */
  pluginSource?: (id: string) => PluginSourceInfo | undefined;
  /** 数据源注册的 revision;`/sources` 的 ETag 与投影缓存用它失效。 */
  pluginSourcesRevision?: () => number;
  /** provider 注册的配置（字段 + 后端实现）；缺席时 `/provider-config*` 回 503。 */
  providerConfigs?: ProviderConfigRegistry;
  /**
   * 请求会话线索 → 工作区根（与 `/charts`、`/settings` 同一个解析器）。
   *
   * `/provider-config*` 用它读该工作区的 `.env`。缺席时后端退回进程 cwd，
   * 桌面端因此看不到用户打开的工作区里的 `.env`。
   */
  workspaceRoot?: (hints: WorkspaceHints) => Promise<string>;
  /** provider 配置写成功后：让活着的场景 topic 重读一次（Token 补上了）。 */
  providerConfigChanged?: (id: string) => void;
  /**
   * 当前注册的 venue 投影（带 `plugin` 归属）；`/provider-status` 与
   * `/provider-config` 一起决定这张表能不能答。缺席时回 503。
   */
  venueInfos?: () => readonly import('./shared/invest/index.ts').VenueInfo[];
  /** 图库/自选按 venue 的引用计数；`/provider-status` 的 `inUse` 读它。 */
  providerUsage?: (hints: WorkspaceHints) => Promise<ProviderUsageCounts>;
  /** 按 venue 的最近成败；`/provider-status` 的 `health` 读它。 */
  venueHealth?: () => Readonly<Record<string, import('./host/invest/venue-health.ts').VenueHealthRecord>>;
  /** M2 Router 的合并读模型;缺席时 `/router/*` 回 502 而不是落进旧分派。 */
  investDirectory?: InvestDirectory;
  /** Hub 的统计（`/router/hub`，给 health/诊断用）。 */
  hubStats?: () => unknown;
  /**
   * Hub 的订阅面，交给 Router 的 `open()`。
   *
   * 与 `hubStats` 分开：诊断只需要一个读数，订阅面是活的句柄；不接 Hub 的部署
   * 仍然可以有 Router（`open()` 回 `not-covered`）。
   */
  hub?: Pick<InvestHub, 'subscribe'>;
  /**
   * Router 的命中计数（`/health` 的 `router` 段）。
   *
   * 计数对象由装配侧持有并在每次建 Router 时传进去 —— Router 是按工作区懒建的，
   * 让计数跟着实例走会让 `/health` 只看到最后一次请求的那一份。
   */
  routerStats?: () => RouterStats;
  /** bars:history 的仲裁器；缺口时 Router 保持旧行为。 */
  barSelection?: BarSelection;
  /**
   * `/health.pacing`：按主机的出站配额（谁在退避、排了几条、被拒了多少）。
   *
   * 与工作区无关：出口 IP 是整台机器的。缺席时这一段不出现（旧装配/测试替身）。
   */
  pacing?: () => import('./host/feed/host-gate.ts').HostGateSnapshot;
  /** 注册面的统计（venues / facets / detailProviders）。 */
  investStats?: () => InvestStats;
  /**
   * dataset 诊断路由（`/datasets*`）的依赖。
   *
   * 缺席时两条路由回 503（「这个部署没接 dataset 面」），而不是 404 —— 与
   * `lake`/`catalog` 同一条降级纪律。
   */
  datasetRoutes?: DatasetRouteDeps;
  /**
   * 场景诊断与 exclude 写路由（`/scenes*`）。
   *
   * 缺席时回 503，与 datasetRoutes 同一条降级纪律。
   */
  sceneRoutes?: SceneRouteDeps;
  /**
   * `/health` 的场景段：注册数、样本行数、待写与落盘错误。
   * 与 `sceneRoutes` 分开：诊断读数不需要读能力。
   */
  scenes?: () => {
    /** 应用注册 + core-owned（详情/bars）总数；与 `/scenes` 的条数一致。 */
    readonly registered: number;
    readonly app?: number;
    readonly planes?: number;
    readonly rows: number;
    readonly pending: number;
    readonly writeErrors: number;
    readonly mode: 'sqlite' | 'memory';
  };
  /**
   * `/health` 的 dataset 段(spec §8.9):注册数、hub 的账本与 reader 的命中计数。
   *
   * 与 `datasetRoutes` 分开：诊断读数不需要读能力，没有读路径的部署也该能报计数。
   */
  datasets?: () => {
    readonly providers: number;
    readonly control: number;
    readonly topics: number;
    readonly sinks: number;
    readonly upstreams: number;
    readonly retained: number;
    readonly pollers: number;
    readonly coalesced: number;
    readonly dropped: number;
    readonly cacheHits: number;
    readonly cacheMisses: number;
    readonly floorHolds: number;
  };
  /**
   * `/health.mux`：一条 socket 被用成了什么样（next.html §21.4）。
   *
   * 缺席 = 这个部署没有 mux（测试替身 / 没有 upgrade 接缝）。
   */
  muxStats?: () => import('./host/mux/health.ts').MuxHealth | undefined;
  /** `/health.channel`：动作通道此刻的账本（哪一页自报了哪个会话、带多少动作）。 */
  channelStats?: () => {
    readonly clients: number;
    readonly sessions: readonly {
      readonly sessionId?: string;
      readonly path?: string;
      readonly actions: number;
      readonly engines: number;
    }[];
  };
  /** 详情 provider 的目录（manifest 切面 + provideDetail），health 用。 */
  detailProviders?: () => readonly DetailProviderInfo[];
  /** 标的详情读取编排；缺席时 `/detail/*` 回 503。 */
  detail?: DetailService;
  /** 详情页图表的 SQLite 状态存储；缺席时 `/detail-chart/*` 回 503。 */
  detailChart?: (hints: WorkspaceHints) => DetailChartStore | Promise<DetailChartStore>;
  /**
   * 交易运行时。缺席时 `/trading/*` 回 503；接上时账户/Strategy/Executor Session/订单都走它。
   */
  trading?: (hints: WorkspaceHints) => TradingRuntime | Promise<TradingRuntime>;
  /** 工作区实盘会话；缺席时 `POST /trading/live-session` 回 503。 */
  liveSession?: (hints: WorkspaceHints, input: { readonly agentSessionId?: string; readonly force?: boolean }) => Promise<
    | { readonly ok: true; readonly reused: boolean; readonly tookOver?: boolean }
    | {
      readonly ok: false;
      readonly code: string;
      readonly message: string;
      readonly owner?: { readonly host: string; readonly pid: number; readonly local?: boolean };
      readonly reason?: 'no-owner' | 'no-endpoint' | 'remote' | 'release-failed' | 'link-failed';
      readonly detail?: string;
    }
  >;
  liveSessionStatus?: (hints: WorkspaceHints) => Promise<{ readonly running: boolean }>;
  /** 新的执行会话 HTTP 面；缺席时 `/executor-sessions*` 回 503。 */
  executorSessions?: (hints: WorkspaceHints) => Promise<ExecutorSessionApi | undefined>;
  /** 执行会话的权益曲线；按账户采样，`agent`/`account` 是读取过滤。 */
  executorEquity?: (
    hints: WorkspaceHints,
    executorSessionId: string,
    query: EquityQuery,
  ) => Promise<EquityPage>;
  /** 执行器按「账户 + 标的」产出的下单表单。 */
  executorOrderForm?: (
    hints: WorkspaceHints,
    executorSessionId: string,
    input: { readonly accountId: string; readonly ticker: string },
  ) => Promise<OrderForm | null>;
  /** 只算不下的下单预览。 */
  executorOrderPreview?: (
    hints: WorkspaceHints,
    executorSessionId: string,
    request: OrderFormPreviewRequest,
  ) => Promise<OrderFormPreview | null>;
  /** 新执行会话的人工审批决定；缺席时 POST approvals 返回 404。 */
  decideExecutorApproval?: (hints: WorkspaceHints, executorSessionId: string, actionId: string, outcome: 'approved' | 'rejected') => boolean | Promise<boolean>;
  setExecutorApprovalPolicy?: (hints: WorkspaceHints, executorSessionId: string, actionId: string, policy: 'auto-reject' | 'auto-accept' | 'agent') => boolean | Promise<boolean>;
  controlExecutorSession?: (hints: WorkspaceHints, executorSessionId: string) => boolean | Promise<boolean>;
  /** external.webhook：会话层负责 dedupeHeader 与 trigger 准入。 */
  fireExecutorWebhook?: (
    hints: WorkspaceHints,
    executorSessionId: string,
    triggerId: string,
    input: { readonly headers: Readonly<Record<string, string | string[] | undefined>>; readonly body?: unknown },
  ) => Promise<TriggerFireResult>;
  /**
   * 交易所 Key 服务。缺席时 `/trading/exchanges*` 回 503 —— 账户/数据源卡由它
   * 派生,不能在没有它的部署里假装成功。
   */
  exchanges?: (hints: WorkspaceHints) => ExchangeService | Promise<ExchangeService>;
  /**
   * 自选 host 服务。缺席时 `/watchlist` 回 503(而不是 404):「这个部署没接
   * 自选存储」与「没这条路由」是两件事。
   */
  watchlist?: WatchlistHostService;
  /**
   * 云端布局。v1 没有实现，缺席时 `/charts/explore` 如实回 503 —— 与
   * `workspace.explore` 那句「需要云端服务（未接入）」是同一件事的两面。
   */
  cloud?: () => CloudProvider | undefined;
  /** 服务端解析自选作用域(工作区来自会话 cwd;全局来自固定目录)。 */
  watchlistScope?: (hints: WatchlistScopeHints) => Promise<WatchlistScope>;
  /** 自选字段目录；缺席时 `/watchlist/fields` 回空表。 */
  watchlistFields?: () => readonly WatchlistFieldDecl[];
  /**
   * CLI 的动作面。缺席时 `/actions` 回 503 —— 「这个部署没有 CLI 面」与「没这条
   * 路由」是两件事:CLI 靠 404 判「宿主太旧」,靠这一条判「宿主没接上」。
   */
  actions?: HostActionFace;
  /**
   * 动作目录的读面（`/action-catalog`）。没有 session 时只返回 host 动作。
   * 缺席时路由回退为空目录，而不是 503 —— 界面仍能显示自己的 Compose 卡。
   */
  actionCatalog?: (sessionId?: string) => ActionCatalogPayload;
  /** 调用痕迹的读面（`/action-traces`）。缺席时回空列表。 */
  actionTraces?: (filter: { sessionId?: string; limit?: number }) => ActionTraceList;
  /**
   * CLI 的访问令牌,与端点记录里的 `token` 同值。
   *
   * 这道门收窄的是「本机任意进程」—— loopback 只能说明来源地址,不能说明对方是
   * 我们写下的那个 CLI。`GET /actions` 与 `POST /actions/:name` 都要带
   * `x-dsh-invest-token` 且与它相等:**缺席**(本部署没接 CLI 面)回 503
   * `not-implemented`,不相等回 403 `forbidden` —— 缺席不是放行。
   */
  cliToken?: string;
  /**
   * 行情湖的根与只读状态,`/health` 把它合并进 `lake`。
   *
   * CLI 的 `doctor` 只读 `lake.root` 与 `lake.readOnly` 回答「为什么写被拒」。
   * 这两个字段必须从 `/health` 拿,不能让它去读 `/lake/status` —— 那会给 CLI
   * 开第二个能力面。返回 undefined 表示本部署没有湖,`lake` 就只剩命中率。
   */
  lakeFace?: () => { root: string; readOnly: boolean; writerPid?: number } | undefined;
}

/**
 * epoch 门：写请求头里的 epoch 落后于该会话的活动页面 → 409 superseded。
 *
 * 客户端只读守卫是自觉；一个旧标签页完全可以绕过它继续 POST。所以这道门在宿主。
 * 没有 header 的请求按旧客户端处理（不做这道门），升级顺序因此不受约束。
 * @param req - 请求面。
 * @param extras - 需要 isCurrentEpoch。
 * @returns 放行，或一个可直接回给客户端的失败。
 */
function checkEpoch(
  req: HttpRequestLike,
  extras?: InvestHandlerExtras,
): { ok: true } | { ok: false; status: number; code: string; message: string } {
  const epochHeader = firstHeader(req.headers?.['x-dsh-invest-epoch']);
  if (epochHeader === undefined) return { ok: true };
  if (!/^\d+$/.test(epochHeader)) {
    return { ok: false, status: 400, code: 'bad-args', message: 'x-dsh-invest-epoch 必须是非负整数。' };
  }
  const isCurrentEpoch = extras?.isCurrentEpoch;
  const hints = sessionHintOf(req);
  const sessionId = typeof hints.sessionId === 'string' ? hints.sessionId : undefined;
  if (isCurrentEpoch !== undefined && !isCurrentEpoch(Number(epochHeader), sessionId)) {
    return {
      ok: false,
      status: 409,
      code: 'superseded',
      message: '这个页面已被更新的连接接管,写请求被拒绝。',
    };
  }
  return { ok: true };
}

/** CLI 的令牌头,与端点记录里的 `token` 同值。 */
const CLI_TOKEN_HEADER = 'x-dsh-invest-token';

/**
 * CLI 令牌门。
 *
 * 收窄的是「本机任意进程」:loopback 只说明来源地址,不说明对方是写下了端点记录的
 * 那个 CLI。没有令牌时回 503 而**不是**放行 —— 与 `isLoopback` 同一条纪律:门在,
 * 就永远在,不做「读不到就降级」。头读不到也按不相等处理。
 * @param req - 请求面。
 * @param extras - 需要 `cliToken`。
 * @returns 放行,或一条可直接回给调用方的失败。
 */
function checkCliToken(
  req: HttpRequestLike,
  extras?: InvestHandlerExtras,
): { ok: true } | { ok: false; status: number; code: string; message: string } {
  const expected = extras?.cliToken;
  if (expected === undefined || expected === '') {
    return {
      ok: false,
      status: 503,
      code: 'not-implemented',
      message: '这个部署没有接 CLI 动作面(缺少令牌)。',
    };
  }
  if ((firstHeader(req.headers?.[CLI_TOKEN_HEADER]) ?? '') !== expected) {
    return { ok: false, status: 403, code: 'forbidden', message: 'CLI 令牌不对。' };
  }
  return { ok: true };
}

function authHeaderOf(request: WebAuthRequestLike, name: string): string | undefined {
  const headers = request.headers;
  if (headers === undefined) return undefined;
  const getter = (headers as { get?: unknown }).get;
  if (typeof getter === 'function') {
    const value = (getter as (name: string) => string | null).call(headers, name);
    return typeof value === 'string' ? value : undefined;
  }
  const raw = (headers as Record<string, string | readonly string[] | undefined>)[name];
  return Array.isArray(raw) ? raw[0] : typeof raw === 'string' ? raw : undefined;
}

/** 命令行只访问动作与健康检查;令牌正确的请求由独立令牌门接住。 */
function isCliTokenRequest(request: WebAuthRequestLike, token: string): boolean {
  const path = request.url.pathname;
  const cliPath = path === `${ROUTE_PREFIX}/actions` || path.startsWith(`${ROUTE_PREFIX}/actions/`)
    || path === `${ROUTE_PREFIX}/health`;
  return cliPath && token !== '' && authHeaderOf(request, CLI_TOKEN_HEADER) === token;
}

/** 读 body 并解析 JSON；失败时已经回过响应，调用方只需返回。 */
async function readJsonPayload(
  req: HttpRequestLike,
  res: HttpResponseLike,
  bodyPromise: Promise<BodyResult>,
): Promise<{ ok: true; payload: unknown } | { ok: false }> {
  const contentType = (firstHeader(req.headers?.['content-type']) ?? '').trim().toLowerCase();
  if (contentType !== '' && !contentType.startsWith('application/json')) {
    sendJson(res, 415, { code: 'unsupported-media-type', message: '只接受 application/json。' });
    return { ok: false };
  }
  const body = await bodyPromise;
  if (body.status === 'too-large') {
    // 先回 413,**再**断开:反过来客户端只看到连接被断,读不到 413 ——
    // 超限就变成了一次无法解释的网络错误。
    sendJson(res, 413, { code: 'payload-too-large', message: '请求体超过 1 MB。' });
    req.destroy?.();
    return { ok: false };
  }
  if (body.status === 'unreadable') {
    sendJson(res, 400, {
      code: 'bad-args',
      message: '请求体读不出来(连接中断,或没有 body)。',
    });
    return { ok: false };
  }
  try {
    return { ok: true, payload: JSON.parse(body.text) as unknown };
  } catch {
    sendJson(res, 400, { code: 'bad-args', message: '请求体不是合法 JSON。' });
    return { ok: false };
  }
}

/** 回一张图的文档（三条来源：file/backup/default）。 */
async function serveDocument(
  req: HttpRequestLike,
  res: HttpResponseLike,
  store: DocumentStore,
  log: InvestLogger,
): Promise<void> {
  let loaded: LoadResult;
  try {
    loaded = await store.load();
  } catch (error) {
    log.warn(`读取 chart.json 失败:${describeError(error)}`);
    sendJson(res, 500, {
      code: 'not-implemented',
      message: `文档读取失败:${describeError(error)}`,
    });
    return;
  }
  if (!loaded.ok) {
    sendJson(res, 500, { code: loaded.code, message: loaded.message });
    return;
  }
  /*
   * ETag 按 revision 走：客户端带 `If-None-Match` 时回 304，省掉文档体与解析。
   * 图表文档会被宿主动作/别的标签页改，所以只能 `no-cache`（每次校验），
   * 不能 `max-age`。
   */
  const etag = `"chart-${loaded.doc.revision}-${loaded.source}"`;
  if (req.headers?.['if-none-match'] === etag) {
    res.statusCode = 304;
    res.setHeader('etag', etag);
    res.setHeader('cache-control', 'private, no-cache');
    res.end();
    return;
  }
  res.statusCode = 200;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'private, no-cache');
  res.setHeader('etag', etag);
  res.end(JSON.stringify({
    document: loaded.doc,
    revision: loaded.doc.revision,
    source: loaded.source,
  }, null, 2));
}

/** 提交一次 patch（CAS）。`/charts/:slug` 与已在退役中的 `/chart` 共用这一段。 */
async function commitDocument(
  req: HttpRequestLike,
  res: HttpResponseLike,
  store: DocumentStore,
  bodyPromise: Promise<BodyResult>,
  log: InvestLogger,
): Promise<void> {
  const payload = await readJsonPayload(req, res, bodyPromise);
  if (!payload.ok) return;
  const args = readCommitArgs(payload.payload);
  if (!args.ok) {
    sendJson(res, 400, { code: 'bad-args', message: args.message });
    return;
  }
  let result: CommitResult;
  try {
    result = await store.commit(args.args.patch, args.args.baseRevision);
  } catch (error) {
    // 落盘失败(权限、磁盘满、路径被占)。闭集合里没有 io-error,所以回 not-implemented
    // —— 但**原因只在这里看得见**:响应里没有一个能表达 IO 的码。
    log.warn(`chart 提交失败:${describeError(error)}`);
    sendJson(res, 500, {
      code: 'not-implemented',
      message: `文档写入失败:${describeError(error)}`,
    });
    return;
  }
  if (result.ok) {
    sendJson(res, 200, { revision: result.revision });
    return;
  }
  if (result.code === 'stale-revision') {
    sendJson(res, 409, { code: 'stale-revision', revision: result.revision });
    return;
  }
  if (result.code === 'bad-args') {
    sendJson(res, 400, { code: 'bad-args', message: result.message });
    return;
  }
  sendJson(res, 500, { code: result.code, message: result.message });
}

/** 图库不可用时统一的 503 文案。 */
const CHARTS_UNAVAILABLE = '图表库不可用:本部署没有接上 charts。';

/**
 * GET|HEAD /bootstrap?slug=。
 *
 * 把打开投资 tab 时最靠前的几条读合成一个请求：图库列表 / 图表文档 /
 * 设置 / 数据源清单 / 引导状态。它们来自不同 store，但都是**同一屏首帧**
 * 需要的只读数据；分开打就是五条 round trip。
 *
 * 某一块不可用（精简部署、存储损坏）只让那块缺席，整体仍是 200；客户端对
 * 缺席的块回退到各自的端点。
 * @param req - 请求（`slug` 可选，缺省用 active）。
 * @param res - 响应。
 * @param extras - 处理器依赖面。
 * @param log - 诊断出口。
 */
async function serveBootstrap(
  req: HttpRequestLike,
  res: HttpResponseLike,
  extras: InvestHandlerExtras | undefined,
  log: InvestLogger,
): Promise<void> {
  if (extras?.charts === undefined) {
    sendJson(res, 503, { code: 'not-implemented', message: CHARTS_UNAVAILABLE });
    return;
  }
  const hints = sessionHintOf(req);
  let charts: ChartsStore;
  let list: Awaited<ReturnType<ChartsStore['list']>>;
  try {
    const store = await extras.charts(hints);
    if (store === undefined) {
      sendJson(res, 503, { code: 'not-implemented', message: CHARTS_UNAVAILABLE });
      return;
    }
    charts = store;
    list = await charts.list(agentSessionOf(req));
  } catch (error) {
    log.warn(`bootstrap 读图表列表失败:${describeError(error)}`);
    sendJson(res, 500, { code: 'not-implemented', message: `图表列表读取失败:${describeError(error)}` });
    return;
  }
  const url = new URL(req.url ?? '/', 'http://localhost');
  const requested = (url.searchParams.get('slug') ?? '').trim();
  const slug = requested !== '' ? requested : list.active ?? '';
  let document: unknown;
  let revision: number | undefined;
  let source: unknown;
  if (slug !== '') {
    try {
      const store = await charts.open(slug);
      const loaded = store === undefined ? undefined : await store.load();
      if (loaded?.ok === true) {
        document = loaded.doc;
        revision = loaded.doc.revision;
        source = loaded.source;
      }
    } catch (error) {
      log.warn(`bootstrap 读图表文档失败:${describeError(error)}`);
    }
  }
  let settings: unknown;
  if (extras.settings !== undefined) {
    try {
      const store = await extras.settings(hints);
      settings = store === undefined ? undefined : await store.read();
    } catch (error) {
      log.warn(`bootstrap 读设置失败:${describeError(error)}`);
    }
  }
  let sources: unknown;
  try {
    sources = extras.pluginSources?.();
  } catch (error) {
    log.warn(`bootstrap 读数据源失败:${describeError(error)}`);
  }
  let onboarding: unknown;
  const onboardingStore = extras.onboarding?.();
  if (onboardingStore !== undefined) {
    try {
      onboarding = await onboardingBody(await onboardingStore.readOnboarding(), extras);
    } catch (error) {
      log.warn(`bootstrap 读引导状态失败:${describeError(error)}`);
    }
  }
  sendJson(res, 200, {
    charts: { ...list, capabilities: CLOUD_CAPABILITIES },
    chartSlug: slug,
    ...(document === undefined ? {} : { document, revision, source }),
    ...(settings === undefined ? {} : { settings }),
    ...(sources === undefined ? {} : { sources }),
    ...(onboarding === undefined ? {} : { onboarding }),
  });
}

/** GET|HEAD /charts。 */
async function serveCharts(
  req: HttpRequestLike,
  res: HttpResponseLike,
  charts: ChartsStore,
  log: InvestLogger,
): Promise<void> {
  let list: Awaited<ReturnType<ChartsStore['list']>>;
  try {
    // `open`/`active` 是本次请求声明的 agent session 自己的 tablist。
    list = await charts.list(agentSessionOf(req));
  } catch (error) {
    log.warn(`读取图表列表失败:${describeError(error)}`);
    sendJson(res, 500, {
      code: 'not-implemented',
      message: `图表列表读取失败:${describeError(error)}`,
    });
    return;
  }
  // 云端能力随列表一起下发：界面不在客户端猜「这个部署有没有云端」。
  sendJson(res, 200, { ...list, capabilities: CLOUD_CAPABILITIES });
}

/** POST /charts 的入参。 */
interface CreateChartArgs {
  name?: string;
  document?: ChartDocument;
  origin?: ChartOrigin;
}

/** 校验 `{ name?, document?, origin? }`。形状的深校验交给图库（它还要落盘）。 */
function readCreateChartArgs(
  payload: unknown,
): { ok: true; args: CreateChartArgs } | { ok: false; message: string } {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    return { ok: false, message: '请求体必须是 JSON 对象' };
  }
  const record = payload as { name?: unknown; document?: unknown; origin?: unknown };
  if (record.name !== undefined && (typeof record.name !== 'string' || record.name.trim() === '')) {
    return { ok: false, message: 'name 必须是非空字符串' };
  }
  if (record.document !== undefined && (typeof record.document !== 'object' || record.document === null || Array.isArray(record.document))) {
    return { ok: false, message: 'document 必须是对象' };
  }
  if (record.origin !== undefined && (typeof record.origin !== 'object' || record.origin === null || Array.isArray(record.origin))) {
    return { ok: false, message: 'origin 必须是对象' };
  }
  return {
    ok: true,
    args: {
      ...(record.name === undefined ? {} : { name: record.name as string }),
      ...(record.document === undefined ? {} : { document: record.document as ChartDocument }),
      ...(record.origin === undefined ? {} : { origin: record.origin as ChartOrigin }),
    },
  };
}

/** POST /charts。 */
async function createChart(
  req: HttpRequestLike,
  res: HttpResponseLike,
  charts: ChartsStore,
  bodyPromise: Promise<BodyResult>,
  log: InvestLogger,
): Promise<void> {
  const payload = await readJsonPayload(req, res, bodyPromise);
  if (!payload.ok) return;
  const args = readCreateChartArgs(payload.payload);
  if (!args.ok) {
    sendJson(res, 400, { code: 'bad-args', message: args.message });
    return;
  }
  try {
    const created = await charts.create(args.args, agentSessionOf(req));
    sendJson(res, 201, { slug: created.slug });
  } catch (error) {
    if (error instanceof ChartsError) {
      // 「文件比我们新」表示版本对不上 —— 409 才让人知道该升级。
      sendJson(res, error.code === 'not-implemented' ? 409 : 400, {
        code: error.code,
        message: error.message,
      });
      return;
    }
    log.warn(`建图失败:${describeError(error)}`);
    sendJson(res, 500, {
      code: 'not-implemented',
      message: `建图失败:${describeError(error)}`,
    });
  }
}

/** GET|HEAD /charts/:slug。 */
async function serveChartOfSlug(
  req: HttpRequestLike,
  res: HttpResponseLike,
  charts: ChartsStore,
  slug: string,
  log: InvestLogger,
): Promise<void> {
  const store = await charts.open(slug);
  if (store === undefined) {
    sendJson(res, 404, { code: 'unknown-chart', message: `没有这张图:${slug}` });
    return;
  }
  await serveDocument(req, res, store, log);
}

/** POST /charts/:slug。 */
async function commitChartOfSlug(
  req: HttpRequestLike,
  res: HttpResponseLike,
  charts: ChartsStore,
  slug: string,
  extras: InvestHandlerExtras | undefined,
  bodyPromise: Promise<BodyResult>,
  log: InvestLogger,
): Promise<void> {
  const gate = checkEpoch(req, extras);
  if (!gate.ok) {
    sendJson(res, gate.status, { code: gate.code, message: gate.message });
    return;
  }
  const store = await charts.open(slug);
  if (store === undefined) {
    sendJson(res, 404, { code: 'unknown-chart', message: `没有这张图:${slug}` });
    return;
  }
  await commitDocument(req, res, store, bodyPromise, log);
}

/** PUT /charts/:slug（整份替换；导入更新/云端更新用）。 */
async function replaceChartOfSlug(
  req: HttpRequestLike,
  res: HttpResponseLike,
  charts: ChartsStore,
  slug: string,
  extras: InvestHandlerExtras | undefined,
  bodyPromise: Promise<BodyResult>,
  log: InvestLogger,
): Promise<void> {
  const gate = checkEpoch(req, extras);
  if (!gate.ok) {
    sendJson(res, gate.status, { code: gate.code, message: gate.message });
    return;
  }
  const payload = await readJsonPayload(req, res, bodyPromise);
  if (!payload.ok) return;
  const raw = typeof payload.payload === 'object' && payload.payload !== null && !Array.isArray(payload.payload)
    ? payload.payload as { document?: unknown; baseRevision?: unknown }
    : undefined;
  const baseRevision = raw?.baseRevision;
  if (raw?.document === undefined || typeof raw.document !== 'object' || raw.document === null || Array.isArray(raw.document)) {
    sendJson(res, 400, { code: 'bad-args', message: 'document 必须是对象' });
    return;
  }
  if (typeof baseRevision !== 'number' || !Number.isInteger(baseRevision) || baseRevision < 0) {
    sendJson(res, 400, { code: 'bad-args', message: 'baseRevision 必须是非负整数' });
    return;
  }
  let result: CommitResult | undefined;
  try {
    result = await charts.replace(slug, raw.document as ChartDocument, baseRevision);
  } catch (error) {
    log.warn(`替换图表失败:${describeError(error)}`);
    sendJson(res, 500, { code: 'not-implemented', message: `替换失败:${describeError(error)}` });
    return;
  }
  if (result === undefined) {
    sendJson(res, 404, { code: 'unknown-chart', message: `没有这张图:${slug}` });
    return;
  }
  if (result.ok) {
    sendJson(res, 200, { revision: result.revision });
    return;
  }
  if (result.code === 'stale-revision') {
    sendJson(res, 409, { code: 'stale-revision', revision: result.revision });
    return;
  }
  sendJson(res, result.code === 'not-implemented' ? 409 : 400, { code: result.code, message: result.message });
}

/** PATCH /charts/:slug（只改 name，不动目录）。 */
async function renameChartOfSlug(
  req: HttpRequestLike,
  res: HttpResponseLike,
  charts: ChartsStore,
  slug: string,
  extras: InvestHandlerExtras | undefined,
  bodyPromise: Promise<BodyResult>,
): Promise<void> {
  const gate = checkEpoch(req, extras);
  if (!gate.ok) {
    sendJson(res, gate.status, { code: gate.code, message: gate.message });
    return;
  }
  const payload = await readJsonPayload(req, res, bodyPromise);
  if (!payload.ok) return;
  const raw = payload.payload;
  const name = typeof raw === 'object' && raw !== null && !Array.isArray(raw)
    ? (raw as { name?: unknown }).name
    : undefined;
  if (typeof name !== 'string') {
    sendJson(res, 400, { code: 'bad-args', message: 'name 必须是字符串' });
    return;
  }
  // 空名字是合法输入：留空表示显示名跟随标的，见 ChartDocument.name。
  const result = await charts.rename(slug, name.trim());
  if (result === undefined) {
    sendJson(res, 404, { code: 'unknown-chart', message: `没有这张图:${slug}` });
    return;
  }
  sendJson(res, 200, result);
}

/** DELETE /charts/:slug（搬进回收站，不是删掉）。 */
async function removeChartOfSlug(
  req: HttpRequestLike,
  res: HttpResponseLike,
  charts: ChartsStore,
  slug: string,
  extras: InvestHandlerExtras | undefined,
): Promise<void> {
  const gate = checkEpoch(req, extras);
  if (!gate.ok) {
    sendJson(res, gate.status, { code: gate.code, message: gate.message });
    return;
  }
  const removed = await charts.remove(slug);
  if (!removed) {
    sendJson(res, 404, { code: 'unknown-chart', message: `没有这张图:${slug}` });
    return;
  }
  sendJson(res, 200, { slug });
}

/** PUT /charts/active：写「开着哪些 tab + 当前是哪个」。 */
async function setActiveChart(
  req: HttpRequestLike,
  res: HttpResponseLike,
  charts: ChartsStore,
  extras: InvestHandlerExtras | undefined,
  bodyPromise: Promise<BodyResult>,
): Promise<void> {
  const gate = checkEpoch(req, extras);
  if (!gate.ok) {
    sendJson(res, gate.status, { code: gate.code, message: gate.message });
    return;
  }
  const payload = await readJsonPayload(req, res, bodyPromise);
  if (!payload.ok) return;
  if (typeof payload.payload !== 'object' || payload.payload === null || Array.isArray(payload.payload)) {
    sendJson(res, 400, { code: 'bad-args', message: '请求体必须是 JSON 对象' });
    return;
  }
  const record = payload.payload as { active?: unknown; open?: unknown };
  if (record.active !== null && typeof record.active !== 'string') {
    sendJson(res, 400, { code: 'bad-args', message: 'active 必须是字符串或 null' });
    return;
  }
  if (record.open !== undefined && (!Array.isArray(record.open) || record.open.some((one) => typeof one !== 'string'))) {
    sendJson(res, 400, { code: 'bad-args', message: 'open 必须是字符串数组' });
    return;
  }
  const open = record.open as string[] | undefined;
  /*
   * active 必须在**这次请求声明的** open 里（没声明就按现状的 open 判）。
   * 未知 slug 是另一回事：它只被丢掉，不算参数错 —— 索引是可重建的投影，
   * 一个已经删掉的 tab 不该让整个切换失败。
   */
  const sessionId = agentSessionOf(req);
  const known = open ?? (await charts.list(sessionId)).open;
  if (typeof record.active === 'string' && !known.includes(record.active)) {
    sendJson(res, 400, { code: 'bad-args', message: 'active 必须在 open 里' });
    return;
  }
  const index = await charts.setActive({
    active: record.active as string | null,
    ...(open === undefined ? {} : { open }),
  }, sessionId);
  sendJson(res, 200, index);
}

/**
 * 组装 `/onboarding` 的响应。状态、答案与 skill 可用性一次说完 —— 客户端据此
 * 决定弹不弹、prompt 用正常版还是降级版。
 * @param state - 读到的引导状态。
 * @param extras - 可选的 skill 可用性。
 * @returns 响应体。
 */
async function onboardingBody(
  state: import('./shared/onboarding.ts').OnboardingState,
  extras: InvestHandlerExtras | undefined,
): Promise<Record<string, unknown>> {
  let profile: unknown;
  try {
    profile = await extras?.onboarding?.()?.readProfile();
  } catch {
    profile = undefined;
  }
  return {
    status: state.status,
    ...(state.answers === undefined ? {} : { answers: state.answers }),
    ...(state.templates === undefined ? {} : { templates: state.templates }),
    skill: extras?.skillAvailable?.() === true ? 'registered' : 'unavailable',
    ...(profile === undefined ? {} : { profile }),
  };
}

/** GET|HEAD /profile。 */
async function serveProfile(res: HttpResponseLike, extras: InvestHandlerExtras | undefined): Promise<void> {
  const store = extras?.onboarding?.();
  if (store === undefined) {
    sendJson(res, 503, { code: 'not-implemented', message: '这个部署没有接上画像存储。' });
    return;
  }
  try {
    sendJson(res, 200, { profile: (await store.readProfile()) ?? null });
  } catch (error) {
    sendJson(res, 500, { code: 'script-error', message: `读取画像失败:${describeError(error)}` });
  }
}

/** PUT /profile。 */
async function writeProfileRoute(
  req: HttpRequestLike,
  res: HttpResponseLike,
  extras: InvestHandlerExtras | undefined,
  log: InvestLogger,
): Promise<void> {
  const store = extras?.onboarding?.();
  if (store === undefined) {
    sendJson(res, 503, { code: 'not-implemented', message: '这个部署没有接上画像存储。' });
    return;
  }
  const parsed = await readJsonPayload(req, res, readBody(req));
  if (!parsed.ok) return;
  const input = typeof parsed.payload === 'object' && parsed.payload !== null
    ? parsed.payload as Record<string, unknown>
    : {};
  try {
    const profile = await store.writeProfile(input['profile'] as import('./shared/onboarding.ts').InvestmentProfile);
    sendJson(res, 200, { profile });
  } catch (error) {
    if (error instanceof TypeError) {
      sendJson(res, 400, { code: 'bad-args', message: error.message });
      return;
    }
    log.warn(`写入画像失败:${describeError(error)}`);
    sendJson(res, 500, { code: 'script-error', message: `写入画像失败:${describeError(error)}` });
  }
}

/** GET|HEAD /onboarding。 */
async function serveOnboarding(res: HttpResponseLike, extras: InvestHandlerExtras | undefined): Promise<void> {
  const store = extras?.onboarding?.();
  if (store === undefined) {
    sendJson(res, 503, { code: 'not-implemented', message: '这个部署没有接上引导状态存储。' });
    return;
  }
  try {
    sendJson(res, 200, await onboardingBody(await store.readOnboarding(), extras));
  } catch (error) {
    sendJson(res, 500, { code: 'script-error', message: `读取引导状态失败:${describeError(error)}` });
  }
}

/** PUT /onboarding。 */
async function writeOnboarding(
  req: HttpRequestLike,
  res: HttpResponseLike,
  extras: InvestHandlerExtras | undefined,
  log: InvestLogger,
): Promise<void> {
  const store = extras?.onboarding?.();
  if (store === undefined) {
    sendJson(res, 503, { code: 'not-implemented', message: '这个部署没有接上引导状态存储。' });
    return;
  }
  const parsed = await readJsonPayload(req, res, readBody(req));
  if (!parsed.ok) return;
  const input = typeof parsed.payload === 'object' && parsed.payload !== null
    ? parsed.payload as Record<string, unknown>
    : {};
  const status = input['status'];
  if (status !== 'started' && status !== 'dismissed') {
    sendJson(res, 400, { code: 'bad-args', message: 'status 只能是 started 或 dismissed。' });
    return;
  }
  const answers = input['answers'] as import('./shared/onboarding.ts').OnboardingAnswers | undefined;
  const rawTemplates = input['templates'];
  if (rawTemplates !== undefined && !Array.isArray(rawTemplates)) {
    sendJson(res, 400, { code: 'bad-args', message: 'templates 必须是数组。' });
    return;
  }
  const templates = rawTemplates as import('./shared/onboarding.ts').OnboardingTemplate[] | undefined;
  try {
    const state = await store.writeOnboarding({
      status,
      ...(answers === undefined ? {} : { answers }),
      ...(templates === undefined ? {} : { templates }),
    });
    sendJson(res, 200, await onboardingBody(state, extras));
  } catch (error) {
    if (error instanceof TypeError) {
      sendJson(res, 400, { code: 'bad-args', message: error.message });
      return;
    }
    log.warn(`写入引导状态失败:${describeError(error)}`);
    sendJson(res, 500, { code: 'script-error', message: `写入引导状态失败:${describeError(error)}` });
  }
}

/** GET|HEAD /settings。 */
async function serveSettings(
  req: HttpRequestLike,
  res: HttpResponseLike,
  extras: InvestHandlerExtras | undefined,
  log: InvestLogger,
): Promise<void> {
  let store: SettingsStore | undefined;
  try {
    store = await extras?.settings?.(sessionHintOf(req));
  } catch (error) {
    sendJson(res, 500, {
      code: 'not-implemented',
      message: `设置存储不可用:${describeError(error)}`,
    });
    return;
  }
  if (store === undefined) {
    sendJson(res, 503, {
      code: 'not-implemented',
      message: '设置存储不可用:本部署没有接上 settings.json。',
    });
    return;
  }
  let settings: InvestSettings;
  try {
    settings = await store.read();
  } catch (error) {
    // 存储契约是「读失败回默认值」;能走到这里说明实现违约,但仍然要给一句人话。
    log.warn(`读取设置失败:${describeError(error)}`);
    sendJson(res, 500, {
      code: 'not-implemented',
      message: `设置读取失败:${describeError(error)}`,
    });
    return;
  }
  sendJson(res, 200, { settings });
}

/** PUT /settings。 */
async function writeSettings(
  req: HttpRequestLike,
  res: HttpResponseLike,
  extras: InvestHandlerExtras | undefined,
  log: InvestLogger,
): Promise<void> {
  const hints = sessionHintOf(req);
  /*
   * body 监听**先注册**再解析工作区:理由与 `commitChart` 相同 —— 工作区解析是
   * 异步的,而分片由事件循环投递,先 await 会丢早到的数据。
   */
  const bodyPromise = readBody(req);
  let store: SettingsStore | undefined;
  try {
    store = await extras?.settings?.(hints);
  } catch (error) {
    sendJson(res, 500, {
      code: 'not-implemented',
      message: `设置存储不可用:${describeError(error)}`,
    });
    return;
  }
  if (store === undefined) {
    sendJson(res, 503, {
      code: 'not-implemented',
      message: '设置存储不可用:本部署没有接上 settings.json。',
    });
    return;
  }
  const body = await bodyPromise;
  if (body.status === 'too-large') {
    sendJson(res, 413, { code: 'payload-too-large', message: '请求体超过 1 MB。' });
    // 先回 413 再断:反过来客户端只看得到一次无法解释的连接中断。
    req.destroy?.();
    return;
  }
  if (body.status === 'unreadable') {
    sendJson(res, 400, {
      code: 'bad-args',
      message: '请求体读不出来(连接中断,或没有 body)。',
    });
    return;
  }
  let payload: unknown;
  try {
    payload = JSON.parse(body.text);
  } catch {
    sendJson(res, 400, { code: 'bad-args', message: '请求体不是合法 JSON。' });
    return;
  }
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    sendJson(res, 400, { code: 'bad-args', message: '设置必须是 JSON 对象。' });
    return;
  }
  try {
    const settings = await store.write(payload);
    sendJson(res, 200, { settings });
  } catch (error) {
    // 落盘失败(权限/磁盘满)。原因只在这里看得见,所以带上。
    log.warn(`设置保存失败:${describeError(error)}`);
    sendJson(res, 500, {
      code: 'not-implemented',
      message: `设置保存失败:${describeError(error)}`,
    });
  }
}

/**
 * POST /settings/proxy-test。
 *
 * 只测**请求体里那一份**代理草稿,不读也不写 settings.json:用户还没保存就点
 * 「测试」是正常动作,先落盘再测会让一次失败的测试改掉他的配置。
 */
async function testSettingsProxy(
  req: HttpRequestLike,
  res: HttpResponseLike,
  log: InvestLogger,
): Promise<void> {
  const body = await readBody(req);
  if (body.status === 'too-large') {
    sendJson(res, 413, { code: 'payload-too-large', message: '请求体超过 1 MB。' });
    req.destroy?.();
    return;
  }
  if (body.status === 'unreadable') {
    sendJson(res, 400, { code: 'bad-args', message: '请求体读不出来。' });
    return;
  }
  let payload: unknown;
  try {
    payload = JSON.parse(body.text);
  } catch {
    sendJson(res, 400, { code: 'bad-args', message: '请求体不是合法 JSON。' });
    return;
  }
  const raw = typeof payload === 'object' && payload !== null && !Array.isArray(payload)
    ? payload as Record<string, unknown>
    : {};
  const url = typeof raw['url'] === 'string' ? raw['url'].trim() : '';
  const enabled = raw['enabled'] !== false;
  if (!isHttpUrl(url)) {
    sendJson(res, 400, { code: 'bad-args', message: '代理地址必须是 http(s) URL。' });
    return;
  }
  const proxy: ProxySettings = { enabled, url };
  const result = await testProxyConnection(proxy, { warn: (message) => log.warn(message) });
  sendJson(res, 200, result);
}

/**
 * 发一条错误响应,信封**按路径**选。
 *
 * `/chart` 用扁平 `{ code, message }`(与它的 200/409 是同一套);health/stages 保持
 * 既有的 `{ error: { code, message } }`。按路径而不是按状态码/调用点来选:403 与 405
 * 发生在路由分派**之前**,按调用点写一定会漏,而状态码本身不表达"哪个接口"。
 * @param res - 响应面。
 * @param route - 已经归一化过的路径。
 * @param status - HTTP 状态。
 * @param code - 失败码。
 * @param message - 可读说明。
 */
function sendError(
  res: HttpResponseLike,
  route: string,
  status: number,
  code: string,
  message: string,
): void {
  if (route === '/charts' || route.startsWith('/charts/')
    || route === '/settings' || route === '/update-check' || route === '/onboarding' || route === '/profile'
    || route === '/actions' || route.startsWith('/actions/')
    || route === '/detail' || route.startsWith('/detail/')
    || route === '/lake' || route.startsWith('/lake/')
    || route === '/provider-config' || route.startsWith('/provider-config/')
    || route === '/watchlist' || route.startsWith('/watchlist/')
    || route === '/outbox' || route.startsWith('/outbox/')) {
    sendJson(res, status, { code, message });
    return;
  }
  sendJson(res, status, { error: { code, message } });
}

/**
 * /dsh-invest/* 的处理器。
 *
 * 路由表:
 *  · GET|HEAD /dsh-invest/health → 存活 + 构建时间戳 + 阶段数 + 生效偏好;
 *  · GET|HEAD /dsh-invest/stages → 完整阶段模型(双语,见文件头的 locale 协议);
 *  · GET|HEAD /dsh-invest/sources → 插件数据源清单(`{ sources }`,ETag + 60 秒);
 *  · GET|HEAD /dsh-invest/sources/:id → 单个源(同一份投影,只含这一条);
 *  · GET|HEAD /dsh-invest/actions → `{ apiVersion, host, actions }`(只含宿主侧动作);
 *  · POST     /dsh-invest/actions/:name → `ActionResult`(CLI 派发宿主动作);
 *  · GET|HEAD /dsh-invest/chart  → `{ document, revision, source }`;
 *  · POST     /dsh-invest/chart  → `{ revision } | 409 | 400 | 413 | 500`;
 *  · GET|HEAD /dsh-invest/data/:venue/bars → `{ bars, asOf }`(接上 feed 时);
 *  · GET|HEAD /dsh-invest/datasets → dataset 目录;`GET /datasets/:id?params=` 读一份;
 *  · GET|HEAD /dsh-invest/data/:venue/calendar → `{ windows }`(开市窗口);
 *  · GET|HEAD /dsh-invest/browser-probe?url= → `{ probe }`(目标站点能否被 iframe 内嵌);
 *  · 其余 → 404,响应里列出可用路由(免得下一个人靠猜)。
 *
 * `/chart`(等磁盘)与 `/data/...`(等上游)
 * 是异步的;其余路径在任何 `await` 之前就 `end()`。行情分派里的 `await` 只对
 * `/data/` 路径执行,所以同步调用本处理器的既有代码(用例、`scripts/verify.mjs`)
 * 看到的行为不变。
 * @param prefs - 解析后的入口偏好(健康检查里回报**生效值**,便于诊断
 *   「我在设置里改了,到底有没有生效」)。
 * @param storageStatus - 存储状态读取面(可选)。
 * @param extras - 文档存储等可选依赖。
 * @returns 路由处理器。
 */
export function createInvestHandler(
  prefs: InvestPrefs,
  storageStatus?: () => StorageStatus,
  extras?: InvestHandlerExtras,
): (req: HttpRequestLike, res: HttpResponseLike) => void | Promise<void> {
  const log = createLogger(extras?.log, 'dsh-invest');
  /** `/sources` 的整份 JSON:按注册 revision 失效,浏览器 60 秒内直接用缓存。 */
  let sourcesBody: { revision: number; body: string } | undefined;
  return async (req, res) => {
    const method = (req.method ?? 'GET').toUpperCase();
    // req.url 通常是路由前缀之后的相对路径(宿主已按前缀派发),但两种形态都容错:
    // 有的载体给全路径,有的带 query。先归一化路径只是为了**选信封**,门仍然在最前面。
    const raw = req.url ?? '/';
    const relative = raw.startsWith(ROUTE_PREFIX) ? raw.slice(ROUTE_PREFIX.length) : raw;
    const path = relative.split('?')[0] ?? '';
    const route = path === '' ? '/' : path;
    // 门在最前面:连"这个方法支不支持"都不该告诉非本机调用方。
    if (!isLoopback(req)) {
      sendError(res, route, 403, 'forbidden', 'dsh-invest 路由只允许本机访问。');
      return;
    }

    /*
     * 客户端诊断落盘:`POST /client-log`。
     *
     * 排在鉴权门之后、其它分派之前 —— 它必须是最早能用的那条，因为它要记录的
     * 正是「其它东西还没跑起来」的场景（WS 连不上、ready 没到、display 没收到）。
     * 没有 `client` 就回 503，不假装写过 —— 一个说谎的诊断口比没有更糟。
     */
    if (route === '/client-log') {
      if (method !== 'POST') {
        sendError(res, route, 405, 'method-not-allowed', '只接受 POST。');
        return;
      }
      if (extras?.client === undefined) {
        sendError(res, route, 503, 'not-implemented', '这个部署没有接客户端日志。');
        return;
      }
      let payload: unknown;
      try {
        payload = await readClientLogBody(req);
      } catch (error) {
        sendError(res, route, 400, 'bad-request', `读不到请求体:${describeError(error)}`);
        return;
      }
      try {
        /*
         * 兼容两种信封：单条 `{kind:'diag',…}` 与批量 `{ entries: [...] }`。
         * 批量是客户端把同一拍的高频诊断合成一个请求；逐条落盘，日志行形状不变。
         */
        const entries = Array.isArray(payload)
          ? payload
          : typeof payload === 'object' && payload !== null && Array.isArray((payload as { entries?: unknown }).entries)
            ? (payload as { entries: readonly unknown[] }).entries
            : [payload];
        for (const entry of entries) await extras.client(sessionHintOf(req), entry);
      } catch (error) {
        sendError(res, route, 500, 'internal', `写日志失败:${describeError(error)}`);
        return;
      }
      sendJson(res, 200, { ok: true });
      return;
    }
    /*
     * 内嵌探测：浏览器页打开一个外部链接之前问一次「这个站点允许被内嵌吗」。
     *
     * 拒绝内嵌的站点在 iframe 里只给一片空白，没有任何可捕获的错误，所以判据
     * 只能由 host 读响应头（`x-frame-options` / `frame-ancestors`）拿到。只读头、
     * 不读体；loopback 与非法地址在这里就拒（`browserUrlOf` 与页面共用）。
     */
    if (route === '/browser-probe') {
      if (method !== 'GET' && method !== 'HEAD') {
        sendError(res, route, 405, 'method-not-allowed', '只接受 GET。');
        return;
      }
      if (extras?.browserProbe === undefined) {
        sendError(res, route, 503, 'not-implemented', '这个部署没有接内嵌探测。');
        return;
      }
      const rawUrl = new URL(raw, 'http://localhost').searchParams.get('url') ?? '';
      const target = browserUrlOf(rawUrl);
      if (target.kind !== 'ok') {
        sendError(res, route, 400, 'bad-request', `不能探测这个地址(${target.reason})。`);
        return;
      }
      sendJson(res, 200, { ok: true, probe: await extras.browserProbe(rawUrl) });
      return;
    }
    /*
     * 行情路由在方法门之前分派,但**只在 data 路径上 await**:把它对每个请求都
     * `await` 一次,连 `/health` 都会晚一个微任务才写响应 —— 而同步调用本处理器的
     * 既有代码(用例、verify.mjs)拿到的是「还没写」的替身。
     */    /*
     * 只读遥测快照。与 `/health` 同一条门:loopback 才答,且不缓存。
     * 没有 extras.telemetry 的部署(单测直接构造处理器)回 503,不假装有一份空账本。
     */
    if (route === '/telemetry') {
      if (method !== 'GET' && method !== 'HEAD') {
        sendError(res, route, 405, 'method-not-allowed', '只接受 GET。');
        return;
      }
      if (extras?.telemetry === undefined) {
        sendError(res, route, 503, 'not-implemented', '这个部署没有接观测层。');
        return;
      }
      let limit = 200;
      try {
        const rawLimit = new URL(raw, 'http://localhost').searchParams.get('limit');
        const parsed = rawLimit === null ? Number.NaN : Number(rawLimit);
        if (Number.isFinite(parsed)) limit = Math.min(Math.max(Math.trunc(parsed), 1), 500);
      } catch {
        /* 坏 URL 用默认条数 */
      }
      sendJson(res, 200, { ok: true, ...extras.telemetry(limit) });
      return;
    }
    /*
     * 行情路由在方法门之前分派,但**只在 data 路径上 await**:把它对每个请求都
     * `await` 一次,连 `/health` 都会晚一个微任务才写响应 —— 而同步调用本处理器的
     * 既有代码(用例、verify.mjs)拿到的是「还没写」的替身。
     */
    if (route === '/router/hub') {
      if (method !== 'GET' && method !== 'HEAD') {
        // 与 `handleRouterRoute` 的 405 同口径：路由层挡下的坏请求也要计数。
        const stats = extras?.routerStats?.();
        if (stats !== undefined) stats.errors['bad-args'] = (stats.errors['bad-args'] ?? 0) + 1;
        sendError(res, route, 405, 'method-not-allowed', '只接受 GET。');
        return;
      }
      if (extras?.hubStats === undefined) {
        // 没有 Hub 的部署（内核单独装配）不该假报一份空账本。
        sendError(res, route, 503, 'not-implemented', '这个部署没有接 Hub。');
        return;
      }
      sendJson(res, 200, { ok: true, data: extras.hubStats(), asOf: Date.now() });
      return;
    }

    if (route.startsWith('/router/')) {
      let routerFeed: HostFeed;
      try {
        routerFeed = typeof extras?.feed === 'function'
          ? await extras.feed(sessionHintOf(req))
          : extras?.feed as HostFeed;
      } catch (error) {
        sendError(res, route, 502, 'upstream-error', `行情配置不可用:${describeError(error)}`);
        return;
      }
      if (routerFeed === undefined) {
        sendError(res, route, 502, 'upstream-error', '行情配置不可用(宿主没有接上 feed)');
        return;
      }
      const directory = extras?.investDirectory;
      if (directory === undefined) {
        sendError(res, route, 502, 'upstream-error', 'Router 目录不可用(宿主没有接上 investDirectory)');
        return;
      }
      const router = createInvestRouter({
        directory,
        feed: routerFeed,
        ...(extras?.watchIntraday === undefined ? {} : { watchIntraday: extras.watchIntraday }),
        ...(extras?.hub === undefined ? {} : { hub: extras.hub }),
        ...(extras?.routerStats === undefined ? {} : { stats: extras.routerStats() }),
        ...(extras?.barSelection === undefined ? {} : { selection: extras.barSelection }),
        ...(extras?.quotes === undefined ? {} : { quotes: extras.quotes }),
        ...(typeof sessionHintOf(req).workspace === 'string'
          ? { workspace: sessionHintOf(req).workspace as string }
          : {}),
      });
      if (await handleRouterRoute({ ...req, url: relative }, res, router)) return;
    }

    if (extras?.catalog !== undefined && (route === '/catalog' || route.startsWith('/catalog/'))) {
      let catalog: CatalogRouteDeps | undefined;
      try {
        catalog = await extras.catalog(sessionHintOf(req));
      } catch (error) {
        sendError(res, route, 502, 'upstream-error', `目录索引不可用:${describeError(error)}`);
        return;
      }
      if (catalog === undefined) {
        sendError(res, route, 503, 'unavailable', '这个部署没有接标的目录索引。');
        return;
      }
      if (await handleCatalogRoute(req, res, route, catalog)) return;
    }

    if (extras?.feed !== undefined && route.startsWith('/data/')) {
      let feed: HostFeed;
      try {
        feed = typeof extras.feed === 'function' ? await extras.feed(sessionHintOf(req)) : extras.feed;
      } catch (error) {
        sendError(res, route, 502, 'upstream-error', `行情配置不可用:${describeError(error)}`);
        return;
      }
      /*
       * `/data/:venue/*` 是 Router 的 unary 门面：bars 走 `router.history`（选源/
       * 参数校验/错误码与 `/router/history` 同一份；`/data` 不消费 source/gaps，
       * 空区间仍是 200），symbols / tickers / symbolInfo / calendar 走 Router 的
       * 同名读方法。契约层不认识的旧周期原样回落。
       */
      const dataFeed = extras?.investDirectory === undefined
        ? feed
        : createRouterQueryFacade(createInvestRouter({
          directory: extras.investDirectory,
          feed,
          ...(extras.hub === undefined ? {} : { hub: extras.hub }),
          ...(extras.routerStats === undefined ? {} : { stats: extras.routerStats() }),
          ...(extras.barSelection === undefined ? {} : { selection: extras.barSelection }),
          ...(typeof sessionHintOf(req).workspace === 'string'
            ? { workspace: sessionHintOf(req).workspace as string }
            : {}),
        }), feed);
      // 路由层挡下的失败（缺 ticker/坏 limit）也进 `/health.errors`，与 `/router/*` 同口径。
      const noteRouteError = (code: FeedErrorCode): void => {
        const stats = extras?.routerStats?.();
        if (stats !== undefined) stats.errors[code] = (stats.errors[code] ?? 0) + 1;
      };
      if (await handleBarsRoute(req, res, dataFeed, undefined, noteRouteError)) return;
    }
    if (route === '/detail-chart' || route.startsWith('/detail-chart/')) {
      if (extras?.detailChart === undefined) {
        sendError(res, route, 503, 'not-implemented', '这个部署没有接详情图表状态库。');
        return;
      }
      const method = (req.method ?? 'GET').toUpperCase();
      const segments = route.split('/').filter((one) => one !== '');
      if (segments.length !== 3 || segments[0] !== 'detail-chart') {
        sendError(res, route, 404, 'not-found', '未知的详情图表接口。');
        return;
      }
      const decode = (value: string): string | undefined => {
        try { return decodeURIComponent(value); } catch { return undefined; }
      };
      const venue = decode(segments[1] as string);
      const ticker = decode(segments[2] as string);
      if (venue === undefined || ticker === undefined || venue.trim() === '' || ticker.trim() === '') {
        sendError(res, route, 400, 'bad-args', 'venue/ticker 不能为空。');
        return;
      }
      const market = (new URL(req.url ?? '/', 'http://localhost').searchParams.get('market') ?? '').trim();
      const store = await extras.detailChart(sessionHintOf(req));
      const instrument = market === '' ? `${venue}:${ticker}` : `${venue}:${market}:${ticker}`;
      if (method === 'GET' || method === 'HEAD') {
        let found: ReturnType<DetailChartStore['read']>;
        try {
          found = store.read(instrument);
        } catch (error) {
          sendError(res, route, 400, 'bad-args', `详情图表状态读不出来:${describeError(error)}`);
          return;
        }
        if (found === undefined) {
          sendJson(res, 404, { ok: false, code: 'not-found', message: '这只标的还没有详情图表状态。' });
          return;
        }
        sendJson(res, 200, { ok: true, state: found.state, updatedAt: found.updatedAt });
        return;
      }
      if (method !== 'PUT') {
        sendError(res, route, 405, 'method-not-allowed', '只接受 GET / PUT。');
        return;
      }
      const parsed = await readJsonPayload(req, res, readBody(req));
      if (!parsed.ok) return;
      const payload = parsed.payload;
      const state = typeof payload === 'object' && payload !== null && !Array.isArray(payload)
        ? (payload as { state?: unknown }).state
        : undefined;
      if (state === undefined) {
        sendError(res, route, 400, 'bad-args', '请求体必须带 state。');
        return;
      }
      try {
        const saved = store.write(instrument, state);
        sendJson(res, 200, { ok: true, updatedAt: saved.updatedAt });
      } catch (error) {
        sendError(res, route, 400, 'bad-args', `详情图表状态写不进去:${describeError(error)}`);
      }
      return;
    }
    if (route === '/detail' || route.startsWith('/detail/')) {
      if (extras?.detail === undefined) {
        sendError(res, route, 503, 'not-implemented', '这个部署没有接详情数据面。');
        return;
      }
      if (await handleDetailRoute(req, res, route, extras.detail, sessionHintOf(req))) return;
      sendError(res, route, 404, 'not-found', '未知的详情接口。');
      return;
    }
    if (route === '/lake' || route.startsWith('/lake/')) {
      if (extras?.lake === undefined) {
        sendError(res, route, 503, 'not-implemented', '这个部署没有行情湖。');
        return;
      }
      const lakeDeps = await extras.lake(sessionHintOf(req));
      if (lakeDeps === undefined) {
        sendError(res, route, 503, 'not-implemented', '这个部署没有行情湖。');
        return;
      }
      if (await handleLakeRoute(req, res, route, lakeDeps)) return;
      sendError(res, route, 404, 'not-found', '未知的行情湖接口。');
      return;
    }
    /*
     * outbox：消息中心。与自选同一条分派表；服务缺席只回 503，不让整个处理器
     * 起不来（精简装配与单测替身）。
     */
    if (route === '/outbox' || route.startsWith('/outbox/')) {
      if (extras?.outbox === undefined) {
        sendError(res, route, 503, 'not-implemented', '这个部署没有接消息中心。');
        return;
      }
      await handleOutboxRoute(req, res, route, { service: extras.outbox });
      return;
    }
    /*
     * 自选:前缀已经由本处理器接住,所以它不能再注册一条 `/watchlist` 前缀
     * (webServer 的同一路径注册两次会冲突/丢失一条)。分派放在这里,与其它
     * 子路径同一张路由表。
     */
    if (route === '/watchlist' || route.startsWith('/watchlist/')) {
      if (extras?.watchlist === undefined || extras.watchlistScope === undefined) {
        sendError(res, route, 503, 'not-implemented', '这个部署没有接自选存储。');
        return;
      }
      await handleWatchlistRoute(req, res, route, {
        service: extras.watchlist,
        resolveScope: extras.watchlistScope,
        fieldCatalog: extras.watchlistFields,
      });
      return;
    }
    if (route === '/executor-sessions' || route.startsWith('/executor-sessions/')) {
      // pause/resume 已从生命周期移除；旧客户端拿到 404，而不是一个静默停掉的会话。
      if (/\/(pause|resume)$/.test(route)) {
        sendError(res, route, 404, 'not-found', '未知的执行会话路由。');
        return;
      }
      const controlRoute = /\/stop$/.test(route);
      const bodyPromise = method === 'POST' && !controlRoute ? readBody(req) : undefined;
      let body: unknown;
      if (bodyPromise !== undefined) {
        const parsed = await readJsonPayload(req, res, bodyPromise);
        if (!parsed.ok) return;
        body = parsed.payload;
      }
      const api = extras?.executorSessions === undefined ? undefined : await extras.executorSessions(sessionHintOf(req));
      if (api === undefined) {
        sendError(res, route, 503, 'not-implemented', '这个部署没有接执行会话。');
        return;
      }
      const handled = await createExecutorRouteHandler({
        api,
        ...(body === undefined ? {} : { body: () => Promise.resolve(body) }),
        newActionId: () => randomUUID(),
        onError: (error) => { log.warn(`executor session route failed:${describeError(error)}`); },
        decideApproval: async (id, actionId, outcome: 'approved' | 'rejected') => extras?.decideExecutorApproval === undefined
          ? false
          : extras.decideExecutorApproval(sessionHintOf(req), id, actionId, outcome),
        setApprovalPolicy: async (id, actionId, policy) => extras?.setExecutorApprovalPolicy === undefined
          ? false
          : extras.setExecutorApprovalPolicy(sessionHintOf(req), id, actionId, policy),
        controlSession: async (id) => extras?.controlExecutorSession === undefined
          ? false
          : extras.controlExecutorSession(sessionHintOf(req), id),
        ...(extras?.fireExecutorWebhook === undefined ? {} : {
          fireWebhook: (id: string, triggerId: string, input: { readonly headers: Readonly<Record<string, string | string[] | undefined>>; readonly body?: unknown }) =>
            extras.fireExecutorWebhook!(sessionHintOf(req), id, triggerId, input),
        }),
        readEquity: (id: string, query: EquityQuery) =>
          extras?.executorEquity === undefined
            ? Promise.resolve({ points: [], hasOlder: false })
            : extras.executorEquity(sessionHintOf(req), id, query),
        ...(extras?.executorOrderForm === undefined ? {} : {
          orderForm: (id: string, input: { readonly accountId: string; readonly ticker: string }) =>
            extras.executorOrderForm!(sessionHintOf(req), id, input),
        }),
        ...(extras?.executorOrderPreview === undefined ? {} : {
          orderPreview: (id: string, request: OrderFormPreviewRequest) =>
            extras.executorOrderPreview!(sessionHintOf(req), id, request),
        }),
      })(req, res as unknown as Parameters<ReturnType<typeof createExecutorRouteHandler>>[1], route);
      if (!handled) sendError(res, route, 404, 'not-found', '未知的执行会话路由。');
      return;
    }
    if (route === '/trading' || route.startsWith('/trading/')) {
      if (extras?.trading === undefined) {
        sendError(res, route, 503, 'not-implemented', '这个部署没有接交易运行时。');
        return;
      }
      const runtime = await extras.trading(sessionHintOf(req));
      const exchanges = extras.exchanges === undefined ? undefined : await extras.exchanges(sessionHintOf(req));
      const pluginSources = extras.pluginSources?.();
      const lakeDeps = extras.lake === undefined ? undefined : await extras.lake(sessionHintOf(req));
      await handleTradingRoute(req, res, route, runtime, {
        backtestEngines: extras?.backtestEngines,
        ...(exchanges === undefined ? {} : { exchanges }),
        ...(pluginSources === undefined ? {} : { sources: pluginSources }),
        ...(lakeDeps === undefined ? {} : { lake: lakeDeps }),
        /*
         * `/trading/state` 附带策略会话摘要：策略页只读这一个接口，会话归属来自
         * `strategies.json`，不再让列表自己去打 `/executor-sessions`。
         */
        ...(extras?.executorSessions === undefined ? {} : {
          sessionSummaries: async () => {
            const api = await extras.executorSessions!(sessionHintOf(req));
            return api?.list?.() ?? [];
          },
        }),
        ...(extras?.liveSession === undefined
          ? {}
          : { liveSession: (input) => extras.liveSession!(sessionHintOf(req), input) }),
        ...(extras?.liveSessionStatus === undefined
          ? {}
          : { liveSessionStatus: () => extras.liveSessionStatus!(sessionHintOf(req)) }),
      });
      return;
    }
    if (route === '/bootstrap') {
      if (method !== 'GET' && method !== 'HEAD') {
        sendError(res, route, 405, 'method-not-allowed', `不支持 ${method}。`);
        return;
      }
      await serveBootstrap(req, res, extras, log);
      return;
    }
    /*
     * 图库：`/charts` 与 `/charts/*`。
     *
     * 请求体监听必须先于任何 await（理由同 `/chart` 的 POST）；这里先注册，再解析
     * 工作区/图库，最后才分派。`/charts/active` 必须排在 `/charts/:slug` 之前 ——
     * 否则状态接口会被当成一张叫 active 的图。
     */
    if (route === '/charts' || route.startsWith('/charts/')) {
      /*
       * 图表页的回测入口。运行路由把图上策略、区间与行情写成一次可重放的
       * `backtest/<run>` 目录,再交给 `backtest.run` 的同一个执行体;详情路由
       * 按运行名读 `result.json`。两条都只读图文档与行情,不碰会话。
       */
      const backtestMatch = /^\/charts\/([^/]+)\/backtests(?:\/([^/]+))?(?:\/(commit))?$/.exec(route);
      if (backtestMatch !== null) {
        let slug: string;
        let run: string | undefined;
        const action = backtestMatch[3];
        try {
          slug = decodeURIComponent(backtestMatch[1] ?? '');
          run = backtestMatch[2] === undefined ? undefined : decodeURIComponent(backtestMatch[2]);
        } catch {
          sendError(res, route, 400, 'bad-args', 'slug 或运行名不是合法的 URL 编码。');
          return;
        }
        const workspaceOf = extras?.workspaceOf;
        const backtestOf = extras?.backtestFor;
        if (workspaceOf === undefined || backtestOf === undefined) {
          sendError(res, route, 503, 'not-implemented', '这个部署没有接回测执行体。');
          return;
        }
        const deps = {
          charts: async () => (extras?.charts === undefined ? undefined : extras.charts(sessionHintOf(req))),
          feed: async () => {
            const feed = extras?.feed;
            if (feed === undefined) return undefined;
            return typeof feed === 'function' ? feed(sessionHintOf(req)) : feed;
          },
          workspace: () => workspaceOf(sessionHintOf(req)),
          backtest: backtestOf,
        };
        if (action === 'commit') {
          if (run === undefined) {
            sendError(res, route, 400, 'bad-args', 'commit 缺少运行名。');
            return;
          }
          if (method !== 'POST') {
            sendError(res, route, 405, 'method-not-allowed', `不支持 ${method}。`);
            return;
          }
          const payload = await readJsonPayload(req, res, readBody(req));
          if (!payload.ok) return;
          const body = typeof payload.payload === 'object' && payload.payload !== null && !Array.isArray(payload.payload)
            ? payload.payload as Record<string, unknown>
            : {};
          try {
            const reply = await commitChartBacktest(deps, slug, run, { studyId: body['studyId'] });
            sendJson(res, reply.status, reply.body);
          } catch (error) {
            sendError(res, route, 500, 'internal-error', `记录没有完成:${describeError(error)}`);
          }
          return;
        }
        if (run === undefined) {
          if (method !== 'POST') {
            sendError(res, route, 405, 'method-not-allowed', `不支持 ${method}。`);
            return;
          }
          const payload = await readJsonPayload(req, res, readBody(req));
          if (!payload.ok) return;
          const body = typeof payload.payload === 'object' && payload.payload !== null && !Array.isArray(payload.payload)
            ? payload.payload as Record<string, unknown>
            : {};
          try {
            const reply = await runChartBacktest(deps, slug, {
              study: body['study'],
              stage: body['stage'],
              source: body['source'],
              inputs: body['inputs'],
              from: body['from'],
              to: body['to'],
            });
            sendJson(res, reply.status, reply.body);
          } catch (error) {
            sendError(res, route, 500, 'internal-error', `回测没有跑完:${describeError(error)}`);
          }
          return;
        }
        if (method !== 'GET' && method !== 'HEAD') {
          sendError(res, route, 405, 'method-not-allowed', `不支持 ${method}。`);
          return;
        }
        try {
          const reply = await readChartBacktest(deps, slug, run);
          sendJson(res, reply.status, reply.body);
        } catch (error) {
          sendError(res, route, 500, 'internal-error', `读不到这次回测:${describeError(error)}`);
        }
        return;
      }
      const writesBody = method === 'POST' || method === 'PUT' || method === 'PATCH';
      const bodyPromise = writesBody ? readBody(req) : undefined;
      const charts = extras?.charts === undefined ? undefined : await extras.charts(sessionHintOf(req));
      if (charts === undefined) {
        sendError(res, route, 503, 'not-implemented', CHARTS_UNAVAILABLE);
        return;
      }
      if (route === '/charts') {
        if (method === 'GET' || method === 'HEAD') return serveCharts(req, res, charts, log);
        if (method === 'POST' && bodyPromise !== undefined) return createChart(req, res, charts, bodyPromise, log);
        sendError(res, route, 405, 'method-not-allowed', `不支持 ${method}。`);
        return;
      }
      if (route === '/charts/explore') {
        if (method !== 'GET' && method !== 'HEAD') {
          sendError(res, route, 405, 'method-not-allowed', `不支持 ${method}。`);
          return;
        }
        const cloud = extras?.cloud?.();
        if (cloud === undefined) {
          sendJson(res, 503, {
            code: 'not-implemented',
            message: CLOUD_UNAVAILABLE,
          });
          return;
        }
        try {
          const layouts = await cloud.versions([]);
          // 只投影公开元数据：文档本体要等用户点「导入」时再取。
          sendJson(res, 200, {
            layouts: layouts.map(({ id, version, updatedAt }) => ({ id, version, updatedAt })),
          });
        } catch (error) {
          sendJson(res, 502, { code: 'upstream-error', message: `云端不可用:${describeError(error)}` });
        }
        return;
      }
      if (route === '/charts/active') {
        if (method === 'PUT' && bodyPromise !== undefined) {
          return setActiveChart(req, res, charts, extras, bodyPromise);
        }
        sendError(res, route, 405, 'method-not-allowed', `不支持 ${method}。`);
        return;
      }
      const slug = route.slice('/charts/'.length);
      if (method === 'GET' || method === 'HEAD') return serveChartOfSlug(req, res, charts, slug, log);
      if (method === 'POST' && bodyPromise !== undefined) {
        return commitChartOfSlug(req, res, charts, slug, extras, bodyPromise, log);
      }
      if (method === 'PUT' && bodyPromise !== undefined) {
        return replaceChartOfSlug(req, res, charts, slug, extras, bodyPromise, log);
      }
      if (method === 'PATCH' && bodyPromise !== undefined) {
        return renameChartOfSlug(req, res, charts, slug, extras, bodyPromise);
      }
      if (method === 'DELETE') {
        return removeChartOfSlug(req, res, charts, slug, extras);
      }
      sendError(res, route, 405, 'method-not-allowed', `不支持 ${method}。`);
      return;
    }
    /*
     * 动作读面（页面用，不是 CLI）：目录 + 调用痕迹。
     *
     * 与 `/actions` 共用同一份 broker manifest，但不走 CLI 令牌门：它是本机只读面，
     * 和 `/charts`、`/health` 同一条边界。没有 sessionId 时目录只给 host 动作，
     * 绝不读 broker 的 legacy 桶 —— 否则「无会话的 ready 页面」会被算到某个执行会话头上。
     */
    if (route === '/action-catalog' || route === '/action-traces') {
      if (method !== 'GET' && method !== 'HEAD') {
        sendError(res, route, 405, 'method-not-allowed', `不支持 ${method}。`);
        return;
      }
      let sessionId: string | undefined;
      let limit: number | undefined;
      try {
        const params = new URL(raw, 'http://localhost').searchParams;
        const session = params.get('sessionId')?.trim();
        sessionId = session === undefined || session === '' ? undefined : session;
        const rawLimit = params.get('limit');
        const parsed = rawLimit === null ? Number.NaN : Number(rawLimit);
        if (Number.isInteger(parsed) && parsed > 0) limit = Math.min(parsed, ACTION_TRACE_MAX_LIMIT);
      } catch {
        /* 坏 URL 用默认值 */
      }
      if (route === '/action-catalog') {
        const payload = extras?.actionCatalog?.(sessionId)
          ?? { client: { connected: false, paths: [] }, actions: [] };
        sendJson(res, 200, {
          ok: true,
          apiVersion: INVEST_API_VERSION,
          generatedAt: Date.now(),
          host: { version: PLUGIN_VERSION, build: BUILD_STAMP },
          ...payload,
        });
      } else {
        const payload = (limit === undefined
          ? extras?.actionTraces?.({ ...(sessionId === undefined ? {} : { sessionId }) })
          : extras?.actionTraces?.({ ...(sessionId === undefined ? {} : { sessionId }), limit }))
          ?? { since: Date.now(), traces: [], total: 0 };
        sendJson(res, 200, { ok: true, apiVersion: INVEST_API_VERSION, ...payload });
      }
      return;
    }
    /*
     * CLI 的读侧:`GET /actions`。
     *
     * 过滤放在**出口**而不是只放在 face 的 `manifest()` 里:这条路由是 wire 上的
     * 唯一出口,少一层过滤就会让 `dsh-invest list` 列出一批永远调不动的客户端动作。
     * 令牌门排在方法与能力面之前:没有令牌的调用方不该从 405/503 的差异里问出
     * 这个端点存在哪些约束。
     */
    if (route === '/actions') {
      const gate = checkCliToken(req, extras);
      if (!gate.ok) {
        sendError(res, route, gate.status, gate.code, gate.message);
        return;
      }
      if (method !== 'GET' && method !== 'HEAD') {
        sendError(res, route, 405, 'method-not-allowed', `不支持 ${method}。`);
        return;
      }
      if (extras?.actions === undefined) {
        sendError(res, route, 503, 'not-implemented', '这个部署没有接 CLI 动作面。');
        return;
      }
      sendJson(res, 200, {
        apiVersion: INVEST_API_VERSION,
        host: { version: PLUGIN_VERSION, build: BUILD_STAMP },
        actions: extras.actions.manifest().filter((action) => action.side === 'host'),
      });
      return;
    }
    /*
     * CLI 的派发侧:`POST /actions/:name`。
     *
     * 门的顺序是**令牌 → 方法 → 内容类型 → 读体**,令牌在最前面(理由同上)。
     * 名字不认识或动作在客户端执行时回 HTTP **200** + `action-unknown`,不是 404:
     * 404 在这套契约里只表示「宿主太旧」,CLI 拿它判版本不兼容;把拼错的名字塞进
     * 404 会让人去升级一个根本没问题的宿主。
     */
    if (route.startsWith('/actions/')) {
      const gate = checkCliToken(req, extras);
      if (!gate.ok) {
        sendError(res, route, gate.status, gate.code, gate.message);
        return;
      }
      if (method !== 'POST') {
        sendError(res, route, 405, 'method-not-allowed', `不支持 ${method}。`);
        return;
      }
      const contentType = (firstHeader(req.headers?.['content-type']) ?? '').toLowerCase();
      if (!contentType.startsWith('application/json')) {
        // 跨源表单永远拿不到 application/json(除非预检放行),所以这道门同时挡掉了
        // 「一个网页替用户点了一下」的那类请求。
        sendError(res, route, 415, 'unsupported-media-type', '只接受 application/json。');
        return;
      }
      const payload = await readJsonPayload(req, res, readBody(req));
      if (!payload.ok) return;
      const envelope = payload.payload;
      if (typeof envelope !== 'object' || envelope === null || Array.isArray(envelope)) {
        sendError(res, route, 400, 'bad-args', '请求体必须是 JSON 对象。');
        return;
      }
      const actions = extras?.actions;
      if (actions === undefined) {
        sendError(res, route, 503, 'not-implemented', '这个部署没有接 CLI 动作面。');
        return;
      }
      const name = route.slice('/actions/'.length);
      const known = actions.manifest().find((action) => action.name === name);
      if (known === undefined || known.side !== 'host') {
        sendJson(res, 200, failure('action-unknown', `没有这个宿主动作:${name}。`));
        return;
      }
      const invocation = envelope as { args?: unknown; cwd?: unknown; sessionId?: unknown };
      const controller = new AbortController();
      /*
       * 断连即取消:CLI 被 Ctrl-C 或超时杀掉时,动作不该继续往工作区里写。
       * 监听器必须在 `run` **之前**登记,否则一个不 await 的动作会在装监听器之前
       * 就跑完,取消永远到不了它。
       */
      if (typeof res.on === 'function') res.on('close', () => controller.abort());
      let result: ActionResult;
      try {
        result = await actions.run(name, invocation.args ?? {}, {
          ...(typeof invocation.cwd === 'string' && invocation.cwd !== '' ? { cwd: invocation.cwd } : {}),
          ...(typeof invocation.sessionId === 'string' && invocation.sessionId !== '' ? { sessionId: invocation.sessionId } : {}),
          signal: controller.signal,
        });
      } catch (error) {
        // 契约要求失败走返回值;但一个违约的 face 不该让这条请求永远挂着(客户端
        // 只看得到超时)。兜底成一个正常的失败信封。
        result = failure('script-error', `动作执行失败:${describeError(error)}`);
      }
      sendJson(res, 200, result);
      return;
    }
    if (route === '/settings') {
      if (method === 'GET' || method === 'HEAD') return serveSettings(req, res, extras, log);
      if (method === 'PUT') return writeSettings(req, res, extras, log);
      sendError(res, route, 405, 'method-not-allowed', `不支持 ${method}。`);
      return;
    }
    if (route === '/onboarding') {
      if (method === 'GET' || method === 'HEAD') return serveOnboarding(res, extras);
      if (method === 'PUT') return writeOnboarding(req, res, extras, log);
      sendError(res, route, 405, 'method-not-allowed', `不支持 ${method}。`);
      return;
    }
    if (route === '/profile') {
      if (method === 'GET' || method === 'HEAD') return serveProfile(res, extras);
      if (method === 'PUT') return writeProfileRoute(req, res, extras, log);
      sendError(res, route, 405, 'method-not-allowed', `不支持 ${method}。`);
      return;
    }
    if (route === '/provider-status') {
      if (extras?.providerConfigs === undefined || extras.venueInfos === undefined) {
        sendError(res, route, 503, 'not-implemented', '这个部署没有接 provider 状态所需的注册面。');
        return;
      }
      await handleProviderStatusRoute(req, res, route, method, {
        venues: extras.venueInfos,
        backends: () => extras.providerConfigs!.list(),
        revision: () => extras.providerConfigs!.revision(),
        ...(extras.providerUsage === undefined
          ? {}
          : { usage: () => extras.providerUsage!(sessionHintOf(req)) }),
        ...(extras.venueHealth === undefined ? {} : { health: extras.venueHealth }),
        ...(extras.datasetRoutes === undefined ? {} : { datasets: extras.datasetRoutes.datasets }),
      });
      return;
    }
    if (route === '/provider-config' || route.startsWith('/provider-config/')) {
      if (extras?.providerConfigs === undefined) {
        sendError(res, route, 503, 'not-implemented', '这个部署没有接 provider 配置注册表。');
        return;
      }
      // 解析失败不挡读写：退回进程 cwd 仍能读全局凭据域，只是少工作区 `.env` 那一层。
      const workspaceRoot = extras.workspaceRoot === undefined
        ? undefined
        : await extras.workspaceRoot(sessionHintOf(req)).catch(() => undefined);
      await handleProviderConfigRoute(
        req, res, route, method, extras.providerConfigs, extras.providerConfigChanged, workspaceRoot,
      );
      return;
    }
    /*
     * dataset 诊断口。路由自己再过一次本机门（直接调用它的地方不该免检），
     * 所以这里的失败信封也由它写。
     */
    if (route === '/datasets' || route.startsWith('/datasets/')) {
      if (extras?.datasetRoutes === undefined) {
        sendError(res, route, 503, 'not-implemented', '这个部署没有接 dataset 注册表。');
        return;
      }
      if (await handleDatasetRoute(req, res, route, extras.datasetRoutes)) return;
    }
    /*
     * 场景诊断与 exclude。读路由给权重/样本读数，写路由只改排除项；两者都只在本机。
     */
    if (route === '/scenes' || route.startsWith('/scenes/')) {
      if (extras?.sceneRoutes === undefined) {
        sendError(res, route, 503, 'not-implemented', '这个部署没有接场景选择层。');
        return;
      }
      if (await handleSceneRoute(req, res, route, extras.sceneRoutes)) return;
    }
    if (route === '/settings/proxy-test') {
      if (method !== 'POST') {
        sendError(res, route, 405, 'method-not-allowed', `不支持 ${method}。`);
        return;
      }
      return testSettingsProxy(req, res, log);
    }
    if (route === '/sources') {
      if (method !== 'GET' && method !== 'HEAD') {
        sendError(res, route, 405, 'method-not-allowed', `不支持 ${method}。`);
        return;
      }
      if (extras?.pluginSources === undefined) {
        sendError(res, route, 503, 'not-implemented', '这个部署没有接插件数据源注册表。');
        return;
      }
      try {
        const revision = extras.pluginSourcesRevision?.() ?? 0;
        const etag = `"sources-${revision}"`;
        if (req.headers?.['if-none-match'] === etag) {
          res.statusCode = 304;
          res.setHeader('etag', etag);
          res.setHeader('cache-control', 'private, max-age=60');
          res.end();
          return;
        }
        if (sourcesBody === undefined || sourcesBody.revision !== revision) {
          sourcesBody = { revision, body: JSON.stringify({ sources: extras.pluginSources() }) };
        }
        res.statusCode = 200;
        res.setHeader('content-type', 'application/json; charset=utf-8');
        res.setHeader('cache-control', 'private, max-age=60');
        res.setHeader('etag', etag);
        res.end(sourcesBody.body);
      } catch (error) {
        sendError(res, route, 500, 'not-implemented', `读取插件数据源失败:${describeError(error)}`);
      }
      return;
    }
    /*
     * `/sources/:id` 只发一条。详情模板判定与详情 K 线各需要一个 venue 的
     * 事实；冷启动直链时为一个 venue 拉 150 个源的整表是实打实的过度取数。
     *
     * 信封仍是 `{ sources }`（与清单同形），所以调用方/测试替身把这一条当成
     * 「过滤后的清单」处理也不会走岔。
     */
    const sourceMatch = /^\/sources\/([^/]+)$/.exec(route);
    if (sourceMatch !== null) {
      if (method !== 'GET' && method !== 'HEAD') {
        sendError(res, route, 405, 'method-not-allowed', `不支持 ${method}。`);
        return;
      }
      if (extras?.pluginSources === undefined) {
        sendError(res, route, 503, 'not-implemented', '这个部署没有接插件数据源注册表。');
        return;
      }
      try {
        let id: string;
        try {
          id = decodeURIComponent(sourceMatch[1] as string).trim();
        } catch {
          sendError(res, route, 400, 'bad-args', '数据源 id 不是合法的 URL 编码。');
          return;
        }
        if (id === '') {
          sendError(res, route, 400, 'bad-args', '数据源 id 不能为空。');
          return;
        }
        const revision = extras.pluginSourcesRevision?.() ?? 0;
        const etag = `"sources-${revision}"`;
        if (req.headers?.['if-none-match'] === etag) {
          res.statusCode = 304;
          res.setHeader('etag', etag);
          res.setHeader('cache-control', 'private, max-age=60');
          res.end();
          return;
        }
        const key = id.toLowerCase();
        const matches = (one: PluginSourceInfo): boolean => one.id === id
          || one.id.toLowerCase() === key
          || (one.venue?.id ?? '').toLowerCase() === key
          || (one.aliases ?? []).some((alias) => alias.toLowerCase() === key);
        let source = extras.pluginSource?.(id);
        // 别名/大小写与旧测试替身只接了清单时走这里；精确 id 不会投影整表。
        if (source === undefined) source = extras.pluginSources().find(matches);
        if (source === undefined) {
          sendError(res, route, 404, 'not-found', `没有这个数据源:${id}。`);
          return;
        }
        res.statusCode = 200;
        res.setHeader('content-type', 'application/json; charset=utf-8');
        res.setHeader('cache-control', 'private, max-age=60');
        res.setHeader('etag', etag);
        res.end(JSON.stringify({ sources: [source] }));
      } catch (error) {
        sendError(res, route, 500, 'not-implemented', `读取插件数据源失败:${describeError(error)}`);
      }
      return;
    }
    if (route === '/update-check') {
      if (method !== 'GET' && method !== 'HEAD') {
        sendError(res, route, 405, 'method-not-allowed', `不支持 ${method}。`);
        return;
      }
      const force = /(?:^|&)force=(1|true)(?:&|$)/.test(relative.split('?')[1] ?? '');
      const result = await extras?.updateCheck?.(sessionHintOf(req), force);
      if (result === undefined) {
        sendJson(res, 503, {
          code: 'not-implemented',
          message: '更新检查不可用:本部署没有接上 update-check。',
        });
        return;
      }
      sendJson(res, 200, result);
      return;
    }
    if (method !== 'GET' && method !== 'HEAD') {
      sendError(res, route, 405, 'method-not-allowed', `不支持 ${method}。`);
      return;
    }
    if (route === '/' || route === '/health') {
      sendJson(res, 200, {
        ok: true,
        name: INVEST_IDENTITY.name,
        version: PLUGIN_VERSION,
        build: BUILD_STAMP,
        stages: LIFECYCLE_STAGES.length,
        locales: SUPPORTED_LOCALES,
        prefs,
        // 存储状态**恒在**(接上时)。三态自己表达区别,而不是靠字段的有无:
        //   · `uninitialized` —— 服务还没到,从没尝试打开;
        //   · `unavailable`   —— 尝试过,失败(原因在 `storageError`);
        //   · `ready`         —— 打开了。
        // 消费方因此不需要"字段在不在"这种分支,而那正是最容易写错的一种分支。
        ...(storageStatus === undefined ? {} : { storage: storageStatus() }),
        ...(extras?.executorHealth === undefined ? {} : { executorHealth: extras.executorHealth() }),
        /*
         * 出站流量：最近一分钟这个工作区打了多少、打到哪。缺了它，「为什么我的流量
         * 没了」只能靠抓包回答；有了它，一行 `curl /health` 就能看出是哪条 route。
         */
        traffic: trafficTotal(),
        /*
         * 按主机的出站配额：退避多久、排了几条、被拒了几次。没有这一段，
         * 「为什么所有卡片一起没数据」就只能靠抓包 —— 而它通常就是一行
         * `pacing.hosts` 里某台主机在冷却。
         */
        ...(extras?.pacing === undefined ? {} : { pacing: extras.pacing() }),
        ...(extras?.observability === undefined ? {} : { observability: extras.observability() }),
        /*
         * 行情湖的命中率:一次读是内存/实时推送/盘上/上游哪一层给的。湖如果是空转的,
         * 这个数会一直是 0 —— 那正是上一轮靠抓包才发现的问题。
         *
         * 根与只读状态**合并进同一个对象**,不是另起一段:doctor 只读 `lake` 这一处,
         * 而命中率与「写不了的湖」回答的是同一个问题 —— 这个湖在不在、用没用上。
         */
        lake: { ...lakeStats().snapshot(), ...(extras?.lakeFace?.() ?? {}) },
        ...(extras?.executorFactories === undefined ? {} : { executorFactories: extras.executorFactories() }),
        /*
         * Hub 的账本（topic/slot 数、dropped）。没有它，「现在一共几条上游、谁在丢帧」
         * 只能靠抓包；它是 mvp3 §10.5 要求的唯一可观测出口。
         */
        ...(extras?.hubStats === undefined ? {} : { hub: extras.hubStats() }),
        /*
         * Router 的命中计数：一次读是湖、缓存还是上游给的，以及被单飞合并掉
         * 多少并发。湖命中率说明湖有没有被用上，这一项说明**这条路**有没有白跑。
         */
        ...(extras?.routerStats === undefined ? {} : { router: extras.routerStats() }),
        ...(extras?.routerStats === undefined ? {} : { errors: extras.routerStats().errors }),
        /*
         * 详情 provider 的目录：全部来自 manifest 的 detail 切面。空 markets 的
         * 详情源（资讯/币种资料）不是 venue，但必须能在 health 里看见
         * 「装了哪些详情源、各自有哪些 section」。
         */
        ...(extras?.detailProviders === undefined ? {} : { details: extras.detailProviders() }),
        ...(extras?.investStats === undefined ? {} : { invest: extras.investStats() }),
        /*
         * dataset 面：注册了几个、其中几个是控制数据集，以及 hub 现在挂着多少
         * topic/sink/上游。缺了它，「首页卡片一直不刷新」只能靠抓包回答。
         */
        ...(extras?.datasets === undefined ? {} : { datasets: extras.datasets() }),
        ...(extras?.scenes === undefined ? {} : { scenes: extras.scenes() }),
        /*
         * mvp3 §13.2 的三段投影：venues 是注册面，stream 是 Hub 的账本，
         * router 是读路径的命中计数。`invest`/`hub` 保留一个版本周期，避免
         * 已经读旧字段的脚本立刻断掉。
         */
        ...(() => {
          const stats = extras?.investStats?.();
          return stats === undefined ? {} : { venues: { count: stats.venues, facets: stats.facets } };
        })(),
        ...(() => {
          const hub = extras?.hubStats?.() as {
            topics?: readonly { dropped: number }[];
            slots?: readonly unknown[];
            upstreams?: number;
            retrying?: number;
            reconnects?: number;
            coalesced?: number;
            dropped?: number;
          } | undefined;
          if (hub === undefined) return {};
          return {
            stream: {
              topics: hub.topics?.length ?? 0,
              slots: hub.slots?.length ?? 0,
              upstreams: hub.upstreams ?? 0,
              retrying: hub.retrying ?? 0,
              coalesced: hub.coalesced ?? 0,
              dropped: hub.dropped ?? hub.topics?.reduce((sum, topic) => sum + topic.dropped, 0) ?? 0,
              reconnects: hub.reconnects ?? 0,
            },
          };
        })(),
        /*
         * mux 段（next.html §21.4）：一条 socket 被用成了什么样。判据是数，不是形容词 ——
         * `sockets` 应该等于页面数，不是页面数 × 3。
         */
        ...(() => {
          const mux = extras?.muxStats?.();
          return mux === undefined ? {} : { mux };
        })(),
        /*
         * 动作通道的账本：**每一条连接自报了哪个会话、带多少动作**。
         * 「invest_action 说动作不存在」最常见的原因是「这条请求的会话里没有页面」
         * （页面 ready 绑在别的会话），而这两种情况在界面上长得一模一样。
         */
        ...(() => {
          const face = extras?.channelStats?.();
          return face === undefined ? {} : { channel: face };
        })(),
        note: '预览版本:阶段模型 + 宿主行情热缓存(/data/:venue/bars;读路径另有 cache/bars.sqlite 旁路落盘)。',
      });
      return;
    }
    if (route === '/stages') {
      sendJson(res, 200, {
        ok: true,
        // 响应与语言无关:默认语言一并声明,消费者据此选字段(见文件头)。
        defaultLocale: DEFAULT_LOCALE,
        locales: SUPPORTED_LOCALES,
        value: LIFECYCLE_STAGES,
      });
      return;
    }
    sendJson(res, 404, {
      error: {
        code: 'not-found',
        message: `没有这条路由:${raw}`,
        // `/chart` 有两种方法,所以清单从这一条开始带方法名 —— 只写路径会让人以为
        // GET 与 POST 是同一个入口。
        // 构建期生成（scripts/http-routes.mjs → src/generated/http-route-index.ts）。
        routes: [...HTTP_ROUTE_INDEX],
      },
    });
  };
}

/**
 * 把风控策略注册表提供出去。与 ctx.invest 同一条纪律：已提供时告警并跳过。
 * @param ctx - 宿主上下文。
 * @param registry - 风控注册表。
 */
function provideRiskRules(ctx: HostCtx, registry: RiskRuleRegistry, log: InvestLogger): void {
  if (typeof ctx.provide !== 'function') {
    log.warn('ctx.provide 不可用,investRiskRules 未提供(风控插件无法注册规则)。');
    return;
  }
  try {
    ctx.provide('investRiskRules', registry);
  } catch (error) {
    log.warn(`investRiskRules 未提供(可能已被提供):${describeError(error)}`);
  }
}




/**
 * 把回测引擎注册表作为 `investBacktestEngines` 服务提供出去。
 * @param ctx - 宿主上下文。
 * @param engines - 回测引擎注册表。
 */
function provideBacktestEngines(ctx: HostCtx, engines: ReturnType<typeof createBacktestEngineRegistry>, log: InvestLogger): void {
  if (typeof ctx.provide !== 'function') {
    log.warn('ctx.provide 不可用,investBacktestEngines 未提供(回测插件无法注册)。');
    return;
  }
  try {
    ctx.provide('investBacktestEngines', engines);
  } catch (error) {
    log.warn(`investBacktestEngines 未提供(可能已被提供):${describeError(error)}`);
  }
}

/**
 * 把指标引擎注册表作为 `investIndicatorEngines` 服务提供出去。
 *
 * **不 import 任何引擎实现**:没有 Pine 包时清单里就没有 `pine`,而注册表本身照常
 * 可用。已有人提供同名服务时 cordis 的 `provide` 会抛 —— 那是正常路径(重装、多实例
 * 共用 scope),跳过并告警,绝不让它冒出去挡住整个插件。
 * @param ctx - 宿主插件上下文。
 * @param indicatorEngines - 刚建好的注册表。
 */
function provideIndicatorEngines(ctx: HostCtx, indicatorEngines: ReturnType<typeof createIndicatorEngineRegistry>, log: InvestLogger): void {
  if (typeof ctx.provide !== 'function') {
    log.warn('ctx.provide 不可用,investIndicatorEngines 未提供(子插件无法发现引擎)。');
    return;
  }
  try {
    ctx.provide('investIndicatorEngines', indicatorEngines);
  } catch (error) {
    log.warn(`investIndicatorEngines 未提供(可能已被提供):${describeError(error)}`);
  }
}



/**
 * 把自选 host 服务提供出去。
 *
 * 与 `investIndicatorEngines` / `ctx.invest` 同一条纪律:已被提供时 cordis 会抛,
 * 那是重装/多实例共用的正常路径 —— 告警并跳过,绝不让它挡住界面。
 * @param ctx - 宿主上下文。
 * @param service - 自选服务。
 */
function provideWatchlist(ctx: HostCtx, service: WatchlistService, log: InvestLogger): void {
  if (typeof ctx.provide !== 'function') {
    log.warn('ctx.provide 不可用,investWatchlists 未提供(子插件拿不到自选服务)。');
    return;
  }
  try {
    ctx.provide('investWatchlists', service);
  } catch (error) {
    log.warn(`investWatchlists 未提供(可能已被提供):${describeError(error)}`);
  }
}

/**
 * 插件入口。
 *
 * `webServer` 走**可选注入**(不是静态 `inject` 数组):拿不到也只是没有 HTTP 接缝,
 * 右侧栏界面照常渲染。静态 inject 的等待会挡住本插件激活,那是更坏的失败形态。
 * @param ctx - 宿主插件上下文。
 * @param config - loader 行 `config:` 块(已由 {@link Config} 校验)。
 */
export function apply(ctx: HostCtx, config?: ConfigInput): void {
  const prefs = resolvePrefs(config);
  /*
   * 观测层最先建:之后所有接线(包括失败)都能被记下来。文件 sink 在测试里关闭
   * —— 与湖的做法一致,单测不该往真实的 `~/.dsh` 写东西。
   */
  const observabilityConfig = resolveObservability(config as Record<string, unknown> | undefined);
  const sceneSelection = resolveSceneSelection(config as ConfigInput | undefined);
  const observability = createObservability({
    config: observabilityConfig,
    file: process.env.VITEST !== 'true',
    telemetryEnabled: () => resolveExperienceImprovement(config),
  });
  const detachObservability = observability.attach(ctx.logger);
  const log = observability.log;
  provideTelemetry(ctx, observability, (message) => log.warn(message));
  /*
   * OTLP 只在显式打开且端点合法时注入 `otel`。缺席/非法都只停在本地,绝不让
   * 一条可选的上报路径挡住插件激活。
   */
  if (observabilityConfig.telemetry === 'otlp') {
    if (parseOtlpEndpoint(observabilityConfig.otlpEndpoint) === undefined) {
      log.warn('telemetry=otlp 但 otlpEndpoint 不是合法的 http(s) URL;只落本地。');
    } else if (typeof ctx.inject === 'function') {
      try {
        let otlpFailureLogged = false;
        ctx.inject(['otel'], (injected) => {
          const face = otelFaceOf(injected.get('otel'));
          if (face === undefined) {
            log.warn('otel 服务形状不符;遥测只落本地。');
            return;
          }
          const reporter = createOtelReporter(face, {
            endpoint: observabilityConfig.otlpEndpoint,
            headers: otlpHeadersFromEnv(),
            serviceVersion: PLUGIN_VERSION,
            onFailure: () => {
              if (otlpFailureLogged) return;
              otlpFailureLogged = true;
              log.warn('OTLP 上报失败;本地记录不受影响。');
            },
          });
          if (reporter === undefined) {
            log.warn('OTLP reporter 未能建立;遥测只落本地。');
            return;
          }
          const detach = observability.attachOtlp(reporter);
          return () => {
            detach();
            void reporter.shutdown(AbortSignal.timeout(2000)).catch(() => { /* 截止时间内关不掉也不阻塞卸载 */ });
          };
        });
      } catch (error) {
        log.warn(`otel 接线失败(遥测只落本地):${String(error)}`);
      }
    }
  }
  /*
   * 指标引擎注册表先建、先提供:它不依赖 webServer/tools,所以即使注入面整个不可用,
   * 子插件也能发现「宿主有哪些指标引擎」。执行体永远在子插件里,核心不 import 它。
   */
  const hostIndicatorEngines = createIndicatorEngineRegistry((message) => log.warn(`${message}`));
  provideIndicatorEngines(ctx, hostIndicatorEngines, log);
  const backtestEngines = createBacktestEngineRegistry((message) => log.warn(`${message}`));
  // 覆盖表跟着注册面走：插件晚注册的 venue 也能回测，不再写死任何交易所。
  backtestEngines.register(createBuiltinBacktestEngine({
    sources: () => investRuntime.venues().map((venue) => venue.id),
  }));
  provideBacktestEngines(ctx, backtestEngines, log);
  // 内置源与插件源同一份注册表:全局标的搜索只认这里的 dynamicScreen。
  /*
   * 注册面:插件数据源从这里进核心。运行时直接投影出元数据、取数 venue 与
   * 能力表；`/data/*`、图表、设置页读的都是同一份 manifest，没有第二张表。
   */
  let lakeVenuesForManifests: ((factory: ManifestLakeFactory) => () => void) | undefined;
  let executorSinkForManifests: ((factory: ExecutorFactory) => () => void) | undefined;
  let exchangeSinkForManifests: ((adapter: ExchangeAdapter) => () => void) | undefined;
  let investRuntime: InvestRuntime;
  let catalogService: CatalogService | undefined;
  /*
   * 注册运行时与 Hub 互相需要、但构造有先后：运行时先建，Hub 要读它的 stream 切面；
   * Hub 又要能在 venue 卸载时关 slot。用一个可后填的钩子解开这个环，而不是把
   * 「Hub 在不在」也塞进运行时。
   */
  const hubRemoval: { hook?: (venue: string) => void } = {};
  /*
   * dataset 也有同一个环：注册表在 runtime 里，而「停掉这个 dataset 的 topic」在
   * 之后才建好的 hub 上。同样是可后填的钩子，不把 hub 塞进注册面。
   */
  const datasetRemoval: { hook?: (dataset: string) => void } = {};
  /*
   * 场景也有一模一样的环：注册表在 runtime 里，停 topic 在之后才建好的 dataset hub
   * 上。同样用可后填的钩子，不把 hub 塞进注册面。
   */
  const sceneRemoval: { hook?: (scene: string) => void } = {};
  const providerConfigs: ProviderConfigRegistry = createProviderConfigRegistry();
  const venueHealth = createVenueHealth();
  investRuntime = createInvestRuntime({
    taken: () => investRuntime.ids(),
    /*
     * provider 动作（文件类下载）没有 facets 的 EgressPort，只有这一条被记账的出站路。
     * 指向 dataset 端口：同一份代理/重试/退避，不另开一条。
     */
    fetchBytes: async (url, init) => {
      const response = await datasetPort.fetchJson(url, {
        ...(init?.headers === undefined ? {} : { headers: init.headers }),
        binary: true,
      });
      return {
        status: response.status,
        ...(response.bytes === undefined ? {} : { bytes: response.bytes }),
      };
    },
    // 首页这类插件要一个宿主解析好的本机 home（`home.sqlite` 落在它下面）。
    homeDir: dshHome(),
    credentials: () => credentialsService,
    workspaceRoot: processWorkspaceRoot,
    providerConfig: providerConfigs,
    onVenueRemoved: (venue) => {
      venueHealth.forget(venue);
      hubRemoval.hook?.(venue);
    },
    venueReadHooks: venueHealth,
    onDatasetRemoved: (dataset) => datasetRemoval.hook?.(dataset),
    onSceneRemoved: (scene) => sceneRemoval.hook?.(scene),
    lakeSink: (factory) => {
      if (lakeVenuesForManifests === undefined) throw new Error('lake 注册面尚未就绪');
      return lakeVenuesForManifests(factory);
    },
    catalogSink: (registration) => catalogService?.registerVenue(registration) ?? (() => { /* 目录服务尚未就绪 */ }),
    executorSink: (factory) => {
      if (executorSinkForManifests === undefined) throw new Error('执行器注册面尚未就绪');
      return executorSinkForManifests(factory);
    },
    exchangeSink: (adapter) => {
      if (exchangeSinkForManifests === undefined) throw new Error('交易所注册面尚未就绪');
      return exchangeSinkForManifests(adapter);
    },
  });
  const sourceRegistry = createRuntimeSources(investRuntime);
  /*
   * 注册面只有 ctx.invest 一份。目录（InvestDirectory）直接读它投影出的
   * venues/sources，不再有第二张可写表，也没有「直接注册 vs 插件注册」的合并。
   */
  provideInvest(ctx, investRuntime, log, {
    /*
     * 目录服务在 webServer 接线时才建好；用 getter 晚绑定，消费方（自选）在
     * 请求时读到的就是已经就绪的那一份。
     */
    catalog: () => catalogService === undefined ? undefined : {
      slots: () => catalogService!.slotSummaries(),
      screen: (sql, limit) => catalogService!.screen(sql, limit),
    },
  });
  ctx.effect(() => () => { providerConfigs.dispose(); }, 'invest:provider-configs');
  /** Router 的合并读模型；注册/替换/撤销都直接反映到下一次读。 */
  const investDirectory = createInvestDirectory(sourceRegistry, {
    revision: () => investRuntime.revision(),
  });
  /*
   * 计数跟部署走、不跟 Router 实例走：Router 是每次请求按工作区懒建的，计数若
   * 挂在实例上，`/health` 只会看到最后一次请求的那一份。
   */
  const routerStats = createRouterStats();
  /*
   * 每个部署一个 Hub（不按根）：上游连接是公共行情，跨工作区共享正是省连接的目的。
   * 轮询型 orderbook 切面（腾讯 / 东财 / Infoway）要 `init.port.fetchJson`；
   * 按工作区现取（设置/代理/退避都在一起），而不是复用 Hub 的全局 `port`。
   */
  let openHubSocket: ((url: string, opts?: { readonly workspace?: string; readonly headers?: Readonly<Record<string, string>> }) => Promise<ConnectionSocket>) | undefined;
  /** 设置运行时晚于 Hub 建；订阅发生在 apply 返回之后，所以可以晚绑定。 */
  let hubProxyFor: ((workspace?: string) => Promise<string | undefined>) | undefined;
  let hubPortFor: ((workspace?: string) => Promise<EgressPort>) | undefined;
  const hubFallbackPort: EgressPort = {
    fetchJson: async () => {
      throw new Error('Hub 不提供 HTTP 端口；长连接切面应使用 ConnectionInit.openSocket');
    },
  };
  const investHub = createInvestHub({
    proxyFor: (workspace) => hubProxyFor?.(workspace) ?? Promise.resolve(undefined),
    // orderbook 只来自 provider 自己的 stream 切面；
    // 不再被借成市场行情。
    streamOf: (venue) => investRuntime.streamOf(venue),
    port: hubFallbackPort,
    portFor: (workspace) => hubPortFor?.(workspace) ?? hubFallbackPort,
    openSocket: async (url, opts) => {
      if (openHubSocket === undefined) throw new Error('Hub 的 WebSocket 打开器尚未就绪');
      return openHubSocket(url, opts);
    },
    schedule: (fn, ms) => {
      const timer = setTimeout(fn, ms);
      return () => clearTimeout(timer);
    },
    graceMs: 30_000,
    // provider 的 connect 可能挂住（DNS/握手/上游不回 ack）；没有上限时订阅会永久
    // pending。超时按本次订阅失败返回，客户端回退轮询；只有 ready 之后断流才进
    // Hub 的退避重连链（ready 前还没有可复用的 driver）。
    readyTimeoutMs: 15_000,
  });
  hubRemoval.hook = (venue) => { void investHub.releaseVenue(venue); };
  ctx.effect(() => () => { void investHub.dispose(); }, 'invest:hub');
  /*
   * dataset 平面：注册表在 runtime 里（`ctx.invest.provideDataset`），读缓存与扇出在
   * 装配侧。reader 与 hub 必须拿**同一个**出站端口 —— 各造一个会让退避与计量各记
   * 各的（与湖、行情包同一条理由）。
   *
   * 端口懒取 `runtime.fetchJson()`：设置运行时按工作区建、晚于这里，而请求一定发生
   * 在 apply 返回之后。订阅式 provider 的 `ctx.port` 也用它 —— 缺了它只能给一个
   * 「成功返回空」的假端口，那会把配置错误藏起来。
   */
  const datasetPort: EgressPort = {
    fetchJson: async (url, init) => (await runtime.fetchJson())(url, init),
  };
  const datasetReader = createDatasetReader({
    port: datasetPort,
    warn: (message) => log.warn(`${message}`),
  });
  /*
   * 场景选择层：注册表在 runtime，样本落全局 `$DSH_HOME/invest/selection.sqlite`，
   * 热路径只读内存投影。事件走观测层，不另开日志文件。
   */
  const sceneStats = createSceneStatsStore({
    // 测试不落盘：与观测层同一条纪律（VITEST 下 apply 不写用户 home）。
    file: process.env.VITEST === 'true'
      ? ':memory:'
      : join(dshHome(), 'invest', 'selection.sqlite'),
    warn: (message) => log.warn(`${message}`),
  });
  const sceneRuntime = createSceneRuntime({
    registry: investRuntime.sceneRegistry(),
    stats: sceneStats,
    reader: datasetReader,
    providerOf: (id) => investRuntime.datasetOf(id),
    excludedOf: (workspace, scene) => sceneStats.excluded(workspace, scene),
    pinnedOf: (workspace, scene) => sceneStats.pinned(workspace, scene),
    mode: sceneSelection,
    warn: (message) => log.warn(`${message}`),
    event: (name, fields) => { observability.event(name, fields); },
  });
  /*
   * 详情/bars 是 core-owned 平面：候选来自现有注册表（detail 切面 / venue），
   * 不新增 binding。它们与 dataset 共用同一本账，但各自持有熔断/现任状态。
   */
  const planeArbiter = createSceneArbiter({
    stats: sceneStats,
    mode: sceneSelection,
    warn: (message) => log.warn(`${message}`),
    event: (name, fields) => { observability.event(name, fields); },
    excludedOf: (workspace, scene) => sceneStats.excluded(workspace, scene),
    pinnedOf: (workspace, scene) => sceneStats.pinned(workspace, scene),
  });
  /*
   * `declared` 是部署保险丝：详情/bars 保持旧行为（详情按 priority 链、bars 只看
   * 目录第一个），不探测、不记样本、不回退；诊断仍用同一个 arbiter 读历史账本。
   */
  const planeSelection = sceneSelection === 'declared' ? undefined : planeArbiter;
  /*
   * 帧的落盘快照：hub 的 `last` 只有 30s、reader 的 last-good 只在内存里，
   * 进程重启/换浏览器/上游退避时页面没有任何旧值可画。这一层让下一次订阅先拿到
   * 上一次成功投递的帧（标 stale），再被上游首帧覆盖。
   */
  const datasetSnapshots = createDatasetSnapshotStore({
    // 测试不落盘：与观测层、场景样本同一条纪律（VITEST 下 apply 不写用户 home）。
    file: process.env.VITEST === 'true' ? ':memory:' : join(globalCacheDir(), 'datasets.sqlite'),
    warn: (message) => log.warn(`${message}`),
  });
  const datasetHub = createDatasetHub({
    providerOf: (id) => investRuntime.datasetOf(id),
    scenes: sceneRuntime,
    reader: datasetReader,
    port: datasetPort,
    snapshots: datasetSnapshots,
    schedule: (fn, ms) => {
      const timer = setTimeout(fn, ms);
      return () => clearTimeout(timer);
    },
    warn: (message) => log.warn(`${message}`),
  });
  datasetRemoval.hook = (dataset) => { datasetHub.drop(dataset, 'dataset'); };
  sceneRemoval.hook = (scene) => { datasetHub.drop(scene, 'scene'); };
  ctx.effect(() => () => { datasetHub.dispose(); datasetSnapshots.dispose(); datasetReader.dispose(); }, 'invest:dataset-hub');
  ctx.effect(() => {
    // 批量落盘：5s 一次，卸载时 dispose 会再 flush 一次。node:sqlite 是同步 API，
    // 所以不能在每次 record 时写。
    const timer = setInterval(() => { sceneStats.flush(); }, 5_000);
    timer.unref?.();
    return () => {
      clearInterval(timer);
      sceneStats.dispose();
    };
  }, 'invest:scene-stats');
  const manifestLiveFor = (root: string, fallback?: LiveBars) => createManifestLive({
    // 盯盘走 Router 的 `open`：与图表/Agent 共用选源、市场身份与错误码，不再自己拼
    // StreamRequest。feed 按工作区懒取，所以 Router 也只能在订阅时建。
    open: async (query, sink, signal) => {
      const settings = settingsRuntime;
      if (settings === undefined) {
        return { ok: false, code: 'not-covered', message: '行情配置不可用(设置还没就绪)' };
      }
      const feed = await settings.feed({ cwd: root });
      const router = createInvestRouter({
        directory: investDirectory,
        feed,
        hub: investHub,
        stats: routerStats,
      });
      return router.open(query, sink, signal);
    },
    workspace: root,
    ...(fallback === undefined ? {} : { fallback }),
    warn: (message) => log.warn(`${message}`),
  });
  /** 浏览器会话 → 工作区；代理与凭据都按它解析。 */
  const workspaceOfSession = async (sessionId?: string): Promise<string | undefined> => {
    try {
      return await resolveWorkspace.resolve({ sessionId });
    } catch {
      return undefined;
    }
  };
  const detailRegistry = createMergedDetailRegistry({
    providers: () => investRuntime.detailProviders(),
    revision: () => investRuntime.revision(),
  });
  /*
   * 宿主动作注册表:先建、先提供。子插件(自选/交易/数据源)把能力注册进来,
   * agent 侧只有一个 `invest_action` 工具,靠 `list_actions` 在运行期发现它们 ——
   * 所以这条接缝缺席的后果是「插件的能力看不见」,必须在任何注入之前就位。
   */
  const hostActions = createActionRegistry((message) => log.warn(`${message}`));
  const actionSource = createActionCatalogSource({ hostActions });
  provideInvestActions(ctx, hostActions, log);
  /*
   * 引导状态与画像是**全局**的（$DSH_HOME/invest），不随工作区变。这里只建对象：
   * 第一次真正读/写才碰磁盘，apply 不该因为一个目录权限就失败。
   */
  const onboardingStore = createOnboardingStore({
    dir: join(dshHome(), 'invest'),
    warn: (message) => log.warn(message),
  });
  if (typeof ctx.inject !== 'function') {
    log.info('ctx.inject 不可用,/dsh-invest 路由未注册(右侧栏界面不受影响)。');
    return;
  }
  const store = new InvestStore();
  /*
   * 通道是**进程级**的单例,不是 apply 级:它回答「同一 workspace 里哪个页面是活动
   * 页面」,而同一进程里 apply 可能跑不止一次(会话切换/重载)。每次 apply 各建一个
   * 会让「页面把 ready 发给通道 B、agent 的工具属于通道 A」——于是 list_actions 永远
   * 看到空清单,客户端动作(截图)全部不可执行,而页面明明开着。引用计数保证最后一个
   * apply 清理时才销毁。
   */
  const channelLease = acquireSharedChannel((message) => log.warn(`${message}`));
  const channel = channelLease.channel;
  /**
   * `/health.mux` 的投影。
   *
   * 声明在这里、赋值在 upgrade 注册段：`/health` 的处理器在更早的位置就被创建了，
   * 而 mux server 要等 `webServer.registerUpgrade` 那一段才建。`off` 部署也要给它一个
   * 值（`mode: 'off'` + 零计数），否则「为什么没有 mux 段」在两种情况下长得一样。
   */
  let muxHealth: (() => MuxHealth) | undefined;
  const disposers: Array<() => void> = [];
  const scheduler = createInvestSchedule({
    timers: hostTimersOf(ctx),
    warn: (message) => log.warn(message),
  });
  try {
    ctx.provide?.('investSchedule', scheduler);
  } catch (error) {
    log.warn(`investSchedule 未提供(可能已被提供):${describeError(error)}`);
  }
  disposers.push(() => { void scheduler.dispose(); });
  /*
   * 会话服务:工作区的**唯一**真源。
   *
   * 两个服务都可能比 apply 晚到,所以解析器读的是闭包里的变量,不是建解析器那一刻
   * 的快照。缺席不是错误:请求会退回环境变量/cwd,并在解析时告警。
   */
  let sessionsService: SessionsLike | undefined;
  /*
   * 官方凭据域（`ctx.credentials`）。核心不读 provider 的密钥，只把这个服务收窄成
   * 接缝交给 provider；服务缺席时接缝退到启动环境，写操作明确失败。
   */
  let credentialsService: unknown;
  try {
    const fiber = ctx.inject(['credentials'], (injected) => {
      credentialsService = injected.get('credentials');
      return () => { credentialsService = undefined; };
    });
    if (fiber !== undefined && typeof fiber.dispose === 'function') {
      disposers.push(() => fiber.dispose?.());
    }
  } catch (error) {
    log.warn(`credentials 接线失败(只读启动环境):${String(error)}`);
  }
  try {
    const fiber = ctx.inject(['sessions'], (injected) => {
      sessionsService = sessionsOf(injected.get('sessions'));
      if (sessionsService === undefined) {
        log.warn('sessions 到了但形状不符,请求按无会话处理(回退到 env/cwd)。');
      }
      return () => { sessionsService = undefined; };
    });
    if (fiber !== undefined && typeof fiber.dispose === 'function') {
      disposers.push(() => fiber.dispose?.());
    }
  } catch (error) {
    log.warn(`sessions 接线失败(按无会话降级):${String(error)}`);
  }
  /*
   * 工作区注册表:只用于把路径**规范化**(符号链接/大小写),不是「当前是哪个
   * 会话」的替身。`resolveByPath` 失败时保留会话自己给的路径。
   */
  let workspacesService: WorkspaceRegistryLike | undefined;
  try {
    const fiber = ctx.inject(['workspaceRegistry'], (injected) => {
      workspacesService = workspaceRegistryOf(injected.get('workspaceRegistry'));
      if (workspacesService === undefined) {
        log.warn('workspaceRegistry 到了但形状不符,工作区路径不做规范化。');
      }
      return () => { workspacesService = undefined; };
    });
    if (fiber !== undefined && typeof fiber.dispose === 'function') {
      disposers.push(() => fiber.dispose?.());
    }
  } catch (error) {
    log.warn(`workspaceRegistry 接线失败(路径不做规范化):${String(error)}`);
  }
  /*
   * 持久化会话头：页面可能打开一个尚未变活的会话，ctx.sessions 里没有它，
   * 但 sessionQuery 能读到同一份 header 的 cwd。
   */
  let sessionQueryService: SessionQueryLike | undefined;
  try {
    const fiber = ctx.inject(['sessionQuery'], (injected) => {
      sessionQueryService = sessionQueryOf(injected.get('sessionQuery'));
      if (sessionQueryService === undefined) {
        log.warn('sessionQuery 到了但形状不符,持久化 cwd 不回退。');
      }
      return () => { sessionQueryService = undefined; };
    });
    if (fiber !== undefined && typeof fiber.dispose === 'function') {
      disposers.push(() => fiber.dispose?.());
    }
  } catch (error) {
    log.warn(`sessionQuery 接线失败(持久化 cwd 不回退):${String(error)}`);
  }
  const resolveWorkspace = createWorkspaceResolver({
    sessions: () => sessionsService,
    workspaces: () => workspacesService,
    persistedCwd: async (sessionId) => {
      const query = sessionQueryService;
      if (query === undefined) return undefined;
      const rows = await query.filterSessions([{ kind: 'id', values: [sessionId] }]);
      return rows[0]?.header?.cwd;
    },
    warn: (message) => log.warn(message),
  });
  /*
   * 交易内核：按工作区根缓存 runtime，根是 `<workspace>/.dsh/invest`。
   * Executor Session 与 agent session 同进程；没有 ctx.jobs/子进程/IPC。
   */
  const tradingRuntimes = new Map<string, TradingRuntime>();
  /*
   * 账户/策略/归因是 runtime 与执行会话装配共享的文件事实。
   * 每个 `.dsh/invest` 只能有一个 `CollectionStore` 实例，否则两边各自缓存
   * revision，后写的会覆盖先写的。
   */
  const tradingStoresByPath = new Map<string, TradingStores>();
  /*
   * 账户是全机的：`~/.dsh/invest/accounts.json` 一份，所有工作区共用同一个 store。
   * 策略与归因仍是工作区文件。
   */
  let globalAccounts: TradingStores['accounts'] | undefined;
  const globalAccountsStore = (workspaceRoot: string): TradingStores['accounts'] => {
    const file = join(globalInvestDir(), 'accounts.json');
    const legacy = join(investDir(workspaceRoot), 'accounts.json');
    if (globalAccounts !== undefined) {
      /*
       * 先到的可能是没有账户的工作区（比如桌面 profile）。全局文件还没写出来
       * 时，后来那个带 accounts.json 的工作区仍要能把它迁过去。
       */
      if (!existsSync(file) && existsSync(legacy)) {
        mkdirSync(globalInvestDir(), { recursive: true });
        copyFileSync(legacy, file);
        renameSync(legacy, `${legacy}.bak`);
        globalAccounts = createAccountsStore(file);
      }
      return globalAccounts;
    }
    if (!existsSync(file) && existsSync(legacy)) {
      mkdirSync(globalInvestDir(), { recursive: true });
      copyFileSync(legacy, file);
      renameSync(legacy, `${legacy}.bak`);
    }
    globalAccounts = createAccountsStore(file);
    return globalAccounts;
  };
  const tradingStoresFor = (root: string): TradingStores => {
    const path = investDir(root);
    let stores = tradingStoresByPath.get(path);
    if (stores === undefined) {
      stores = createTradingStores({ root: path, accounts: globalAccountsStore(root) });
      tradingStoresByPath.set(path, stores);
    }
    return stores;
  };
  /** 工作区根 → 执行器工厂 id → 实例化失败原因。/health 与 executor-missing 都读它。 */
  const executorFailures = new Map<string, Map<string, string>>();
  const tradingExecutors: ExecutorRegistry = createExecutorRegistry();
  /** 交易所适配器:核心不内置任何实现,全部由插件 `ctx.execution 切面` 注册。 */
  const exchangeRegistry = createExchangeRegistry();
  executorSinkForManifests = (factory) => tradingExecutors.registerFactory(factory);
  exchangeSinkForManifests = (adapter) => exchangeRegistry.register(adapter);
  /*
   * 行情湖驱动表:核心不内置任何交易所。插件注册进同一张表,所以「晚到」的驱动
   * 在湖运行时下一次取数时就生效(registry 是活引用,不是快照)。
   */
  const lakeVenueRegistry = createVenueRegistry();
  let lakeHttp: import('./host/feed/index.ts').FetchJson | undefined;
  const lakeVenues: InvestLakeVenues = createLakeVenueService(lakeVenueRegistry, () => lakeHttp);
  lakeVenuesForManifests = (factory) => {
    if (lakeVenues.registerMany === undefined) throw new Error('lake 注册面不支持多驱动工厂');
    return lakeVenues.registerMany(factory);
  };
  let wakeupSink: WakeupSink | undefined;
  /** `ctx.agents` 的惰性持有；inject 投递晚到时仍能接上。 */
  let agentsService: unknown;
  /** mux broker 在 WS 服务就位后才建；executor 订阅按调用时点解析。 */
  let muxBrokerRef: Pick<MuxBroker, 'subscribe'> | undefined;
  try {
    ctx.inject(['agents'], (injected) => {
      agentsService = injected.get('agents');
      wakeupSink = createAgentWakeup(agentsService);
      return () => { agentsService = undefined; wakeupSink = undefined; };
    });
  } catch (error) {
    log.warn(`agents 接线失败(信号只落盘不唤醒):${describeError(error)}`);
  }
  /*
   * 交易 playbook 是一个运行时 skill:目录在会话开始时就发给模型,所以「用户说
   * 帮我交易」这一步之前它就已经知道了流程。没有 skills 服务只是少一份说明书。
   */
  let skillsAvailable = false;
  try {
    const skillInjection = ctx.inject(['skills'], (injected) => {
      const service = injected.get('skills');
      skillsAvailable = typeof (service as { register?: unknown } | undefined)?.register === 'function';
      return registerInvestSkills(service, log);
    });
    if (typeof skillInjection === 'object' && skillInjection !== null && typeof skillInjection.dispose === 'function') {
      disposers.push(() => skillInjection.dispose?.());
    }
  } catch (error) {
    log.warn(`skills 接线失败(交易 playbook 未注册):${describeError(error)}`);
  }
  /*
   * 按工作区建核心执行器。
   *
   * 代理是**用户随时会改的设置**,而执行器是按工作区常驻的:出站面必须在每次
   * 请求时按「该工作区当前设置 + 该账户所属连接」重新解析。把 fetch 在构造时
   * 定死,表现就是「改完代理 probe 还是失败」。
   *
   * 插件执行器仍在全局表里;这张按工作区的表用 fallback 挂上去,所以插件后注册
   * 也看得见。
   */
  const egressForRoot = async (root: string, connectionId?: string): Promise<EgressFetch> => {
    const settings = await (await runtime.settings({ cwd: root })).read();
    const connection = connectionId === undefined
      ? undefined
      : settings.exchanges.find((item) => item.id === connectionId);
    const proxy = connection === undefined ? settings.proxy : providerProxyOf(settings, connection);
    return createEgressFetch(proxy, { warn: (message) => log.warn(message) });
  };
  /**
   * paper 执行器的数据面。
   *
   * **价格只读线上**：撮合必须用交易所此刻的真实价，湖里那份下载好的历史可能
   * 停在下单前的几分钟甚至几天（旧实现拿它当成交价，账面盈亏是假的）。标的
   * 静态规格与已经发生的资金费结算记录不是撮合价，仍从本地湖读；读不到时
   * 返回 undefined，由执行器降级（不取整 / 跳过资金费结算）。
   *
   * 湖读面与行情面都是晚绑定的，所以这里每次取数时现读。
   */
  async function paperSessionOf(
    root: string,
    query: PaperBarQuery,
    at: number,
  ): Promise<PaperMarketSession | undefined> {
    const settings = settingsRuntime;
    if (settings === undefined) return undefined;
    try {
      const feed = await settings.feed({ cwd: root });
      return onlinePaperSessionOf(feed, query, at);
    } catch {
      // 时钟读不到时按连续市场处理：宁可让旧行为继续，也不因为一次设置读取失败
      // 把所有 paper 单判成闭市。
      return undefined;
    }
  }

  /**
   * paper 的实时报价：先问同一个 venue 的 quote 切面，再问覆盖 A 股/ETF 的
   * 报价源。很多 ETF 的日线执行器没有分钟 bar，但 quote 面是实时的。
   */
  async function paperQuoteOf(root: string, query: PaperBarQuery): Promise<PaperQuote | undefined> {
    if (query.marketType !== 'stock' && query.marketType !== 'etf') return undefined;
    const ashare = query.exchange === 'sh' || query.exchange === 'sz' || query.exchange === 'bj';
    if (!ashare) return undefined;
    const ticker = query.ticker.trim();
    if (ticker === '') return undefined;
    const bare = ticker.replace(/^(?:sh|sz|bj)/i, '').replace(/\.(?:sh|sz|bj)$/i, '');
    const candidates: Array<{ venue: string; ticker: string; market: string }> = [];
    const add = (venue: string, value: string): void => {
      if (value === '' || candidates.some((one) => one.venue === venue)) return;
      candidates.push({ venue, ticker: value, market: query.marketType });
    };
    const quoteVenue = query.venue.startsWith('tencent.')
      ? 'tencent'
      : query.venue.startsWith('eastmoney.') ? 'eastmoney' : query.venue;
    if (quoteVenue === 'tencent' || quoteVenue === 'eastmoney') {
      add(quoteVenue, ticker);
      add(quoteVenue === 'tencent' ? 'eastmoney' : 'tencent', bare);
    } else {
      // SSE/SZSE/Infoway 自己没有 quote 切面；先问有 A 股实时报价的源。
      add('eastmoney', bare);
      add('tencent', bare);
      add(quoteVenue, ticker);
    }
    for (const candidate of candidates) {
      try {
        const result = await quoteService.readRows([candidate], {
          workspace: root,
          fields: ['open', 'high', 'low'],
        });
        if (!result.ok) continue;
        const row = result.quotes[0];
        if (row === undefined || !Number.isFinite(row.price) || row.price <= 0) continue;
        return {
          price: row.price,
          at: Number.isFinite(row.asOf) && row.asOf > 0 ? row.asOf : row.fetchedAt,
          ...(row.prevClose === undefined ? {} : { prevClose: row.prevClose }),
          ...(row.open === undefined ? {} : { open: row.open }),
          ...(row.high === undefined ? {} : { high: row.high }),
          ...(row.low === undefined ? {} : { low: row.low }),
        };
      } catch {
        // 这个报价源不通就换下一个；都失败时交给 missingBar 规则。
      }
    }
    return undefined;
  }

  async function paperBarOf(root: string, query: PaperBarQuery): Promise<PaperBar | undefined> {
    const settings = settingsRuntime;
    if (settings === undefined) return undefined;
    let bar: PaperBar | undefined;
    try {
      const feed = await settings.feed({ cwd: root });
      bar = await onlinePaperBarOf(feed, query);
    } catch {
      // 线上读失败（上游挂了/代理不对/venue 还没注册）：接着试实时报价。
      bar = undefined;
    }
    if (bar !== undefined && Date.now() - bar.at < 60_000) return bar;
    const quote = await paperQuoteOf(root, query);
    return quote === undefined ? bar : paperBarFromQuote(bar, quote);
  }

  /** 湖里的标的规格；线上行情面拿不到 step/minNotional，所以它仍是主来源。 */
  async function paperLakeInstrumentOf(query: PaperInstrumentQuery): Promise<PaperInstrument | undefined> {
    const reader = lakeReader;
    if (reader === undefined) return undefined;
    const { venue, marketType } = query;
    try {
      for (const symbol of paperLakeSymbolsOf(query)) {
        const file = await reader.readInstrument({ venue, marketType, symbol });
        if (file === undefined) continue;
        return {
          ...(file.tickSize === undefined ? {} : { tickSize: file.tickSize }),
          ...(file.stepSize === undefined ? {} : { stepSize: file.stepSize }),
          ...(file.minQty === undefined ? {} : { minQty: file.minQty }),
          ...(file.minNotional === undefined ? {} : { minNotional: file.minNotional }),
          ...(file.pricePrecision === undefined ? {} : { pricePrecision: file.pricePrecision }),
          ...(file.quantityPrecision === undefined ? {} : { quantityPrecision: file.quantityPrecision }),
          ...(file.contractSize === undefined ? {} : { contractSize: file.contractSize }),
          ...(file.listedAt === undefined ? {} : { listedAt: file.listedAt }),
          ...(file.name === undefined ? {} : { name: file.name }),
        };
      }
      return undefined;
    } catch {
      return undefined;
    }
  }

  async function paperInstrumentOf(root: string, query: PaperInstrumentQuery): Promise<PaperInstrument | undefined> {
    const local = await paperLakeInstrumentOf(query);
    const settings = settingsRuntime;
    if (settings === undefined) return local;
    try {
      const feed = await settings.feed({ cwd: root });
      // 线上目录能给的 tickSize/name 覆盖湖；stepSize/minQty 等仍由湖补。
      return mergePaperInstrument(local, await onlinePaperInstrumentOf(feed, query));
    } catch {
      return local;
    }
  }

  /**
   * 资金费结算记录。
   *
   * 它是**已发生的历史事实**（交易所按结算周期写下的费率与结算价），不是撮合
   * 现价，所以仍读湖。读不到时 undefined：执行器不推进游标，下次还会补。
   */
  async function paperFundingOf(query: PaperFundingQuery): Promise<readonly PaperFundingRecord[] | undefined> {
    const reader = lakeReader;
    if (reader === undefined) return undefined;
    const { venue, marketType, from, to } = query;
    try {
      for (const symbol of paperLakeSymbolsOf(query)) {
        const records = await reader.readFunding({ venue, marketType, symbol }, { from, to });
        if (records.length === 0) continue;
        return records.map((record) => ({
          at: record.eventTime,
          rate: record.fundingRate,
          ...(record.markPrice === undefined ? {} : { markPrice: record.markPrice }),
        }));
      }
      return [];
    } catch {
      return undefined;
    }
  }

  /**
   * provider 造凭据存储的入口。接缝是晚绑定的，凭据插件晚到不需要重挂注册。
   */
  const credentialStoreFor = (storeOptions: CredentialStoreOptions): ProviderCredentials =>
    createSeamCredentialStore({
      ...storeOptions,
      seam: () => createCredentialSeam(() => credentialsService, undefined, createProcessWorkspaceCredentials()),
    });

  const paperFlow = createPaperOrderFlow(investHub, (venue) => investRuntime.streamOf(venue)?.caps.channels);
  ctx.effect(() => () => paperFlow.dispose(), 'invest:paper-order-flow');

  const executorsForRoot = (root: string): ExecutorRegistry => {
    const failures = new Map<string, string>();
    executorFailures.set(root, failures);
    return createLazyExecutorRegistry({
      scope: {
        root,
        egress: (connectionId) => egressForRoot(root, connectionId),
        now: () => Date.now(),
        warn: (message) => log.warn(`${message}`),
        credentialStore: credentialStoreFor,
        paper: {
          orderFlow: (query) => paperFlow.read(root, query),
          bar: (query) => paperBarOf(root, query),
          instrument: (query) => paperInstrumentOf(root, query),
          funding: paperFundingOf,
          session: (query, at) => paperSessionOf(root, query, at),
        },
        /*
         * 执行器跑用户数据流时要自己开 WS，而「代理怎么走」是宿主的设置 ——
         * 所以在这里注入，和行情推送用同一套规则（含 per-provider 代理）。
         * 设置还没就绪时退回直连，不让"配置读得慢"变成"连接建不起来"。
         */
        connect: async (url) => {
          const current = settingsRuntime === undefined ? undefined : await settingsRuntime.read({ cwd: root });
          return openLiveSocket(url, current?.proxy ?? { enabled: false, url: '' });
        },
      },
      factories: () => tradingExecutors.factories(),
      fallback: tradingExecutors,
      failures,
      warn: (message) => log.warn(`${message}`),
    });
  };
  /*
   * 设置/行情运行时在下面才创建，而价格轮询在拿到 Executor Session 之后才需要它：用 getter
   * 持有，轮询真正 tick 时它一定已经就绪。
   */
  let settingsRuntime: SettingsRuntime | undefined;
  /** 代理地址不可用时也只说一次:WebSocket 会退回直连。 */
  let warnedBadWsProxy = false;
  /**
   * WebSocket 与行情 HTTP 走**同一份**代理规则(含 per-provider 的 custom 代理)。
   * 只支持 `http://` 的 CONNECT 隧道,与 feed 的声明一致;地址不可用时回退直连并告警。
   */
  const openLiveSocket = (url: string, proxy: ProxySettings): LiveSocket => {
    return openProxiedSocket(url, proxy, (message) => {
      if (warnedBadWsProxy) return;
      warnedBadWsProxy = true;
      log.warn(`${message}`);
    });
  };

  /*
   * 浏览器推送:每个工作区一条实时源(`live.ts` 自己负责 WS→轮询回退与重连),
   * 多路复用由 `market-stream.ts` 做。这里只把「工作区 → 设置/代理」接上 ——
   * 与盯盘用的是同一套规则(代理按 provider 走,行情 HTTP 与 WS 一致)。
   */
  const liveBarsByRoot = new Map<string, LiveBars>();
  const liveForRoot = (root: string): LiveBars => {
    const cached = liveBarsByRoot.get(root);
    if (cached !== undefined) return cached;
    const base = createLiveBars({
      bars: async ({ venue, ticker, timeframe, market, limit, session }) => {
        const settings = settingsRuntime;
        if (settings === undefined) return [];
        const feed = await routerFeedFor({ cwd: root });
        return (await feed.bars({
          venue,
          ticker,
          timeframe,
          ...(market === undefined ? {} : { market }),
          limit,
          ...(session === undefined ? {} : { session }),
        })).bars;
      },
      warn: (message) => log.warn(`${message}`),
    });
    const manifestLive = manifestLiveFor(root, base);
    /*
     * 只按 `bars` 通道判断能否走 Hub。盘口的宿主退化切面也会出现在
     * `streamOf(venue)` 里，但那是 `orderbook` 专用 —— 把「有 stream 切面」当成
     * 「有 bars 推送」会让没有 bars 的源不再走轮询。
     */
    const live: LiveBars = {
      subscribe: (query, onBar) => investRuntime.streamOf(query.venue)?.caps.channels.includes('bars') === true
        ? manifestLive.subscribe(query, onBar)
        : base.subscribe(query, onBar),
      transports: () => [...base.transports(), ...manifestLive.transports()],
      stopAll: () => { manifestLive.stopAll(); base.stopAll(); },
    };
    liveBarsByRoot.set(root, live);
    return live;
  };

  /*
   * 共享实时订阅:盯盘(给 Executor Session 喂价、触发保护单)与浏览器推送要的是**同一份**数据,
   * 各自建一条上游等于两条 WS + 两套轮询回退。注册表把 `(root, venue, ticker, tf)`
   * 收成一条,两个消费者都是它的监听者。
   */
  const liveRegistry = createLiveRegistry({
    liveFor: liveForRoot,
    warn: (message) => log.warn(`${message}`),
  });
  disposers.push(() => { liveRegistry.stop(); });
  /** 把注册表适配成 `LiveBars` 的形状:两个消费方的契约都不用动。 */
  const liveSourceFor = (root: string) => ({
    subscribe: (
      query: {
        venue: string;
        ticker: string;
        timeframe: string;
        market?: string;
        session?: 'regular' | 'extended';
      },
      onBar: (event: LiveBarEvent) => void,
    ) => {
      /*
       * manifest 流的 venue 不经过 liveRegistry：Hub 才是它唯一的上游；
       * liveRegistry 只服务没有 stream 切面的源（共享轮询）。两条账本不能互相
       * 复用，否则会把 Hub 订阅降成轮询。
       */
      const manifest = investRuntime.streamOf(query.venue)?.caps.channels.includes('bars') === true;
      if (manifest) {
        return liveForRoot(root).subscribe(query, onBar);
      }
      const handle = liveRegistry.subscribe({ root, ...query }, onBar);
      return {
        query,
        transport: () => handle.transport() as LiveTransport,
        stop: () => { handle.stop(); },
      };
    },
  });

  /*
   * host 侧行情订阅面：价格预警/以后的盯盘类插件只拿结构化 subject，
   * 由这里折成 `liveSourceFor`（与 executor/浏览器同一个上游）与 `feed.bars`。
   */
  try {
    const marketWatch = createInvestMarketWatch({
      venues: () => investRuntime.venues(),
      defaultRoot: () => processWorkspaceRoot() ?? process.cwd(),
      read: async (query, root, limit) => {
        const feed = await routerFeedFor({ cwd: root });
        const result = await feed.bars({
          venue: query.venue,
          ...(query.market === undefined ? {} : { market: query.market }),
          ticker: query.ticker,
          timeframe: query.timeframe,
          limit,
          ...(query.session === undefined ? {} : { session: query.session }),
        });
        return {
          bars: result.bars,
          asOf: result.asOf,
          ...(result.stale === true ? { stale: true } : {}),
        };
      },
      subscribe: (query, root, onEvent, signal) => {
        const live = liveSourceFor(root);
        const sub = live.subscribe(
          {
            venue: query.venue,
            ...(query.market === undefined ? {} : { market: query.market }),
            ticker: query.ticker,
            timeframe: query.timeframe,
            ...(query.session === undefined ? {} : { session: query.session }),
          },
          (event) => {
            onEvent({ bar: event.bar, closed: event.closed, transport: event.transport });
          },
        );
        void signal;
        return { stop: () => { sub.stop(); }, transport: () => sub.transport() };
      },
    });
    ctx.provide?.('investMarketWatch', marketWatch);
  } catch (error) {
    log.warn(`investMarketWatch 未提供(可能已被提供):${describeError(error)}`);
  }

  /**
   * 行情落盘实例，全局一份。
   *
   * 三个消费者(行情取数、NAV 的 mark、盯盘落盘)必须共用**同一个**实例:缓存
   * 内部的写入是串行的,两份实例会各排一条队,于是同时对同一份存储做替换 ——
   * 后写的把先写的覆盖掉,丢一整段历史。
   *
   * 路径不随工作区变:`$DSH_HOME/invest/cache/bars.sqlite`。行情是交易所的公开
   * 事实,同一个标的在哪个仓库里看都是同一份;按工作区各存一份只会让缓存冷启动。
   * 参数保留是为了调用点不改成两套形状,不再参与路径。
   */
  let barsCache: BarsDiskCache | undefined;
  let intradayWatch: IntradayWatch | undefined;
  const barsCacheFor = (_root: string): BarsDiskCache => {
    barsCache ??= createBarsDiskCache({
      root: globalCacheDir(),
      warn: (message) => log.warn(`${message}`),
    });
    return barsCache;
  };

  /** 盯盘与执行会话共用同一个 recorder：同一序列的写节流和 SQLite 串行都只有一份。 */
  const liveBarRecorders = new Map<string, LiveBarRecorder>();
  const liveBarRecorderFor = (root: string): LiveBarRecorder => {
    const path = investDir(root);
    let recorder = liveBarRecorders.get(path);
    if (recorder === undefined) {
      recorder = createLiveBarRecorder({
        cache: () => barsCacheFor(root),
        warn: (message) => log.warn(`${message}`),
      });
      liveBarRecorders.set(path, recorder);
    }
    return recorder;
  };

  const tradingRuntimeFor = (root: string): TradingRuntime => {
    const path = investDir(root);
    let runtime = tradingRuntimes.get(path);
    if (runtime === undefined) {
      runtime = createTradingRuntime({
        root: path,
        wakeup: () => wakeupSink,
        executors: executorsForRoot(root),
        stores: tradingStoresFor(root),
        riskRules,
        egress: () => egressForRoot(root),
        executorFailure: (executorId) => {
          const failure = executorFailures.get(root)?.get(executorId);
          if (failure !== undefined) return failure;
          const factories = tradingExecutors.factories();
          if (factories.some((factory) => factory.id === executorId)) return undefined;
          /*
           * 只说「插件未加载或已卸载」会把「id 已变更」也归到同一句里 —— 2026-11
           * 的 Binance 市场段改名就因此看起来像插件没装。现存的 id 直接列出来；
           * 从 executorId 里拆 venue 会把这句诊断变成一次隐式协议解析。
           */
          const alternatives = factories.map((factory) => factory.id);
          if (alternatives.length === 0) {
            return `没有注册执行器工厂 ${executorId}（执行器插件可能未安装或已卸载）`;
          }
          return `没有注册执行器工厂 ${executorId}（现有执行器：${alternatives.slice(0, 4).join(' / ')}${alternatives.length > 4 ? ' 等' : ''}）`;
        },
        warn: (message) => log.warn(`${message}`),
        // NAV 的 mark 来自行情缓存:和 K 线是同一份事实,不再另写一份观测流水。
        marks: (instrument) => barsCacheFor(root).marks({ source: instrument.venue, symbol: instrument.ticker }),
        /*
         * 组合/NAV/账户持仓从执行会话投影读。每次现读，不缓存整份 view：执行会话
         * 随时在追加事件，缓存会让页头与交易页看到不同的成交。
         */
        executorSessions: async () => {
          const projections: ExecutorProjection[] = [];
          const seen = new Set<string>();
          const collect = async (host: ExecutorSessionHost): Promise<void> => {
            for (const row of await host.list()) {
              if (seen.has(row.sessionId)) continue;
              seen.add(row.sessionId);
              const [detail, view] = await Promise.all([
                host.inspect(row.sessionId).catch(() => undefined),
                executorApiFor(root, row.sessionId).then((api) => api.snapshot(row.sessionId)).catch(() => undefined),
              ]);
              if (view === undefined) continue;
              projections.push({
                executorSessionId: row.sessionId,
                ...(detail?.strategyId === undefined ? {} : { strategyId: detail.strategyId }),
                createdAt: row.createdAt,
                accounts: view.accounts.map((account) => ({
                  ...account,
                  ...(detail?.header.accounts.find((entry) => entry.accountId === account.accountId)?.initialCash === undefined
                    ? {}
                    : { initialCash: detail.header.accounts.find((entry) => entry.accountId === account.accountId)!.initialCash }),
                })),
                positions: view.positions,
                fills: view.fills,
              });
            }
          };
          await collect(executorHostFor(root));
          /*
           * 实盘会话是全局单例，不在工作区的会话列表里。它的账本（含对账采纳的
           * 外部仓位）必须算进组合，否则资产页会把实盘持仓一律标成「本地没有」。
           */
          const live = await livePersistenceFor().stat(LIVE_EXECUTOR_SESSION_ID).catch(() => undefined);
          if (live !== undefined) await collect((await liveStackFor(root)).host);
          return projections;
        },
      });
      tradingRuntimes.set(path, runtime);
      // 收窄到 const：下面的闭包在 `if` 之外执行，拿不到 let 的收窄。
      const created = runtime;
      /**
       * 一条 Executor Session 的行情 venue。
       *
       * 顺序是刻意的:执行器声明的优先 —— 永续账户的代码不在现货源上存在,拿账户
       * 绑定的现货源去订阅只会得到一串 not-covered。执行器没声明时才用 Executor Session 创建时
       * 绑定的数据源(源 id 与 venue id 是同一个字符串:内置源、交易所派生源、插件
       * venue 都遵守这条约定)。都没有就是 undefined,由盯盘循环跳过并告警 ——
       * 不再回退到某个全局默认源。
       */
    }
    return runtime;
  };
  /** 交易所 Key 服务按工作区缓存:它持有该工作区的 runtime 与设置存储。 */
  const exchangeServices = new Map<string, ExchangeService>();
  const exchangeServiceFor = (root: string): ExchangeService => {
    const key = investDir(root);
    let service = exchangeServices.get(key);
    if (service === undefined) {
      service = createExchangeService({
        runtime: tradingRuntimeFor(root),
        settings: () => runtime.settings({ cwd: root }),
        exchanges: exchangeRegistry,
        warn: (message) => log.warn(message),
      });
      exchangeServices.set(key, service);
    }
    return service;
  };
  const exchangesFor = async (hints: WorkspaceHints): Promise<ExchangeService> =>
    exchangeServiceFor(await resolveWorkspace.resolve(hints));
  /* v8 ignore start -- 真实 webServer 路由的接线；单测的 createInvestHandler 用替身 trading，e2e 覆盖这条。 */
  const tradingFor = async (hints: WorkspaceHints): Promise<TradingRuntime> => {
    const root = await resolveWorkspace.resolve({
      ...(hints.sessionId === undefined ? {} : { sessionId: hints.sessionId as string }),
      ...(hints.cwd === undefined ? {} : { cwd: hints.cwd }),
      ...(hints.workspace === undefined ? {} : { workspace: hints.workspace }),
    });
    return tradingRuntimeFor(root);
  };
  /** 一个执行会话根的栈；生命周期跟着 apply 的清理链走。 */
  type ExecutorStack = {
    readonly key: string;
    readonly workspaceRoot: string;
    readonly host: ExecutorSessionHost;
    readonly persistence: ExecutorSessionPersistence;
    readonly market: ExecutorSessionMarket;
    reconcile(executorSessionId: string): Promise<ReconcileReport>;
    /** 用 provider 自己的 previewOrder 算一个标的的下单约束（不占额度、不落日志）。 */
    previewConstraints(account: ComposedAccount, instrument: { readonly venue: string; readonly ticker: string; readonly market?: string }): Promise<{
      readonly minNotional?: number;
      readonly minQty?: number;
      readonly stepSize?: number;
    } | undefined>;
    /** 关掉某个 agent 的全部订阅（unlink 用）；返回关闭条数。 */
    closeAgentSubscriptions(agentSessionId: string): Promise<number>;
    dispose(): void;
  };
  const executorStacks = new Map<string, ExecutorStack>();
  const executorApis = new Map<string, ExecutorSessionApi>();
  const executorApprovals = new Map<string, ExecutorApprovalBroker>();
  /**
   * 一个持久化根上的执行会话栈：host（编排 + 执行器装配）与 market（行情订阅）
   * 共用同一份 JSONL 后端与同一个审批中转。
   *
   * 装配是异步的：live/testnet 账户要去交易所账户库读一次，paper 则只构造账户身份。
   */
  const restoreOnBoot = resolveRestoreOnBoot(config);

  /**
   * 账户通道的视图流来源。`executorApiFor` 在这一段之后才定义，而订阅只在请求期
   * 打开（apply 早已返回），所以这里用晚绑定的引用，不重排装配顺序。
   */
  let accountStreamApiFor: ((root: string, executorSessionId: string) => Promise<ExecutorSessionApi>) | undefined;

  const executorStackFor = (root: string, dataDir?: string): ExecutorStack => {
    /*
     * 键用**数据根**而不是工作区字符串：同一目录经符号链接/未规范化路径进来时，
     * 两个 root 会解析到同一个库；按 root 缓存会建出两个栈、两个 SQLite 连接，
     * 打开同一条会话时就会撞上自己的目录锁。
     *
     * `dataDir` 只给全局实盘用：会话数据落在 `~/.dsh/invest/live`，账户与执行器
     * 仍来自创建它的工作区。
     */
    const stackKey = dataDir === undefined ? investDir(root) : `${dataDir}\u0000${root}`;
    const cached = executorStacks.get(stackKey);
    if (cached !== undefined) return cached;
    const cachedBroker = executorApprovals.get(stackKey);
    const broker = cachedBroker ?? createExecutorApprovalBroker();
    if (cachedBroker === undefined) executorApprovals.set(stackKey, broker);
    const persistence = createSqliteExecutorSessionPersistence({
      root: dataDir ?? join(investDir(root), 'executor-sessions'),
      onWarning: (message) => { log.warn(message); },
    });
    /*
     * risk/approval gate 是**整个宿主一份**（loop 交来的 item 不带会话 id），而审批
     * 中转与 UI 的 decide 都按会话分键。于是 attach 时按 inbox target 记一份
     * 「(executorId, accountId) → sessionId」的登记，gate 进来时按 item.target 反查。
     * 同一个 live 账户被两条会话同时占用会撞键（按 attach 顺序取第一条）：gate 面缺
     * 会话维度，这是已知且被刻意保留的退化。
     */
    const targetSessions = new Map<string, string[]>();
    const sessionHeaders = new Map<string, ExecutorSessionHeader>();
    const targetKeyOf = (executorId: string, accountId: string): string => `${executorId}\u0000${accountId}`;
    const registerTargets = (handle: ExecutorSessionHandle): void => {
      sessionHeaders.set(handle.id, handle.header);
      for (const account of handle.header.accounts) {
        const key = targetKeyOf(account.executorId, account.accountId);
        const ids = targetSessions.get(key) ?? [];
        if (!ids.includes(handle.id)) ids.push(handle.id);
        targetSessions.set(key, ids);
      }
    };
    const unregisterTargets = (executorSessionId: string): void => {
      sessionHeaders.delete(executorSessionId);
      for (const [key, ids] of [...targetSessions]) {
        const next = ids.filter((id) => id !== executorSessionId);
        if (next.length === 0) targetSessions.delete(key);
        else targetSessions.set(key, next);
      }
    };
    const sessionOfTarget = (target: ActionTarget): string | undefined => (target.kind === 'executor'
      ? targetSessions.get(targetKeyOf(target.executorId, target.accountId))?.[0]
      : undefined);
    /**
     * 下单前风控：limits 冻结在 header 的 `policies.risk` 里（建会话时写入），
     * 净持仓与日计数从这条会话自己的日志折叠。human-approval 只回 ask，收口交给 approval gate。
     */
    const risk: RiskGate = createExecutorRiskGate({
      sessionOfTarget,
      headerOf: (executorSessionId) => sessionHeaders.get(executorSessionId),
      eventsOf: (executorSessionId) => persistence.read(executorSessionId),
      pricingOf: async (account) => {
        const { trading, tradingAccount } = await openTradingExecution(account);
        const amount = trading.riskNotional;
        return {
          ...(trading.marketType === undefined ? {} : { market: trading.marketType }),
          ...(amount === undefined ? {} : {
            amount: (instrument, side, qty, price) => amount(instrument.ticker, side, qty, price, tradingAccount),
          }),
        };
      },
    });
    const approval: ApprovalGate = (request, item, signal) => {
      const executorSessionId = sessionOfTarget(item.target);
      if (executorSessionId === undefined) {
        // 认不出会话就 fail closed：不凭空批准，也不把等待挂死到超时。
        return Promise.resolve({
          outcome: 'timeout', decidedBy: 'policy', decidedAt: Date.now(),
          decisionSource: 'timeout', policy: request.policy, deadline: request.deadline,
        });
      }
      return broker.gateFor(executorSessionId)(request, item, signal);
    };
    /** 读不到日志只影响恢复质量，不该让装配失败：空表 = 没有可恢复的账本。 */
    const logOf = async (executorSessionId: string): Promise<readonly ExecutorEvent[]> => {
      try {
        return await persistence.read(executorSessionId);
      } catch (error) {
        log.warn(`[dsh-invest] 读不到执行会话日志 ${executorSessionId}:${describeError(error)}`);
        return [];
      }
    };
    /**
     * 执行器自己持有的账本（paper/live 的现金、持仓、资金费游标）落在 `plugin:executor-state`。
     * compose 不替宿主恢复这份账本，所以这里在读日志时自己折一遍，按 executorId 取最后一条。
     */
    const executorStatesOf = (events: readonly ExecutorEvent[]): ReadonlyMap<string, unknown> => {
      const states = new Map<string, unknown>();
      for (const event of events) {
        if (event.type !== 'plugin:executor-state') continue;
        const data = event.data;
        if (data === null || typeof data !== 'object' || Array.isArray(data)) continue;
        const row = data as Record<string, unknown>;
        const executorId = row['executorId'];
        if (typeof executorId !== 'string' || executorId === '' || !('state' in row)) continue;
        states.set(executorId, row['state']);
      }
      return states;
    };
    /**
     * 一个账户 ref → 「执行器实例 + 交易账户」：
     * paper 账户只构造身份（账本在执行器自己手里），live/testnet 才读账户库。
     *
     * paper 的起始现金/杠杆来自 header 的 account（见 `paperTradingAccountOf`）：
     * 它们是账户出生时点的事实，不写 accounts.json，也不在这里另造默认值。
     */
    const openTradingExecution = async (entry: ComposedAccount): Promise<OpenedExecution> => {
      const legacy = executorsForRoot(root);
      const mode = entry.mode as ExecutionMode;
      const factory = legacyFactoryOf(legacy.factories(), EXECUTION_KIND_RULES, {
        executorId: entry.executorId, pluginId: entry.pluginId, kind: entry.kind, mode,
      });
      const trading = legacy.get(entry.executorId) ?? (factory === undefined ? undefined : legacy.get(factory.id));
      if (trading === undefined) throw new Error(`executor-missing: ${entry.executorId}`);
      if (mode === 'paper') {
        return { trading, tradingAccount: paperTradingAccountOf(entry) };
      }
      const { items } = await tradingStoresFor(root).accounts.read();
      const tradingAccount = items.find((one) => one.id === entry.accountId);
      if (tradingAccount === undefined) throw new Error(`account-missing: ${entry.accountId}`);
      if (tradingAccount.mode !== mode || tradingAccount.executorId !== trading.id || !trading.modes.includes(mode)) {
        throw new Error('executor-account-mismatch');
      }
      return { trading, tradingAccount };
    };
    /**
     * create 强制要求至少一个执行器，而「只写终态日志」的回测会话没有可连的交易
     * 执行器：给一个只有身份、没有动作的占位执行器。会话随即被 `createTerminal` 停掉，
     * 它永远不会被 pump。
     */
    const inertExecutorOf = (account: ComposedAccount): Executor => {
      const executorAccount: ExecutorAccount = {
        accountId: account.accountId,
        mode: account.mode,
        venue: account.venue,
        accountRef: account.accountRef,
      };
      const rejected: ExecutorReceipt = {
        requestId: 'backtest', status: 'rejected', data: { code: 'unsupported-target' },
      };
      return {
        executorId: account.executorId,
        pluginId: account.pluginId,
        kind: account.kind,
        account: executorAccount,
        actions: () => [],
        inbox: () => [],
        claim: (_admission: ClaimableAdmission): readonly InboxItem[] => [],
        submit: async (_call: ActionCall) => rejected,
        pumpOne: async (_authorize?: PumpAuthorize) => undefined,
        close: async () => {},
      };
    };
    const buildExecutors = async (
      header: ExecutorSessionHeader,
      append: (event: PendingExecutorEvent) => Promise<void>,
    ): Promise<readonly Executor[]> => {
      // 账本恢复必须先于装配：执行器在第一次下单时才读自己的 state。
      const states = executorStatesOf(await logOf(header.sessionId));
      const executors: Executor[] = [];
      for (const account of header.accounts) {
        if (account.mode === 'backtest') { executors.push(inertExecutorOf(account)); continue; }
        const opened = await openTradingExecution(account);
        const state = states.get(account.executorId);
        if (state !== undefined) opened.trading.restoreState?.(header.sessionId, state);
        executors.push(adaptTradingExecutor({
          executorId: account.executorId,
          executorSessionId: header.sessionId,
          pluginId: account.pluginId,
          kind: account.kind,
          mode: account.mode,
          account: {
            accountId: account.accountId,
            mode: account.mode,
            venue: account.venue,
            accountRef: account.accountRef,
          },
          tradingAccount: opened.tradingAccount,
          trading: opened.trading,
          append,
          marketType: opened.trading.marketType,
          now: () => Date.now(),
        }));
      }
      return executors;
    };
    /** market/pine 在 host 之后建（host 的 series/onAttach 要引用它们），所以用可空引用转发。 */
    let market: ExecutorSessionMarket | undefined;
    let pine: PineSignalWatch | undefined;
    /** 补历史用的行情门面；同一工作区只建一次。 */
    let pineBars: Promise<HostFeed> | undefined;
    /** subscriptionId → 发起它的会话与 agent；投递与收尾都按这张表归属。 */
    const subscriptionOwners = new Map<string, { executorSessionId: string; agentSessionId: string }>();
    let hostForSubscriptions: ExecutorSessionHost | undefined;
    const deliverInjection: InjectionDeliver = createInjectionDelivery({
      append: (delivery, event) => {
        const owner = subscriptionOwners.get(delivery.subscriptionId);
        const compose = owner === undefined ? undefined : hostForSubscriptions?.composeOf(owner.executorSessionId);
        // 订阅者的日志已经不在了：这帧没有可写入的事实源，直接失败由端口记账。
        if (compose === undefined) throw new Error(`executor session for ${delivery.subscriptionId} is not attached`);
        return compose.append(event);
      },
      agents: () => agentsService,
    });
    const subscriptions: MuxSessionSubscriptions = createMuxSessionSubscriptions({
      broker: {
        subscribe: (request) => {
          const broker = muxBrokerRef;
          if (broker === undefined) return Promise.reject(new Error('mux is not ready'));
          return broker.subscribe(request);
        },
      },
      workspaceOf: async (agentSessionId) => {
        try {
          return await resolveWorkspace.resolve({ sessionId: agentSessionId });
        } catch {
          return undefined;
        }
      },
      /*
       * 会话自己的账户通道（balance / orders / positions / myTrades）由执行会话的
       * 视图流供给：paper 的账本在日志里，live 的账本也在同一条会话视图里。带
       * venue/credential/symbol 的 key 是交易所私有流（能看别的账户），仍走 broker。
       */
      localSourceOf: (input) => {
        const apiFor = accountStreamApiFor;
        if (apiFor === undefined || !isAccountStreamKind(input.kind)) return undefined;
        const key = typeof input.key === 'object' && input.key !== null && !Array.isArray(input.key)
          ? input.key as Record<string, unknown>
          : undefined;
        if (key !== undefined
          && (key['venue'] !== undefined || key['credential'] !== undefined || key['symbol'] !== undefined)) {
          return undefined;
        }
        const accountId = typeof key?.['accountId'] === 'string' && key['accountId'] !== ''
          ? key['accountId']
          : undefined;
        return createAccountStreamSource({
          kind: input.kind,
          ...(accountId === undefined ? {} : { accountId }),
          open: async function* () {
            const api = await apiFor(root, input.executorSessionId);
            yield* api.eventStream(input.executorSessionId, 0);
          },
        });
      },
      deliver: deliverInjection,
      agentDeny: agentDenyOf,
      warn: (message) => log.warn(message),
    });
    /** 每个会话一个包装端口：记录下来源，投递才知道该往哪条日志写。 */
    const subscriptionPortOf = (executorSessionId: string) => ({
      async open(input: {
        agentSessionId: string; kind: string; key: unknown; subscriptionId?: string;
      }) {
        const opened = await subscriptions.open({ ...input, executorSessionId });
        subscriptionOwners.set(opened.subscriptionId, { executorSessionId, agentSessionId: input.agentSessionId });
        return opened;
      },
      async close(input: { agentSessionId: string; subscriptionId: string }) {
        const closed = await subscriptions.close(input);
        if (closed) subscriptionOwners.delete(input.subscriptionId);
        return closed;
      },
    });
    async function closeSessionSubscriptions(executorSessionId: string): Promise<void> {
      for (const [subscriptionId, owner] of subscriptionOwners) {
        if (owner.executorSessionId !== executorSessionId) continue;
        subscriptionOwners.delete(subscriptionId);
        await subscriptions.close({ agentSessionId: owner.agentSessionId, subscriptionId }).catch(() => undefined);
      }
    }
    async function closeAgentSubscriptions(agentSessionId: string): Promise<number> {
      let closed = 0;
      for (const [subscriptionId, owner] of subscriptionOwners) {
        if (owner.agentSessionId !== agentSessionId) continue;
        subscriptionOwners.delete(subscriptionId);
        if (await subscriptions.close({ agentSessionId, subscriptionId }).catch(() => false)) closed += 1;
      }
      return closed;
    }

    /**
     * 账户侧对账：先拿会话句柄，再经它自己的 compose 写 reconcile/*。
     * host.open 只接管 running；终态/未 attach 的会话没有可对账的执行器，报告零。
     */
    async function reconcileOf(executorSessionId: string): Promise<ReconcileReport> {
      const empty: ReconcileReport = { checked: 0, drift: 0, resolved: 0, failed: 0 };
      const handle = await host.open(executorSessionId);
      if (handle === undefined) return empty;
      const compose = host.composeOf(executorSessionId);
      if (compose === undefined) return empty;
      return reconcileSession({ handle, append: (event) => compose.append(event), openTrading: openTradingExecution, now: () => Date.now() });
    }
    const host = createExecutorSessionHost({
      persistence,
      buildExecutors,
      scheduleOf: scheduleOfHeader,
      validateScript: async ({ body, plot }) => {
        const engine = hostIndicatorEngines.get('pine');
        if (engine === undefined) return { ok: true };
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5_000);
        try {
          const output = await engine.run(body, scriptValidationBars(), { signal: controller.signal });
          return selectSignalPlot(output, plot) === undefined
            ? { ok: false, code: 'script-no-output', message: '脚本没有可读的数值 plot' }
            : { ok: true };
        } catch (error) {
          return { ok: false, code: 'script-error', message: describeError(error) };
        } finally {
          clearTimeout(timer);
        }
      },
      market: createMarketObservationPort({ marks: (series) => barsCacheFor(root).marks({ source: series.venue, symbol: series.instrument }) }),
      subscriptions: subscriptionPortOf,
      series: (handle) => market?.seriesOf(handle.id) ?? [],
      risk,
      approval,
      finalReconcile: (handle, append) => reconcileSession({
        handle, append, openTrading: openTradingExecution, now: () => Date.now(),
      }).then(() => undefined),
      injections: () => ({
        recover: ({ events, append }) => recoverInjections({
          events, append, agents: () => agentsService,
        }),
      }),
      /*
       * 审批裁决推到这条会话的信号通道：agent 订了就能收到「批了 / 拒了」，
       * 不用轮询 inbox 或读日志。
       */
      onApprovalDecided: (handle, decision) => {
        void (async () => {
          const agents = await host.listAgents(handle.id);
          if (agents.length === 0) return;
          await subscriptions.publish({
            kind: 'dataset',
            key: { dataset: SESSION_SIGNALS_DATASET_ID, params: { sessionId: handle.id } },
            payload: { sessionId: handle.id, approval: decision },
            text: [
              `审批 ${decision.outcome}：${decision.approvalId}${decision.actionId === undefined ? '' : ` · action ${decision.actionId}`}${decision.by === undefined ? '' : ` · by ${decision.by}`}`,
              `执行会话 ${handle.id} · ${new Date().toISOString()}`,
            ].join('\n'),
            meta: { asOf: Date.now() },
            agentSessionIds: agents,
          });
        })().catch((error: unknown) => {
          log.warn(`approval decision notify failed for ${handle.id}:${describeError(error)}`);
        });
      },
      onTriggerFired: async (handle, fire, definition) => deliverTriggerFire({
        sessionId: handle.id,
        definition,
        fire,
        agents: await host.listAgents(handle.id),
        publish: (frame) => subscriptions.publish(frame),
      }),
      beforeArm: (handle, compose) => reconcileSession({
        handle, append: (event) => compose.append(event),
        openTrading: openTradingExecution, now: () => Date.now(),
      }).then(() => undefined),
      onUnknown: (executorSessionId) => {
        void reconcileOf(executorSessionId).catch((error: unknown) => {
          log.warn(`executor session ${executorSessionId} unknown-order reconcile failed:${describeError(error)}`);
        });
      },
      onAttach: (handle) => {
        registerTargets(handle);
        market?.attach(handle);
        pine?.attach(handle);
      },
      onDetach: (executorSessionId) => {
        unregisterTargets(executorSessionId);
        market?.detach(executorSessionId);
        pine?.detach(executorSessionId);
        void closeSessionSubscriptions(executorSessionId);
      },
      /*
       * 实盘会话创建后立刻对一次账。视图里的账户/持仓只认 `book/snapshot`，
       * 默认调度要等第一拍（5 分钟）才写；不等这一拍，交易详情页在创建后的
       * 头几分钟只能显示空账户。失败只 warn，首拍仍会再对一次。
       */
      onCreated: (handle) => {
        if (!handle.header.accounts.some((account) => account.mode === 'live' || account.mode === 'testnet')) return;
        const compose = host.composeOf(handle.id);
        if (compose === undefined) return;
        void reconcileSession({
          handle,
          append: (event) => compose.append(event),
          openTrading: openTradingExecution,
          now: () => Date.now(),
        }).catch((error: unknown) => {
          log.warn(`[dsh-invest] initial reconcile failed for ${handle.id}:${describeError(error)}`);
        });
      },
      now: () => Date.now(),
      warn: (message) => log.warn(message),
    });
    hostForSubscriptions = host;
    market = createExecutorSessionMarket({
      // 与浏览器推送、旧盯盘共用同一条上游；每根新 bar 直接请求一次 immediate tick。
      live: () => liveSourceFor(root),
      host: { onBar: (executorSessionId, bar) => host.onBar(executorSessionId, bar) },
      journal: (executorSessionId, event) => hostForSubscriptions?.composeOf(executorSessionId)?.append(event),
      persistBars: (query, bars) => { liveBarRecorderFor(root).record(query, bars); },
      warn: (message) => log.warn(`${message}`),
    });
    pine = createPineSignalWatch({
      live: () => liveSourceFor(root),
      readBars: async (query, limit) => {
        try {
          pineBars ??= routerFeedFor({ cwd: root });
          const feed = await pineBars;
          const timeframe = velaTimeframe(query.timeframe);
          if (timeframe === undefined) throw new Error(`不支持的周期 ${query.timeframe}`);
          const result = await feed.bars({
            venue: query.venue,
            ticker: query.ticker,
            ...(query.market === undefined ? {} : { market: query.market }),
            timeframe,
            limit,
            ...(query.session === undefined ? {} : { session: query.session }),
          });
          return result.bars;
        } catch (error) {
          pineBars = undefined;
          throw error;
        }
      },
      runScript: async (script, plot, bars, signal) => {
        const engine = hostIndicatorEngines.get('pine');
        if (engine === undefined) return { ok: false, code: 'engine-missing' };
        try {
          const output = await engine.run(script.body, bars, { signal });
          const selected = selectSignalPlot(output, plot);
          return selected === undefined
            ? { ok: false, code: 'script-no-output' }
            : { ok: true, values: selected.values, plot: selected.title };
        } catch (error) {
          return { ok: false, code: 'script-error', message: describeError(error) };
        }
      },
      fire: (executorSessionId, input) => host.fireTrigger(executorSessionId, input),
      journal: (executorSessionId, event) => hostForSubscriptions?.composeOf(executorSessionId)?.append(event),
      watchAppend: (executorSessionId, listener) => host.watchAppend(executorSessionId, listener),
      warn: (message) => log.warn(message),
    });
    const reconcileTimer = setInterval(() => {
      for (const id of host.activeIds()) {
        void reconcileOf(id).catch((error: unknown) => {
          log.warn(`executor session ${id} periodic reconcile failed:${describeError(error)}`);
        });
      }
    }, 5 * 60_000);
    (reconcileTimer as { unref?: () => void }).unref?.();
    const stack: ExecutorStack = {
      key: stackKey,
      workspaceRoot: root,
      host,
      persistence,
      market,
      reconcile: reconcileOf,
      async previewConstraints(account, instrument) {
        const opened = await openTradingExecution(account);
        const preview = await opened.trading.previewOrder?.({
          clientOrderId: 'market-inspect',
          executorSessionId: 'market-inspect',
          accountId: account.accountId,
          instrument: { venue: instrument.venue, ticker: instrument.ticker, ...(instrument.market === undefined ? {} : { market: instrument.market }) },
          side: 'buy',
          type: 'limit',
          qty: 1,
          limitPrice: 1,
          basis: 'market.inspect',
          referencePrice: 1,
        }, opened.tradingAccount);
        return preview === undefined ? undefined : {
          ...(preview.minNotional === undefined ? {} : { minNotional: preview.minNotional }),
          ...(preview.minQty === undefined ? {} : { minQty: preview.minQty }),
          ...(preview.stepSize === undefined ? {} : { stepSize: preview.stepSize }),
        };
      },
      closeAgentSubscriptions,
      dispose() {
        clearInterval(reconcileTimer);
        pine.dispose();
        market.dispose();
        void subscriptions.dispose();
        void host.dispose();
      },
    };
    executorStacks.set(stackKey, stack);
    if (restoreOnBoot) {
      void host.restoreRunning().then((results) => {
        for (const result of results) {
          if (result.state === 'failed') {
            log.warn(`executor session ${result.sessionId} restore failed:${result.error ?? 'unknown'}`);
          }
        }
      }).catch((error: unknown) => {
        log.warn(`executor session restore failed:${describeError(error)}`);
      });
    }
    return stack;
  };

  /**
   * 全局实盘会话的数据根：`~/.dsh/invest/live`，固定 id `live`。
   *
   * 只有一条日志，没有创建/停止/换代；账户与执行器仍来自创建它的工作区，
   * 工作区路径写在 header 的 `policies.live` 里。
   */
  const liveDataDir = (): string => join(globalInvestDir(), 'live');

  /**
   * 旧版实盘目录多一层：`~/.dsh/invest/live/live`。新版会话目录就是数据根本身，
   * 旧目录里只剩两样已知 sidecar（会话锁与已废弃的权益采样）。旧锁还活着时不动它。
   */
  async function cleanupLegacyLiveDirectory(root: string): Promise<void> {
    const legacy = join(root, LIVE_EXECUTOR_SESSION_ID);
    const entries = await readdir(legacy, { withFileTypes: true }).catch(() => undefined);
    if (entries === undefined || entries.length === 0) return;
    const known = new Set(['session.lock', 'equity.jsonl']);
    if (entries.some((entry) => !entry.isFile() || !known.has(entry.name))) return;
    try {
      const record = JSON.parse(await readFile(join(legacy, 'session.lock'), 'utf8')) as { readonly pid?: unknown };
      const pid = record.pid;
      if (typeof pid === 'number' && Number.isSafeInteger(pid) && pid > 0) {
        process.kill(pid, 0);
        return;
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EPERM') return;
    }
    await rm(legacy, { recursive: true, force: true }).catch(() => undefined);
  }
  void cleanupLegacyLiveDirectory(liveDataDir()).catch((error: unknown) => {
    log.warn(`[dsh-invest] 清理旧实盘会话目录失败:${describeError(error)}`);
  });
  let livePersistence: ExecutorSessionPersistence | undefined;
  const livePersistenceFor = (): ExecutorSessionPersistence => {
    livePersistence ??= createSqliteExecutorSessionPersistence({
      root: liveDataDir(),
      onWarning: (message) => { log.warn(message); },
    });
    return livePersistence;
  };
  let liveWorkspaceCache: string | undefined;

  function liveWorkspaceOf(header: ExecutorSessionHeader): string | undefined {
    const value = header.policies['live']?.value;
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const workspace = (value as Record<string, unknown>)['workspace'];
    return typeof workspace === 'string' && isAbsolute(workspace) ? workspace : undefined;
  }

  async function liveWorkspaceFor(fallback: string): Promise<string> {
    if (liveWorkspaceCache !== undefined) return liveWorkspaceCache;
    const header = await livePersistenceFor().readHeader(LIVE_EXECUTOR_SESSION_ID).catch(() => undefined);
    const workspace = (header === undefined ? undefined : liveWorkspaceOf(header)) ?? fallback;
    liveWorkspaceCache = workspace;
    return workspace;
  }

  /** 实盘会话所属的执行会话栈；数据根固定是 `~/.dsh/invest/live`。 */
  async function liveStackFor(fallbackRoot: string): Promise<ExecutorStack> {
    return executorStackFor(await liveWorkspaceFor(fallbackRoot), liveDataDir());
  }

  /*
   * 预热：宿主重启后先把已有 running 的 live 栈建起来，省掉第一条页面请求里的
   * persistence 懒开库。这里**不 attach** —— `restoreOnBoot` 默认 false，恢复由
   * 页面读侧的后台 `resume` 触发，GET 只读日志、不等 buildExecutors/reconcile。
   */
  void (async () => {
    if (!existsSync(join(liveDataDir(), 'session.sqlite'))) return;
    const stat = await livePersistenceFor().stat(LIVE_EXECUTOR_SESSION_ID).catch(() => undefined);
    if (stat?.state !== 'running') return;
    const header = await livePersistenceFor().readHeader(LIVE_EXECUTOR_SESSION_ID).catch(() => undefined);
    const workspace = header === undefined ? undefined : liveWorkspaceOf(header);
    if (workspace !== undefined) executorStackFor(workspace, liveDataDir());
  })().catch((error: unknown) => {
    log.warn(`[dsh-invest] live session prewarm failed:${describeError(error)}`);
  });

  const executorHostFor = (root: string): ExecutorSessionHost => executorStackFor(root).host;
  /**
   * 一条会话的读取面。
   *
   * 读侧**不 open**：`host.open` 会顺带 attach，而 attach 要连交易所、跑恢复前的对账；
   * 把它塞进 GET 会让首屏停在骨架上几十秒（实测一次 Binance 对账 27s）。页面照旧
   * 「打开即恢复」，但恢复走 {@link ExecutorSessionHost.resume} 的后台路径，快照只读日志。
   */
  const executorApiFor = async (root: string, id: string): Promise<ExecutorSessionApi> => {
    const stack = isLiveExecutorSession(id) ? await liveStackFor(root) : executorStackFor(root);
    const cached = executorApis.get(`${stack.key}\u0000${id}`);
    if (cached !== undefined) return cached;
    const { host, persistence } = stack;
    /*
     * bridge 只读 `actions()/submit()/inbox()`；只有 `recordResult` 的第三参数不同，
     * 所以类型上必须显式断言。把 bridge 收窄到 API 包的完整面是后续任务，不在这里复制一份。
     *
     * 装配是后台完成的，所以 bridge 必须每次按**当前** compose 取：缓存一份在创建
     * API 时还是空的 stub，恢复完成后下单会一直报 missing-target。
     */
    const attachedBridge = (): ExecutorBridge => {
      const compose = host.composeOf(id);
      return compose === undefined
        ? { listActions: () => [], inbox: () => [], submit: async () => ({ ok: false as const, code: 'missing-target' as const, message: 'session is not attached' }) }
        : createExecutorBridge(compose);
    };
    const bridge: ExecutorBridge = {
      listActions: () => attachedBridge().listActions(),
      inbox: () => attachedBridge().inbox(),
      submit: (call) => attachedBridge().submit(call),
    };
    const api = createExecutorSessionApi({
      bridge,
      sessions: createReadOnlySessionSource({ persistence, host }),
      now: () => Date.now(),
      live: true,
      pollMs: 1_000,
      projection: {
        async read(sessionId) {
          const checkpoint = await persistence.readCheckpoint(sessionId);
          return checkpoint === undefined ? undefined : {
            asOfSeq: checkpoint.asOfSeq,
            kind: checkpoint.kind,
            stateVersion: checkpoint.stateVersion,
            headerDigest: checkpoint.headerDigest,
            payload: checkpoint.snapshot,
            ...(checkpoint.chatBaseline === undefined ? {} : { chatBaseline: checkpoint.chatBaseline }),
          };
        },
        async readAt(sessionId, asOfSeq) {
          const checkpoint = await persistence.readCheckpointAt(sessionId, asOfSeq);
          return checkpoint === undefined ? undefined : {
            asOfSeq: checkpoint.asOfSeq,
            kind: checkpoint.kind,
            stateVersion: checkpoint.stateVersion,
            headerDigest: checkpoint.headerDigest,
            payload: checkpoint.snapshot,
            ...(checkpoint.chatBaseline === undefined ? {} : { chatBaseline: checkpoint.chatBaseline }),
          };
        },
        async write(record) {
          await persistence.writeCheckpoint({
            sessionId: record.sessionId,
            asOfSeq: record.asOfSeq,
            kind: record.kind,
            stateVersion: record.stateVersion,
            headerDigest: record.headerDigest,
            snapshot: record.payload,
            ...(record.chatBaseline === undefined ? {} : { chatBaseline: record.chatBaseline }),
          });
        },
      },
      executorMarketTypeOf: (executorId) => executorsForRoot(stack.workspaceRoot).get(executorId)?.marketType,
      executorVenueOf: (executorId) => executorsForRoot(stack.workspaceRoot).get(executorId)?.venue,
      executorSettleCurrencyOf: (executorId) => executorsForRoot(stack.workspaceRoot).get(executorId)?.settleCurrency,
    });
    executorApis.set(`${stack.key}\u0000${id}`, api);
    return api;
  };
  // 会话账户通道的视图流从这个读取面来；订阅只在 apply 返回之后才打开。
  accountStreamApiFor = executorApiFor;
  /**
   * 执行会话的权益历史：从会话日志里的 venue 快照（book/reconcile）与成交重放，
   * 用持仓标的的历史收盘价把快照之间补出来。日志本身就是数据库里的那一份。
   */
  const equityHistoryFor = async (root: string, executorSessionId: string): Promise<readonly AccountEquityPoint[]> => {
    const stack = isLiveExecutorSession(executorSessionId) ? await liveStackFor(root) : executorStackFor(root);
    const [header, events] = await Promise.all([
      stack.persistence.readHeader(executorSessionId).catch(() => undefined),
      stack.persistence.read(executorSessionId).catch(() => []),
    ]);
    if (header === undefined || events.length === 0) return [];
    const executors = executorsForRoot(root);
    const feed = await routerFeedFor({ cwd: root });
    const barsFor = new Map<string, Promise<readonly { readonly at: number; readonly price: number }[]>>();
    const marksOf = (instrument: OrderInstrumentRef): Promise<readonly { readonly at: number; readonly price: number }[]> => {
      const key = instrumentKeyOf(instrument);
      const cached = barsFor.get(key);
      if (cached !== undefined) return cached;
      const bars = barsCacheFor(root).marks({ source: instrument.venue, symbol: instrument.ticker }).catch(() => []);
      // 和行情 hover 走同一个 provider 的 K 线；5 分钟采样，一次取满 24 小时。
      const now = Date.now();
      const venueTimeframes = venueObjectOf(instrument.venue)?.timeframes ?? [];
      const fiveMinute = venueTimeframes.find((timeframe) => timeframeMsOf(timeframe) === 5 * 60_000) ?? '5';
      const providerBars = feed.bars({
        venue: instrument.venue,
        ticker: instrument.ticker,
        ...(instrument.market === undefined ? {} : { market: instrument.market }),
        timeframe: fiveMinute,
        from: now - 24 * 60 * 60_000 - 5 * 60_000,
        to: now,
        limit: 288 + 4,
        ttlMs: 5_000,
      }).then((result) => result.bars.map((bar) => ({
        at: bar.time + 5 * 60_000,
        price: bar.close,
      }))).catch(() => []);
      // 报价 spark 是短窗口，只作 provider K 线失败时的兜底。
      const spark = barQuotes.quote({
        scope: { kind: 'workspace', workspace: root },
        targets: [{
          venue: instrument.venue,
          ticker: instrument.ticker,
          ...(instrument.market === undefined ? {} : { market: instrument.market }),
        }],
      }).then((quotes) => {
        const quote = quotes[0];
        const values = quote?.spark;
        const times = quote?.sparkTimes;
        if (values === undefined || times === undefined || values.length !== times.length) return [];
        return times.map((at, index) => ({ at, price: values[index]! }));
      }).catch(() => []);
      const merged = Promise.all([bars, providerBars, spark]).then(([cachedBars, feedBars, sparkBars]) => {
        const byAt = new Map<number, { at: number; price: number }>();
        for (const mark of cachedBars) byAt.set(mark.at, mark);
        for (const mark of sparkBars) byAt.set(mark.at, mark);
        for (const mark of feedBars) byAt.set(mark.at, mark);
        return [...byAt.values()];
      });
      barsFor.set(key, merged);
      return merged;
    };
    return await buildEquityHistory({
      events,
      accounts: header.accounts.map((account) => ({
        accountId: account.accountId,
        // 执行器没加载时不知道市场；未知按衍生品处理。
        market: executors.get(account.executorId)?.marketType === 'spot'
          ? 'spot'
          : 'perp',
        ...(account.initialCash === undefined ? {} : { initialCash: account.initialCash }),
      })),
      marksOf: (_accountId, instrument) => marksOf(instrument),
      now: Date.now(),
    });
  };
  /** HTTP 读：按账户过滤并汇总成一条曲线（agent 参数保留但不再有采样归属）。 */
  const executorEquityFor = async (
    hints: WorkspaceHints,
    executorSessionId: string,
    options: { readonly limit?: number; readonly agent?: string; readonly account?: string; readonly before?: number } = {},
  ): Promise<EquityPage> => {
    const root = await resolveWorkspace.resolve({
      ...(hints.sessionId === undefined ? {} : { sessionId: hints.sessionId as string }),
      ...(hints.cwd === undefined ? {} : { cwd: hints.cwd }),
      ...(hints.workspace === undefined ? {} : { workspace: hints.workspace }),
    });
    if (isLiveExecutorSession(executorSessionId) && options.before === undefined) {
      const stack = await liveStackFor(root);
      await stack.host.reconcile(executorSessionId).catch((error: unknown) => {
        log.warn(`[dsh-invest] live equity reconcile failed for ${executorSessionId}:${describeError(error)}`);
      });
    }
    const [points, marks] = await Promise.all([
      equityHistoryFor(root, executorSessionId).catch(() => []),
      (async () => {
        const stack = isLiveExecutorSession(executorSessionId) ? await liveStackFor(root) : executorStackFor(root);
        const events = await stack.persistence.read(executorSessionId).catch(() => []);
        return positionMarksOf(events);
      })(),
    ]);
    return {
      ...pageEquity(points, {
        ...(options.account === undefined ? {} : { account: options.account }),
        ...(options.before === undefined ? {} : { before: options.before }),
        ...(options.limit === undefined ? {} : { limit: options.limit }),
      }),
      marks,
    };
  };
  /**
   * mux 的 `exec-equity`：首帧只给最近一段（按账户），更早的由 HTTP `before` 分页补。
   * 账户筛选留在客户端。
   *
   * `workspace` 是页面自报的工作区。侧栏可能在拿到会话之前就建立了 mux 连接，
   * 这时连接上没有 `agentSessionId`；只按它解析会退回 `process.cwd()`，读到别的工作区，
   * 于是首帧是一条空曲线（界面上看起来像「没有采样点」）。
   */
  const executorEquitySeriesFor = async (
    agentSessionId: string | undefined,
    executorSessionId: string,
    workspace?: string,
  ): Promise<EquityPage> => {
    const root = await resolveWorkspace.resolve({
      ...(agentSessionId === undefined ? {} : { sessionId: agentSessionId }),
      ...(workspace === undefined ? {} : { workspace }),
    });
    if (isLiveExecutorSession(executorSessionId)) {
      const stack = await liveStackFor(root);
      await stack.host.reconcile(executorSessionId).catch((error: unknown) => {
        log.warn(`[dsh-invest] live equity reconcile failed for ${executorSessionId}:${describeError(error)}`);
      });
    }
    const points = await equityHistoryFor(root, executorSessionId);
    const times = [...new Set(points.map((point) => point.at))].sort((left, right) => left - right);
    const keep = new Set(times.slice(-EQUITY_LIVE_POINTS));
    return {
      points: points.filter((point) => keep.has(point.at)),
      hasOlder: times.length > keep.size,
    };
  };
  /**
   * 把新会话记到策略上（`strategies.json` 的正向索引）；失败只告警。
   *
   * 会话已经落盘，关系在 header 里也有权威副本；`strategies.json` 读不动/写不动
   * 不该让创建请求失败，把已经建好的会话说成没建成。
   */
  const rememberStrategySession = async (root: string, strategyId: string, executorSessionId: string): Promise<void> => {
    try {
      await recordStrategySession(
        tradingRuntimeFor(root).strategies,
        strategyId,
        executorSessionId,
        (message) => { log.warn(message); },
      );
    } catch (error) {
      log.warn(`[dsh-invest] 记录策略与会话关系失败:${describeError(error)}`);
    }
  };
  const executorSessionsFor = async (hints: WorkspaceHints): Promise<ExecutorSessionApi & ExecutorSessionReads> => {
    const root = await resolveWorkspace.resolve({
      ...(hints.sessionId === undefined ? {} : { sessionId: hints.sessionId as string }),
      ...(hints.cwd === undefined ? {} : { cwd: hints.cwd }),
      ...(hints.workspace === undefined ? {} : { workspace: hints.workspace }),
    });
    /*
     * agent 侧会话被删/被归档：link 事实还在日志里，但读侧不能继续说它连着。
     * 首帧快照与后续 SSE 走同一条收窄，否则死链接会从下一帧开始回弹。
     */
    const pruneLinkOf = (link: ExecutorSessionLinkView): ExecutorSessionLinkView => {
      if (sessionsService === undefined) return link;
      try {
        return pruneDeadLinks(link, (agent) => sessionsService!.get(agent) !== undefined) ?? link;
      } catch {
        return link;
      }
    };
    const stackOf = async (id: string): Promise<ExecutorStack> =>
      (isLiveExecutorSession(id) ? await liveStackFor(root) : executorStackFor(root));
    return {
      async list() {
        const host = executorHostFor(root);
        const entries = await host.list();
        const strategyItems = await tradingRuntimeFor(root).strategies.read()
          .then((snapshot) => snapshot.items)
          .catch(() => []);
        const attachedByStrategy = new Map(strategyItems.map((strategy) => [strategy.id, strategy.attachedSessionId]));
        const rows: ExecutorSessionSummaryView[] = [];
        for (const entry of entries) {
          const inspection = await host.inspect(entry.sessionId).catch(() => undefined);
          rows.push(executorSessionSummaryOf(
            entry,
            inspection,
            inspection?.strategyId === undefined ? undefined : attachedByStrategy.get(inspection.strategyId),
          ));
        }
        return rows;
      },
      async stop(id) {
        if (isLiveExecutorSession(id)) return false;
        const stack = await stackOf(id);
        const changed = await stack.host.stop(id);
        if (changed) executorApis.delete(`${stack.key}\u0000${id}`);
        return changed;
      },
      async reconcile(id) { return (await stackOf(id)).reconcile(id); },
      async link(id, agentSessionId) { return (await stackOf(id)).host.link(id, agentSessionId); },
      async unlink(id, agentSessionId) {
        const stack = await stackOf(id);
        const unlinked = await stack.host.unlink(id, agentSessionId);
        if (unlinked) {
          const agents = agentSessionId === undefined ? await stack.host.listAgents(id).catch(() => []) : [agentSessionId];
          for (const agent of agents) await stack.closeAgentSubscriptions(agent);
        }
        return unlinked;
      },
      async createBacktest(input) {
        const executorSessionId = `es_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
        const executorId = `backtest:${input.engineId}`;
        const accountId = `backtest:${executorSessionId}`;
        const header = buildExecutorSessionHeader({
          sessionId: executorSessionId,
          by: 'human',
          accounts: [{
            executorId, pluginId: 'backtest', kind: 'backtest', mode: 'backtest',
            accountId, venue: 'backtest', accountRef: `backtest:${executorSessionId}`,
            instruments: input.instrument === undefined ? [] : [input.instrument],
            initialCash: input.initialCash,
          }],
          strategy: {
            strategyId: input.strategyId ?? `backtest:${input.engineId}`,
            revision: 1,
            digest: `engine:${input.engineId}`,
          },
          policies: {
            risk: { version: 1, value: { mode: 'full-access' } },
            scheduler: { version: 1, value: { kind: 'every', everyMs: DEFAULT_CLOCK_EVERY_MS } },
          },
        });
        const events: readonly PendingExecutorEvent[] = [
          {
            v: 2,
            type: 'book/snapshot',
            data: {
              executorId, accountId, source: 'venue',
              positions: [],
              balances: { currency: 'USDT', cash: input.finalEquity, equity: input.finalEquity },
            },
          },
          {
            v: 2,
            type: 'plugin:backtest-result',
            ignorable: true,
            data: {
              engineId: input.engineId, initialCash: input.initialCash, finalEquity: input.finalEquity,
              pnl: input.pnl, pnlPct: input.pnlPct, maxDrawdownPct: input.maxDrawdownPct,
              ...(input.instrument === undefined ? {} : { instrument: input.instrument }),
              ...(input.trades === undefined ? {} : { trades: input.trades }),
            },
          },
        ];
        const handle = await executorHostFor(root).createTerminal(header, {
          title: input.name,
          events,
        });
        if (input.strategyId !== undefined) {
          await rememberStrategySession(root, input.strategyId, handle.id);
        }
        return (await executorApiFor(root, handle.id)).snapshot(handle.id);
      },
      async create(input) {
        try {
          if (input.purpose === 'live') {
            throw new Error('live session is managed from the asset page');
          }
          if (input.sessionId === LIVE_EXECUTOR_SESSION_ID) {
            throw new Error('session id "live" is reserved');
          }
          const liveAccounts = input.accounts.filter((account) => account.mode === 'live');
          if (liveAccounts.length > 0) {
            throw new Error('live accounts belong to the workspace live session');
          }
          const host = executorHostFor(root);
          const existing = await host.list();
          const inspections = await Promise.all(existing.map(async (entry) => ({
            sessionId: entry.sessionId,
            state: entry.state,
            inspection: await host.inspect(entry.sessionId),
          })));
          const running = inspections.filter((entry) => entry.state === 'running');
          const occupied = new Set(liveAccounts.map((account) => account.accountId));
          const busy = running.find((entry) => entry.inspection?.header.accounts
            .some((account) => occupied.has(account.accountId)) === true);
          if (busy !== undefined) throw new Error(`live account is in use by ${busy.sessionId}`);
          /*
           * agent 通过 `executor.create` 建会话时通常只给 strategyId；不回读策略
           * 就会得到一条 full-access、没有 limits、没有标的清单的空壳。客户端的
           * 显式 policies/riskMode/instruments 仍然优先。
           */
          const strategy = input.strategyId === undefined
            ? undefined
            : (await tradingRuntimeFor(root).strategies.read()).items
              .find((item) => item.id === input.strategyId);
          /*
           * 策略的 signal.pine 只作为新会话的初始脚本复制一次；之后改策略不影响
           * 已建会话。读失败/坏值只 warn，不让建会话失败。
           */
          let seedScript: SeedSessionScript | undefined;
          if (input.strategyId !== undefined && strategy !== undefined) {
            try {
              const signal = await tradingRuntimeFor(root).readSignalScript(input.strategyId);
              if (signal !== undefined) {
                if (signal.script.trim() === '' || signal.script.length > SESSION_SCRIPT_MAX_CHARS) {
                  log.warn(`策略 ${input.strategyId} 的 signal.pine 为空或超过 ${String(SESSION_SCRIPT_MAX_CHARS)} 字符，跳过种子`);
                } else {
                  const timeframe = canonicalTimeframe(signal.config.timeframe) ?? DEFAULT_SESSION_SCRIPT_TIMEFRAME;
                  if (timeframe !== signal.config.timeframe) {
                    log.warn(`策略 ${input.strategyId} 的 signal.json 周期 ${signal.config.timeframe} 不是规范写法，种子使用 ${timeframe}`);
                  }
                  seedScript = {
                    scriptId: 'strategy-signal',
                    title: strategy.name,
                    body: signal.script,
                    timeframe,
                    plot: signal.config.plot,
                    strategyId: input.strategyId,
                  };
                }
              }
            } catch (error) {
              log.warn(`读取策略 ${input.strategyId} 的 signal.pine 失败，跳过种子：${describeError(error)}`);
            }
          }
          const providedPolicies = input.policies ?? {};
          /*
           * 没有策略、也没有显式风险策略的 paper 会话：按起始现金推导上限。
           * 默认的 100 元单笔 / 300 元持仓连 A 股一手都放不下，agent 只给
           * strategyId 或什么都不给时会拿到一条无法交易的会话。
           */
          const providedRiskValue = providedPolicies['risk']?.value;
          const providedLimits = providedRiskValue !== null && typeof providedRiskValue === 'object'
            ? (providedRiskValue as Record<string, unknown>)['limits']
            : undefined;
          const derivedPaperLimits = defaultPaperRiskLimits({
            accounts: input.accounts,
            strategyLimits: strategy?.riskRuleConfig?.limits,
            providedRiskLimits: providedLimits,
          });
          const effectivePolicies = derivedPaperLimits === undefined
            ? providedPolicies
            : {
              ...providedPolicies,
              risk: {
                version: 1,
                value: { mode: input.riskMode ?? 'full-access', limits: derivedPaperLimits },
              },
            };
          const riskDefaults = strategySessionDefaults({
            strategy,
            accountInstruments: undefined,
            riskMode: input.riskMode,
            providedPolicies: effectivePolicies,
          });
          const header = buildExecutorSessionHeader({
            sessionId: input.sessionId ?? `es_${randomUUID().replaceAll('-', '').slice(0, 12)}`,
            by: input.by ?? 'human',
            ...(input.timezone === undefined ? {} : { timezone: input.timezone }),
            ...(input.purpose === undefined
              ? (input.strategyId === undefined ? {} : { purpose: 'strategy' as const })
              : { purpose: input.purpose }),
            agents: input.agentSessionId === undefined ? [] : [input.agentSessionId],
            accounts: input.accounts.map((account) => {
              const defaults = strategySessionDefaults({
                strategy,
                accountInstruments: account.instruments,
                accountVenue: account.venue,
                riskMode: input.riskMode,
                providedPolicies: effectivePolicies,
              });
              return {
                executorId: account.executorId,
                pluginId: account.pluginId,
                kind: account.kind,
                mode: account.mode,
                venue: account.venue,
                accountId: account.accountId,
                accountRef: account.accountRef,
                instruments: defaults.instruments,
                ...(account.initialCash === undefined ? {} : { initialCash: account.initialCash }),
                ...(account.leverage === undefined ? {} : { leverage: account.leverage }),
                ...(account.marginMode === undefined ? {} : { marginMode: account.marginMode }),
                ...(account.positionMode === undefined ? {} : { positionMode: account.positionMode }),
              };
            }),
            ...(input.strategyId === undefined
              ? {}
              : { strategy: { strategyId: input.strategyId, revision: 1, digest: 'runtime' } }),
            policies: {
              ...providedPolicies,
              risk: riskDefaults.risk,
              scheduler: providedPolicies['scheduler'] ?? {
                version: 1,
                value: input.scheduler ?? { kind: 'every', everyMs: DEFAULT_CLOCK_EVERY_MS },
              },
            },
          });
          const handle = await host.create(
            header,
            input.by ?? 'human',
            seedScript === undefined ? undefined : { scripts: [seedScript] },
          );
          /*
           * 会话 header 已经记了 strategy.strategyId（那是列表反查的权威来源）；
           * 这里再往 strategies.json 记一份正向索引，重启后策略仍能答出自己的会话。
           */
          if (input.strategyId !== undefined) {
            await rememberStrategySession(root, input.strategyId, handle.id);
          }
          return (await executorApiFor(root, handle.id)).snapshot(handle.id);
        } catch (error) {
          throw new ExecutorApiError('bad-body', error instanceof Error ? error.message : String(error));
        }
      },
      async snapshot(id, request) {
        const view = await (await executorApiFor(root, id)).snapshot(id, request);
        return { ...view, link: pruneLinkOf(view.link) };
      },
      async history(id, request): Promise<ExecutorHistoryPage> {
        return (await executorApiFor(root, id)).history(id, request);
      },
      async submit(id, call) {
        const result = await (await executorApiFor(root, id)).submit(id, call);
        /*
         * 写操作不该等到下一次定时 tick（默认 5 分钟）才执行；inject 按定义不唤醒 loop。
         *
         * 唤醒必须走**这条会话所在的栈**：`live` 会话的数据根是
         * `~/.dsh/invest/live`，而 `executorHostFor(root)` 是工作区栈。拿错栈时
         * wake 是 no-op，agent 的 submit 会一直排队，直到页面 resume 或下一次
         * 自然 tick。
         */
        if (result.ok && shouldWakeOnSubmit(call.admission)) (await stackOf(id)).host.wake(id);
        return result;
      },
      async *eventStream(id, fromSeq) {
        for await (const frame of (await executorApiFor(root, id)).eventStream(id, fromSeq)) {
          if (frame.type === 'view/replace') {
            yield { ...frame, view: { ...frame.view, link: pruneLinkOf(frame.view.link) } };
          } else if (frame.patch.link !== undefined) {
            yield { ...frame, patch: { ...frame.patch, link: pruneLinkOf(frame.patch.link) } };
          } else {
            yield frame;
          }
        }
      },
      async *journal(id, fromSeq) {
        for await (const frame of (await executorApiFor(root, id)).journal(id, fromSeq)) {
          yield frame.type === 'opened'
            ? { ...frame, projections: { ...frame.projections, link: pruneLinkOf(frame.projections.link) } }
            : frame;
        }
      },
      async events(id, request) {
        const api = await executorApiFor(root, id);
        if (api.events === undefined) throw new ExecutorApiError('bad-body', 'events reader unavailable');
        return api.events(id, request);
      },
      async paths(id) {
        const directory = isLiveExecutorSession(id)
          ? sessionDirectory(liveDataDir(), LIVE_EXECUTOR_SESSION_ID)
          : sessionDirectory(join(investDir(root), 'executor-sessions'), id);
        const existing = (name: string): string | undefined => {
          const path = join(directory, name);
          return existsSync(path) ? path : undefined;
        };
        const files = await readdir(directory).catch(() => [] as string[]);
        if (files.length === 0) throw new ExecutorApiError('not-found', id);
        return {
          executorSessionId: id,
          workspace: root,
          directory,
          sqlite: existing('session.sqlite'),
          wal: existing('session.sqlite-wal'),
          shm: existing('session.sqlite-shm'),
          lock: existing('session.lock'),
          files: [...files].sort(),
          schema: {
            tables: ['session', 'event', 'checkpoint', 'meta'],
            event: { table: 'event', columns: ['session_id', 'seq', 'at', 'type', 'body'], body: '一行 JSON 事件' },
            session: { table: 'session', columns: ['session_id', 'header', 'state', 'last_seq', 'title'] },
          },
        };
      },
      async orderForm(id, input) {
        const stack = await stackOf(id);
        return { form: await stack.host.orderForm(id, input) };
      },
      async inspectMarket(id, input) {
        const stack = await stackOf(id);
        const inspection = await stack.host.inspect(id).catch(() => undefined);
        if (inspection === undefined) throw new ExecutorApiError('not-found', id);
        const { venue, ticker } = input.instrument;
        const wanted = input.instrument.market;
        const account = inspection.header.accounts.find((entry) => {
          if (entry.venue !== venue) return false;
          if (wanted === undefined || wanted === '') return true;
          const executor = executorsForRoot(root).get(entry.executorId);
          return (executor?.marketType ?? entry.kind) === wanted;
        });
        if (account === undefined) {
          throw new ExecutorApiError('bad-body', `会话没有 ${venue}${wanted === undefined ? '' : `/${wanted}`} 的账户`);
        }
        const executor = executorsForRoot(root).get(account.executorId);
        const marketType = executor?.marketType ?? wanted ?? account.kind;
        const query = { venue, marketType, exchange: account.pluginId, ticker };
        const bar = await paperBarOf(root, query);
        const fromMarket = await paperInstrumentOf(root, query);
        /*
         * 交易所过滤器（minNotional/stepSize）不在行情面里：执行器的 previewOrder
         * 用自己 provider 的 exchangeInfo 算，能补上行情面给不了的三项。
         */
        let preview: { minNotional?: number; minQty?: number; stepSize?: number } | undefined;
        try {
          preview = await stack.previewConstraints(account, { venue, ticker, market: marketType });
        } catch {
          // 预览失败不影响价格/行情面规格。
        }
        const spec = fromMarket === undefined && preview === undefined
          ? undefined
          : {
            ...(fromMarket ?? {}),
            ...(preview?.minNotional === undefined ? {} : { minNotional: preview.minNotional }),
            ...(preview?.minQty === undefined ? {} : { minQty: preview.minQty }),
            ...(preview?.stepSize === undefined ? {} : { stepSize: preview.stepSize }),
          };
        let mark: { at: number; price: number } | undefined;
        if (bar === undefined) {
          for (const symbol of paperLakeSymbolsOf(query)) {
            const marks = await barsCacheFor(root).marks({ source: venue, symbol }).catch(() => []);
            const newest = [...marks]
              .filter((entry) => Number.isFinite(entry.price) && entry.price > 0)
              .sort((left, right) => right.at - left.at)[0];
            if (newest !== undefined) {
              mark = { at: newest.at, price: newest.price };
              break;
            }
          }
        }
        const session = await paperSessionOf(root, query, Date.now()).catch(() => undefined);
        const price = bar !== undefined
          ? { last: bar.close, at: bar.at, open: bar.open, high: bar.high, low: bar.low, source: 'online-bar' }
          : mark === undefined
            ? undefined
            : { last: mark.price, at: mark.at, source: 'bars-cache' };
        return {
          executorSessionId: id,
          instrument: { venue, ticker, ...(wanted === undefined || wanted === '' ? {} : { market: wanted }) },
          ...(session === undefined ? {} : { session }),
          executor: {
            executorId: account.executorId,
            pluginId: account.pluginId,
            kind: account.kind,
            mode: account.mode,
            venue: account.venue,
            marketType,
          },
          ...(price === undefined ? {} : { price }),
          ...(spec === undefined ? {} : { spec }),
          specSource: spec === undefined ? 'unavailable' : 'online-or-lake',
        };
      },
    };
  };
  /**
   * 全局实盘会话：固定 id `live`，数据在 `~/.dsh/invest/live`。
   *
   * 它只有一条日志，没有创建/停止/换代；已经存在就直接复用。创建它的工作区
   * 写在 `policies.live.workspace`，执行器与账户仍从那个工作区取。
   */
  /*
   * 实盘会话的写锁只在「本进程真正打开会话」时建立。锁被另一个 DSH 实例持有时，
   * 本进程只能读日志；「强制接管」＝请那个实例先关掉这条会话（让它把执行器、
   * 循环与锁一起放掉），再由本进程 link 拿锁。跨进程只有两样东西：锁文件里的
   * pid/host，以及那个宿主自己写的端点记录（`hosts/<pid>.json` 的 origin + token）。
   */
  const liveLockDirectory = (): string => sessionDirectory(liveDataDir(), LIVE_EXECUTOR_SESSION_ID);

  /** 读另一个本机宿主的端点记录；字段不合契约就当作没有。 */
  const endpointRecordFor = async (pid: number): Promise<{ readonly origin: string; readonly token: string } | undefined> => {
    const raw = await readFile(join(hostsDir(), `${String(pid)}.json`), 'utf8').catch(() => undefined);
    if (raw === undefined) return undefined;
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (parsed['pid'] !== pid) return undefined;
      const origin = parsed['origin'];
      const token = parsed['token'];
      if (typeof origin !== 'string' || !/^https?:\/\/[^\s]+$/u.test(origin)) return undefined;
      if (typeof token !== 'string' || token === '') return undefined;
      return { origin, token };
    } catch {
      return undefined;
    }
  };

  /**
   * 请另一个本机宿主释放实盘会话。
   *
   * 走它自己的 `/actions/<name>` 通道（带它写在端点记录里的 token）——那是本机
   * 两个 DSH 之间唯一有鉴权的调用面，不新开一条无鉴权路由。令牌只放请求头，
   * 不进日志。
   */
  const releaseLiveSessionOn = async (
    ownerPid: number,
    workspace: string,
  ): Promise<'ok' | 'no-endpoint' | 'failed'> => {
    const record = await endpointRecordFor(ownerPid);
    if (record === undefined) return 'no-endpoint';
    const base = record.origin.replace(/\/+$/u, '');
    try {
      const response = await fetch(`${base}/dsh-invest/actions/${encodeURIComponent('live.detach')}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-dsh-invest-token': record.token },
        body: JSON.stringify({ args: {}, cwd: workspace }),
        signal: AbortSignal.timeout(5_000),
      });
      if (!response.ok) return 'failed';
      const payload = await response.json() as { readonly ok?: unknown };
      return payload.ok === true ? 'ok' : 'failed';
    } catch (error) {
      log.warn(`[dsh-invest] live session detach request failed:${describeError(error)}`);
      return 'failed';
    }
  };

  /** 等锁从目录里消失：对方 close 返回时锁应已释放，超时即当作接管失败。 */
  const waitForLiveLockRelease = async (): Promise<boolean> => {
    const directory = liveLockDirectory();
    const deadline = Date.now() + 3_000;
    for (;;) {
      if ((await readSessionLockOwner(directory)) === undefined) return true;
      if (Date.now() >= deadline) return false;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };

  const liveSessionFor = async (
    hints: WorkspaceHints,
    agentSessionId?: string,
    force = false,
  ): Promise<
    | { readonly ok: true; readonly reused: boolean; readonly tookOver?: boolean }
    | {
      readonly ok: false;
      readonly code: string;
      readonly message: string;
      readonly owner?: { readonly host: string; readonly pid: number; readonly local?: boolean };
      readonly reason?: 'no-owner' | 'no-endpoint' | 'remote' | 'release-failed' | 'link-failed';
      readonly detail?: string;
    }
  > => {
    const currentRoot = await resolveWorkspace.resolve(hints);
    const existing = await livePersistenceFor().readHeader(LIVE_EXECUTOR_SESSION_ID).catch(() => undefined);
    if (existing !== undefined) {
      const stat = await livePersistenceFor().stat(LIVE_EXECUTOR_SESSION_ID).catch(() => undefined);
      if (stat?.state !== 'running') {
        return { ok: false, code: 'live-session-terminal', message: '实盘会话不在运行状态。' };
      }
      const stack = await liveStackFor(currentRoot);
      let tookOver = false;
      if (agentSessionId !== undefined && agentSessionId !== '') {
        try {
          await stack.host.link(LIVE_EXECUTOR_SESSION_ID, agentSessionId);
        } catch (error) {
          if (!isSessionLockedByOther(error)) {
            // 关联 agent 是附带的一笔写：不是锁冲突的失败不该把「打开实盘」打掉。
            log.warn(`[dsh-invest] live session link failed:${describeError(error)}`);
          } else {
            const owner = await readSessionLockOwner(liveLockDirectory());
            const ownerText = owner === undefined ? '另一个 DSH 实例' : `${owner.host}:${owner.pid}`;
            if (!force) {
              return {
                ok: false,
                code: 'live-session-locked',
                message: `实盘会话正被 ${ownerText} 持有；强制接管会让那个实例先断开它。`,
                ...(owner === undefined ? {} : { owner: { ...owner, local: owner.host === hostname() } }),
              };
            }
            if (owner === undefined || owner.pid === process.pid) {
              return {
                ok: false,
                code: 'live-session-takeover-unavailable',
                message: `实盘会话被 ${ownerText} 持有，但读不到可请求释放的端点记录。`,
                ...(owner === undefined ? {} : { owner: { ...owner, local: owner.host === hostname() } }),
                reason: 'no-owner',
              };
            }
            if (owner.host !== hostname()) {
              return {
                ok: false,
                code: 'live-session-takeover-unavailable',
                message: `实盘会话被另一台机器（${ownerText}）持有，本机无法请求它释放。`,
                owner: { ...owner, local: false },
                reason: 'remote',
              };
            }
            const workspace = await liveWorkspaceFor(currentRoot);
            const released = await releaseLiveSessionOn(owner.pid, workspace);
            if (released !== 'ok' || !(await waitForLiveLockRelease())) {
              return {
                ok: false,
                code: 'live-session-takeover-unavailable',
                message: `没能让 ${ownerText} 释放实盘会话；可以先关掉那个 DSH 实例再重试。`,
                owner: { ...owner, local: true },
                reason: released === 'no-endpoint' ? 'no-endpoint' : 'release-failed',
              };
            }
            // 锁已释放：这一笔 link 同时把 writer 锁拿到本进程。对方若在几毫秒内
            // 又自己接回去（它还开着那个页面），这里会撞锁——如实说没接到，让用户重试。
            try {
              await stack.host.link(LIVE_EXECUTOR_SESSION_ID, agentSessionId);
            } catch (error) {
              return {
                ok: false,
                code: 'live-session-takeover-unavailable',
                message: `锁已释放，但本进程没能拿到它：${describeError(error)}`,
                owner: { ...owner, local: true },
                reason: 'link-failed',
                detail: describeError(error),
              };
            }
            tookOver = true;
          }
        }
      }
      return { ok: true, reused: true, ...(tookOver ? { tookOver: true } : {}) };
    }
    const runtime = tradingRuntimeFor(currentRoot);
    const accounts = (await runtime.accounts.read()).items
      .filter((account) => account.mode === 'live' && account.connectionId !== undefined);
    if (accounts.length === 0) {
      return { ok: false, code: 'no-live-accounts', message: '没有已连接的 live 交易所。' };
    }
    const liveIds = new Set(accounts.map((account) => account.id));
    const workspaceHost = executorHostFor(currentRoot);
    const runningWorkspace = (await workspaceHost.list()).filter((entry) => entry.state === 'running');
    for (const entry of runningWorkspace) {
      const inspection = await workspaceHost.inspect(entry.sessionId).catch(() => undefined);
      if (inspection?.header.accounts.some((account) => liveIds.has(account.accountId)) === true) {
        return {
          ok: false,
          code: 'live-account-busy',
          message: `live 账户正被 ${entry.sessionId} 使用，先停掉那条会话。`,
        };
      }
    }
    const composed: ComposedAccount[] = [];
    for (const account of accounts) {
      const identity = executorIdentityOf(runtime.executors, account.executorId);
      if (identity === undefined || runtime.executors.get(account.executorId) === undefined) {
        return {
          ok: false,
          code: 'executor-unavailable',
          message: `账户 ${account.label} 的执行器 ${account.executorId} 没有注册。`,
        };
      }
      composed.push({
        executorId: account.executorId,
        pluginId: identity.venue,
        kind: identity.kind,
        mode: 'live',
        venue: identity.venue,
        accountId: account.id,
        accountRef: account.id,
        instruments: [],
        ...(account.leverage === undefined ? {} : { leverage: account.leverage }),
        ...(account.marginMode === undefined ? {} : { marginMode: account.marginMode }),
        ...(account.positionMode === undefined ? {} : { positionMode: account.positionMode }),
      });
    }
    const riskMode = accounts.some((account) => account.defaultRiskRuleId === 'human-approval')
      ? 'human-approval'
      : accounts[0]!.defaultRiskRuleId;
    const header = buildExecutorSessionHeader({
      sessionId: LIVE_EXECUTOR_SESSION_ID,
      by: 'human',
      purpose: 'live',
      ...(agentSessionId === undefined || agentSessionId === '' ? {} : { agents: [agentSessionId] }),
      accounts: composed,
      policies: {
        risk: { version: 1, value: { mode: riskMode } },
        scheduler: { version: 1, value: { kind: 'every', everyMs: DEFAULT_CLOCK_EVERY_MS } },
        live: { version: 1, value: { workspace: currentRoot } },
      },
    });
    const stack = executorStackFor(currentRoot, liveDataDir());
    await stack.host.create(header, 'human');
    liveWorkspaceCache = currentRoot;
    return { ok: true, reused: false };
  };

  const liveSessionStatusFor = async (
    _hints: WorkspaceHints,
  ): Promise<{ readonly running: boolean }> => {
    if (!existsSync(join(liveDataDir(), 'session.sqlite'))) return { running: false };
    const stat = await livePersistenceFor().stat(LIVE_EXECUTOR_SESSION_ID).catch(() => undefined);
    return { running: stat?.state === 'running' };
  };

  /*
   * 让另一个 DSH 实例接管实盘会话时，本进程要能被要求「先放手」：停掉会话的循环、
   * 关掉执行器、释放 writer 锁，但不写任何生命周期事件（日志保持 running，下一位
   * 打开它时会走恢复）。动作放在宿主侧而不是新开路由，是因为 `/actions` 是两台
   * 本机 DSH 之间唯一带 token 鉴权的调用面。
   */
  ctx.effect(() => hostActions.register({
    name: 'live.detach',
    side: 'host',
    title: '释放实盘执行会话的写锁（让另一个 DSH 实例接管）',
    idempotency: 'mutable',
    args: { type: 'object' },
    /*
     * 不按调用方的 cwd 找栈：实盘栈的键是「数据根 + 工作区」，而工作区取自
     * header。这里按数据根扫一遍本进程开过的实盘栈，谁拿着就关谁 —— 调用方是
     * 另一个工作区也不会关错对象。
     */
    run: async () => {
      const prefix = `${liveDataDir()}\u0000`;
      for (const [key, stack] of executorStacks) {
        if (!key.startsWith(prefix)) continue;
        await stack.host.close(LIVE_EXECUTOR_SESSION_ID);
      }
      return { ok: true, sessionId: LIVE_EXECUTOR_SESSION_ID };
    },
  }), 'dsh-invest: live detach action');
  /* v8 ignore stop */
  const riskRules = createRiskRuleRegistry();
  riskRules.register(createFullAccessRule());
  riskRules.register(createHumanApprovalRule());
  provideRiskRules(ctx, riskRules, log);
  ctx.effect(() => registerTradingActions(hostActions, async (context) => {
    const root = await resolveWorkspace.resolve({
      ...(context?.cwd === undefined ? {} : { cwd: context.cwd }),
      ...(context?.sessionId === undefined ? {} : { sessionId: context.sessionId }),
    });
    return tradingRuntimeFor(root);
  }, {
    sessionAlive: (sessionId) => {
      const service = sessionsService;
      if (service === undefined) return undefined;
      try {
        return service.get(sessionId) !== undefined;
      } catch (error) {
        log.warn(`查询会话 ${sessionId} 失败(按无法判断处理):${describeError(error)}`);
        return undefined;
      }
    },
  }), 'dsh-invest: trading actions');
  /*
   * 新执行会话的 agent 面。与界面共用同一套 ExecutorSessionApi（list/create/
   * snapshot/submit/control），不再让 agent 走旧 session.* 的写路径。
   */
  ctx.effect(() => registerExecutorBridgeActions(hostActions, (context) => executorSessionsFor({
    ...(context?.cwd === undefined ? {} : { cwd: context.cwd }),
    ...(context?.sessionId === undefined ? {} : { sessionId: context.sessionId }),
  })), 'dsh-invest: executor actions');
  /*
   * 自选:数据 + 文件存储由核心拥有。按**路径**缓存 store —— 同一个文件上的内存
   * 文档、队列与 CAS 必须在同一个实例上;不同工作区/全局各一个文件,互不相通。
   *
   * 行情来源在下面 `runtime` 建好之后注册:自选与图表走**同一份** settings 与
   * 同一个 HostFeed(代理/限速/缓存/选源一致),不再有模拟数据的兜底。
   */
  const watchlistFileFor = (scope: WatchlistScope): string => (scope.kind === 'global'
    ? join(globalInvestDir(), 'watchlist.json')
    : join(investDir(scope.workspace), 'watchlist.json'));
  const watchlistStores = new Map<string, ReturnType<typeof createWatchlistStore>>();
  const watchlistStoreFor = (scope: WatchlistScope): ReturnType<typeof createWatchlistStore> => {
    const file = watchlistFileFor(scope);
    let store = watchlistStores.get(file);
    if (store === undefined) {
      store = createWatchlistStore({ file });
      watchlistStores.set(file, store);
    }
    return store;
  };
  const venueObjectOf = (venue: string) => {
    const venues = investRuntime.venueObjects();
    const exact = venues.find((one) => one.id === venue);
    if (exact !== undefined) return exact;
    const key = venue.trim().toLowerCase();
    if (key === '') return undefined;
    const aliased = venues.filter((one) => (one.aliases ?? [])
      .some((alias) => alias.trim().toLowerCase() === key));
    return aliased.length === 1 ? aliased[0] : undefined;
  };
  const barQuotes = createFeedQuoteSource({
    feed: (hints) => routerFeedFor(hints),
    warn: (message) => log.warn(`${message}`),
    // 目录服务在更晚处才构造,所以这里是 getter 而不是实例。
    catalog: { get: (key) => catalogService?.get(key) },
    // 分时横轴要交易时段:与 `/data/:venue/symbol` 同一条解析(clockOf 优先)。
    clockOf: (venue, ticker) => {
      const found = venueObjectOf(venue);
      if (found === undefined) return undefined;
      try {
        return found.clockOf?.(ticker) ?? found.clock;
      } catch {
        return found.clock;
      }
    },
  });
  /*
   * 报价面的市场键：逐标的映射优先，其次 venue 声明的唯一市场，最后是它声明的
   * 缺省市场。都没有就不给键 —— 订阅退回轮询，不拿 `spot` 冒充。
   */
  const quoteMarketOf = (venue: string, ticker: string): string | undefined => {
    const found = venueObjectOf(venue);
    if (found === undefined) return undefined;
    const explicit = found.marketOf?.(ticker);
    if (explicit !== undefined) return explicit;
    const declared = found.markets ?? [];
    return declared.length === 1 ? declared[0] : found.defaultMarket;
  };
  /** venue 声明的缺省市场家族：缺省市场优先，其次唯一市场；多市场且没缺省时 undefined。 */
  const venueFamilyOf = (venue: string): MarketFamily | undefined => {
    const found = venueObjectOf(venue);
    if (found === undefined) return undefined;
    const declared = found.markets ?? [];
    const key = found.defaultMarket ?? (declared.length === 1 ? declared[0] : undefined);
    return key === undefined ? undefined : marketOfKey(key)?.family;
  };
  const quoteService: QuoteService = createQuoteService({
    facetOf: (venue) => investRuntime.quoteOf(venue),
    aggregator: createTickerAggregator({
      hub: investHub,
      now: Date.now,
      marketOf: quoteMarketOf,
      bars: async (target, workspace) => {
        const scope = workspace === undefined ? { kind: 'global' as const } : { kind: 'workspace' as const, workspace };
        /*
         * 聚合器已经把市场键放进 target（显式 market 优先，缺省才问 venue 表）；
         * 这里只用结构字段，不再从 ticker 形状反推。
         */
        const market = target.market ?? quoteMarketOf(target.venue, target.ticker);
        let quote;
        try {
          quote = (await barQuotes.quote({
            scope,
            targets: [{
              venue: target.venue,
              ticker: target.ticker.toUpperCase(),
              ...(market === undefined ? {} : { market }),
            }],
          }))[0];
        } catch {
          return undefined;
        }
        if (quote === undefined) return undefined;
        return {
          venue: target.venue,
          ticker: target.ticker,
          ...(target.market === undefined ? {} : { market: target.market }),
          price: quote.price,
          ...(quote.prevClose === undefined ? {} : { prevClose: quote.prevClose }),
          ...(quote.pct === undefined ? {} : { pct: quote.pct }),
          ...(quote.chg === undefined ? {} : { chg: quote.chg }),
          ...(quote.amount === undefined ? {} : { amount: quote.amount }),
          ...(quote.volume === undefined ? {} : { volume: quote.volume }),
          timestamp: quote.asOf,
        };
      },
    }),
    portFor: async (workspace) => hubPortFor?.(workspace) ?? hubFallbackPort,
    marketOf: quoteMarketOf,
    now: Date.now,
  });
  const watchlist = createWatchlistService({
    storeFor: watchlistStoreFor,
    warn: (message) => log.warn(`${message}`),
    /*
     * 自选批量报价走 `bar-quotes`（它同时读 1m，能带 `spark`/均价）；核心报价
     * 服务只按 provider 的 quote 切面给价格，没有这两段。fields 由 source 自己
     * 决定（一次把展示字段给全），不再透传。
     */
    quoteReader: async (scope, targets) => ({
      ok: true,
      quotes: await barQuotes.quote({ scope, targets }),
    }),
  });
  provideWatchlist(ctx, watchlist, log);
  /**
   * 服务端解析自选作用域:客户端声明会话与/或工作区路径,从不自己挑目录。
   *
   * 工作区头排在会话之后 —— 会话服务能给出 cwd 时会话仍是真源;给不出时(桌面端
   * 常见)客户端从 `useSessions` 读到的路径比 `process.cwd()`(home)可靠得多。
   */
  const watchlistScope = async (hints: WatchlistScopeHints): Promise<WatchlistScope> => {
    if (hints.wantsGlobal) return { kind: 'global' };
    return {
      kind: 'workspace',
      workspace: await resolveWorkspace.resolve({
        ...(hints.sessionId === undefined ? {} : { sessionId: hints.sessionId }),
        ...(hints.workspace === undefined ? {} : { workspace: hints.workspace }),
      }),
    };
  };
  /*
   * 图库**按工作区**缓存:第一次 `/charts*` 请求（或第一次 host 工具取用）才建,
   * apply 期间不碰磁盘 —— 插件加载不该因为一个只读的工作区目录变成一个会抛错的
   * 启动步骤。
   *
   * 缓存键是解析后的根:两个会话即使同时开着,也各读写自己的
   * `<root>/.dsh/invest/charts/`。用 Map 而不是每次新建,是因为同一个根上的内存
   * 文档、写队列与 CAS 必须落在同一个 `ChartsStore` 上。
   */
  const detailChartByRoot = new Map<string, DetailChartStore>();
  const detailChartFor = (root: string): DetailChartStore => {
    let store = detailChartByRoot.get(root);
    if (store === undefined) {
      store = createDetailChartStore({
        file: join(investDir(root), 'detail-chart.sqlite'),
        warn: (message) => log.warn(message),
      });
      detailChartByRoot.set(root, store);
    }
    return store;
  };
  const detailChart = async (hints: WorkspaceHints): Promise<DetailChartStore> =>
    detailChartFor(await resolveWorkspace.resolve(hints));
  const chartsByRoot = new Map<string, ChartsStore>();
  const chartsStoreFor = (root: string): ChartsStore => {
    let charts = chartsByRoot.get(root);
    if (charts === undefined) {
      charts = createChartsStore({ root, warn: (message) => log.warn(message) });
      chartsByRoot.set(root, charts);
    }
    return charts;
  };
  const charts = async (hints: WorkspaceHints = {}): Promise<ChartsStore> =>
    chartsStoreFor(await resolveWorkspace.resolve(hints));
  /** 一个标的 `VENUE:TICKER` 的 venue 段;没有冒号/空串时不计数。 */
  const countVenue = (counts: Record<string, number>, venue: string): void => {
    const id = venue.trim().toLowerCase();
    if (id === '') return;
    counts[id] = (counts[id] ?? 0) + 1;
  };
  /**
   * 「被几张图/几条自选用」。两份都是本机文件，失败只丢那一维：状态表的其它
   * 内容不该因为一个读不出来的自选文件变空。
   */
  const providerUsage = async (hints: WorkspaceHints): Promise<ProviderUsageCounts> => {
    const counts: { charts: Record<string, number>; watchlist: Record<string, number> } = { charts: {}, watchlist: {} };
    try {
      const list = await (await charts(hints)).list();
      for (const chart of list.charts) countVenue(counts.charts, chart.instrument?.venue ?? '');
    } catch (error) {
      log.debug(`provider 用量:图表列表读不出来(${describeError(error)})`);
    }
    try {
      const sessionId = typeof hints.sessionId === 'string' ? hints.sessionId : undefined;
      const workspace = typeof hints.workspace === 'string' ? hints.workspace : undefined;
      const read = await watchlist.get(await watchlistScope({
        ...(sessionId === undefined ? {} : { sessionId }),
        ...(workspace === undefined ? {} : { workspace }),
        wantsGlobal: false,
      }));
      if (read.ok) {
        for (const item of read.document.items) countVenue(counts.watchlist, item.venue);
      }
    } catch (error) {
      log.debug(`provider 用量:自选读不出来(${describeError(error)})`);
    }
    return counts;
  };
  /*
   * 设置/行情/更新检查共用一个运行时:三者都必须落在**同一个工作区根**上,
   * 否则会出现「设置存到 A、行情读 B」这种只在一台机器多会话时出现的错配。
   */
  /*
   * 湖的读面是**晚绑定**的:湖运行时要等 webServer 注入回调才建好,而设置/行情
   * 运行时在那之前就得建。共享行情面通过这个闭包拿它 —— 拿不到时原样走上游。
   */
  let lakeReader: ReturnType<typeof createLakeReader> | undefined;
  /** 湖运行时在 webServer 接线里创建；声明要独立于 webServer 存在，所以用 let 晚绑定。 */
  let lakeRuntime: LakeRuntime | undefined;
  /*
   * 插件更新检查的唯一实现。宿主半持有它(缓存也就只有一份),路由、agent 动作
   * 与浏览器半的 store 都从这条路上问 —— 三处各写一遍会把「有没有新版本」变成
   * 三个可能不同的答案。
   */
  const pluginUpdate = createInvestUpdateService({
    manager: () => (typeof ctx.get === 'function' ? ctx.get('pluginManager') : undefined),
    // 通道是 volatile 偏好:每次检查现读,切换后不重挂也能立刻换通道。
    channel: () => resolveUpdateChannel(config),
    warn: (message) => { log.warn(message); },
  });
  const runtime = createSettingsRuntime({
    resolveRoot: (hints) => resolveWorkspace.resolve(hints),
    catalogSymbols: async (venue) => {
      const result = await catalogService?.catalogRowsForVenue(venue);
      return result === undefined
        ? undefined
        : { asOf: result.asOf, symbols: venueSymbolsOf(result.rows) };
    },
    lake: () => lakeReader,
    live: () => liveRegistry,
    updateCheck: (checkOptions) => pluginUpdate.check(checkOptions),
    warn: (message) => log.warn(message),
    telemetry: (name, fields) => { observability.event(name, fields); },
    // 插件 venue 是注册表的活视图:每次造 feed 时现读,注册表版本进缓存签名。
    pluginVenues: () => sourceRegistry.venues(),
    // 交易所派生源由适配器折成 venue;适配器增删也要让 feed 缓存失效。
    exchangeVenueFor: (source) => exchangeRegistry.venueFor(source),
    venueSignature: () => `${investRuntime.revision()}:${exchangeRegistry.signature()}`,
    /*
     * 需要 Key 的行情源自己解析凭据（`ctx.credentials` / 启动环境）。核心**不再**按
     * 工作区读交易所连接密钥：那属于 provider 的协议知识，而且核心不该做密钥读写。
     */
    // 装配侧按根注入,保证行情、NAV、盯盘共用一份写队列。
    diskCacheFor: barsCacheFor,
  });
  settingsRuntime = runtime;
  const proxyUrlFor = async (hints: WorkspaceHints): Promise<string | undefined> => {
    try {
      const current = await runtime.read(hints);
      return current.proxy.enabled && current.proxy.url.trim() !== '' ? current.proxy.url.trim() : undefined;
    } catch {
      // 读不到设置时直连：与 openHubSocket / 详情推送同一条降级。
      return undefined;
    }
  };
  hubProxyFor = (workspace) => proxyUrlFor(workspace === undefined ? {} : { workspace });
  hubPortFor = async (workspace) => ({
    openWebSocket: createWebSocketOpener(),
    fetchJson: await runtime.fetchJson(workspace === undefined ? {} : { workspace }),
  });
  /*
   * 所有宿主侧读路径（自选报价、脚本动作、盯盘 warmup、服务端轮询回退）都拿这一层：
   * 它是 Router 的 HostFeed 形状门面，`feed.bars/symbols/tickers/...` 都先经
   * Router 的选源、单飞、错误码与计数，HostFeed 只留在 Router 内部。
   */
  const routerFeedFor = async (hints: WorkspaceHints): Promise<HostFeed> => {
    const feed = await runtime.feed(hints);
    return createRouterQueryFacade(createInvestRouter({
      directory: investDirectory,
      feed,
      hub: investHub,
      stats: routerStats,
      ...(planeSelection === undefined ? {} : { selection: planeSelection }),
      ...(typeof hints.workspace === 'string' ? { workspace: hints.workspace } : {}),
    }), feed);
  };
  /*
   * 标的目录索引:全局缓存(不是用户数据),懒开库。预热按请求的工作区取行情面,
   * 但写进同一份索引 —— 目录是交易所的公开事实,不该每个工作区各存一遍。
   */
  const lakeCatalogCache = new Map<string, {
    readonly at: number;
    readonly rows: readonly {
      readonly symbol: string;
      readonly marketType: string;
      readonly status?: string;
      readonly name?: string;
      readonly tickSize?: number;
    }[];
  }>();
  const service = createCatalogService({
    file: join(globalCacheDir(), 'catalog.sqlite'),
    archiveFile: join(globalCacheDir(), 'catalog-archive.sqlite'),
    fetchJsonFor: (hints) => runtime.fetchJson(hints),
    lakeIndex: async (key) => {
      // 湖驱动是状态的权威；短期缓存避免同一轮 catalog 刷新重复 loadMarkets/exchangeInfo。
      const driver = lakeVenueRegistry.get(key.venue, key.marketType);
      if (driver?.bars?.listInstruments !== undefined) {
        const cacheKey = `${key.venue}\u0000${key.marketType}`;
        const cached = lakeCatalogCache.get(cacheKey);
        if (cached !== undefined && Date.now() - cached.at < 60_000) return cached.rows;
        try {
          const rows = await driver.bars.listInstruments();
          lakeCatalogCache.set(cacheKey, { at: Date.now(), rows });
          return rows;
        } catch {
          return undefined;
        }
      }
      const reader = lakeReader;
      if (reader?.instruments === undefined) return undefined;
      try {
        return await reader.instruments(key.venue, key.marketType);
      } catch {
        return undefined;
      }
    },
    warn: (message) => log.warn(message),
    /*
     * 启动时只对「缺凭据」的暂停项做一次检查：用户可能在关闭期间把 token 放进了
     * 环境或配置文件。token 无效/无权限没法凭“有没有值”判断，等配置写入通知。
     */
    credentialsReady: async (venue) => {
      const backend = providerConfigs.get(venue)
        ?? providerConfigs.list().find((one) => venue.startsWith(`${one.id}.`));
      if (backend === undefined) return false;
      const view = await projectProviderConfig(backend);
      return view.configured;
    },
  });
  catalogService = service;
  service.start();
  disposers.push(() => { service.close(); });
  const catalogFor = (hints: WorkspaceHints): CatalogRouteDeps => ({
    service,
    ...(typeof hints.workspace === 'string' ? { workspace: hints.workspace } : {}),
  });
  /*
   * 目录也进动作面:agent 找标的、看覆盖、显式刷新不必去点搜索面板。
   * 刷新按调用方会话的工作区取出站面(代理/凭据/退避),与页面发起的刷新一致。
   */
  ctx.effect(() => registerCatalogActions(hostActions, (context) => ({
    service,
    ...(context?.cwd === undefined ? {} : { workspace: context.cwd }),
  })), 'dsh-invest: catalog actions');
  openHubSocket = async (url, opts) => {
    let proxy: ProxySettings = { enabled: false, url: '' };
    try {
      const current = await runtime.read(opts?.workspace === undefined ? {} : { workspace: opts.workspace });
      proxy = current.proxy;
    } catch {
      // 读不到设置时直连：与详情推送同一降级。
    }
    const socket = openProxiedSocket(url, proxy, (message) => {
      log.warn(`${message}`);
    }, opts?.headers);
    let opened = false;
    let onErrorHandler: ((error: unknown) => void) | undefined;
    const timer = setTimeout(() => {
      if (opened) return;
      log.warn(`Hub WS 握手超时(8s):${url} proxy=${proxy.enabled ? proxy.url : 'off'}`);
      onErrorHandler?.(new Error(
        'Hub WebSocket 握手超时：上游行情流不可达（网络或设置里的代理），HTTP 数据面（价格预警、paper 撮合、K 线拉取）不受影响',
      ));
      try { socket.close(); } catch { /* 已关闭 */ }
    }, 8_000);
    timer.unref?.();
    socket.onerror = (event) => {
      clearTimeout(timer);
      log.warn(`Hub WS 连接错误:${url} proxy=${proxy.enabled ? proxy.url : 'off'}:${String(event)}`);
      onErrorHandler?.(event);
    };
    return {
      onOpen(handler: () => void) {
        socket.onopen = () => {
          opened = true;
          clearTimeout(timer);
          handler();
        };
      },
      onMessage(handler: (data: string) => void) {
        socket.onmessage = (event) => {
          const data: unknown = event.data;
          handler(typeof data === 'string' ? data : String(data));
        };
      },
      onClose(handler: () => void) {
        socket.onclose = () => {
          clearTimeout(timer);
          handler();
        };
      },
      onError(handler: (error: unknown) => void) { onErrorHandler = handler; },
      send(data: string) { socket.send(data); },
      close() { clearTimeout(timer); socket.close(); },
    };
  };
  const detailConnect: DetailConnect = async (url, hints = {}) => {
    /*
     * 详情推送与行情 WS 走同一份代理规则：按工作区读设置，再按 venue 取 custom
     * 代理；设置还没就绪/地址不可用时退回直连（openLiveSocket 已统一告警）。
     */
    let proxy: ProxySettings = { enabled: false, url: '' };
    if (settingsRuntime !== undefined) {
      try {
        const current = await settingsRuntime.read({
          ...(hints.workspace === undefined ? {} : { workspace: hints.workspace }),
          ...(typeof hints.sessionId === 'string' ? { sessionId: hints.sessionId } : {}),
        });
        const provider = hints.venue === undefined ? undefined : hostProviderOf(current, hints.venue);
        proxy = provider === undefined ? current.proxy : providerProxyOf(current, provider);
      } catch {
        // 读设置失败不该阻断推送；直连是安全的降级。
      }
    }
    const socket = openProxiedSocket(url, proxy, (message) => {
      log.warn(`${message}`);
    });
    return new Promise((resolve, reject) => {
      let opened = false;
      const timer = setTimeout(() => {
        if (opened) return;
        try { socket.close(); } catch { /* 已关闭 */ }
        reject(new Error('详情推送 WebSocket 握手超时：上游行情流不可达（网络或设置里的代理）。'));
      }, 8_000);
      const bridge = {
        send: (data: string) => { socket.send(data); },
        close: () => { socket.close(); },
        onMessage: (listener: (data: unknown) => void) => { socket.onmessage = (event) => { listener(event.data); }; },
        onClose: (listener: () => void) => { socket.onclose = () => { listener(); }; },
        onError: (listener: (error: unknown) => void) => { socket.onerror = (error) => { listener(error); }; },
      };
      socket.onopen = () => { opened = true; clearTimeout(timer); resolve(bridge); };
      socket.onerror = (error) => {
        if (opened) return;
        clearTimeout(timer);
        reject(error);
      };
      socket.onclose = () => {
        if (opened) return;
        clearTimeout(timer);
        reject(new Error('详情推送 WebSocket 在握手前关闭。'));
      };
    });
  };
  const detailService = createDetailService({
    registry: detailRegistry,
    ...(planeSelection === undefined ? {} : { selection: planeSelection }),
    fetchJsonFor: (hints) => runtime.fetchJson(hints),
    connect: detailConnect,
    proxyFor: proxyUrlFor,
    warn: (message) => log.warn(`${message}`),
  });
  /*
   * 预警事件流：schedule 在命中/定义变化/状态转换时 publish，mux 的 `alerts`
   * kind 只订阅这一条。core 不认识价格预警字段，payload 由 schedule 决定。
   */
  const alertStream = createInvestAlertStream();
  try {
    ctx.provide?.('investAlertStream', alertStream);
  } catch (error) {
    log.warn(`investAlertStream 未提供(可能已被提供):${describeError(error)}`);
  }
  /*
   * 消息中心的唯一写入面：schedule 的命中、图表脚本提醒与以后的推送都落这里。
   * 库在全局 home 下，不按工作区分 —— 消息是用户级历史，换工作区不该换一份。
   */
  const outbox = createOutboxService({
    file: join(globalInvestDir(), 'outbox.sqlite'),
    warn: (message) => { log.warn(message); },
  });
  try {
    ctx.provide?.('investOutbox', outbox);
  } catch (error) {
    log.warn(`investOutbox 未提供(可能已被提供):${describeError(error)}`);
  }
  ctx.effect(() => () => outbox.dispose(), 'dsh-invest: outbox');
  /*
   * 只读取数面：事件提醒与以后的数据 sdk 都走这一条，不再各自拼 dataset id 之外的
   * 东西。它只做归一化，dataset 的缓存与详情的选择仍归各自的服务。
   */
  try {
    ctx.provide?.('investReads', createInvestReads({
      reader: datasetReader,
      datasetOf: (id) => investRuntime.datasetOf(id),
      detail: detailService,
      hasDetail: (section) => detailRegistry.list().some((info) => info.sections.includes(section)),
    }));
  } catch (error) {
    log.warn(`investReads 未提供(可能已被提供):${describeError(error)}`);
  }
  /*
   * 详情读取也进动作面:agent 读「资讯 / 简况 / 盘口」不该被迫打开面板再截图。
   * 数据仍由 `ctx.detail 切面` 的 provider 提供,动作只是 DetailService 的代理,
   * 所以这里不新增任何市场知识。
   */
  ctx.effect(() => {
    const disposeActions = registerDetailActions(hostActions, detailService, detailRegistry);
    /*
     * 详情内容 section 也收进 dataset：目录/版本/组合订阅走同一条面；
     * `DetailService` 仍是 resolver，depth 仍走 market 的 orderbook。
     */
    const disposeDatasets = investRuntime.provideDatasets([
      ...createDetailDatasets({ service: detailService }),
      ...createExecutorDatasets({
        sessionsFor: (hints) => executorSessionsFor(hints),
        watchAppend: (workspace, sessionId, listener) =>
          executorHostFor(workspace).watchAppend(sessionId, listener),
        /*
         * 列表 dataset 的变化信号：本工作区任何会话 append 都可能改行（状态/标题/序号），
         * 重读与去抖都在 provider 里，这里只负责叫醒它。
         */
        watchSessions: (workspace, listener) =>
          executorHostFor(workspace).watchAppendAll((_executorSessionId, event) => { listener(event); }),
        warn: (message) => log.warn(message),
      }),
    ]);
    return () => {
      disposeDatasets();
      disposeActions();
    };
  }, 'dsh-invest: detail actions + datasets');
  /*
   * 行情读取也在宿主侧:报价服务本来就是后台能力,agent 读一次最新价不该要求用户
   * 把面板切到本会话。工作区走与交易动作同一条解析,代理/启用源按会话生效。
   */
  ctx.effect(() => registerQuoteActions(hostActions, quoteService, {
    workspaceOf: async (context) => {
      if (context?.cwd === undefined) return undefined;
      return resolveWorkspace.resolve({
        cwd: context.cwd,
        ...(context.sessionId === undefined ? {} : { sessionId: context.sessionId }),
      });
    },
    venues: () => investRuntime.venues().map((venue) => venue.id),
  }), 'dsh-invest: quote actions');
  /*
   * 设置也是动作面的一部分:用户没配数据源时，agent 要能**看见**缺什么、并把
   * 补好的那几项写进 settings.json —— 否则「引导用户填写」只能停在嘴上。
   */
  ctx.effect(() => registerSettingsActions(hostActions, runtime, {
    pluginSources: () => sourceRegistry.list(),
    providerConfigs,
    workspaceRoot: (hints) => resolveWorkspace.resolve(hints),
}), 'dsh-invest: settings actions');
  ctx.effect(
    () => registerOnboardingActions(hostActions, () => onboardingStore, log),
    'dsh-invest: onboarding actions',
  );
  /*
   * 图表文档/脚本动作也在宿主侧:它们读写的是工作区里的 chart.json,页面只是
   * 展示面。留在浏览器半会让**后台会话**每改一次图都要求用户把窗口切过来。
   *
   * 三个依赖都是 apply 里已有的按根缓存:图库(与 HTTP 路由同一个实例)、
   * 行情面(与图表状态行同一条流水线)、指标引擎注册表(与回测/信号脚本同一个 pine)。
   */
  ctx.effect(() => registerChartDocumentActions({
    registry: hostActions,
    charts: (context) => charts({
      ...(context.cwd === undefined ? {} : { cwd: context.cwd }),
      ...(context.sessionId === undefined ? {} : { sessionId: context.sessionId }),
    }),
    feed: (context) => routerFeedFor({
      ...(context.cwd === undefined ? {} : { cwd: context.cwd }),
      ...(context.sessionId === undefined ? {} : { sessionId: context.sessionId }),
    }),
    // 分时的支持判据与顶栏同一个源：venue 的时钟 + 周期表(1 分钟)。
    venue: (id) => investRuntime.source(id)?.venue,
    indicatorEngines: hostIndicatorEngines,
  }), 'dsh-invest: chart document actions');
  /*
   * 自选的行情来自宿主真实数据面:与图表共用 settings(代理 / 启用的 venue)
   * 和同一个按根缓存的 HostFeed。`cn:600519` 这类没有对应 venue 的
   * instrument 会在 `/quotes` 里得到明确的失败,而不是一串看起来像价格的模拟数字。
   */
  /*
   * 回测同样是宿主侧动作:它不依赖 webServer、tools 或客户端页面,所以注册在 apply
   * 里、由 ctx.effect 挂着 —— 关掉浏览器它照常能跑(设计 §16 的验收条件)。
   * 按根缓存执行体与图库:同一工作区共享一份 charts 目录,不同工作区互不可见。
   */
  const backtests = new Map<string, Backtest>();
  const backtestFor = (root: string): Backtest => {
    let backtest = backtests.get(root);
    if (backtest === undefined) {
      backtest = createBacktest({
        root: investDir(root),
        indicatorEngines: hostIndicatorEngines,
        warn: (message) => { log.warn(message); },
        documents: async (slug) => {
          const store = chartsStoreFor(root);
          /*
           * 「当前图」由索引决定。host 不知道客户端开着哪个 tab，所以它只能看
           * 最后写进索引的那个 —— 这就是 `PUT /charts/active` 存在的原因。
           */
          const list = await store.list();
          const target = slug ?? list.active ?? list.charts[0]?.slug;
          if (target === undefined) return undefined;
          const documentStore = await store.open(target);
          return documentStore === undefined ? undefined : { slug: target, store: documentStore };
        },
      });
      backtests.set(root, backtest);
    }
    return backtest;
  };
  /*
   * 三条回测动作共用一个 effect：它们一起被注册、也一起被撤掉。
   * 拆成三条会让清理链的长度随「加了几个动作」变化，而清理链的顺序是被测试钉住的。
   */
  ctx.effect(() => {
    const disposers = [
      hostActions.describe(
        'backtest',
        '回测:backtest.run / backtest.engines / backtest.estimate;先 engines 看覆盖的数据源,再 run。',
      ),
      hostActions.register({
    name: 'backtest.run',
    side: 'host',
    title: '在工作区文件上跑一次回测（指标脚本按信号线模拟，带 strategy() 的脚本按其券商账本结算），写出 result.json 并把报告追加进指定图的 chart.json（缺省是当前图）',
    args: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string' },
        chart: { type: 'string' },
        from: { type: 'number' },
        to: { type: 'number' },
      },
    },
    idempotency: 'mutable',
    // `context.cwd` 来自工具执行上下文里的 `exec.agent.session.header.cwd`。
    run: async (args, context) => backtestFor(
      await resolveWorkspace.resolve({ cwd: context?.cwd }),
    ).run(args),
      }),
      /*
       * 回测引擎的「看」与「估」也在动作面里：界面能选引擎、看费用/滑点估算，
       * agent 要建回测 Executor Session 时同样得知道谁覆盖这组数据源、这套成本是多少。
       */
      hostActions.register({
        name: 'backtest.engines',
        side: 'host',
        title: '列出已注册的回测引擎（含它们覆盖的数据源）',
        args: { type: 'object' },
        idempotency: 'pure',
        run: async () => backtestEngines.list(),
      }),
      hostActions.register({
        name: 'backtest.estimate',
        side: 'host',
        title: '估算一组数据源的回测成本（费用/滑点）',
        args: {
          type: 'object', required: ['sources'],
          properties: { sources: { type: 'array', minItems: 1, items: { type: 'string' } } },
        },
        idempotency: 'pure',
        run: async (args) => {
          const sources = (args as { sources: string[] }).sources;
          // 与 `/backtest/run` 同一个「谁覆盖这组数据源」的答案：两处各自挑引擎，
          // 界面上看到的成本就可能不是这次回测实际会用的那一套。
          const engine = backtestEngines.find(sources);
          if (engine === undefined) throw new Error('engine-not-found: 没有引擎覆盖这组数据源');
          return { engine: engine.info, estimate: await engine.estimate({ sources }) };
        },
      }),
    ];
    return () => { for (const dispose of disposers) dispose(); };
  }, 'dsh-invest: backtest');
  /*
   * 面向 agent 的图表回测：源码可暂存运行，结果直接回给模型；超过同步等待上限
   * 的任务留在后台，完成后通过 ctx.agents.followup 把摘要投回发起调用的会话。
   */
  ctx.effect(() => {
    const disposeHint = hostActions.describe(
      'chart-backtest',
      '图表回测:chart.backtest.run 在图上按策略源码跑一次并返回指标;wait:false 或同步等待超时后后台执行,完成后把摘要投回本会话;chart.backtest.status / result / list 跟进。',
    );
    const disposeActions = registerChartBacktestActions({
      registry: hostActions,
      charts: (context) => charts({
        ...(context.cwd === undefined ? {} : { cwd: context.cwd }),
        ...(context.sessionId === undefined ? {} : { sessionId: context.sessionId }),
      }),
      feed: (context) => routerFeedFor({
        ...(context.cwd === undefined ? {} : { cwd: context.cwd }),
        ...(context.sessionId === undefined ? {} : { sessionId: context.sessionId }),
      }),
      workspace: (context) => resolveWorkspace.resolve({
        ...(context.cwd === undefined ? {} : { cwd: context.cwd }),
        ...(context.sessionId === undefined ? {} : { sessionId: context.sessionId }),
      }),
      backtest: backtestFor,
      prompt: async (sessionId, prompt) => {
        const agents = agentsService as {
          get?: (id: string) => {
            followup?: (message: unknown) => unknown;
            session?: unknown;
          } | undefined;
        } | undefined;
        const agent = agents?.get?.(sessionId);
        if (agent === undefined || typeof agent.followup !== 'function') return false;
        try {
          agent.followup({
            id: `bt_${prompt.jobId}_${Date.now().toString(36)}`,
            role: 'user',
            content: [{ type: 'text', text: prompt.text }],
            source: {
              kind: 'dsh-invest.backtest',
              jobId: prompt.jobId,
              chart: prompt.chart,
              ...(prompt.run === undefined ? {} : { run: prompt.run }),
            },
          });
        } catch {
          return false;
        }
        const sessions = sessionsService as {
          flush?: (session: unknown) => boolean | Promise<boolean>;
        } | undefined;
        if (agent.session !== undefined && sessions?.flush !== undefined) {
          try {
            await sessions.flush(agent.session);
          } catch {
            return false;
          }
        }
        return true;
      },
      now: () => Date.now(),
    });
    return () => {
      disposeActions();
      disposeHint();
    };
  }, 'dsh-invest: chart backtest actions');
  /*
   * 内置周期任务是 core 调度服务里的只读投影：调度仍在各模块自己的 timer 里。
   */
  try {
    scheduler.declare(catalogScheduleDeclaration(service));
    scheduler.declare(lakeScheduleDeclaration(() => lakeRuntime));
    scheduler.declare(executorSchedulesDeclaration(() => executorStacks));
  } catch (error) {
    log.warn(`内置周期任务注册失败(循环照常):${describeError(error)}`);
  }
  try {
    const fiber = ctx.inject(['webServer'], (injected) => {
      const webServer = injected.get('webServer') as WebServerLike | undefined;
      if (webServer === undefined || typeof webServer.register !== 'function') {
        log.info('webServer 不可用,/dsh-invest 路由未注册(右侧栏界面不受影响)。');
        return;
      }
      /*
       * 湖的出站面必须与行情**共用同一个实例**:每次请求新建一个 `createFetchJsonFor`
       * 会让退避与计量各记各的(旧实现就是那样,还把设置按 cwd 回退读了一遍)。
       */
      lakeHttp = async (url, init) => {
        const fetchJson = await runtime.fetchJson();
        return fetchJson(url, init);
      };
      const lakeProcessRoot = (): string => process.env.DSH_INVEST_WORKSPACE ?? process.cwd();
      lakeRuntime = createLakeRuntime({
        /* 按执行器自带的 marketType 认市场，不要从 id 段推。 */
        catalog: () => catalogService,
        paperExecutorOf: (venue, marketType) => executorsForRoot(lakeProcessRoot()).list()
          .find((executor) => executor.venue === venue
            && executor.marketType === marketType
            && executor.mode === 'paper')?.id,
        http: lakeHttp,
        registry: lakeVenueRegistry,
        warn: (message) => { log.warn(message); },
      });
      const lake = lakeRuntime;
      // 共享行情面从这里拿到湖:只读面,写面仍归同步器。
      lakeReader = createLakeReader(() => lake.deps());
      // 下载动作与页面共用同一条 lake 命令路径；湖没就绪时动作自己回 not-implemented。
      disposers.push(registerDownloadActions(hostActions, () => lake.deps()));
      // 测试进程不启动后台湖：apply 在单测里会被调用几十次，真的往 ~/.dsh 写会污染用户目录。
      if (process.env['VITEST'] !== 'true') void lake.start();
      disposers.push(() => { void lake.stop(); });
      /*
       * CLI 的令牌与端点记录。令牌必须**先**生成:处理器在 `register` 时就要拿到它,
       * 而记录要等 webServer 给出 origin 之后才写得出来。记录路径先留空,等异步
       * 写成功再填 —— dispose 时按它删。
       */
      const token = randomBytes(16).toString('hex');
      let endpointFile: string | undefined;
      const dispose = webServer.register({
        kind: 'prefix',
        path: ROUTE_PREFIX,
        auth: (request) => (isCliTokenRequest(request, token) ? 'anonymous' : 'required'),
        // 只对白名单里的写操作发 `user.action`:GET 与自动保存/下单刻意不埋。
        handler: trackHttpActions(createInvestHandler(prefs, () => store.status, {
          outbox,
          watchlistFields: () => {
            const fields = new Set<string>();
            for (const venue of investRuntime.venueObjects()) {
              try {
                for (const field of investRuntime.quoteOf(venue.id)?.caps.fields ?? []) fields.add(field);
              } catch {
                // 单个源的报价面坏掉不影响目录。
              }
            }
            return watchlistFieldCatalog(fields);
          },
          log: ctx.logger,
          watchIntraday: (watchQuery) => {
            intradayWatch ??= createIntradayWatch({
              subscribe: (query, onBar) => liveSourceFor(query.workspace ?? '').subscribe(
                {
                  venue: query.venue,
                  ticker: query.ticker,
                  timeframe: query.timeframe,
                  ...(query.market === undefined ? {} : { market: query.market }),
                  ...(query.workspace === undefined ? {} : { workspace: query.workspace }),
                },
                onBar,
              ),
              record: (query, bars) => { liveBarRecorderFor('').record(query, bars); },
              hasBars: (venue) => investRuntime.streamOf(venue)?.caps.channels.includes('bars') === true,
              clockOf: (venue) => {
                const object = venueObjectOf(venue);
                if (object?.clock !== undefined) return object.clock;
                const info = investRuntime.venues().find((one) => one.id === object?.id);
                return info?.markets[0]?.clock;
              },
              now: Date.now,
              warn: (message) => { log.warn(message); },
            });
            intradayWatch.watch(watchQuery);
          },
          telemetry: (limit) => observability.snapshot(limit),
          observability: () => observability.status(),
          browserProbe: createBrowserProbe({ warn: (message) => { log.warn(message); } }),
          charts,
          backtestEngines,
          lake: async () => lakeRuntime?.deps(),
          quotes: async (target, workspace) => {
            const result = await quoteService.readRows([{
              venue: target.venue,
              ticker: target.ticker,
              ...(target.market === undefined ? {} : { market: target.market }),
            }], { ...(workspace === undefined ? {} : { workspace }) });
            if (!result.ok) return undefined;
            const row = result.quotes[0];
            if (row === undefined || !Number.isFinite(row.price)) return undefined;
            return {
              ticker: row.ticker ?? target.ticker,
              price: row.price,
              ...(row.pct === undefined ? {} : { changePct: row.pct }),
              ...(row.amount === undefined ? {} : { quoteVolume: row.amount }),
              ...(row.open === undefined ? {} : { open: row.open }),
              ...(row.high === undefined ? {} : { high: row.high }),
              ...(row.low === undefined ? {} : { low: row.low }),
              ...(row.prevClose === undefined ? {} : { prevClose: row.prevClose }),
              ...(row.volume === undefined ? {} : { volume: row.volume }),
            };
          },
        isCurrentEpoch: (epoch, sessionId) => channel.isCurrentEpoch(epoch, sessionId),
          feed: (hints) => runtime.feed(hints),
          catalog: catalogFor,
          settings: (hints) => runtime.settings(hints),
          onboarding: () => onboardingStore,
          skillAvailable: () => skillsAvailable,
          trading: tradingFor,
          liveSession: (hints, input) => liveSessionFor(hints, input.agentSessionId, input.force === true),
          liveSessionStatus: liveSessionStatusFor,
          executorSessions: executorSessionsFor,
          executorEquity: executorEquityFor,
          executorOrderForm: async (hints, id, input) => {
            const root = await resolveWorkspace.resolve(hints);
            const stack = isLiveExecutorSession(id) ? await liveStackFor(root) : executorStackFor(root);
            return stack.host.orderForm(id, input);
          },
          executorOrderPreview: async (hints, id, request) => {
            const root = await resolveWorkspace.resolve(hints);
            const stack = isLiveExecutorSession(id) ? await liveStackFor(root) : executorStackFor(root);
            return stack.host.previewOrder(id, request);
          },
          decideExecutorApproval: async (hints, id, actionId, outcome) => {
            const root = await resolveWorkspace.resolve(hints);
            const stack = isLiveExecutorSession(id) ? await liveStackFor(root) : executorStackFor(root);
            return executorApprovals.get(stack.key)?.decide(id, actionId, outcome) ?? false;
          },
          setExecutorApprovalPolicy: async (hints, id, actionId, policy) => {
            const root = await resolveWorkspace.resolve(hints);
            const stack = isLiveExecutorSession(id) ? await liveStackFor(root) : executorStackFor(root);
            return executorApprovals.get(stack.key)?.setPolicy(id, actionId, policy) ?? false;
          },
          controlExecutorSession: async (hints, id) => {
            if (isLiveExecutorSession(id)) return false;
            const root = await resolveWorkspace.resolve(hints);
            return executorStackFor(root).host.stop(id);
          },
          fireExecutorWebhook: async (hints, id, triggerId, input) => {
            const root = await resolveWorkspace.resolve(hints);
            return (isLiveExecutorSession(id) ? await liveStackFor(root) : executorStackFor(root)).host.fireWebhook(id, triggerId, input);
          },
          exchanges: exchangesFor,
          updateCheck: (hints, force) => runtime.updateCheck(hints, { force }),
          pluginSources: () => sourceRegistry.list(),
          pluginSource: (id) => sourceRegistry.source(id),
          pluginSourcesRevision: () => investRuntime.revision(),
          providerConfigs,
          workspaceRoot: (hints) => resolveWorkspace.resolve(hints),
          providerConfigChanged: (id) => {
            // 配置写入后恢复被暂停的目录；没有匹配的 slot 时是 no-op。
            catalogService?.resume(id);
            datasetHub.refreshScenes();
          },
          venueInfos: () => investRuntime.venues(),
          providerUsage,
          venueHealth: () => venueHealth.snapshot(),
          datasetRoutes: {
            datasets: () => investRuntime.datasets(),
            providerOf: (id) => investRuntime.datasetOf(id),
            reader: datasetReader,
          },
          scenes: () => {
            const stats = sceneStats.stats();
            const app = investRuntime.scenes().length;
            // 详情/bars 是 core-owned 场景：不在 investRuntime.scenes() 里，但 `/scenes`
            // 会返回它们，`/health` 的 registered 必须与那个条数一致。
            const planes = detailReports(detailRegistry, planeArbiter).length
              + barsReports(investDirectory, planeArbiter).length;
            return {
              registered: app + planes,
              app,
              planes,
              rows: stats.rows,
              pending: stats.pending,
              writeErrors: stats.writeErrors,
              mode: stats.mode,
            };
          },
          sceneRoutes: {
            mode: () => sceneSelection,
            reports: (workspace) => [
              ...sceneRuntime.reports(workspace),
              ...detailReports(detailRegistry, planeArbiter, workspace),
              ...barsReports(investDirectory, planeArbiter, workspace),
            ],
            setExcluded: (workspace, scene, source, excluded) => {
              sceneStats.setExcluded(workspace, scene, source, excluded);
              sceneStats.flush();
            },
            setPinned: (workspace, scene, source) => {
              sceneStats.setPinned(workspace, scene, source);
              sceneStats.flush();
            },
            workspaceOf: async (req) => {
              // 文档里的 CLI/诊断写法是 `?workspace=<绝对路径>`；页面走会话头。
              const query = new URL(req.url ?? '', 'http://localhost').searchParams.get('workspace')?.trim();
              if (query !== undefined && query !== '') return query;
              return resolveWorkspace.resolve(sessionHintOf(req as never));
            },
          },
          investDirectory,
          hubStats: () => investHub.stats(),
          pacing: () => runtime.pacing(),
          /*
           * 闭包而不是值：mux server 在这段代码**之后**才建（upgrade 注册段），
           * 而 extras 在这里就要交出去。取不到就说明这个部署没有 mux。
           */
          /*
           * **无条件**挂上：extras 这个字面量在 mux server 建好之前就求值了，
           * 写成 `...(muxHealth === undefined ? {} : …)` 会把字段整个省掉，
           * 于是 `/health` 永远没有 mux 段（真页面 e2e 抓到过一次）。
           */
          muxStats: () => muxHealth?.(),
          channelStats: () => ({
            clients: channel.clients(),
            sessions: channel.pageSessions().map((sessionId) => ({
              ...(sessionId === undefined ? {} : { sessionId }),
              ...(channel.readyPath(sessionId) === undefined ? {} : { path: channel.readyPath(sessionId) }),
              actions: channel.actions(sessionId).length,
              engines: channel.indicatorEngines(sessionId).length,
            })),
          }),
          hub: investHub,
          routerStats: () => routerStats,
          ...(planeSelection === undefined ? {} : { barSelection: planeSelection }),
          investStats: () => investRuntime.stats(),
          datasets: () => {
            const infos = investRuntime.datasets();
            const hub = datasetHub.stats();
            const reader = datasetReader.stats();
            return {
              providers: infos.length,
              control: infos.filter((one) => one.control).length,
              topics: hub.topics,
              sinks: hub.sinks,
              upstreams: hub.upstreams,
              retained: hub.retained,
              pollers: hub.pollers,
              coalesced: hub.coalesced,
              dropped: hub.dropped,
              cacheHits: reader.cacheHits,
              cacheMisses: reader.cacheMisses,
              floorHolds: hub.floorHolds,
            };
          },
          detailProviders: () => detailRegistry.list(),
          detail: detailService,
          detailChart,
          executorHealth: () => [...executorFailures.entries()].flatMap(([root, failures]) =>
            [...failures.entries()].map(([executor, message]) => ({ root, executor, message }))),
          executorFactories: () => tradingExecutors.factories().map((factory) => factory.id),
          watchlist,
          watchlistScope,
          /*
           * CLI 面:`/actions` 的清单与派发、令牌门、以及 `/health` 里的湖根。
           * 三者都只在 webServer 到位后才有意义 —— 它们全部经这条 HTTP 接缝被读。
           */
          actions: actionFaceOf(hostActions),
          backtestFor: (root: string) => backtestFor(root),
          workspaceOf: async (hints) => resolveWorkspace.resolve(hints),
          actionCatalog: (sessionId) => actionSource.catalog(sessionId),
          actionTraces: (filter) => actionSource.traces(filter),
          cliToken: token,
          // 只读视图,不走 `deps()`:后者会建 lake.sqlite,而 GET /health 不该写盘。
          lakeFace: () => lakeRuntime?.face(),
          /*
           * 客户端诊断落盘。按会话解析工作区，落到 `<workspace>/.dsh/invest/client.log`。
           * 目录不存在就建 —— 这个口子要能在「别的什么都没跑起来」时也能写。
           */
          client: async (hints, line) => {
            const root = await resolveWorkspace.resolve(hints);
            await observability.writeClientLog(root, line);
          },
        }), { prefix: ROUTE_PREFIX, emit: (name, fields) => { observability.event(name, fields); } }),
      });
      if (typeof dispose === 'function') {
        disposers.push(dispose);
      }
      /*
       * 端点记录:CLI 发现宿主的唯一入口。
       *
       * ⚠️ 注入回调的返回值就是 disposer,所以这里**绝不能**在回调顶层 `await` ——
       * 一个 async 回调的返回值会变成 Promise,整条清理链被静默丢掉。异步部分放进
       * 自执行的 IIFE:令牌与处理器在上面已经就位,它只补磁盘那一份。
       */
      let endpointDisposed = false;
      disposers.push(() => {
        endpointDisposed = true;
        /*
         * 只删**自己令牌**的那一份:同一进程里后一个 apply 会用同一个 `<pid>.json`
         * 写下新令牌,无条件 rm 会把活着的那份删掉,CLI 从此发现不了宿主。
         */
        if (endpointFile !== undefined) void removeOwnEndpoint(endpointFile, token);
      });
      void (async () => {
        const origin = typeof webServer.getOrigin === 'function'
          ? await waitForOrigin(() => webServer.getOrigin!(), 10_000, 50)
          : undefined;
        if (origin === undefined) {
          /*
           * 老宿主没有 getOrigin,或者端口一直没打印出来。不写记录、不报错:
           * 令牌门照常生效,只是 CLI 发现不了这个宿主(这正是降级,不是坏掉)。
           */
          log.info('webServer 没有给出 origin,端点记录不写(CLI 发现不了这个宿主;/actions 仍要令牌)。');
          return;
        }
        endpointFile = await writeEndpoint({
          apiVersion: INVEST_API_VERSION,
          origin,
          pid: process.pid,
          token,
          workspace: process.env.DSH_INVEST_WORKSPACE ?? process.cwd(),
          startedAt: Date.now(),
          version: PLUGIN_VERSION,
          build: BUILD_STAMP,
        }, process.env).catch((error: unknown) => {
          // 写不成只让 CLI 发现不了宿主,不该把已经接好的路由一起弄崩。
          log.warn(`端点记录没写成:${describeError(error)}`);
          return undefined;
        });
        if (endpointFile === undefined) return;
        // dispose 与写入赛跑:已经清理过就别把一份孤儿记录留在磁盘上(同样只删自己的)。
        if (endpointDisposed) {
          void removeOwnEndpoint(endpointFile, token);
          endpointFile = undefined;
        }
      })();
      /*
       * WS 升级与 HTTP 前缀是两条独立的路由:webServer 按 **exact pathname** 派发升级,
       * 所以这里不能再塞进前缀处理器。`noServer` 让 ws 不自己监听端口,握手交给宿主
       * 已经持有的 server。
       */
      if (typeof webServer.registerUpgrade === 'function') {
        const registerUpgrade = webServer.registerUpgrade;
        const buildMux = (): MuxBundle => {
          const marketPlanners = createMarketPlanners({
            hub: investHub,
            workspaceOf: workspaceOfSession,
            familyOf: venueFamilyOf,
          });
          const privatePlanners = createPrivatePlanners({
            hub: investHub,
            workspaceOf: workspaceOfSession,
            async authorizeCredential(workspace, credentialRef, _kind, venue) {
              if (workspace === undefined) return false;
              const accounts = await tradingStoresFor(workspace).accounts.read();
              return canUsePrivateCredential(accounts.items, tradingExecutors.factories(), credentialRef, venue);
            },
          });
          const datasetPlanner = createDatasetPlanner({
            hub: datasetHub,
            providerOf: (id) => investRuntime.datasetOf(id),
            // 场景是虚拟 dataset：mux 的 dataset kind 必须把 scene id 交回 hub 解析，
            // 否则新传输上 `market:a-share-indices` 会被当成没注册的 dataset。
            scenes: sceneRuntime,
            workspaceOf: workspaceOfSession,
          });
          const detailPlanner = createDetailPlanner({
            read: (section, query, hints) => detailService.read(section, query, hints),
            resolveRoot: async (sessionId) => resolveWorkspace.resolve(sessionId === undefined ? {} : { sessionId }),
          });
          /*
           * 执行会话的两条订阅：上游就是 HTTP SSE 路由消费的那两个迭代器
           * （`executorSessionsFor` 的 `eventStream` / `journal`），不再经一遍 SSE 文本。
           */
          /*
           * 自选报价：两个页面（自选/资产）共用一条上游。作用域与 HTTP 路由同一个
           * 解析器，`refreshSec` 只是下限（宿主不会比它更快）。
           */
          const quotesPlanner = createQuotesPlanner({
            workspaceOf: async (sessionId) => resolveWorkspace.resolve(sessionId === undefined ? {} : { sessionId }),
            openSubscription: (input) => createQuotesSubscription({
              ...input,
              facetOf: (venue) => investRuntime.quoteOf(venue),
              streamOf: (venue) => investRuntime.streamOf(venue),
              hub: investHub,
              quoteService,
              marketOf: quoteMarketOf,
              /*
               * 只有日线的场所(SSE 的 ETF 等)不需要按 refreshSec 轮询:分时价格
               * 不会变,日线本身缓存 60 秒。查询不到 venue 时按有分时处理。
               */
              intradayOf: (venue) => {
                const found = venueObjectOf(venue);
                return found === undefined
                  || found.timeframes.some((timeframe) => timeframe !== 'D' && timeframe !== 'W' && timeframe !== 'M');
              },
              schedule: (fn, ms) => {
                const timer = setTimeout(fn, ms);
                (timer as { unref?: () => void }).unref?.();
                return () => { clearTimeout(timer); };
              },
              now: Date.now,
            }),
          });
          const executorPlanners = createExecutorPlanners({
            apiFor: (sessionId, workspace) => executorSessionsFor({
              ...(sessionId === undefined ? {} : { sessionId }),
              ...(workspace === undefined ? {} : { workspace }),
            }),
            equityOf: (sessionId, agentSessionId, workspace) => executorEquitySeriesFor(agentSessionId, sessionId, workspace),
          });
          /*
           * 资产页的组合视图：首帧读一次 `portfolioViews()`，之后由成交 append 与
           * 账户/策略写入触发重算。现价走 `quotes` 订阅，和这里不是一条上游。
           */
          const portfoliosPlanner = createPortfoliosPlanner({
            workspaceOf: async (sessionId, workspace) => resolveWorkspace.resolve({
              ...(workspace === undefined ? {} : { cwd: workspace }),
              ...(sessionId === undefined ? {} : { sessionId }),
            }),
            openSubscription: (input) => {
              const root = input.workspace;
              const watchChanges = (listener: () => void): (() => void) => {
                const unwatchTrading = tradingRuntimeFor(root).watchChanges(listener);
                const unwatchAppend = executorHostFor(root).watchAppendAll((_executorSessionId, event) => {
                  if (changesPortfolios(event.type)) listener();
                });
                let unwatchLive: (() => void) | undefined;
                let disposed = false;
                /*
                 * 实盘会话在独立的 live 栈里，普通栈的 watchAppendAll 看不到它的
                 * venue 快照；只监听成交会让资产页的账户权益一直等下一次手动刷新。
                 */
                void liveStackFor(root).then((stack) => {
                  if (disposed) return;
                  unwatchLive = stack.host.watchAppendAll((executorSessionId, event) => {
                    if (isLiveExecutorSession(executorSessionId) && changesLivePortfolios(event.type)) listener();
                  });
                }).catch(() => undefined);
                return () => {
                  disposed = true;
                  unwatchTrading();
                  unwatchAppend();
                  unwatchLive?.();
                };
              };
              return createPortfolioSubscription({
                ...input,
                read: () => tradingRuntimeFor(root).portfolioViews(),
                watchChanges,
                now: Date.now,
              });
            },
          });
          const watchlistFieldsOf = (): readonly WatchlistFieldDecl[] => {
            const fields = new Set<string>();
            for (const venue of investRuntime.venueObjects()) {
              try {
                for (const field of investRuntime.quoteOf(venue.id)?.caps.fields ?? []) fields.add(field);
              } catch {
                // 单个源的报价面坏掉不影响目录。
              }
            }
            return watchlistFieldCatalog(fields);
          };
          const watchlistPlanner = createWatchlistPlanner({
            service: watchlist,
            workspaceOf: async (sessionId, workspace) => resolveWorkspace.resolve({
              ...(workspace === undefined ? {} : { cwd: workspace }),
              ...(sessionId === undefined ? {} : { sessionId }),
            }),
            watchScope: (scope, listener) => watchWatchlistFile(watchlistFileFor(scope), listener),
            fields: watchlistFieldsOf,
          });
          const kindRegistry = createKindRegistry([
            ...MARKET_KIND_INFOS.map((info) => ({
              info,
              plan: marketPlanners.get(info.id as MarketKindId) as MuxPlanner,
            })),
            ...PRIVATE_KIND_INFOS.map((info) => ({
              info,
              plan: privatePlanners.get(info.id as PrivateKindId) as MuxPlanner,
            })),
            {
              info: {
                id: 'dataset',
                title: { zh: '数据集', en: 'Dataset' },
                key: 'params',
                delivery: 'latest',
                version: 1,
              },
              plan: datasetPlanner,
            },
            {
              info: {
                id: 'catalog',
                title: { zh: '标的目录', en: 'Catalog' },
                key: 'params',
                delivery: 'latest',
                version: 1,
              },
              plan: createCatalogPlanner({ service }),
            },
            {
              info: {
                id: 'detail',
                title: { zh: '详情', en: 'Detail' },
                key: 'structured',
                delivery: 'latest',
                version: 1,
              },
              plan: detailPlanner,
            },
            ...EXECUTOR_KIND_INFOS.map((info) => ({
              info,
              plan: executorPlanners.get(info.id as 'exec-view' | 'exec-journal' | 'exec-equity') as MuxPlanner,
            })),
            { info: QUOTES_KIND_INFO, plan: quotesPlanner },
            { info: PORTFOLIOS_KIND_INFO, plan: portfoliosPlanner },
            { info: WATCHLIST_KIND_INFO, plan: watchlistPlanner },
            { info: ALERTS_KIND_INFO, plan: createAlertsPlanner({ stream: () => alertStream }) },
            { info: OUTBOX_KIND_INFO, plan: createOutboxPlanner({ service: () => outbox }) },
          ]);
          const muxBroker = createMuxBroker({
            plan: kindRegistry.plan,
            warn: (message) => log.warn(`${message}`),
          });
          muxBrokerRef = muxBroker;
          const muxServer = createMuxServer({
            /*
             * 动作通道并到这条 socket 上（T6）：每条连接租一条 lane 给进程级通道，
             * 于是页面只剩一条 WS。
             */
            lane: (socket) => channel.attach(socket),
            open: (request) => muxBroker.subscribe(request),
            kinds: () => kindRegistry.kinds(),
            warn: (message) => log.warn(`${message}`),
          });
          /*
           * `maxPayload` 是入站帧的硬上限（§18「单帧过大」）：不设的话 `ws` 默认放行 100 MiB，
           * 一个坏客户端就能让宿主分配一份同尺寸的字符串。和出站的 `maxFrameBytes` 同一个值。
           */
          const muxWs = new WebSocketServer({ noServer: true, maxPayload: MUX_MAX_FRAME_BYTES }) as unknown as UpgradeServerLike;
          const disposeMux = registerUpgrade?.call(webServer, {
            path: MUX_PATH,
            auth: 'required',
            handler: createUpgradeHandler({
              channel: {
                attach: (socket) => {
                  const handle = muxServer.attach(socket as unknown as MuxSocket);
                  // 路由被摘掉时把这条连接也关掉：不留一个没人接管的 socket。
                  return () => { handle.dispose(); };
                },
              },
              server: muxWs,
              isLoopback,
              warn: (message) => log.warn(`${message}`),
            }),
          });
          const health = (): MuxHealth => {
            const stats = muxServer.stats();
            const shared = muxBroker.stats();
            return muxHealthOf({
              sockets: stats.sockets,
              subscriptions: stats.subscriptions,
              shared: shared.shared,
              refs: shared.refs,
              dropped: stats.dropped,
              framesOut: stats.framesOut,
              ...(stats.pushedByKind === undefined ? {} : { pushedByKind: stats.pushedByKind }),
              kinds: kindRegistry.kinds().length,
              kindIds: kindRegistry.kinds().map((info) => info.id),
              datasets: investRuntime.datasets().length,
            });
          };
          return {
            health,
            close: () => {
              if (typeof disposeMux === 'function') disposeMux();
              muxServer.close();
              void muxBroker.dispose();
              muxWs.close();
            },
          };
        };
        const lease = leaseMux(buildMux);
        muxHealth = lease.mux.health;
        disposers.push(lease.release);

        disposers.push(() => {
          for (const live of liveBarsByRoot.values()) live.stopAll();
          liveBarsByRoot.clear();
        });
        log.info(`已注册 ${MUX_PATH} (WebSocket,仅本机)`);
      } else {
        log.info('webServer 没有 registerUpgrade,/dsh-invest/mux 未注册(HTTP 路由不受影响)。');
      }
      log.info(
        `已注册 ${ROUTE_PREFIX}/* (build ${BUILD_STAMP} UTC;`
        + `阶段 ${LIFECYCLE_STAGES.length} 个;预览版本,只读静态数据)`,
      );
    });
    // 子 fiber 的回调返回值即 disposer;把它一并登记进本插件的清理链。
    if (fiber !== undefined && typeof fiber.dispose === 'function') {
      disposers.push(() => fiber.dispose?.());
    }
  } catch (error) {
    log.warn(`路由接线失败(右侧栏界面不受影响):${String(error)}`);
  }
  /*
   * 存储:与 webServer 分开一条可选注入。
   *
   * 分开的理由是**失败要互不牵连**:存储打不开时路由照常服务(health 里那条
   * `storage` 会如实说 `persistent: false` 与原因),反过来也一样。
   * `open` 是异步的而 inject 回调是同步的,所以 promise 挂在这里不等它 ——
   * **等它会把整条激活链变成一个会 pending 的异步边界**,而"打开失败"本来就是
   * 一条正常路径(降级到内存态),不是异常。
   */
  try {
    const fiber = ctx.inject(['storageDomain'], (injected) => {
      const face = storageDomainFaceOf(injected.get('storageDomain'));
      ctx.effect(() => {
        void store.open(face);
        return () => { void store.close(); };
      }, 'dsh-invest: storage');
    });
    if (fiber !== undefined && typeof fiber.dispose === 'function') {
      disposers.push(() => fiber.dispose?.());
    }
  } catch (error) {
    log.warn(`存储接线失败(界面不受影响,数据只存在内存里):${String(error)}`);
  }
  /*
   * 工具:与路由、存储第三条独立的可选注入。
   *
   * `tools` 不是每个部署都有的服务,所以用动态 inject:缺席只少一个 agent 入口,
   * 绝不能让插件 pending。broker 的客户端面就是上面那个 channel:动作清单来自活动
   * 页面 ready 时 self-report 的 actions,没有页面时客户端动作回 `client-unavailable`,
   * 而发现调用(`list_actions`)没有页面也照常工作。
   */
  try {
    const fiber = ctx.inject(['tools'], (injected) => {
      /*
       * 读 tools 时**优先走本插件自己的 ctx**,而不是注入回调的 `injected`。
       *
       * 宿主给每个工具标「注册插件」时,只能看见自己加载之后发生的
       * `tools.register`;更早注册的工具会落进
       * boot 快照,显示 `<unknown-plugin>`(界面译作「未知插件」)。而它认人不靠
       * 工具名,靠注册时拿到的 reader / 调用点:注入回调的 child fiber 由
       * `callback.name` 命名,匿名箭头在这里是空名字,归因只能退回调用栈,
       * 中间的 cordis 代理帧会抢在实际的包名之前。本插件 ctx 的名字是
       * `dsh-invest`,从它读一次就能把 reader 名钉对。
       */
      const readTools = (): ToolsLike | undefined => {
        let own: unknown;
        try {
          own = typeof ctx.get === 'function' ? ctx.get('tools', false) : undefined;
        } catch {
          own = undefined;
        }
        const candidate = own ?? injected.get('tools');
        if (candidate === undefined || candidate === null) return undefined;
        return typeof (candidate as ToolsLike).register === 'function'
          ? candidate as ToolsLike
          : undefined;
      };
      if (readTools() === undefined) {
        log.info('tools 服务不可用,invest_action 工具未注册(其余功能不受影响)。');
        return;
      }
      const broker = createBroker({
        warn: (message) => { log.warn(message); },
        hostActions,
        client: channel,
        clientActions: (sessionId) => channel.actions(sessionId),
        // 宿主指标引擎来自本插件提供的 `investIndicatorEngines` 注册表;客户端上报的在 broker 里
        // 追加在右侧,同一语言两边都有时两条都在(由调用方按 side 选)。
        indicatorEngines: () => hostIndicatorEngines.list(),
      });
      /*
       * 截图目录不再在 apply 时定死:它跟着**每次工具调用**的会话 cwd 走
       * (`<cwd>/.dsh/invest/screenshots`),否则所有会话的截图会落进同一个目录。
       */
      actionSource.bindClientManifest((sessionId) => broker.manifest({ sessionId }));
      let disposeTool: (() => void) | undefined;
      let lastDescription = '';
      let announced = false;
      /**
       * 注册(或重注册)工具。
       * @returns 这次真的注册成功时 true。
       */
      const registerTool = (): boolean => {
        const tools = readTools();
        if (tools === undefined) return false;
        const description = toolDescriptionWithHints(hostActions.descriptions());
        // 同名工具不能并存:旧的那份必须在新的注册前让位。中间没有 await,
        // 所以调用方看不到「工具消失」的窗口。
        const previous = disposeTool;
        disposeTool = undefined;
        if (previous !== undefined) previous();
        const registerOnce = () => registerInvestActionTool(
          withActionTrace(tools, (entry) => actionSource.trace(entry)),
          broker,
          {
            description,
            log,
            telemetry: (name, fields) => { observability.event(name, fields); },
          },
        );
        let dispose: (() => void) | undefined;
        try {
          dispose = registerOnce();
        } catch (error) {
          /*
           * 旧注册已经让位。再试一次,免得一次瞬时冲突(或别的包装层正在换手)
           * 让工具从此消失;真的修不好就把错误交回调用方,由它决定记哪句话。
           */
          try {
            dispose = registerOnce();
          } catch {
            throw error;
          }
        }
        if (typeof dispose === 'function') disposeTool = dispose;
        lastDescription = description;
        if (!announced) {
          announced = true;
          log.info('已注册 invest_action 工具(动作从 list_actions 发现)');
        }
        return true;
      };
      /** 撤掉当前注册;没有注册时是 no-op。 */
      const unregisterTool = (): void => {
        const previous = disposeTool;
        disposeTool = undefined;
        if (previous !== undefined) previous();
      };
      /** 让「注册了没有」追上插件详情页里的开关。 */
      const applyEnabled = (): void => {
        if (!resolveInjectInvestAction(config)) {
          unregisterTool();
          return;
        }
        if (disposeTool === undefined) registerTool();
      };
      applyEnabled();
      /*
       * 动作注册表里的分组说明变化时重注册工具:工具描述在注册时固化,
       * 宿主的 tools 服务没有原地改描述的接口。注册发生在插件装载期,
       * 通常不在一次工具调用中间;重注册失败就等下一次变更或 agent 创建。
       */
      let offDescriptions: (() => void) | void = undefined;
      try {
        offDescriptions = hostActions.subscribe(() => {
          if (disposeTool === undefined) return;
          const next = toolDescriptionWithHints(hostActions.descriptions());
          if (next === lastDescription) return;
          try {
            registerTool();
          } catch (error) {
            log.warn(`invest_action 描述更新失败(保留旧工具):${String(error)}`);
          }
        });
      } catch (error) {
        log.warn(`invest_action 描述监听失败(本次运行仍用启动时的描述):${String(error)}`);
      }
      /*
       * 本插件可能比宿主的工具归因钩子先加载(profile 的 bundle 顺序由安装顺序
       * 决定,不是我们能控制的)。上面的启动注册那时钩子还没到位,于是会被
       * 标成「未知插件」。第一个 agent 创建时启动早已结束、钩子必定在位:
       * 用同名工具重注册一次,给它补一条 live 归因。只在首次尝试成功后才不再
       * 重试;失败不让 agent 创建链断掉。
       */
      let reregistered = false;
      let offAgent: (() => void) | void = undefined;
      try {
        offAgent = ctx.on?.('agent/created', () => {
          if (!resolveInjectInvestAction(config)) {
            unregisterTool();
            return;
          }
          if (reregistered) {
            // 开关可能在两次 agent 创建之间被关掉过;补缺,但不重复重注册。
            applyEnabled();
            return;
          }
          try {
            reregistered = registerTool();
          } catch (error) {
            log.warn(`invest_action 重注册失败(工具暂时缺席,下次 agent 创建会重试):${String(error)}`);
          }
        });
      } catch (error) {
        log.warn(`invest_action 归因重注册监听失败(工具仍可用):${String(error)}`);
      }
      /*
       * 插件详情页的开关是 volatile 的:改它不会重挂 entry,所以这里监听
       * loader 的提交事件,按新值补注册/撤注册。事件不带具体字段时也重读一次 ——
       * 读一个布尔比维护一份「字段名 → 动作」映射便宜,也不会在改名时漏掉。
       */
      let offVolatile: (() => void) | void = undefined;
      try {
        offVolatile = ctx.on?.('loader/volatile-update', () => {
          try {
            applyEnabled();
          } catch (error) {
            log.warn(`invest_action 开关切换失败(保持当前注册状态):${String(error)}`);
          }
        });
      } catch (error) {
        log.warn(`invest_action 开关监听失败(本次运行仍按启动值):${String(error)}`);
      }
      disposers.push(() => {
        if (typeof offDescriptions === 'function') offDescriptions();
        if (typeof offAgent === 'function') offAgent();
        if (typeof offVolatile === 'function') offVolatile();
        unregisterTool();
      });
    });
    if (fiber !== undefined && typeof fiber.dispose === 'function') {
      disposers.push(() => fiber.dispose?.());
    }
  } catch (error) {
    log.warn(`invest_action 接线失败(路由与界面不受影响):${String(error)}`);
  }
  // 租约最后释放(清理循环倒序,所以 unshift 让它最后一个跑):先撤路由/工具,
  // 再断开客户端并结算在途请求。
  disposers.unshift(() => channelLease.release());
  // 观测层最后关(清理循环是倒序,unshift 到最前面即最后执行):能记下其它组件的卸载日志。
  disposers.unshift(() => {
    detachObservability();
    void observability.dispose();
  });
  disposers.push(() => {
    // 执行会话的 JSONL 句柄持有 session.lock：插件重挂时旧实例不关，新实例会
    // 看到「session is locked by <本机>:<本进程>」并让 /executor-sessions/:id 回 500。
    // 每条会话的栈自己停表、断订阅、关句柄；一条失败不拖住其余会话。
    for (const stack of executorStacks.values()) {
      try { stack.dispose(); } catch { /* 已释放 */ }
    }
    executorStacks.clear();
    executorApis.clear();
    executorApprovals.clear();
    // 工作区级的 runtimes / 缓存也属于这次 apply:不关库，重挂后旧 sqlite 句柄会一直留着。
    for (const runtime of tradingRuntimes.values()) {
      try { runtime.dispose(); } catch { /* 已释放 */ }
    }
    tradingRuntimes.clear();
    tradingStoresByPath.clear();
    try { barsCache?.close?.(); } catch { /* 已关闭 */ }
    barsCache = undefined;
    exchangeServices.clear();
  });
  ctx.effect(() => () => {
    for (const dispose of disposers.reverse()) {
      try {
        dispose();
      } catch {
        /* 已清理 */
      }
    }
    disposers.length = 0;
  }, 'dsh-invest: routes');
}
