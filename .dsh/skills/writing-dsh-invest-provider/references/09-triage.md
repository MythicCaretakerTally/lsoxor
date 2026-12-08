# 09 · 分诊

先取证据，再猜原因。下面几张表按**症状**组织，每条都指到路由、类型或文档。

## 0 · 先取证据

| 证据 | 怎么拿 | 它能说什么 |
|---|---|---|
| 装上了吗 | `GET /dsh-invest/health` | `invest.venues` / `invest.facets` / `details` / `datasets` / `scenes` / `stream` / `mux` / `router.errors` |
| 归属对吗 | `GET /dsh-invest/provider-status` | 每个包注册了哪些 venue / dataset / 配置；`manifest.plugin` 缺席的 venue **不出现** |
| 源出现在图表里吗 | `GET /dsh-invest/sources` | source 行 + `venue` 行；venue 的 `caps` 能看 history/stream/quote（字段见 `<skill_dir>/references/00-map.md` §6） |
| K 线 / 目录通吗 | `GET /dsh-invest/data/<venue>/symbols`、`/router/history?instrument=VENUE:TICKER&timeframe=1d&limit=100`、`/router/catalog?venue=…` | 目录条数、bars 条数、错误码 |
| 报价 / 详情 / 场景 / 数据面 | `/watchlist/quotes?ids=…`、`/router/quote?instrument=…`、`/detail/<venue>/<ticker>/<section>`、`/scenes`、`/datasets` | 各自读面的形状与失败码 |
| 页面开了几条 socket、什么状态 | `GET /dsh-invest/health` 的 `mux` 段 + WS `/dsh-invest/mux` 的 `status` / `err` 帧 | 一条物理连接、每个订阅的 `live/retrying/down` |
| 出站怎么了 | `GET /dsh-invest/telemetry?limit=200`；`$DSH_HOME/invest/logs/host-<pid>.jsonl` | 请求数、状态码、耗时、被抹掉的秘密 |

浏览器侧的 `warn/error` 落到 `<workspace>/.dsh/invest/client.log`。
路由清单见 <https://docs.dsh-invest.com/http-routes>。

## 1 · 装了没反应

| 症状 | 先查 |
|---|---|
| `/health` 里 `invest.venues` 是 0 | ① `cordis.patch.yml` 的 `id`/`name` 是否等于包名；② `dsh.bundle.patch` 是否指向它；③ `apply` 里是否真的注册了；④ host 半改动后**重启 dsh**（刷新页面不重载 Node 模块） |
| 有 venue，但 `/provider-status` 没有它；插件页那一行是「已关闭」、行页写「未注册」 | `manifest.plugin` 没写 —— 状态投影直接跳过没有归属的 venue；`/health` 仍然算它 |
| `/sources` 有它，图表选择器里没有 | `assetClass` 缺省被当 `crypto`（股票源必须写 `equity`/`etf`…），或 `catalog` 缺失且没有 `dynamicScreen` |
| `provideVenue(s)` 抛了 | 校验错误码会点名字段（`invalid-manifest` / `duplicate-venue` / `capability-conflict` / `unsupported-feature`）；照 `<skill_dir>/references/02-provide-data/venue-manifest.md` §5 对 |
| 注册两次 | 注册没包在 `ctx.effect` 里，或 HMR 后没走 disposer |
| 换 caps 不生效 | manifest 是快照。`provideVenue` 返回的句柄才有 `replace(m)`；`provideVenues` 只返回整批 disposer |
| 详情源明明注册了，详情页没内容 | 这次是 detail-only 源：`/health` 的 `details` 看它在不在、`sections` 是不是空；数据 section 只有三个 |
| 客户端半的东西全不在 | `dsh.client.platform = "web"` 与 `exports["./client"]` 缺一个，浏览器半就不加载 |

## 2 · 图表

| 症状 | 先查 |
|---|---|
| **只有一根 K 线** | `<skill_dir>/references/02-provide-data/bars.md` §4：上市前/空窗口返回 `[]` 被当成 502 抛了。第二查 §3：是否只返回了窗口头部。探针：`/router/history?instrument=VENUE:TICKER&timeframe=1d&limit=100` 的 `data.bars` 必须 > 1 |
| **往左拖没历史 / 只有一页** | `<skill_dir>/references/02-provide-data/bars.md` §3 第 4 条：没取尾。判据：`limit=100` 的响应里第一根的时间应**严格变小**下一页 |
| **日期差一天** | `<skill_dir>/references/02-provide-data/bars.md` §5：日线用了市场本地零点（必须是 `00:00 UTC`） |
| **OHLC/成交量全错** | `<skill_dir>/references/02-provide-data/bars.md` §5 末与 `<skill_dir>/references/10-checklists/01-data-source.md` §3：列序、单位、缺失补 0 |
| 最后一根冻住 | 没有 `stream` 时图表轮询 `limit: 2`；你只返回了已收盘 bar（`<skill_dir>/references/02-provide-data/bars.md` §8） |
| 图能画但一换周期就空 | `history.caps.timeframes` 声明了但没实现；或该周期没有 Vela 映射 |
| 开市/休市状态不对 | `clock`（时区、sessions、holidays）；`clock.extended` 只有真有盘前后才声明 |

