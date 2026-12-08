# 数据链路：从注册到界面

这页回答「我的数据注册之后，经过哪些层、在哪被缓存、谁负责重试、界面从哪个口读到」。
它不教你怎么写切面（那是各分册的事），只画链路与归属 —— 定位「装了没数据」时按这张图
逐段排除。

## 1 · 注册：一次事务，五份投影

`provideVenue(manifest)` 是一次事务：

```
validateManifest(manifest)            形状不对 → 抛，什么都不留
  → snapshotManifest(manifest)        冻结成快照，之后改原对象无效
  → project*()                        投影成五种消费形状
       projectVenue      行情侧：bars / symbols / tickersRead / accepts / capabilities
       projectVenueInfo  界面侧：/sources 的 venue 行（timeframes / maxLimit / caps）
       projectDetail     详情 provider
       projectLake       湖工厂
       projectExecution  执行器 + 交易所适配器
  → 提交进 entries + 宿主真实注册表（湖 / 执行器 / 适配器）
```

失败整条回滚；`handle.replace(m)` 是唯一允许的原子换 caps 的路径，且**不能改 id**。

注册后的读回面：

| 方法 | 读回什么 | 谁用 |
|---|---|---|
| `venues()` | 自己的 venue 投影（**不含** detail-only 源） | 自查 / `/provider-status` |
| `sources()` | `/sources` 的 source 行 | 图表的源选择 |
| `features` | 能力清单（13 项，含 `fetchBytes`） | 能力探测 |
| `/provider-status` | 所有包的 venue / dataset / 配置计数与在用状态 | 插件页、投资设置 |

`InvestSeam` 是**冻结的窄面**：provider 拿不到 `quoteOf` / `streamOf` / `datasetOf` /
`stats` / `dispose`，所以「读别人的数据」不是 provider 的能力。

## 2 · 宿主路由：界面能读到的每一个口

全部挂在**一个**前缀处理器上，本机门在最前。provider 不实现这些路由，只被它们消费：

| 读什么 | 路径 | 走哪一层 |
|---|---|---|
| K 线 | `GET /dsh-invest/router/history`、`/router/query`、`GET /data/:venue/bars` | Router 选源 → shared-feed → 你的 `history.fetch` |
| 目录 | `GET /router/catalog`、`GET /data/:venue/symbols`、`GET /catalog/*` | 你的 `catalog.list`（1h 缓存） |
| 全市场快照 | `GET /data/:venue/tickers`、`GET /router/quote` | 你的 `snapshot`（宿主 60s 缓存） |
| 单只报价投影 | `GET /router/quote?instrument=` | snapshot（只有测试在用） |
| 详情 | `GET /dsh-invest/detail/:venue/:ticker/:section` | DetailService → 你的 `detail` |
| 自选报价 | `GET /dsh-invest/watchlist/quotes?ids=` | QuoteService → quote 切面 / ticker / bars |
| 推送 | `WS /dsh-invest/mux` | 17 个 kind 的闭集，见 `<skill_dir>/references/02-provide-data/detail-quote-stream.md` §5 |
| dataset | `GET /dsh-invest/datasets`、`GET /datasets/:id?params=` | DatasetReader（**诊断口**，界面不读） |
| dataset / scene 推送 | 同一个 mux 的 `dataset` kind | DatasetHub：**先判 scene，再回落 provider** |
| 场景账本 | `GET /dsh-invest/scenes`、`PUT /scenes/:scene/{exclude,pin}` | 场景仲裁器 |
| 归属 | `GET /dsh-invest/provider-status` | venues + datasets + 配置后端 |

`/data/:venue/*` 与 `/router/*` 共用同一个 Router 门面，所以选源、参数校验与错误码只有一份。

## 3 · 缓存、单飞、重试归谁

**都不归你。** provider 的正确姿势是「每次老老实实回答当前这一页」，缓存与并发由宿主兜：

| 层 | 兜什么 |
|---|---|
| shared-feed 内存窗口 | 5s 内同窗口复用；湖热读；live 尾巴 |
| HostFeed LRU | 形成中的 bar 只新鲜 1s；已收盘窗口永不重拉 |
| bars 落盘 | `<workspace>/.dsh/invest/cache/bars.sqlite`；只在 `upstream-error`/`rate-limited` 时回退读并标 `stale` |
| 负缓存 | 失败 5s 内重抛同一错误 |
| symbols 缓存 | 1h 内存 + 落盘副本（24h） |
| ticker 聚合 | 订阅首帧 1.5s 超时后走 bars 兜底 |
| quotes 批量缓存 | `(workspace,venue,market,fields)`，TTL `max(5s, refreshSec)` |
| dataset 读缓存 | 5s 地板、128 条、512 KiB、8s 超时、失败 5s 内不重打 |
| 场景打分 | `reliability × speed × freshness`，熔断与粘滞 |

**例外只有凭据**：token 可以自己缓存，行情别缓存。自己缓存 bar 会丢 `asOf`、`stale`
与 `from/to/limit` 语义，界面就会把旧数据当新数据（`<skill_dir>/references/02-provide-data/bars.md` §9）。

## 4 · 四条主要链路

### 4.1 K 线

