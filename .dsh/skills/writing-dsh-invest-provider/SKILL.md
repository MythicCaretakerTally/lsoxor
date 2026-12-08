---
name: writing-dsh-invest-provider
description: 'Use when adding, changing, or reviewing a dsh-invest plugin package — a venue/data source (K-line history, catalog, lake, quote facet, stream channels), a detail-only feed (news/announcements/profile), a dataset or scene binding (rankings, fund flow, market-page cards), a home-page tab or card, an instrument-detail tab, an execution/broker adapter, a provider config or credential surface, an agent action, a page/panel/chart contribution, or an indicator/backtest engine — and when diagnosing one that is installed but shows nothing. Triggers: 数据源插件, 提供数据, 提供界面, provider, venue, VenueManifest, history facet, catalog facet, quote facet, 批量报价, orderbook, 盘口, detail 切面, stream 切面, dataset, provideDatasets, scene, 场景, provideSceneBinding, 首页卡片, 首页 tab, 详情页 tab, 图表贡献, 自选列, 一级页面, 页面栈, 执行会话页签, providerConfig, 凭据, 执行器, adapter, K线, K-line, 图表只有一根 K 线, 回溯分页, empty page 502, 拉不到历史, 图表没数据, 搜不到标的, 自选没有价格, 指标引擎, new exchange, 接入行情.'
---

# 写一个 dsh-invest 插件

文中 `<skill_dir>` 指本技能所在目录（安装后通常是 `.agents/skills/writing-dsh-invest-provider/`）。

核心是**微内核**：只认识契约与空表。你的包把外部世界翻译成它认识的形状，并/或在它
画好的界面里加东西。你的包是一个普通 npm 包：依赖已安装的 `dsh-invest`，不读核心源码。

技能按**两个常用大场景**组织，其余面在路由表里。

## 两个大场景

| 场景 | 一句话 | 从这里进 |
|---|---|---|
| **提供数据** | 把上游的 K 线 / 报价 / 资讯 / 榜单 / 账户翻译成核心认识的切面、dataset 或场景自荐 | `<skill_dir>/references/02-provide-data/README.md` |
| **提供界面** | 往首页 tab / 卡片、详情页 tab、一级页面、页面栈、自选列、图表、执行会话里加东西 | `<skill_dir>/references/03-provide-ui/README.md` |

两者可以同时做（东财 = venue + dataset + 首页卡片 + 详情 tab），但**每个面各走各的注册表**。

`<skill_dir>/references/` 的编号就是阅读顺序：`00` 契约地图 → `01` 选面 → `02` 提供数据 / `03` 提供界面
→ `04`–`09` 支撑主题 → `10` 检查清单。

公开文档站按主题拆得更细：<https://docs.dsh-invest.com/>。本技能讲**怎么做与哪里会错**，
文档站讲字段、路由与页面清单；冲突时以已安装版本的类型声明与文档站为准。

## 先读（两页，十分钟）

1. `<skill_dir>/references/00-map.md` —— 有哪些面、每个面的公开契约是哪个
   入口、「代码就是这样但没人写下来」的非对称。
2. `<skill_dir>/references/01-decide.md` —— 需求该落到哪个面、
   **不该用哪个面**（大多数返工是选错）。

**从零建包**：复制 `<skill_dir>/templates/provider`（一个能通过
`pnpm run check:all` 的最小包），按 `<skill_dir>/templates/README.md` 改
6 处。`src/host/` 与 `src/client/` 是两种交付的样例，按需取用。

## 路由表

| 我要做的事 | 读 |
|---|---|
| 包骨架、tsconfig、构建自检、装进 DSH | `<skill_dir>/references/04-package.md` |
| **数据整体架构**：注册、路由、缓存、谁消费 | `<skill_dir>/references/02-provide-data/architecture.md` |
| manifest：字段、8 个切面、caps、校验全集 | `<skill_dir>/references/02-provide-data/venue-manifest.md` |
| K 线：分页、时间戳、空页、catalog、lake | `<skill_dir>/references/02-provide-data/bars.md` |
| 详情、批量报价、快照、推送（含盘口与私有流） | `<skill_dir>/references/02-provide-data/detail-quote-stream.md` |
| 榜单/资金流/任意 JSON；给首页卡片供数 | `<skill_dir>/references/02-provide-data/datasets.md` |
| 应用声明的语义槽位（行情页卡片） | `<skill_dir>/references/02-provide-data/scenes.md` |
| 执行面：账户、下单、adapter、模拟/实盘 | `<skill_dir>/references/02-provide-data/execution.md` |
| 让用户填 API Key；自己读写凭据 | `<skill_dir>/references/05-config-credentials.md` |
| 给 agent / CLI 一个动作 | `<skill_dir>/references/06-actions.md` |
| **界面插入点位总表**、选点判据、取数入口 | `<skill_dir>/references/03-provide-ui/README.md` |
| 首页 tab / 卡片 / 热榜 / 整页替换 | `<skill_dir>/references/03-provide-ui/home.md` |
| 标的详情页 8 个插槽与模板 | `<skill_dir>/references/03-provide-ui/instrument-detail.md` |
| 一级页面、页面栈、打开详情 | `<skill_dir>/references/03-provide-ui/pages.md` |
| 工作台、自选、图表 14 接缝、执行会话页签、插件页 | `<skill_dir>/references/03-provide-ui/other-surfaces.md` |
| 界面里怎么取数（bars / quotes / dataset / 自己的路由） | `<skill_dir>/references/03-provide-ui/data-in-ui.md` |
| 指标引擎、回测引擎、风控规则 | `<skill_dir>/references/07-engines.md` |
| 测试、一致性套件、真实页面验收 | `<skill_dir>/references/08-testing.md` |
| 「装了没反应 / 只有一根 K 线 / 搜不到 / 盘口空 / 卡片不出现」 | `<skill_dir>/references/09-triage.md` |
| 提交前逐条过 | `<skill_dir>/references/10-checklists/README.md` |