## 3 · 搜索 / 目录

| 症状 | 先查 |
|---|---|
| 搜不到标的 | `catalog` 没注册（`/data/<venue>/symbols` 404）；或目录只拉了一页（要翻完）；`names: true` 没开导致只有代码 |
| `/data/<venue>/symbols` 200 但空 | 上游目录空/被地区拦；或 `symbols.matches` 把可搜写法排除了（它必须是纯函数） |
| 目录有但点了画不出 | 目录里的 `ticker` 与 `accepts`／向上游请求的写法不一致（路由只 `trim()`，不 uppercase） |
| 选择器里同一 ticker 多行 | 多个源共用同一批代码（东财/上交所/深交所的 ETF）；在验收里明确「多个源都能供这只标的」 |
| `enumerate` 是 false | 没有 `catalog.list`；`/data/:venue/symbols` 会回 `not-covered` |
| 图标不显示 | `icon` 是 **source 级**的插件图标（manifest 顶层），不是标的图标；标的图标字段是 `symbolIcon`（manifest 顶层，投影到 venue 行）。模板写法是 `{ticker}` / `{base}` |

## 4 · 详情 / 报价 / 快照 / 推送

| 症状 | 先查 |
|---|---|
| 详情面板说「没有数据」 | `accepts` 返回 false（入参字段是 **`symbol`** 不是 `ticker`：`DetailTarget` 是 `symbol`，`DetailQuery` 是 `ticker`）；或 section 没声明 |
| 声明了 section 但注册被拒 | 声明与实现**双向**一一对应（`<skill_dir>/references/02-provide-data/detail-quote-stream.md` §1） |
| 两个源抢同一个 section | `priority` 升序，小的先；**只有 `profile` 合并**，其余首个成功胜出 |
| **详情页没有 tab**（插件贡献的） | 贡献 id 必须 `<plugin>:<local>`、`templates` 要含解析到的模板、`requires` 要在核心 features 里。内置模板 6 个：`stock` / `etf` / `index` / `crypto-spot` / `crypto-perp` / `default`；`dock` 是 variant，不是模板 |
| 连核心 tab 都没有 | 客户端半没加载（见 §1 最后一行）；核心 tab 是 `core:depth`（盘口）/ `core:news` / `core:announcements` / `core:profile` |
| **盘口空** | 盘口不在 detail 里：它是 market 的 `orderbook` 通道。查：`stream.caps.channels` 是否含 `orderbook`、`caps.markets`/`channelMarkets` 是否覆盖该市场；`connect` 是否推带 `key` 的帧 |
| **自选没有价格** | 先打 `/watchlist/quotes?ids=venue:T1,venue:T2`：503 = 这个部署没接报价服务，502 `quote-failed` = 报价源与 bars 兜底都没给。再看 `/sources` 的 venue `caps.quote`（`/health.invest.facets` **没有** quote 计数）。`quote` 未覆盖的 id 必须放 `missing`（不是抛整批）；`caps.batch` 只被注册期校验，核心**不按它分片** |
| 自选 24h 涨跌不对 | 自选价走 quote facet → ticker 流 → bars，**不读 snapshot**；`ticker.changePct` 是百分数。bars 兜底没有 `pct`，只能反推昨收 |
| 24h 快照（`/data/:venue/tickers`）空 | `snapshot` facet 没声明，或 `caps.markets` 不含该市场 |
| **推送不来** | `connKey` 空/抛（注册期就失败）；`connect` 没返回驱动；帧没带 `spec.key`；provider 自己推了 `status: retrying` |
| **推送一直 retrying** | `/health.stream.retrying` 与 mux 的 `status` 帧（`state: 'retrying'`）。回去看 provider 的 `ready` 是否 resolve、`frames` 是否抛/提前结束 |
| 断线后不重连 | 重连是 Hub 的事，你只负责一帧进一帧出；检查 `close()` 之后是否还在回调、`frames` 是否结束 |

## 5 · 执行

