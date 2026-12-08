# 00 · 契约地图

这页只回答一个问题：**dsh-invest 开放给 provider 的面有哪些、每个面的公开契约在哪个入口。**
路线图在 `<skill_dir>/references/01-decide.md`，manifest 怎么写在
`<skill_dir>/references/02-provide-data/venue-manifest.md`。

> 本技能只引用两类东西：**自带的 `<skill_dir>/templates/provider`** 与
> **公开文档站 <https://docs.dsh-invest.com/>**。不引用核心源码路径或行号：版本升级后
> 它们会漂移，而第三方作者手上也没有那份 checkout。
>
> 契约的最终判据是**已安装的 `dsh-invest` 包**：`exports` 子路径与 `lib/*.d.ts` 的
> 命名导出。下文说「没有公开导出」时，只能结构重述，不要 value-import 内部符号。

## 0 · 什么叫公开契约

**公开契约 = `dsh-invest` 包的 `exports` 子路径 + 这些入口的类型声明。** 不在那里的
符号（`projectVenue`、`sourceInfoOf`、`venueInfoOf`、内部投影类型、mux wire…）一律视为
核心内部实现：不写进这个技能，插件里也别用。

这条判据能挡住「文档里写了一个不存在的 API」这类事故：**没导出的符号，写进文档就是错的**。

## 1 · 包的五个代码入口

| 入口 | 解析到 | 谁能 value-import | 给什么 |
|---|---|---|---|
| `dsh-invest` | `lib/index.js` / `lib/index.d.ts` | ❌ 只能 `import type` | host 契约类型（导出清单见 §9） |
| `dsh-invest/client` | `lib/client.js` | ✅ **仅当构建里标 external**：它是运行期外部模块（`PageHeader` 这类组件可值导入）；不打 external 会把核心打两份 | 浏览器半本体（`PageHeader` / `observePanelVisibility` 等） |
| `dsh-invest/client/service` | 类型桶（`export type *`） | ✅ 但只有类型 | 浏览器半契约类型：`InvestWorkbenchServiceLike`、watchlist、`instrument/types`、chart 接缝 |
| `dsh-invest/identity` | `lib/identity.js` | ✅ **值是合法的** | `marketKey` / `marketOfKey` / `parseInstrument` / `venueId` / `MARKET_FAMILIES` |
| `dsh-invest/testing` | `lib/testing.js` | ✅ **值是合法的** | `describeVenue` / `assertVenue` manifest 一致性套件 |

`dsh-invest/locale/*.json` 与 `./package.json` 是数据入口，不是代码。

安装方式就是一个普通依赖：

```json
{ "peerDependencies": { "dsh-invest": "^0.5.0" } }
```

## 2 · host 半：`ctx.invest` 的 16 个成员

`InvestSeam` 是 `InvestRuntime` 的**冻结窄面**，提供出去的不是 runtime 本身。

| 成员 | 你用它做什么 | 要点 |
|---|---|---|
| `provideVenue(m) → VenueHandle` | 注册**一个** venue | 返回可调用的撤销；`.replace(m)` 原子换 caps，不能改 id |
| `provideVenues(ms) → () => void` | 批量注册 | 整批校验/投影/提交，坏一个不留半批 |
| `venues()` | 读回自己的投影 | **detail-only 源不在其中** |
| `features` | 只增不减的能力清单 | `includes()` 探测（**13 项**，见 §5） |
| `credentialStore(opts)` | 造一份**你自己的**凭据存储 | 官方凭据域 + 工作区 `.env` + 启动环境 |
| `provideProviderConfig(backend)` | 注册配置卡片的后端 | 字段声明 + 读写；**没装配注册表时会抛** |
| `providerConfigs()` | 读**所有** provider 的配置后端 | 不是脱敏视图；别读别人的 secret |
| `credentials` | 官方凭据域的接缝 | `resolve` / `describe` / 记录读写 |
| `provideDataset(p)` / `provideDatasets(ps)` | 注册命名、参数化的 JSON 数据面 | 见 `<skill_dir>/references/02-provide-data/datasets.md` |
| `datasets()` | 读回 dataset 目录 | 地板已取过 |
| `provideScene(declaration)` | 声明一个语义槽位（`market:global` 这类） | 通常由应用插件调用 |
| `provideSceneBinding(binding)` | 自荐「我能供这个场景的这一版」 | `source` 必须是已注册 dataset |
| `scenes()` | 读回场景投影 | id / version / title / 候选 |
| `homeDir` | 宿主编译好的 `$DSH_HOME` | **别自己再读环境变量** |
| `fetchBytes(url, init)` | 出站字节面 | provider 动作下载文件用；没有出站面时 reject |