```
图表 / 详情页 / 自选兜底
 → Router.history（候选 = accepts 该 ticker 且 caps 覆盖该市场×周期）
 → bars-selection 选源（自动模式按场景账本打分）
 → shared-feed（湖热读 → 内存窗口 → live 尾巴）
 → HostFeed（LRU + 单飞 + 落盘回退）
 → projectVenue 的 venue.bars → 你的 history.fetch(q, port)
 → EgressPort（代理/超时/退避/计量）
```

选源只决定**先问谁**；第二个候选成功会接管并记 `scene.failover`。`declared` 模式下
没有仲裁、没有回退（部署方开关）。细节与分页契约见 `<skill_dir>/references/02-provide-data/bars.md`。

### 4.2 批量报价

```
自选 / 任何 `quotes` 订阅者
 → mux quotes kind 或 GET /watchlist/quotes
 → QuoteService：按 venue+market 分组，整组一次调你的 quote facet
 → 缺的 id 归 TickerAggregator（stream 的 ticker 首帧，1.5s）
 → 再缺就走 bars 兜底（1m 收盘 + 上一交易日日线前收）
 → 全都没有 → quote-failed
```

**facet 抛「暂时性失败」时这组 id 不走 bars 兜底**（那是源坏了，不是没覆盖）。
未覆盖的 id 放 `QuoteBatch.missing`，不要为它抛整批错误。

### 4.3 详情

```
详情页某个 section / mux detail kind / core-owned dataset dsh-invest:detail-*
 → DetailService（选源 + TTL 缓存 + 单飞）
 → 你的 detail facet（accepts → news/announcements/profile）
```

`news` / `announcements` 是**回退链**（首个成功胜出），`profile` 是**合并**
（同 id 先到先得）。没有数据答 `not-covered`，不是错误。只有三个 section，盘口不在这里。

### 4.4 dataset 与 scene

```
你的 DatasetProvider.read(ctx)
 ← DatasetReader（缓存/超时/载荷上限/参数规范化）
 ← DatasetHub.subscribe（5s 地板、64 topic、32 poller、last-good）
 ← mux dataset kind ← ctx.invest.data.subscribe（浏览器，只有推送）
```

scenario 只是**在同一个订阅口上加一层选择**：scene id 与 dataset id 同形，Hub
先按场景解析候选、再由仲裁器选中某个 `source`（必须是已注册的 dataset id），读仍走
DatasetReader。所以：

- 界面侧 `data.subscribe('market:global', …)` 与 `data.subscribe('acme:hot', …)`
  是同一个方法；
- `GET /datasets/:id` **读不到 scene id**（那是诊断口，不是场景入口）；
- scene 不在 `/datasets` 目录里，要发现它只能 `GET /dsh-invest/scenes`。

## 5 · 归属：`plugin` 为什么必须写

`/provider-status` 按三处 `plugin` 字段建表：venue manifest 顶层、`DatasetProvider.plugin`、
`ProviderConfigBackend.plugin`。漏了会被**跳过**，不报错 —— 数据在跑，插件页那一行却显示
「未注册」。

插件页的分类行与行页走核心的**静态目录**，与 `plugin` 是两件事：前者管「分组、chips、
coverage、配置齿轮」，后者管「这一刻注册了什么」。外部包不在静态目录里时没有分组行，
数据照常工作；想有分组行，见 `<skill_dir>/references/03-provide-ui/other-surfaces.md` §5。

## 6 · 链路断点清单

| # | 断在哪 |
|---|---|
| 1 | manifest / dataset 漏 `plugin` → `/provider-status` 跳过 |
| 2 | scene 没有 binding → 没有候选 → 卡片永远空 |
| 3 | binding 的 `sceneVersion` 与声明的 `version` 不等 → 静默退出候选 |
| 4 | 只 binding、没注册对应 dataset → 候选「没有 provider」并记一次失败样本 |
| 5 | 没有 `catalog` → 搜不到，只能手敲 `VENUE:TICKER` |
| 6 | catalog 的 ticker 不被 `symbols.matches` 接受 → 目录里有、点开 `not-covered` |
| 7 | `caps.markets` 不覆盖实际市场 → 请求在到你之前就被拒 |
| 8 | 多市场 symbol 语法重叠且没有 `defaultMarket` → `bad-args` |
| 9 | `quote.caps.batch` 撒谎 → 整组一次传入、整批失败转兜底 |
| 10 | `quote.caps.fields` 少声明 → 字段被丢弃，那一列永远空 |
| 11 | detail 只在标的详情页消费；没有第二次机会 |
| 12 | `provideProviderConfig` 在没装配注册表时抛错，能打断整个 `apply` |
| 13 | 首页卡片声明的 dataset 没注册 → `available:false, reason:'dataset-missing'` |

## 7 · 诊断顺序

```bash
GET /dsh-invest/health           # 装配是否齐：venues / datasets / scenes 计数与三态
GET /dsh-invest/provider-status  # 我的包认领了哪些 venue/dataset，是否在用
GET /dsh-invest/sources          # 界面侧的源与 venue 行（timeframes/caps/plugin）
GET /dsh-invest/scenes           # 场景候选、权重、下一次探测、被排除的 source
GET /dsh-invest/datasets         # 目录（不含 scene）
```

数据没到时，从最后一层往回查：界面订阅 → mux 帧 → `/data` 路由 → 选源日志
（`scene.failover`）→ 你的 facet 日志。日志与遥测的口径见
`<skill_dir>/references/09-triage.md` §0。


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