| 症状 | 先查 |
|---|---|
| 注册被拒：缺 adapter | `adapter` 必填，唯一豁免是投影出的执行器全是 paper；见 `<skill_dir>/references/02-provide-data/execution.md` §2 |
| 注册被拒：market 多但没 perMarket | 市场 > 1 必须 `perMarket: true` + `createIn` |
| 注册被拒：executor 不在闭集 | 投影出的每个执行器都要出现在 `adapter.executorIds` |
| 账户页看不到连接入口 | adapter 的 `probe`/`cards` 没给出账户卡，或 `credentials` 面缺失 |
| 下单成功但界面没有 | `place` 的返回值形状；`RestingOrder` 表示「已受理未成交」（`<skill_dir>/references/02-provide-data/execution.md` §4） |
| 改了代理不生效 | 你把 `scope.egress()` 的结果存下来了 —— 它是函数，每次请求都要重新取 |

## 6 · dataset / 场景 / 配置 / 凭据

| 症状 | 先查 |
|---|---|
| 榜单卡片不刷新 | `/health.datasets`（注册了几个、hub 挂着几个 topic）；`minIntervalMs` 被地板抬到 5000 |
| `provideDataset` 抛 | id 形状（`<plugin>:<local>`）；同 id 已注册 |
| 页面拿不到数据但 HTTP 能读 | 页面只走 `data.subscribe`（WS），不读 HTTP；看 `features.includes('datasets')` |
| **场景卡片不出现** | `GET /scenes`：场景不在 = 应用插件没装/没声明；候选为空 = `SceneBinding.sceneVersion` 与声明版本不等或没自荐；`reason: unconfigured` = `available()` 返回 false。被 exclude/pin 过会用 `PUT /scenes/:scene/{exclude,pin}` 写进工作区 |
| 配置卡片不出来 | `provideProviderConfig` 在没注册表的宿主上**抛错**，要 try/catch；`dsh.bundle.patch` 没装好 |
| 填了 Key 但请求还是 401 | 三层来源与 `workspaceRoot`（`<skill_dir>/references/05-config-credentials.md` §3.2）；`q.credentials` 默认装配不填，别再依赖它 |
| 保存后值没了 | secret 字段在写空字符串时是「保留原值」，清空要用 `remove` |

## 7 · 客户端半 / 插件页

| 症状 | 先查 |
|---|---|
| 整个 Web UI 起不来 | 静态 `inject` 里加了 `slots` 以外的服务 → 启动链被挡住 |
| 面板/列画了两遍 | 缺 `entrySeated` 去重（`<skill_dir>/references/03-provide-ui/README.md` §5） |
| HMR 后报「已经注册过了」 | 注册没包在 `ctx.effect` 里 |
| 换标的后面板不更新 | 用了 `registerWidget` 但没读 `props.activeInstrumentId`；或该用 `registerDataView` |
| 窗口最小化还在打请求 | `props.visible === false` 时没停轮询 |
| 图表图标点了没反应 | `chart.icon` 不可点击，要用 `chart.action` |
| **按钮点了没反应**（页面栈） | `pages.open(kind)` 对未注册的 kind **抛错**；而且整页只在**右栏 tab 席位**渲染。从左栏全局面板压栈 = 压进一个没在渲染的栈 |
| **首页 tab 不出现** | 席位是 `dsh-invest-home.tabs`，且必须 `slots.inject` 后再 `register`；`component` 缺了会被静默丢弃；同 id 被更低 priority 的条目遮住（`<skill_dir>/references/03-provide-ui/home.md` §7） |
| **首页卡片一直「待安装数据源」** | 卡片是两半：host `investHomeCards.register` + client `dsh-invest-home.cards`（同 id）。缺一半就是占位或「组件未加载」；`dataset` 没注册是 `dataset-missing`（`<skill_dir>/references/03-provide-ui/home.md` §3） |
| **插件页没有分组行** | 插件页的源分组行由核心的**静态目录**维护：包没登记就**没有行**，这是外部包的常态，不是安装失败；数据照常工作。数据面归属看 `/provider-status`（`manifest.plugin`）。想有分组行与配置齿轮，向上游提交一次目录登记 |

## 8 · 引擎

| 症状 | 先查 |
|---|---|
| 指标选择器里没有它 | `language` 重复（后注册的抛）；client 半没注册（图表只看 client 表） |
| 图上与回测里数值不同 | 两个引擎都实现了同一语言 —— 一种语言只该有一个执行体 |
| 回测选不到引擎 | `info.sources` 没覆盖你要的那组数据源（`find(sources)` 要求**全覆盖**） |

## 9 · 一条经验

**空数组有两种含义**：代码不存在，或代码存在但这段区间没有交易日。把后者当错误，
会毁掉回溯分页（2026-11-14 腾讯 688836 日线只剩 1 根的真实事故）。只有能**可靠**区分时
才报错（404、元数据空、返回体缺字段）；否则空页就是空页。

同一原则在报价与盘口上换个形状：**「没有数据」和「不支持」要分开说**。`orderbook` 没档、
`quote` 没这只标的，都该是 `not-covered` / `missing`，不是 `upstream-error` ——
前者让界面回退，后者让界面一直重试。


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