**刻意不在 seam 上**：`sources` / `revision` / `instrumentIdOf`（走 §3 的 `investMarket`）与
`stats` / `dispose` / `venueObjects` / `streamOf` / **`quoteOf`** / `datasetOf` / `sceneRegistry` /
`detailProviders` / `lakeFactories`。厂商插件拿不到「关掉自己」、宿主取数对象，也读不到别人的切面。

## 3 · host 半：其它可消费的 `ctx` 服务

| 服务 | 谁 provide | 给你什么 | 文档 |
|---|---|---|---|
| `investMarket` | 核心 | 只读 `venues()` / `sources()` / `revision()` —— 看**别的**插件注册了什么 | [extend](https://docs.dsh-invest.com/extend) |
| `investActions` | 核心 | 注册 agent/CLI 动作，最终落到唯一工具 `invest_action` | [actions](https://docs.dsh-invest.com/actions) |
| `investWatchlists` | 核心 | 自选文档 CRUD + `getQuotes`（委托给通用报价面） | [watchlist](https://docs.dsh-invest.com/watchlist) |
| `investIndicatorEngines` | 核心（双半都有） | 按语言注册脚本指标引擎，`id === language` | — |
| `investBacktestEngines` | 核心 | 注册回测引擎。⚠️ **引擎类型没有公开导出**，只能结构重述 | — |
| `investRiskRules` | 核心 | 注册下单前的风控规则 | — |
| `investTelemetry` | 核心 | `logger(ns)` / `event()` / `snapshot()` | [config](https://docs.dsh-invest.com/config) |

**报价不是注册面。** 自选的报价走通用报价面：`manifest.facets.quote`（批量）→ 缺的 id
落到 ticker 聚合（stream 首帧）→ 再兜底走 bars。

消费方式统一是动态注入 + 形状再证（静态 `inject` 只有 `['invest']`，见
`<skill_dir>/references/03-provide-ui/README.md` §5）：

```ts
ctx.inject(['investActions'], (injected) => {
  const registry = injected.get('investActions') as { register(a: InvestAction): () => void };
  return ctx.effect(() => registry.register(myAction), 'acme:action');
});
```

## 4 · 浏览器半：`ctx.invest` 的表面

| 成员 | 注册什么 | 文档 |
|---|---|---|
| `registerWindowType` / `registerWidget` / `registerDataView` | 工作台窗口 / 磁贴 / 数据视图 | [page-tabs](https://docs.dsh-invest.com/page-tabs) |
| `openWindow` / `closeWindow` / `focusWindow` / `updateWindow` | 窗口几何与显隐 | 同上 |
| `setActiveInstrument` / `getSnapshot` / `subscribe` | 联动标的面 | 同上 |
| `watchlist` | 列 / 行动作 / 详情页 / 面板视图 / 事件 | [watchlist](https://docs.dsh-invest.com/watchlist) |
| `nav` | 一级页面（`id` 就是路径） | [page-tabs](https://docs.dsh-invest.com/page-tabs) |
| `instrumentDetail` | **标的详情服务面**：全局实例 + 工厂 + `templates` + `slots` 两张注册表 | [页面与 tab](https://docs.dsh-invest.com/page-tabs) |
| `openInstrument(id, template?)` | 打开详情的入口（压页面栈；没有 `pages` 时返回 false，调用方自己回退） | 同上 |
| `quotes?` | 批量报价**订阅**面（自选与任何订阅者） | — |
| `pages?` | 页面栈：注册整页 + 按 kind 压栈/退栈 | [page-tabs](https://docs.dsh-invest.com/page-tabs) |
| `data?` | dataset 的**推送**订阅面（没有 `read`） | — |
| `providerConfigPanels` | 自定义配置面板（优先于通用表单） | [config](https://docs.dsh-invest.com/config) |
| `onboarding` | 请求重开首次引导 | — |
| `update?` | 插件更新检查/安装面 | [publishing](https://docs.dsh-invest.com/publishing) |
| `report(event, fields)` | 浏览器侧行为事件（只收标量） | — |
| `charts` | 图表 provider 发现面 + 周期表 | [chart-provider](https://docs.dsh-invest.com/chart-provider) |
| `chart` | 图表接缝（见 `<skill_dir>/references/03-provide-ui/other-surfaces.md` §3） | [chart-provider](https://docs.dsh-invest.com/chart-provider) |

## 5 · 两张 feature 表（探测用，不比较版本号）

- **host**（13 个）：
  `manifest` `provideVenue` `provideVenues` `catalog` `history` `snapshot` `stream` `detail`
  `lake` `execution` `datasets` `scenes` `fetchBytes`
- **client**（34 个）：
  `windowType` `widget` `dataView` `windowGeometry` `linkInstrument` `scopeGlobal` `update`
  `watchlist` `nav` `instrumentDetail` `instrumentDetailFactory` `instrumentDetailTemplate`
  `instrumentDetailSlots` `instrumentDetailGlobal` `chartProvider` `chartPanel` `chartAction`
  `chartIcon` `symbolRanking` `chartState` `chartType` `nativeIndicator` `rendererLayer`
  `layout` `legendAction` `legendCallout` `defaultEngine` `attachment` `keybinding` `marks`
  `onboarding` `datasets` `pages` `quoteFields`

三条必读：

1. **`features` 混着两种词汇**：切面名（`catalog`…）与方法名（`provideVenue`…）。
2. **host 表里没有 `quote`**，也没有 `provideScene` / `provideSceneBinding`；**client 表里没有
   `quotes`**（有 `quoteFields`），也没有 `providerConfigPanels` / `openInstrument` / `report`。
   这些只能用 `typeof ctx.invest.X === …` 探测。
3. **两半都有一个叫 `datasets` 的字符串，语义不同**：host 是注册表，client 是只推送的订阅面。

## 6 · manifest 怎么变成 wire（别把两行混起来）

`/sources` 返回的是**两种行**：

| 行 | 有这些字段 | 你的 manifest 字段 |
|---|---|---|
| source 行（`PluginSourceInfo`） | `id` `label` `description` `icon` `links` `assetClass` `marketType` `plugin` `order` `dynamicScreen` `defaultInstrument` `aliases` `builtin` `venue`（**单数**，可有可无） | 顶层 |
| venue 行 | `id` `timeframes` `maxLimit` `displayName` `plugin` `markets` `defaultMarket` `requiresApiKey` `clock` `symbolIcon` `capabilities` `caps` | 本 venue |

`icon`/`defaultInstrument`/`dynamicScreen`/`links` 是 **source 级**，不是 venue 级；
`symbolIcon` 在 manifest 顶层，投影到 venue 行（标的图标 URL 模板 `{ticker}` / `{base}`）。
`maxLimit = pageSize ?? 5000`；`timeframes` 是 Vela 拼法（如 `1/5/…/D/W/M`、`10s`）；
`clock` 只在**所有**声明市场时钟逐字一致时才投影到 venue 行，多市场不同时钟走 `clockOf`。
字段全集见 [VenueManifest 字段](https://docs.dsh-invest.com/provider-manifest-fields)。

## 7 · 九处非对称（代码就是这样，没人写下来）

1. **`provideProviderConfig` 会抛**：没装配注册表时抛错，其余 seam 成员是降级告警。
   注册它要 try/catch，否则会打断整个 `apply`。
2. **`providerConfigs()` 返回别人**：拿到的是 `ProviderConfigBackend`（带 `read`/`write`），
   不是脱敏投影 —— 脱敏只发生在 HTTP/动作路径。别去读别人的 secret。
3. **`features` 的 `datasets` 两半语义不同**（§5）。
4. **host `features` 缺 `quote`**：切面存在、能力表没这一项。想「有批量报价才用」就
   `typeof` 探测，或用 `venues()` 里的 caps 判断。
5. **`quoteOf` 不在 provider 面上**：你只注册自己的 `quote` 切面，读别人的报价只能经自选/HTTP。
6. **`ctx.invest.chart` 的运行时比类型多**：`list()` / `subscribe()` 在运行时有，
   类型面里没有。需要时结构重述，并在注释里写明来源。
7. **`chart.icon` 不可点击**：它只把一段 `<svg>` 注册进 Vela 的图标表，靠 `id` 被动作引用。
   要按钮请用 `chart.action`。
8. **页面栈只画在右栏 tab 席位**：`PageSeat` 有 `'tab' | 'main'`，但核心只在 tab 挂
   `PageStackView`。从左栏全局面板压栈 = 压进一个没在渲染的栈（症状：「点了没反应」）。
9. **`DetailTarget` 的字段是 `symbol`，`DetailQuery` 的是 `ticker`**：两个对象长得像，
   写错不报错、只是拿不到参数。

## 8 · 文档与实现不一致时信谁

**信已安装版本的公开类型声明与真实行为。** 文档站与类型注释都可能滞后；本技能描述的是
行为与判断，不提供源码行号。遇到「技能说 A、类型声明说 B」时：

1. 先看 `node_modules/dsh-invest/lib/*.d.ts` 里有没有这个导出；
2. 再看真实请求与界面行为；
3. 把差异记进你自己的包 README，别在技能里补一条「源码第几行」。

## 9 · 契约类型从哪 import

不要背清单：`import type { … } from 'dsh-invest'` 的命名导出就是全部。按组看：

| 组 | 常见类型 |
|---|---|
| manifest / 投影 | `VenueManifest` `Facets` `*Facet` `*Caps` `HistoryQuery` `BarPage` `SymbolRow` `EgressPort` `VenueInfo` `VenueCaps` `CatalogCaps` `StreamCaps` `QuoteCaps` |
| 身份 / 行情 | `Bar` `DataKind` `Timeframe` `Resolution` `MarketCalendar` `VenueClock` `InstrumentRef` `SeriesKey` `MarketKey` |
| 流 | `StreamCaps` `StreamFacet` `StreamChannel` `StreamTicker` `StreamTrade` `StreamOrder` `StreamPosition` `ConnectionDriver` `ConnectionInit` `StreamSpec` `StreamFrame` |
| 批量报价 | `QuoteFacet` `QuoteCaps` `QuoteBatch` `QuoteRow` |
| 详情 | `DetailFacet` `DetailTarget` `DetailResult` `NewsFeed` `ProfileDocument` `DetailLive` `DetailSection`（`DepthSnapshot` 是 `orderbook` 通道的载荷，不在 detail 里） |
| 场景 | `SceneDeclaration` `SceneBinding` `SceneInfo` `SceneReport` `SceneSample` |
| 执行 | `ExecutionFacet` `ExecutionMode` `TradingExecutor` `ExecutorScope` `ExchangeAdapter` `ExchangeCredentialField` |
| dataset | `DatasetProvider` `DatasetReadContext` `DatasetSubscribeContext` `DatasetInfo` `DatasetEvent` |
| 配置 | `ProviderConfigBackend` `ProviderConfigField` `ProviderConfigView` |
| 动作 | `InvestAction` `ActionRunContext` `ActionResult` `InvestActionInfo` |
| 湖 | `BarSource` `BarPage`(湖的分页版) `MarketCalendar` `VenueErrorKind` |

⚠️ 四类**没有**公开导出的东西，需要时只能结构重述或本地转换：

- `VenueDriver` —— `LakeFacet.create` 的返回。模板的 `<skill_dir>/templates/provider/src/shared/manifest.ts` 没演示它；按类型形状本地声明。
- `BacktestEngine` —— 见 `<skill_dir>/references/07-engines.md`。
- `EpochMs` 与它的构造器 `epochMs()` —— 所以 `Bar.eventTime` 在 provider 里只能本地转换：
  `Math.floor(t) as unknown as Bar['eventTime']`（模板的 `barTime()` 就是这么写的）。
- **mux wire** —— 浏览器与宿主之间的订阅协议。provider 不实现传输，连类型都用不上：
  你只写 `StreamFacet` / `QuoteFacet` / `DetailFacet`。


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
