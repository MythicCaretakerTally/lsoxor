# dsh-invest

**简体中文** | [English](./README.en.md)

[![CI](https://github.com/LinXueyuanStdio/dsh-invest/actions/workflows/ci.yml/badge.svg)](https://github.com/LinXueyuanStdio/dsh-invest/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/dsh-invest?label=npm&color=4d6bfe)](https://www.npmjs.com/package/dsh-invest)
[![License: MIT](https://img.shields.io/badge/license-MIT-4d6bfe.svg)](./LICENSE)

> DSH 插件：面向**投资全生命周期**的右侧栏工作台。
> **当前是 0.8.1** —— 核心只认识契约与空表：行情、图表、自选、标的详情、交易与
> 回测都通过子插件/provider 接入；0.8 新增 `quote.read`、`catalog.*` 动作与指标库，
> 自选 AI 列、消息中心与场景化选源在 0.7 落地。

[DSH（DeepSeek Harness）](https://github.com/deepseek-ai/deepseek-harness) 的双半插件：
node 半在 host 进程注册 `dsh-invest/*` 路由（loopback，读写都有），浏览器半在官方右侧栏注册一个 `invest` tab。

## 这是什么

一笔投资从线索到交易要走完三个阶段。本插件把这三个阶段做成右侧栏里的一页：

| # | 阶段 | 要回答的问题 | 产出物 |
|---|---|---|---|
| 1 | 发现 `discover` | 哪些标的值得进入观察范围？ | 观察池、线索来源、初筛规则 |
| 2 | 研究 `research` | 它的生意是什么，值多少钱？ | 基本面笔记、行业对比、估值区间 |
| 3 | 交易 `trade` | 买不买、买多少、什么价格买，买入之后什么时候认错？ | 买入理由与失效条件、目标仓位、分批计划、成交记录与持仓成本、跟踪清单、再平衡记录 |

**没有「复盘」这一段，是刻意的**（[11 §1](https://github.com/LinXueyuanStdio/dsh-invest/blob/main/docs/architecture/11-layering.md)、[D-14](https://github.com/LinXueyuanStdio/dsh-invest/blob/main/docs/architecture/11-layering.md#d-14)）：
复盘是用户自己的一类任务，不需要「进入」一个阶段 —— 要复盘时用的仍是这三段的
动作与产出物。回测 / 模拟盘 / 实盘也都只是**交易环节的执行方式**，不是并列的阶段。
（0.1.0 预览版曾把 `review` 作为第四段发出去，现已收回。）

每个阶段同时列出**产出物**与**常见错误**：缺了产出，流程会退化成仪式；忘了错误，
同类亏损会重复发生。阶段模型的单一真源是 [`src/shared/stages.ts`](https://github.com/LinXueyuanStdio/dsh-invest/blob/main/packages/dsh-invest/src/shared/stages.ts)，
host 半与浏览器半 import 同一份，所以两侧不可能漂移。

「交易」一段刻意比其余三段厚：**决策、建仓、持有是同一个动作的三个时点**——
下判断、把判断变成仓位、看着仓位走。拆成三段会让人以为换了一个阶段就可以重新决定一次，
而「计划外的追高」正是从这种错觉里来的。合并后的 `trade` 必须在一段之内同时交代
买入理由、失效条件与跟踪清单，被合并两段的内容一条都没丢。

## 状态（0.8.1）

| 能力 | 状态 |
|---|---|
| 右侧栏 tab + 工作台界面 | ✅ |
| 阶段模型（host 路由 + 界面共享） | ✅ |
| 中文 / 英文界面（跟随 DSH 语言设置） | ✅ |
| Plugins 页里的偏好设置（后台会话要面板时怎么处理、是否固定到左侧栏） | ✅ |
| 行情 / 图表 / 自选 / 标的详情 | ✅ 由数据源与视图子插件接入；核心只有契约与空表 |
| 回测 / 模拟盘 / 交易执行 | ✅ 由引擎与执行器插件接入 |
| dataset 数据面（注册 / WS 推送 / 控制面 / 诊断） | ✅ |
| 场景化选源（声明、绑定、打分、回退、诊断） | ✅ |
| 自选 AI 列 / 动态分组 | ✅ 0.7 起 |
| 消息中心 / 价格预警 / 事件提醒 | ✅ 0.7 起 |
| 动作面 `quote.read` / `catalog.*` | ✅ 0.8 起 |
| 持仓 / 交易记录 | 由 provider 落文件；核心不持有用户数据 |
| 凭据 | 写入全局凭据域；读取顺序为工作区 `.env` > 环境变量 > 全局凭据 |

核心是**微内核**：它定义契约、装载插件、合并 WS 与路由，不认识任何交易所的协议
知识。所以「界面上有什么」取决于装了什么子插件与数据源；没装时每一处都有可断言的
空态/失败文案，而不是白屏或永恒的转圈（见 AGENTS.md 的「数据态约定」）。

**0.8.x 的公开面变化**：`ctx.invest` 新增 `provideScene` / `provideSceneBinding` /
`scenes`、`datasets` / `homeDir`；浏览器半新增 `ctx.invest.data`（`subscribe /
refresh / peek / status`，**没有 `read`**）；动作面新增 `quote.read` 与 7 个
`catalog.*` 动作。旧的 provider 与子插件不受影响 —— 新面全部是增量的。

## 安装

```bash
# 从 npm 安装（npm 包名就是无 scope 的 dsh-invest）
dsh plugin --profile <profile> add dsh-invest

# 从本地目录安装（开发态；desktop profile 请用应用内的插件管理器，见下）
# 注意是**包目录**，不是仓库根：
dsh plugin --profile <profile> add /path/to/dsh-invest/packages/dsh-invest
```

安装后重启 DSH 并硬刷新页面（host 半是 Node 模块，不随页面刷新重新加载）。
右侧栏会出现名为 `invest` 的 tab；未自动打开时从右侧栏的 tab 胶囊里选它。

> **DSH Desktop 用户注意**：`desktop` profile 由 Electron 应用独占管理，
> `dsh plugin --profile desktop …` 会被拒绝（`profile "desktop" is managed
> exclusively by the Electron application`）。请改用应用内的 **插件** 页：
> **添加插件** → 填包名 `dsh-invest` 或本**包目录**的绝对路径 →
> **安装** → **立即启用**。

> **本地安装不要填仓库根。** 本仓库是 pnpm workspace，可发布的包在
> `packages/dsh-invest`；仓库根只有一份 private 的聚合清单，**没有 `dsh` 元数据**。
> 宿主按依赖名读到的若是仓库根，会报
> `profile bundle "dsh-invest" declares no dsh.bundle in its package.json` 并
> **跳过整个 bundle**：路由不注册、右侧栏不出现，看起来就像「装了但没生效」。
> 已经装错的，把 profile 的依赖改指 `packages/dsh-invest` 后重启（或在应用内移除后
> 用上面的包目录重装）。

## 宿主版本要求

**本插件要求 DSH ≥ 0.2.2-rc.1**（宿主 UI peer 的范围下界）。

**更低版本的宿主上本插件会静默不加载**：本插件以 bundle 形式发布，peer 不满足时宿主
把它整个跳过（`skippedBundles`）—— patch 层永不加载，本插件的代码一次都不运行，
界面上也不会出现任何提示。这是**宿主 bundle 路径的行为，不是本插件能补救的降级**。
两个范围都写成**无上界的 `>=`**（不是 `^`）：caret 会被下一个 minor 挡住，表现为
宿主升一版插件就静默消失。理由、证据与残余风险见
[COMPATIBILITY.md](https://github.com/LinXueyuanStdio/dsh-invest/blob/main/COMPATIBILITY.md)。

## 语言与设置

**界面语言跟随 DSH 的语言设置**（`设置 → 通用 → 语言`），中英双语随包发布，
不需要额外安装任何东西。切换语言后面板立即重渲染，不用刷新页面。

**偏好**在 `设置 → 插件 → dsh-invest` 那张卡片里：

| 偏好 | 作用 |
|---|---|
| 后台会话要打开面板时 | `直接切`（窗口会自己切到请求方会话）或 `先问我`（停下等批准） |
| 固定到左侧栏 | 默认开：左侧栏常驻「投资」入口，点开在中列整页打开工作台（DSH 原生 `sidebar.panellist` + `main` 席位）。右侧栏的投资 tab 不受影响 |

这些偏好是**宿主持久化**的（不是本插件的私库存），所以在哪个浏览器打开都一样；
只读连接（远程浏览器等）上控件会禁用并给出说明，而不是让你点了没反应。

**降级行为**：没有装语言插件时界面走英文；没有设置面板时用默认偏好。
两者都不会让 tab 消失。

## HTTP 接缝（可选能力）

host 半在共享 webServer 上注册 `dsh-invest/*` 路由（读与写都有），**只允许 loopback**（非本机一律 403）：

```bash
curl http://127.0.0.1:<port>/dsh-invest/health   # 存活 + 构建时间戳 + 阶段数
curl http://127.0.0.1:<port>/dsh-invest/stages   # 完整阶段模型 JSON
curl http://127.0.0.1:<port>/dsh-invest/chart    # 图表文档（GET 读 / POST 提交）
curl 'http://127.0.0.1:<port>/dsh-invest/data/binance/bars?ticker=BTCUSDT&timeframe=60'
curl 'http://127.0.0.1:<port>/dsh-invest/catalog/search?q=BTCUSDT&limit=5'  # 跨源目录搜索
curl http://127.0.0.1:<port>/dsh-invest/catalog/status                     # 索引行数 / 预热进度
curl -X POST 'http://127.0.0.1:<port>/dsh-invest/catalog/warm?venues=binance,coinbase'
curl http://127.0.0.1:<port>/dsh-invest/settings # 数据源与代理设置（GET / PUT）
curl http://127.0.0.1:<port>/dsh-invest/datasets # dataset 目录（投影，不含实现）
curl 'http://127.0.0.1:<port>/dsh-invest/datasets/eastmoney:hot-stocks?params=%7B%7D' # 读一份
curl http://127.0.0.1:<port>/dsh-invest/update-check
curl 'http://127.0.0.1:<port>/dsh-invest/telemetry?limit=200'  # 最近日志/事件 + 计数
```

`/update-check` 按「设置 → 关于」里选的发布通道挑版本：`latest` 只看同名 tag，
`next` 只看同名 tag；24h 缓存按通道分开，切换后立刻重查一次。

界面**不依赖**这些路由：路由没注册时右侧栏照常渲染（设置读不到时图表用文档里的
标的继续画，对话框给出可重试的说明）。设置按工作区存在
`<workspace>/.dsh/invest/settings.json`；代理只作用于 host 侧的行情与更新检查，
且只支持 HTTP 代理（SOCKS 不在范围内）。

### 日志与遥测

核心不再裸调 `console.*`：日志走宿主的 `ctx.logger`，服务缺席时退回 console。
host 日志与结构化事件落在 `$DSH_HOME/invest/logs/host-<pid>.jsonl` 与
`telemetry-<pid>.jsonl`（各 8 MiB + 一份 `.1`，0600），浏览器 `warn/error` 经
`/client-log` 落 `<workspace>/.dsh/invest/client.log`（5 MiB + `.1`）。
`GET /telemetry?limit=N`（默认 200、上限 500）返回内存环里的最近记录与计数；
`/health.observability` 只回答开关与路径。

子插件通过 `ctx.investTelemetry`（`logger/event/subscribe/snapshot/flush` 的冻结窄面）记事件，
日志本身直接用环境里的 `ctx.logger`——**不 value-import 核心的实现**。
浏览器侧交互用 `ctx.invest.report(event, fields)`（经 `/client-log` 落到 `client.*`，
只收低基数标量）；云上报的端点与开关属于 provider，核心不读。
部署方开关 `logLevel` / `telemetry` / `otlpEndpoint` 是非 volatile 的 `Config`
字段（不出现 Plugins 表单）；OTLP 默认关，没有 `ctx.otel` 时自动降级为本地。
脱敏、保留与失败纪律见 [20-observability.md](https://github.com/LinXueyuanStdio/dsh-invest/blob/main/docs/architecture/20-observability.md)。

## 自选（watchlist，核心能力面）

自选的数据属于**核心**，主表属于子插件 `dsh-invest-watchlist`。这样同一份自选只有
一个真源：其他插件通过注册表加列/行动作/详情页/行情，不拥有第二份数据。

### 文件

| 作用域 | 路径 |
|---|---|
| 工作区 | `<workspace>/.dsh/invest/watchlist.json` |
| 全局 | `$DSH_HOME/invest/watchlist.json` |

- `schemaVersion: 2`；v1 会被迁移，`>2` 返回 `not-implemented` 并且**不写入**。
- `items[]` 是 **membership**（`id/instrumentId/groupId/order/addedAt`，可选
  `pinned/note/tags`）；同一只票可以在多个分组，同一 `(groupId, instrumentId)` 唯一。
- 只存用户意图：**任何价格/涨跌/成交字段都不允许出现**（解析时 `invalid`）。
- 写入 `tmp → fsync → rename`，替换前原子备份 `.bak`，提交前重读文件做 revision CAS。
- 主文件损坏/不可读时**不覆盖、不建默认文档**：读回 `.bak`（界面据此提示），
  本次进程内拒绝提交，直到用户修好/删除文件后重试。
- 安全上限：`items` 50,000、`groups` 1,000、文件 8 MB —— 远大于 1,000，不是分页上限。

### 路由（loopback）

```bash
curl http://127.0.0.1:<port>/dsh-invest/watchlist
curl 'http://127.0.0.1:<port>/dsh-invest/watchlist?scope=global'
curl http://127.0.0.1:<port>/dsh-invest/watchlist/quotes?ids=cn:600519,cn:000001
# PUT { baseRevision, ops } | { baseRevision, patch } | { baseRevision, document }
```

文档变更不走 HTTP 轮询：mux 的 `watchlist` kind 推送整份文档，服务内写入与
`watchlist.json` 的外部改动都会触发一次去抖后的重读。

工作区由**服务端**按 `x-dsh-invest-session` 解析（会话 cwd），客户端从不发路径；
`scope=global` 才读写全局文件。写冲突返回 `409 { code: 'stale-revision', revision }`。

### 图表侧栏

「投资」tab 的 Vela 图表侧栏「自选」读的是**同一份**文档：浏览器用
`withSessionHeader()` 请求 `/dsh-invest/watchlist`，按 `venue:ticker` 去重后
列出标的；点击行调用 `ctx.setSymbol()` 切换图表。读不到时显示可重试错误，
**没有**硬编码 demo 标的。

`dsh-invest-watchlist` 通过 `ctx.invest.watchlist.registerPanelView()` 注入**富自选
视图**（分组、带走势的表格、增删改查、详情）。有视图时侧栏直接挂载它，首次打开
铺满图表区（可恢复为并排）；没有视图时才退回上面的标的列表。视图的点击联动走
同一个 `onSelectSymbol`。

### 扩展面

行情来源**不是**自选自己的注册表：`ctx.investWatchlists` 只提供文档 CRUD 与
`getQuotes`，后者委托给通用报价面（`host/quotes/service.ts`）。要给你的标的报价，
在 venue manifest 上注册 `quote` 切面（批量、一次一批）：

```ts
const myVenue: VenueManifest = {
  id: 'my-feed', display: { zh: '我的源', en: 'My feed' },
  markets: [{ family: 'stock', display: { zh: '美股', en: 'US stock' }, symbols: { matches: (s) => /^[A-Z]{1,5}$/.test(s) } }],
  facets: {
    quote: {
      caps: { batch: 100 },
      // ids 是 `venue:ticker`；覆盖不到的放 missing，不要抛整批。
      async quote(ids, port) { /* … */ return { rows: [], asOf: Date.now(), missing: [...ids] }; },
    },
  },
};
ctx.effect(() => ctx.invest.provideVenues([myVenue]), 'my-feed:venue');
```

报价链是 `quote` 切面 → 缺的 id 交 ticker 聚合（stream 首帧）→ 再兜底走 bars；
`WatchlistQuoteSource` 这个类型仍在 `shared/watchlist.ts`，但**扩展面已删除**
（2026-11-26 的 quote plane）。

浏览器半通过 `ctx.invest.watchlist`（**只 `import type`**）：

```ts
ctx.inject(['invest'], (injected) => {
  const invest = injected.get('invest') as InvestWorkbenchServiceLike;
  if (!invest.features.includes('watchlist')) return;
  return invest.watchlist.registerColumn({
    id: 'alert:pe',
    title: () => 'PE',
    width: 72,
    cell: ({ quote }) => quote?.price ?? '—',
  });
});
```

四个注册表：`registerColumn` / `registerRowAction` / `registerDetailTab` / `on(event)`，
能力清单见 `WATCHLIST_FEATURES`。贡献 id 必须 `<plugin>:<local>`；同 id 第二次注册抛错；
`requires` 不满足时抛 `unsupported feature`（调用方在 `ctx.effect` 里 `try/catch` 降级）。

最后的 bars 兜底是 **`dsh-invest:feed`**（`host/quotes/bar-quotes.ts`）：它把
`venue:ticker` 翻译成宿主 `HostFeed` 的一次读取，与图表共用同一份工作区 settings
（代理、启用的 venue）和同一个按根缓存的行情实例。价格/涨跌幅来自最近两根日线，
分时来自最近 48 根分钟线；缓存命中、限速、单飞都在 `HostFeed` 里，自选不会成为
绕过服务面的第二条出站路径。没有对应 venue 的 `instrumentId` 会得到明确的
`quote-failed`，而不是模拟数字。

子插件的类型入口是 `src/client/service.ts`（`export type *` only）。它没有发布为
运行期 export：本仓库的子插件在 `tsconfig.json` 里用 `paths` 把它映射到
`../dsh-invest/src/client/service.ts`，与 `dsh-invest` 主入口一致。任何
value-import 都会把核心打进子插件产物（两份注册表），构建期由
`tests/build/watchlist-entry.spec.ts` 拦下。

### dataset 数据面

venue 面回答「某只标的的 K 线」，dataset 回答「一份**命名、参数化**的 JSON」——
排行榜、涨跌家数、资金流、资讯列表、首页布局这类没有 symbol/timeframe 轴的数据。
两者共用同一个 WS、同一套缓存纪律，但身份与读路径分开。

**宿主注册**（`ctx.invest`，全部动态注入；缺了只少数据，不让插件 pending）：

```ts
/** 一次上游读取：核心负责缓存/单飞/超时/载荷上限，provider 只管拿数。 */
async function read({ port }: DatasetReadContext): Promise<unknown> {
  return { rows: [] };
}

const provider: DatasetProvider = {
  id: 'eastmoney:hot-stocks',                 // <plugin>:<local>，两段都小写
  title: { zh: '热门股票', en: 'Hot stocks' },
  description: { zh: '按涨跌幅排序', en: 'Ranked by change' },
  minIntervalMs: 30_000,                      // 可选；核心取 max(5s, 这个值)
  cacheTtlMs: 30_000,                         // 可选；读缓存的 TTL
  read,
  // 上游自己推数据时才实现；不实现就由宿主按地板轮询 read。
  subscribe({ minIntervalMs, port, signal }, emit) {
    const timer = setInterval(() => { void read({ params: {}, port, signal }).then(emit); }, minIntervalMs);
    return { stop: () => { clearInterval(timer); } };
  },
  classifyError(error) { return 'upstream-error'; },  // 可选，折成数据面码
};

ctx.inject(['invest'], (injected) => {
  const seam = injected.get('invest') as InvestSeam;
  return seam.provideDatasets([provider]);
});
```

规则：

- **id 只注册一次**：批量注册 all-or-nothing（批内/批外重复都整批拒绝）；disposer
  带身份检查，只删自己那一条。撤销会通知宿主停掉该 id 的活跃上游。
- **参数先规范化再当身份**：键序无关；根必须是普通对象；≤2048 字节、≤8 层；不是
  JSON 的值直接拒绝（`bad-request`），不截断。缺省 / `null` / `{}` 是同一份身份。
- **地板与上限**：轮询不低于 5s（`DATASET_FLOOR_MS`；`control: true` 为 0，布局这类
  控制数据用它）。读缓存按 `cacheTtlMs`（同样不低于 5s，`control` 为 0）、同键单飞、
  8s 超时；单份载荷默认上限 512 KiB，超限是失败，不静默丢字段。
- **页面只看推送**：`/dsh-invest/market` 这条唯一 WS 新增 `kind: 'dataset'` 帧
  （行情帧不带 `kind`，缺省即 market）；订阅帧 `{ op:'subscribe', kind:'dataset',
  dataset, params? }`，`refresh` 让宿主重读一次。上游没有推送能力时由宿主按地板
  轮询，页面这一侧仍然是推送 —— **不要**在卡片里自己 `setInterval` 或 `fetch`。
- **浏览器面**：`ctx.invest.data`（`InvestWorkbenchServiceLike.data`）只有
  `subscribe(dataset, params, onData, onError?, onStatus?)` / `refresh` / `peek` /
  `status`，**没有 `read`**。同一 key 的 N 个订阅共用一个上游；全零后 1s 宽限再停；
  页面隐藏时摘掉订阅但保留最后一份值（`peek` 同步可读，不发请求）。
- **诊断**：`GET /dsh-invest/datasets`（目录投影：id/title/params/control/
  minIntervalMs/hasSubscribe）与 `GET /dsh-invest/datasets/:id?params=...`
  （读一份，与 WS 的读路径同一套缓存/单飞）。`/health` 里带 dataset 计数。

`Kind: 'dataset'` 的帧与市场帧共用一条连接与重连逻辑，所以「页面只挂一条上游连接」
这条约束在加了一整类数据之后仍然成立。

### 场景化选择

一个**场景**是应用插件声明的语义槽位：稳定 id、载荷版本与运行时 `validate`。
provider 自荐「我能以这个版本供这个场景」；核心按场景记账（耗时/成功率/失败码），
用确定性打分 + 探测配额选下一个源，并支持一次顺序回退。核心不认识“全球快照”这类
应用语义 —— 它只维护场景表、绑定表、样本与选择器。

```ts
// 应用侧（host 半）：声明场景；validate 是载荷契约的唯一运行时判据。
const dispose = ctx.invest.provideScene({
  id: 'market:global',
  version: 1,
  title: { zh: '全球行情', en: 'Global quotes' },
  validate: (data) => (isGlobalPayload(data) ? true : '形状不对'),
  // accept / order 可选：只能收紧自荐，不能凭空增加候选。
});

// provider 侧：自荐绑定（旧核心没有这个方法时跳过，dataset 仍可直连）。
ctx.invest.provideSceneBinding({
  scene: 'market:global', sceneVersion: 1,
  source: 'sina:global', plugin: 'dsh-invest-provider-sina',
});
```

- **选择在宿主**：客户端订阅场景 id（与 dataset 同形）；hub 在每次 poll 时选源，
  帧里带 `source` 与可选的 `degraded`。同一场景的多个参数各自一个 topic。
- **样本落全局库** `$DSH_HOME/invest/selection.sqlite`：每 `(scene, version, source)`
  最近 200 条、总 2 万行、14 天；热路径只读内存投影，5s 批量落盘。坏库改名 `.bad`
  后重建，打不开就降级为内存。
- **失败开**：场景未注册按 dataset id 解析；零候选回 `not-covered`；候选被排除光了
  忽略排除；全熔断仍选最不坏的；有 last-good 时不现场回退。
- **诊断**：`GET /dsh-invest/scenes` 给出权重、样本数、成功率、p50、熔断与理由；
  `PUT /dsh-invest/scenes/:scene/exclude`（按工作区）设置/取消排除。插件页的
  「场景选择」段用的就是这两条。
- **部署保险丝**：`sceneSelection: 'auto' | 'declared'`（默认 `auto`）。`declared`
  只按 `order`/自荐顺序取第一个，不探测、不熔断、不回退。
- **不做旧宿主兼容**：场景 id 只发给带 `scenes` 能力的核心；应用包的
  `peerDependencies` 要钉住首个带 `provideScene` 的版本。
- **候选可用性（D-20）**：`SceneBinding.available` 可以自报 Token/API Key 是否已配置；
  返回 false 的候选不进选择、不记样本、不熔断。全部候选都 false 时场景返回
  `unconfigured`，市场卡片据此默认隐藏（`useDataset` 的独立状态 / `SectionBody`）。
- **详情与 bars（M6）**：详情 `news` / `announcements` / `depth` 与
  `bars:history` 也走同一套账本，但它们是 **core-owned** 场景：候选来自 manifest
  的 `detail` 切面与目录的 venue 表，不新增 `provideSceneBinding`。详情仍按
  `priority` 链回退（`profile` 合并式不参与）；bars 每个上游失败最多换一个 venue，
  湖/缓存命中不记样本、空 bar 页不回退；bars 统计按**可互换分组**拆成
  `bars:history:<plane>` —— 分组由 provider 在 `history.caps.planes` 里声明
  （`stock:cn` / `stock:us` / `etf:cn` …），缺省是市场键；测试网这类非真实行情
  标 `synthetic`，不进分组也不参与裸标的的自动选源。详情载荷在记账前做基本形状校验，
  坏载荷记 `malformed` 且不写正缓存。`/scenes` 会多出这些平面的读数，
  `/health.scenes.registered` 也把它们算进去。候选可用 `available` 声明“Token/Key 未配置”
  并用 `supports` 声明“这组参数不归我供”；hub 订阅时会先拿 configured 快照，全不可用
  直接发 `unconfigured`，补完配置后照常恢复。

### provider 一致性套件（`dsh-invest/testing`）

数据源/交易所插件可以用同一份纯数据检查验收 manifest，不需要先接宿主：

```ts
import { describe, it } from 'vitest';
import { describeVenue, type ExistingVenue } from 'dsh-invest/testing';

const existing: ExistingVenue[] = [];
for (const manifest of myManifests()) {
  const known = [...existing];
  for (const check of describeVenue(manifest, { existing: known })) it(check.name, check.run);
  existing.push({ id: manifest.id, markets: [] });
}
```

子导出自带类型（`lib/testing.d.ts`），provider 的 `tsconfig` 不需要再把核心源码目录
当类型 ABI。传 `existing` 才会检查跨 manifest 撞 id（V1）。

`describeVenue(manifest)` 返回 12 条独立检查：注册期校验（V1–V7）、marketKey、
caps ⊆ markets、history 周期、stream `connKey`/`unwatch`、detail sections、
lake ⊆ history、execution/adapter 闭集、图标 sanitize、caps 纯数据、双语 label。
`assertVenue(manifest)` 一次跑完并把所有失败列在一条消息里。套件不建连接、不打网络、
不造定时器。

## 会话绑定（P0a 的边界）

`invest_action` 的动作按 **agent 会话**路由：host 从工具上下文取
`session.id` / `session.header.cwd`，浏览器页在 `ready` 帧里报自己的
`sessionId` / `workspace`（来自 `useSession`）。`list_actions` 里的客户端能力、
客户端的截图动作（`chart.screenshot`）、`/chart` 的 epoch 门都按会话隔离 ——
A 会话的页面不会收到 B 会话的动作。宿主侧动作反过来**不需要**任何页面在场（见下一节）。

**仍然只有一个页面级壳**：一个浏览器页面 = 一条**动作通道** WebSocket = 一份 `ready`（行情是另一条 `/stream`，见上一节；详情与行情不共用这条连接）。所以

- **两个浏览器页面**（两个标签页/窗口）各有一个壳，分别绑定各自的会话，互不干扰；
- **同一个页面里**切换会话时是**后绑定者胜出**：壳会重新自报，前一个会话在这个
  页面里不再有执行体。按会话拆壳不在 P0a 里做。

`/chart` 的 epoch 门按会话比较：A 会话的新页面只推进 A 的高水位，不会把 B 会话
的写请求判成过期。

<a id="d-20"></a>
## 动作的三类（哪些真的需要前端）

每个动作声明的 `class` 决定「没有画着本会话的页面时还能不能执行」：

| class | 例子 | 没有页面时 |
|---|---|---|
| `render` | `chart.screenshot` | 失败（`client-unavailable`）：结果只存在于渲染里，后台无法复现 |
| `display` | `chart.set_symbol` / `set_timeframe` / `apply_script` | 照常执行并落盘；前端只是展示面，用户打开图表页就能看到 |
| `headless` | 账户/策略/Executor Session/交易/设置、`chart.get_state` / `list` / `run_script` | 照常执行，没有前端展示面 |

于是**后台会话不需要切到前台**：除截图外，`invest_action` 的调用都不要求面板开着，
也不要求窗口停在发起调用的那个会话上。`list_actions` 仍会**顺手**把面板摆出来，但
那是展示建议；摆不开只会在结果里多一句 `reminder`，不阻塞任何动作。

前端**订阅**这类动作：宿主在 `display` 动作成功后沿实时通道推一帧 `display`（只带动作名，
不带文档），页面收到后重读**自己那张图**，把市场与脚本指标跟上去 —— 所以后台改完，
用户眼前那张图也会自己刷新。没有页面时通知静默，状态照样落盘；下次挂载时页面会按文档
校准活动 cell 的市场，并补上根文档里的脚本指标。

`display` 通知是**建议**：页面读失败只给一句可读告警，不改写一次已经成功的动作结果。

⚠️ `chart.run_script` / `apply_script` 的 bars 来自**宿主行情面**（与图表状态行同一条
流水线），不保证与用户屏幕上那一段逐根相同；返回里的 `bars` 字段让这件事可核对。

## 开发

```bash
pnpm install
pnpm run build          # lib/index.js(host, esm) + lib/client.js(browser, ModuleLoader 包装)
pnpm run test           # vitest：host 走 node、浏览器半走 jsdom + 真 React 渲染器
pnpm run typecheck      # tsc --noEmit（src + tests；esbuild 只打包、不做类型检查）
pnpm run verify         # 用替身宿主验证两半**产物**的接线（发布前必跑）
pnpm run verify:plugin  # 包可用性（清单 / ModuleLoader id / 外部依赖 / 打包内容）
pnpm run check          # 产物语法检查（node --check）
pnpm run check:all      # 一条命令跑齐上面全部（prepublishOnly 与 CI 用的就是它）

pnpm run dev:watch      # esbuild 监听两半，并说明「该重启 dsh」还是「刷新页面」
pnpm run dev:web        # 重启 dsh web（先杀旧实例），打印带 token 的 URL
pnpm run dev:register   # 把本包目录（packages/dsh-invest）注册到 profile（默认 web，DSH_PROFILE 可覆盖）
```

详见 [CONTRIBUTING.md](https://github.com/LinXueyuanStdio/dsh-invest/blob/main/CONTRIBUTING.md) 与 [AGENTS.md](https://github.com/LinXueyuanStdio/dsh-invest/blob/main/AGENTS.md)。

### 三条验证链的分工

| 命令 | 跑什么 | 回答的问题 |
|---|---|---|
| `pnpm run test` | vitest + jsdom，import `src/**` | **行为对不对**：真渲染、服务到达时序、双语、偏好、错误边界 |
| `pnpm run verify` | 替身宿主跑 `lib/**` | **产物接对没有**：banner id、席位 key、`apply` 的清理、路由与访问门 |
| `pnpm run verify:plugin` | `pnpm pack` | **用户装得上吗**：清单自洽、外部依赖已声明、包内容完整 |

`verify` 那层的替身**刻意不装 React 渲染器**（只提供 `createElement`/`Component`），
所以渲染断言只在 `test` 那层 —— 在替身环境里写渲染断言只会得到恒真的假绿灯。

`pnpm run build` 里带着四条**预构建自检**，拦下的都是「esbuild 能打包、运行时才炸或
静默破相」的错误：

1. CSS 模板里有游离反引号（会让 esbuild 把 CSS 当 TS 解析并报出指不到病根的语法错）；
2. 重复的顶层选择器（后写的静默覆盖前者）；
3. 引用了宿主**不存在**的主题令牌（`var()` 求值失败，整条声明被丢掉，界面悄悄退化）；
4. TSX 里用了但样式表里没有的类名（结构在、样式缺）。

`pnpm run verify` 把两半产物当纯产物、用替身契约真的调用一次：host 的路由与访问门、
`apply` 的注册与清理、`Config` schema 的设置元数据（默认值 / volatile / loose）、
客户端 `__ModuleLoader__` factory、三个席位的注册、阶段 id 序列
（`discover → research → trade → review`，合并生效的判据）、以及**二次挂载守卫真的生效**。
静态检查抓不到「banner id 写错」「席位 key 写错」这类问题，只有调用一次才行。

`pnpm run test` 补的是替身环境结构上抓不到的那一层：真 React 渲染、服务晚到时已渲染的
界面重渲染、偏好开关、错误边界与重试、以及命名空间未被服务时不画设置卡片。

发布时 `prepublishOnly` 会先跑整条 `check:all`（构建 → 类型 → 产物语法 → 产物行为 →
行为测试 → 包可用性），所以 npm 上的产物一定是新鲜且验过的。

### 目录

```
src/index.ts                  host 半：路由 + apply
src/config.ts                入口配置 schema（Plugins 页表单的真源）
src/shared/prefs.ts          偏好的运行时单一真源（字段名 / 取值 / 默认值）
src/shared/stages.ts         阶段模型（双语，双半共享的单一真源）
src/shared/locale.ts         语言 id 与双语文案类型
src/client/index.ts          浏览器半：注册 tab + 接语言与设置
src/client/components/       界面组件（面板 / tab 根 / 设置卡片 / 错误边界）
src/client/settings.ts       偏好 store（同步、乐观回显、回滚）
src/client/styles.ts         作用域化样式表（容器查询）
src/client/types.ts          宿主契约的最小结构重述
locale/{zh,en}.json          插件展示元数据（插件管理页读它）
scripts/build.mjs            双入口构建 + 四条预构建自检 + 产物自检
scripts/esbuild-config.mjs   两半的 esbuild 配置（build 与 watch 共用）
scripts/verify.mjs           两半产物的接线验证
scripts/verify-plugin.mjs    包可用性验证
scripts/{watch,web,register}.mjs  开发闭环
tests/                       vitest（host / client 两个项目）
cordis.patch.yml             在 profile 里插入插件行的 bundle patch
```

## 诊断：我怎么知道它在烧流量

行情出站是这个插件唯一会持续花流量的地方。两条自查路径：

```bash
# 1) 从**代理**那一侧看:按 host 汇总最近 60 秒的下载量(下限,0.4s 内的短连接会漏计)
node scripts/measure-egress.mjs --host fapi.binance.com --seconds 60

# 2) 从**插件自己**那一侧看:最近一分钟经过我们出站面的请求数与响应字节,按 host/route 分组
curl -s http://127.0.0.1:<port>/dsh-invest/health | jq .traffic
```

**这两个数字量的不是同一样东西,别拿它们对账**:`/health` 的 `traffic` 记的是
**解压之后**的字节(它回答「我们读进内存多少」,所以 `GET /fapi/v1/exchangeInfo`
在那里依然是 1.17 MB 量级,这是对的);代理侧的 `measure-egress.mjs` 记的是**线上**
字节(gzip 之后,52 KB 量级)。要看「省了多少」看代理那一侧;要看「我们在读什么」
看 `/health` 按 route 的分布。

代理通道的压缩链断了的判据是:**代理侧**同一条 route 的字节数回到 1 MB 量级
(说明 `accept-encoding` 没发出去或响应没解压,见 `proxy.ts` 的 `withAcceptEncoding`
与 `decodeBody`)。

改完之后各场景的参考值(同一条代理、同一个工作区):

| 场景 | 目标 |
|---|---|
| 投资面板关闭、没有 Executor Session | ≈0 |
| 打开一张图 | ≤2 MB/min |
| 一个 Executor Session 在跑(26 标的) | ≤5 MB/min |

### 为什么会失控(2026-11 实测的三条)

1. **代理通道没有 gzip**。`requestOver` 原先不带头,永续的 `exchangeInfo` 一次
   1.17 MB;补上 `accept-encoding: gzip` 后同一份 52 KB。
2. **10 秒超时 + 失败不缓存**。大包在慢链路上必然超时,而失败不进缓存、没有退避,
   5 秒一轮的调用方于是把它变成永久重试。现在是「失败负缓存 + 指数退避(2s→60s)
   + 每 host 并发 6」。
3. **同一序列被订阅两遍、读四五遍**。盯盘与浏览器推送各建一条 WS;图表/自选/盯盘
   各读一次上游。现在一条序列一条上游(`live-registry.ts`),读走共享面
   (`shared-feed.ts`):内存 → 实时尾巴 → 行情湖 → 上游,只有最后一档花流量。

## 设计取舍

- **`sidebarRightTabs` 走动态 `ctx.inject`，不写进静态 `inject`。** cordis 的静态
  `inject` 只有「必需」一种语义：声明了就必须等到位，而等待会挡住整条客户端启动链
  （表现是整个 Web UI 起不来）。右侧栏服务真会来，只是比 `apply` 晚 ——
  `ctx.get()` 采样一次会漏（服务晚到就永远不注册且不报错），动态注入才同时对。
  `slots` 是外壳核心服务，留在静态 `inject` 里，这样 `ctx.slots` 是合法的属性访问。
- **样式表每个顶层选择器都是 `.dsh-invest-*` 类。** 这是宿主界面里的一个面板，
  裸元素选择器或与宿主撞名的类会污染整个 DSH。响应式走**容器查询**而不是视口
  media query：面板是侧栏里的一列，宽度跟随折叠与拖拽，而视口在这个过程中一动不动。
- **依赖三个宿主 UI peer，范围 `>=0.2.2-rc.1`。**
  声明它们就等于让 harness 的插件兼容预检开始审查本插件，这也是唯一能表达「低于下界不装」
  的方式；代价是低版本宿主上 **静默不加载**（见「宿主版本要求」一节）。服务面仍然全走可选接缝、在使用点再证形状；
  原语只在真的用得上时才 value-import（窗口的关闭图标、通知的图标与关闭按钮），而且**必须**
  是真 import —— 只声明 peer 而不使用，等于让预检开始读我们却换不到任何东西。`dockkit`
  目前没有使用（只出现在 `package.json` 的 peer/dev）。
- **`ctx.inject` 不会为一个可选能力停下。** `sidebarRightTabs`、`locale`、`configForms`
  全是延迟注入，用之前再证形状；缺了只是降级（没有 tab / 界面走英文 / 用默认偏好），
  而不是让 fiber 一直 pending。
- **界面不发请求。** 后端还没就绪的阶段不给自己造 loading/error 分支，
  也不会因为路由没挂而白屏。错误边界已经就位，所以接数据时不需要补这一层。
- **两侧共享一份阶段模型，且它是双语的。** 各写一份的代价落在漂移上：漂移只在界面上看得见、在代码里看不见。领域文案留在模型里（不进界面字典），
  因为那份模型同时是 HTTP 契约 —— 见 [COMPATIBILITY.md](https://github.com/LinXueyuanStdio/dsh-invest/blob/main/COMPATIBILITY.md) 的 locale 协议。
- **静态 inject 之外的每个服务都要能在缺席时工作。** 新增能力时先问「没有它界面还能用吗」；
  能，就走动态注入 + 降级 + 一条测降级路径的用例。

## License

[MIT](./LICENSE)
