# 02 · 提供数据

核心里**没有数据源**。所有行情、榜单、资讯、账户数据都由插件取来，翻译成核心认识的
形状。这一册回答四个问题：**能在哪些环节注册什么数据**、**它最终出现在哪个界面**、
**为什么注册了却不出现**、**怎样才算接通**。

契约总表在 `<skill_dir>/references/00-map.md`；这一册只讲数据面。链路细节（选源、缓存、
路由、mux、归属）在 `<skill_dir>/references/02-provide-data/architecture.md`。

## 1 · 三种注册面，一次选对

| 注册面 | API | 什么时候用 | 分册 |
|---|---|---|---|
| **venue manifest** | `ctx.invest.provideVenue(s)` | 有 symbol 与时间轴：K 线、报价、快照、盘口、详情、湖、执行 | `<skill_dir>/references/02-provide-data/venue-manifest.md` |
| **dataset** | `ctx.invest.provideDataset(s)` | 没有标的轴，命名 + 参数的一次 JSON 读取：榜单、资金流、横截面 | `<skill_dir>/references/02-provide-data/datasets.md` |
| **scene 自荐** | `ctx.invest.provideSceneBinding(b)` | 应用插件已经声明了语义槽位，你要去当它的候选 | `<skill_dir>/references/02-provide-data/scenes.md` |

```mermaid
flowchart LR
  subgraph provider[你的插件 host 半]
    V[venue manifest 切面]
    D[dataset]
    S[scene binding]
    C[providerConfig / credentials]
    A[actions]
  end
  R[(注册表<br/>venues / datasets / scenes)]
  SVC[宿主服务层<br/>选源·缓存·单飞·节流]
  UI[界面消费者]
  AG[agent / CLI]
  V --> R --> SVC --> UI
  D --> R --> SVC --> UI
  S --> R --> SVC --> UI
  A --> AG
  C -.决定能不能取数.-> SVC
```

**一条判据**：有标的轴 → venue；没有轴 → dataset；别人定义的槽位 → scene binding。
一个包可以三种都注册（东财就是 venue + dataset + 首页卡片），但每一项仍各走各的表。

## 2 · 注入环节 → 数据 → 界面落点

「注册了什么」和「用户在哪看见」不是一一对应的。这张表是唯一的总账：

| 注入环节 | 注册 | 数据形状 | 界面出现位置 |
|---|---|---|---|
| catalog | `facets.catalog` | `SymbolRow[]` | 图表标的选择器、详情页搜索、自选添加候选 |
| history | `facets.history` | `Bar[]`（`eventTime` 毫秒） | 图表 K 线与向左回溯、详情页 K 线、自选报价的 bars 兜底 |
| snapshot | `facets.snapshot` | `SnapshotTicker[]` | 自选「添加标的」的候选列表（`GET /data/:venue/tickers`） |
| quote | `facets.quote` | `QuoteBatch` | 自选表的现价列，以及任何订阅 `ctx.invest.quotes` 的界面（mux `quotes`、`GET /watchlist/quotes`） |
| detail | `facets.detail` | `NewsFeed` / `ProfileDocument` | 标的详情页的资讯 / 公告 / 简况三个 tab |
| stream | `facets.stream` | 8 个公开通道 + 4 个私有通道 | 图表实时 K 线、详情页盘口 tab、账户余额/委托/持仓/成交 |
| lake | `facets.lake` | 回填驱动 | 没有独立界面：图表的回溯分页与盘后补数靠它 |
| execution | `facets.execution` | `TradingExecutor` + `adapter` | 交易面板、执行会话 |
| dataset | `provideDataset` | 任意可序列化 JSON | 首页发现页卡片 / 热榜卡片、插件自己的 tab、agent 的诊断读 |
| scene | `provideSceneBinding` | 应用声明的载荷（被 `validate` 判） | **行情页**的固定卡片（`market:*`）；首页卡片不走 scene |
| providerConfig | `provideProviderConfig` | 字段声明 + `read`/`write` | 投资设置 → 数据源；插件页对应行 |
| credentials | `credentialStore` / `credentials` | 密钥引用 → 值 | 不出现，但决定上面每一行能不能取到数 |
| actions | `investActions` | `InvestAction` | 不出现：agent / CLI 的 `invest_action` |

两个容易混的相邻面：

- **首页卡片 = dataset + 首页卡片注册表**。`ctx.investHomeCards.register({ id, dataset })`
  声明元数据，浏览器半按同一个 id 注册组件；它**没有** scene 字段。