## 十三条硬约束

1. **注册面就三张表**：`provideVenue(s)`（venue 的切面是同一份 manifest）、
   `provideDataset(s)`（命名 JSON）、`provideScene` / `provideSceneBinding`（应用声明槽位、
   provider 自荐）。首页卡片走**首页自己的** `investHomeCards`，不要混进来。
2. **公开契约判据**：只有 `dsh-invest` 包的 `exports` 子路径与它们的类型声明算契约。
   不在这里的符号**不许出现在你的代码里**；需要它时只能结构重述，并在文档里写明
   「没有公开导出」。
3. **值导入的边界**：host 半只有 `dsh-invest/identity` 与 `dsh-invest/testing` 可以值导入，
   其余一律 `import type`；`dsh-invest/client` 是浏览器半的**运行期外部模块**（`PageHeader`
   这类组件可值导入，但构建里必须标 external，不能把核心打两份）。
4. **manifest 是契约，caps 是数据**：周期字段同时接受契约 N+单位（`1h` / `1y`）与 Vela 写法（`60` / `Y`），注册时统一成 N+单位；没有固定允许清单，provider 在 caps 里声明自己能供哪些、`pageSize` 是上游
   真实上限、`adjust` / `sections` / `channels` / `markets` / `methods` 不撒谎。
   caps 是**注册期**数据，不能读设置；`quote.caps.batch` 是上游单次真实上限。
5. **数据面五条**：每页是紧邻 `to` 的那一页（取尾不取头）；**空页是合法页，不是错误**；
   日线时间戳是 `00:00 UTC`；出站只走 `EgressPort`；**批量报价未覆盖的 id 放 `missing`**。
6. **推送只描述「怎么连」**：`stream.connect(init)` 返回驱动，重连/宽限/fanout 都在 Hub；
   一条帧必须带回核心分配的 `spec.key`；能不能退订看 `caps.unwatch`。浏览器只有一条
   `/dsh-invest/mux`，**不是你的**。
7. **执行面**：`adapter` 必填（凭据、探针、账户卡都从它来；paper-only 切面豁免）；
   先落地意图再发单；未知状态要能对账；测试里永远不下真单。
8. **浏览器半的注入纪律**：静态 `inject` 只有 `['slots']`；其它服务动态 `ctx.inject` +
   形状再证；每个注册都在 `ctx.effect` 里；`entrySeated` **只用于宿主 slots**，
   详情插槽 / 图表 / 执行页签各自靠「同 id 抛错」。
9. **secret 只有一条路**：`credentialStore` / `credentials`。值不进 manifest、日志、错误消息、
   界面，也不进 `providerConfigs()` 的投影。读取顺序是工作区 `.env` > 启动环境 > 全局凭据域，
   写入永远落全局凭据域。`q.credentials` 默认不填（`@deprecated`），别依赖。
10. **能力探测用 `features.includes(...)`**，不比较版本号。表里没有的面（`quotes`、
    `provideScene`、`providerConfigPanels`…）用 `typeof` 探测。没有这个能力就少一个功能，
    不是整页起不来。
11. **数据 ≠ 界面**：注册了数据不等于界面上出现。首页卡片要**两半**（host 元数据 + client
    组件）；行情页卡片要 **scene binding** 且版本相等；详情只消费 `detail` 切面。
    各自的断点见 `<skill_dir>/references/02-provide-data/README.md` §3。
12. **验证到「看得见图」**：`describeVenue` → 包内 `check:all` → 装进 profile 的真实页面，
    且验收必须断言真实数据（`bars.length > 1`、盘口有档、`quote.rows.length > 0`、卡片里有数）。
    只断言 200 会放过「1 根 K 线」「空盘口」「自选一行价格都没有」。
13. **新增 provider 只接官方公开接口**：发布方自己的、有文档的 API，或官网数据栏目直链、
    无鉴权、按期发布的静态文件。不做网页抓取，也不用从网页/App 里反推的无文档接口。
    判据只作用于新增包；既有包原地保留。见 `<skill_dir>/references/01-decide.md` §6。

## 两条经验

**空数组有两种含义**：代码不存在，或这段区间没有交易日。把后者当错误，会毁掉图表的回溯
分页（2026-11-14 腾讯 688836 日线只剩 1 根的真实事故）。只有当你能**可靠**区分时才报错
（404、元数据空、返回体缺字段）；否则空页就是空页。

同一原则在报价与盘口上换个形状：**「没有数据」和「不支持」要分开说**。`orderbook` 没档、
`quote` 没这只标的，都该是 `not-covered` / `missing`，不是 `upstream-error` —— 前者让界面
回退，后者让界面一直重试。

## 完成前

```bash
# 1) 一致性套件先过（不用接宿主）
pnpm exec vitest run tests/conformance.spec.ts

# 2) 包内整链：build → typecheck → node --check → verify:pack → test
pnpm run check:all

# 3) 装进 profile，重启 DSH（host 半改动必须重启；只刷新页面不生效）
dsh plugin --profile web add .
```

第 3 步之后打开真实页面，断言真实数据并截图；截图的读法见
`<skill_dir>/references/08-testing.md` §4。发布到 npm 用 `npm publish`，
通道与安装细节见 <https://docs.dsh-invest.com/publishing>。


---

📡 Signals: [free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