- **行情页卡片 = scene**。应用声明槽位（`market:global` 等），provider 用
  `provideSceneBinding` 自荐；界面按 scene id 订阅 `ctx.invest.data`。行情页**没有**
  给插件的卡片注册面（见 `<skill_dir>/references/03-provide-ui/README.md` §3）。

## 3 · 注册了，界面却不出现

按出现频率排序，每一条都能在链路里定位（细节见 `<skill_dir>/references/02-provide-data/architecture.md` §6）：

| 症状 | 原因 | 怎么办 |
|---|---|---|
| 插件页说「未注册」，数据却在跑 | manifest / dataset 漏了 `plugin` 归属 | 填包名（`/provider-status` 按它建表） |
| 首页卡片位置永远「待安装数据源」 | 只注册了 dataset，没有 `investHomeCards.register` + 客户端组件（两半缺一） | 见 `<skill_dir>/references/03-provide-ui/home.md` §3 |
| 行情页卡片不出现 | 没有 scene binding，或 `sceneVersion` 与声明的 `version` 不等 | `<skill_dir>/references/02-provide-data/scenes.md` |
| 图表搜不到标的 | 没有 `catalog`，且 ticker 靠手敲 | 加 catalog，或把 `symbols.matches` 写准 |
| 目录里有、点开 `not-covered` | catalog 给出的 ticker 不被 `symbols.matches` 接受 | 两处使用同一套 ticker 规则 |
| 请求在到达 facet 之前就被拒 | `caps.markets` / `caps.timeframes` 不覆盖请求 | caps 是**声明**，不是愿望 |
| 自选列永远空 | `quote.caps.fields` 没声明那个字段，核心会丢弃未声明的字段 | 字段表写全 |
| 一批标的整批失败 | `quote.caps.batch` 小于实际传入的 id 数（核心不按它分片） | batch 写上游真实上限 |
| 详情页少了你的资讯 | 你在**别人的 venue** 上供数，但 `accepts` 的 venue 名单过期（例如腾讯已拆成 `tencent.sh`） | 按目标源的实际 venue id 认领 |

## 4 · 验收：数据到得了界面

```bash
# 1) 一致性套件先过（不用接宿主）
pnpm exec vitest run tests/conformance.spec.ts
```

接进真实宿主后，按「数据面 → 观察点」检查：

| 面 | 观察点 | 通过判据 |
|---|---|---|
| venue 注册 | `GET /dsh-invest/sources`、`/provider-status` | 有你的 source 行/venue 行，`plugin` 是你 |
| history | 真实页面左拖 | `bars.length > 1`，第二页时间严格更早 |
| catalog | 图表搜索 | 输入真实代码能命中，点中能画 |
| quote | 自选表 | `quotes` 行里有价，缺覆盖的标的是空而不是整批错误 |
| snapshot | 自选添加候选 | 候选列表非空且代码能选中 |
| detail | 详情页 tab | 三个 section 各自的空态/有数据态都能出现 |
| stream | 盘口/实时 K 线 | 至少两帧，`spec.key` 正确 |
| dataset | 首页卡片 | 卡片有数据、有 `asOf`，断开时标旧而不是清空 |
| scene | 行情页卡片 | `GET /dsh-invest/scenes` 里你的 dataset 是候选，卡片有数 |

**只断言 200 不算验收**：`1 根 K 线`、`空盘口`、`自选一行价格都没有` 都会返回 200。
真实页面的验收写法见 `<skill_dir>/references/08-testing.md` §4。

## 5 · 分册

| 你想做 | 读 |
|---|---|
| 先看数据从注册到界面经过谁、缓存在哪、谁负责重试 | `<skill_dir>/references/02-provide-data/architecture.md` |
| 写一份 manifest：字段、8 个切面、caps、校验 | `<skill_dir>/references/02-provide-data/venue-manifest.md` |
| K 线：分页、时间戳、空页、catalog、lake | `<skill_dir>/references/02-provide-data/bars.md` |
| 详情（资讯/公告/简况）、批量报价、快照、推送（含盘口与私有流） | `<skill_dir>/references/02-provide-data/detail-quote-stream.md` |
| 榜单 / 资金流 / 任意 JSON；给首页卡片供数 | `<skill_dir>/references/02-provide-data/datasets.md` |
| 应用声明的语义槽位（行情页卡片） | `<skill_dir>/references/02-provide-data/scenes.md` |
| 账户、下单、持仓、模拟盘 | `<skill_dir>/references/02-provide-data/execution.md` |
| 让用户填 Key、自己读写凭据 | `<skill_dir>/references/05-config-credentials.md` |
| 给 agent / CLI 一个动作 | `<skill_dir>/references/06-actions.md` |
