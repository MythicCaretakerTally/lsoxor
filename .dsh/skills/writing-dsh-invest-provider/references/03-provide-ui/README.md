# 03 · 提供界面

dsh-invest 的界面是**拼出来的**：核心提供工作台外壳与服务面，应用插件（首页 / 行情 /
自选 / 资产）各自画页面，provider 往里加东西。这一册回答三个问题：**能加在哪**、
**数据从哪来**、**怎样才算接对**。

先给结论：**两个 app 给下游开口子 —— 首页；行情页与资产页没有。** 见 §3。

## 1 · 插入点位总表

| # | 想加什么 | 出现在哪 | 注册 | 契约 | 先例 | 分册 |
|---|---|---|---|---|---|---|
| 1 | 首页一个 tab | 首页 tablist | `ctx.slots.inject('dsh-invest-home.tabs')` → `register({name,id,order,label}, C)` | `HomeTabsSlotName` / `InvestHomeTabProps` | viben（关注/推荐） | `<skill_dir>/references/03-provide-ui/home.md` §2 |
| 2 | 发现页一张卡片 | 发现 tab 的瀑布流 | host `ctx.investHomeCards.register({id,dataset,target,…})` **+** client `slots.register('dsh-invest-home.cards')` | `HomeCardRegistration` / `HomeCardProps` | 东财 15 张、腾讯 2 张 | `<skill_dir>/references/03-provide-ui/home.md` §3 |
| 3 | 卡片详情页 | 点卡片标题后 | client `slots.register('dsh-invest-home.card-details')`（同 id） | `HomeCardDetailProps` | 东财 | `<skill_dir>/references/03-provide-ui/home.md` §3.3 |
| 4 | 热榜卡片 | 热榜 tab | host 注册加 `board:'hotboard'` + client `slots.register('dsh-invest-home.hotboard.cards')` | 同上 | 首页自己的两张热榜卡 | `<skill_dir>/references/03-provide-ui/home.md` §4 |
| 5 | 整页替换发现面/热榜面 | 整个 tab 内容区 | `slots.register({name:'dsh-invest-home.discover', priority:<1000})` | `DiscoverSurfaceProps` | 无第三方先例 | `<skill_dir>/references/03-provide-ui/home.md` §5 |
| 6 | 详情页一个 tab | 标的详情 tab 条 | `invest.instrumentDetail.slots.registerTab` | `DetailTabContribution` / `DetailContext` | market 的 constituent/fund-flow、东财「分时」 | `<skill_dir>/references/03-provide-ui/instrument-detail.md` §2 |
| 7 | 详情页 facts / header 动作 / 图表覆盖 / 工具条 / tab 过滤 | 详情页对应槽 | 同上的其余 7 个方法 | 同上 | market（facts/filter） | `<skill_dir>/references/03-provide-ui/instrument-detail.md` §1 |
| 8 | 详情页版式模板 | 换标的时解析 | `instrumentDetail.templates.register` | `InstrumentDetailTemplate` | market 的 `market:etf` / `market:quote` | `<skill_dir>/references/03-provide-ui/instrument-detail.md` §3 |
| 9 | 投资面板一个一级页面 | 左侧导航组 | `invest.nav.register` | `InvestNavEntry` | home / market / watchlist / asset | `<skill_dir>/references/03-provide-ui/pages.md` §1 |
| 10 | 面板里的一整页（带返回） | 右栏 tab 的页面栈 | `invest.pages.register` + `pages.open` | `InvestPagesApi` | 首页 `home-card`、market `market:instrument` | `<skill_dir>/references/03-provide-ui/pages.md` §2 |
| 11 | 工作台窗口 / 磁贴 / 数据视图 | 工作台 | `invest.registerWindowType` / `registerWidget` / `registerDataView` | `DataViewProps` / 窗口描述符 | asset（窗口）、watchlist（窗口） | `<skill_dir>/references/03-provide-ui/other-surfaces.md` §1 |
| 12 | 自选一列 / 行动作 / 详情 tab / 富面板 | 自选表与侧栏 | `invest.watchlist.register*` | `WatchlistRegistry` | watchlist 自己的列与面板 | `<skill_dir>/references/03-provide-ui/other-surfaces.md` §2 |
| 13 | 图表面板 / 按钮 / 指标 / 图例 / 画法 | Vela 图内 | `invest.chart.*`（14 个接缝） | `ContributionKind` | pine（默认引擎）、ccxt（周期表） | `<skill_dir>/references/03-provide-ui/other-surfaces.md` §3 |
| 14 | 宿主插件页的徽章 / 分区 / 配置区 | 设置 → 插件 → 某包 | `ctx.slots.inject` + `register({ name: 'plugins.*', … })` | 宿主 slot contract | 核心自己 | `<skill_dir>/references/03-provide-ui/other-surfaces.md` §5 |
| 15 | 插件页的分类行 / chips / coverage | 设置 → 插件 → 数据源 | 核心的静态目录（外部包通常没有行） | `ProviderCatalogEntry` | 内置 provider | `<skill_dir>/references/03-provide-ui/other-surfaces.md` §5.2 |
| 16 | 行情页 / 资产页里加一块 | —— | **没有插入点位** | —— | —— | 本页 §3 |

**核心私有面**：执行会话页签的注册包没有发布到 npm，外部插件装不上；需要时只能向上游
提交贡献，或用一级页面/工作台窗口展示自己的视图。

## 2 · 选点判据

按「这块内容属于谁」选，而不是按「哪里看起来能塞」：

| 内容是 | 用 | 不要 |
|---|---|---|
| 这一只标的的更多信息 | 详情页 tab（`instrumentDetail.slots`） | 自己再造一个详情面板 |
| 一个跨标的、跨会话的完整功能 | 一级页面（`nav.register`） | 塞进详情页 tab |
| 从某张卡片点开的一页 | 页面栈（`pages.register` + `open`），卡片 `target.kind:'stack'` | 一级页面（会把左栏导航撑长） |
| 一张固定卡片 | 首页：own dataset + 卡片注册表；行情页：scene 自荐 | 在别人的 app 里硬塞组件 |
| 自选表里的一列/一个动作 | `watchlist.registerColumn` / `registerRowAction` | 复制一份自选表 |
| 图表里的东西 | `invest.chart.*` | 在图表容器外面画 |
| 执行会话里的读视图 | 执行会话页签 | 往会话里加轮询（正文只读快照） |

## 3 · 谁给下游开口子

| 包 | 对下游开的口子 |
|---|---|
| `dsh-invest-home` | `ctx.investHome`（登录/布局/搜索）、`ctx.investHomeCards`（宿主卡片元数据）、6 个席位（tabs / discover / cards / card-details / hotboard / hotboard.cards） |
| `dsh-invest-market` | **没有**。只消费核心的面（nav / pages / 详情插槽 / dataset / scene）；分类与卡片是静态表 |
| `dsh-invest-asset` | **没有**。只注册 nav 页、窗口类型与设置页席位 |

所以「给行情页加一张卡」目前只有两条路：给**已有卡片**供数（dataset + scene binding），
或新写一个一级页面插件。「给首页加一张卡」才是卡片注册表那条路。

## 4 · 数据从哪来

界面侧**没有**一个万能的 `ctx.market`。可用的取数入口只有五个，各有边界：

| 入口 | 在哪拿 | 能给 | 不能给 |
|---|---|---|---|
| `DetailContext.market` | 详情页插槽的 `ctx.market` | `bars` / `symbols` / `symbolInfo` / `capabilities` / `subscribe` / `book?` | 批量报价；`symbols`/`symbolInfo` 在详情端是空实现 |
| `ChartApi.market` | 图表 14 接缝的回调参数 | `bars` / `symbols` / `symbolInfo` / `capabilities` / `subscribe` | **没有 `book`**（盘口只在详情端） |
| `invest.quotes` | `ctx.inject(['invest'])` 后闭包 | 一批标的的现价（`subscribe`；`subscribeRows?`） | 历史 K 线；`subscribe` 可能返回 `undefined` |
| `invest.data` | 同上 | dataset / scene 的**推送** | 一次性读；分页读 |
| 自己的 host 路由 | 自己在 host 半注册前缀 + 客户端 `fetch` 同源相对路径 | 任何你自己取的数据 | 不是通用取数层，没有共享 token |

三条禁令：

1. **不要自己 `fetch('/dsh-invest/data/:venue/bars')`** —— 那是核心浏览器半的门面，
   带会话头与内部校验；插件没有稳定契约。
2. **不要为「一次读取」再造一层**：`invest.data` 故意没有 `read`，因为一旦有，卡片就会
   在「等推送」和「自己拉一次」之间分叉，前端轮询会以第二种形态长回来。
3. **不要自己缓存行情**：`stale` / `asOf` / `cached` 的语义比缓存本身重要。

### 4.1 取数入口的方法集

`MarketApi`：

```ts
bars({ venue, ticker, timeframe, limit?, from?, to?, session? }): Promise<Bar[]>
symbols(venue): Promise<SymbolRow[]>
symbolInfo(venue, ticker): Promise<SymbolInfo | undefined>
capabilities(venue, ticker?): Promise<{ enumerate; stream; symbolInfo }>
subscribe({ venue, ticker, timeframe, session? }, onBar): () => void
book?(query, onBook, onError?): (() => void) | undefined   // 只有详情端有
```

`invest.data`：
`subscribe(datasetOrScene, params, onData, onError?, onStatus?)` / `refresh` / `peek` / `status`。
**没有 `read`**。dataset id 与 scene id 用同一个方法订阅，Hub 先判场景。

`invest.quotes`：
`subscribe(ids, {refreshSec?}, onQuotes, onError?, onStatus?)` 返回 `undefined` 表示这个部署
没有订阅能力；`subscribeRows?` 按「可见行 × 可见列字段」订阅，能力名是 `quoteFields`。

取数的状态纪律（首帧超时、先吃快照、旧数据不抹掉、重试重订阅）在
`<skill_dir>/references/03-provide-ui/data-in-ui.md`。

## 5 · 三件必做的事

```ts
export const inject = ['slots'];                 // 静态：只有外壳核心服务

export function apply(ctx: ClientCtx): void {
  ctx.inject(['invest'], (injected) => {         // 其它服务一律动态注入
    const invest = injected.get('invest') as InvestWorkbenchServiceLike;
    if (!invest.features.includes('nav')) return;          // 旧宿主少一个能力
    return ctx.effect(() => invest.nav.register(myPage), 'acme:page');  // 每个注册都在 effect 里
  });
}
```

| 规则 | 为什么 |
|---|---|
| 静态 `inject` 只有 `['slots']` | 静态 inject 是「必须等到位」，别的服务缺席会挡住整条客户端启动链 |
| 动态 `ctx.inject` + 形状再证 | 服务晚到也能接上；证不过就当没有这个能力 |
| 注册放 `ctx.effect` | 否则 HMR / 重挂会留下第二条 |
| `entrySeated` 只用于宿主 slots | 详情插槽 / 图表 / 执行页签各自靠注册表「同 id 抛错」；拿它查这些表永远查不到 |
| 失败只让一块缺席 | 一个 tab 注册不上，不该让同一个 `apply` 里的其它面也挂掉 |

值导入的边界：`dsh-invest/identity` 与 `dsh-invest/testing` 可以值导入；`dsh-invest` 本体
只能 `import type`；`dsh-invest/client` 是运行期外部模块（`PageHeader` 这类组件可值导入，
但必须在构建里标 external，且不能因此把核心打两份）。

## 6 · 界面纪律

与核心同一套，不因为你是插件就放宽：

| 主题 | 规则 |
|---|---|
| 样式 | 顶层选择器一律 `.dsh-invest-*` 扁平命名空间；主题令牌用宿主声明过的名字并带 fallback |
| 响应式 | 只走容器查询（`@container`），不用视口 media query |
| 全屏层 | `container-type` 元素会成为 `position: fixed` 后代的包含块 → 覆盖层 portal 到 `body` |
| 数据态 | 每个状态都有**可断言的文本**；失败自带重试；不要永恒转圈 |
| 快捷键 | 不声明默认键位（`defaults: {}`）：与宿主默认值重叠会抛错，炸掉整页启动 |
| i18n | 装饰词进自己的 zh/en 字典；`title`/`label` 写成 thunk 才跟随语言 |
| 可访问性 | 图标按钮要有 `aria-label`；tab 用 `role="tab"`；见技能 `dsh-client-ui-ux` |

⚠️ **核心的构建期检查（类名覆盖、主题令牌）只扫核心自己的样式表**。子插件各有自己的
`styles.spec.ts` 与构建自检，不要以为「核心会替我检查」。

## 7 · 分册

| 你想做 | 读 |
|---|---|
| 首页 tab / 卡片 / 热榜 / 整页替换 | `<skill_dir>/references/03-provide-ui/home.md` |
| 标的详情页 tab、facts、模板、8 个插槽 | `<skill_dir>/references/03-provide-ui/instrument-detail.md` |
| 一级页面、页面栈、打开详情 | `<skill_dir>/references/03-provide-ui/pages.md` |
| 工作台、自选、图表 14 接缝、执行会话页签、插件页 | `<skill_dir>/references/03-provide-ui/other-surfaces.md` |
| 界面里怎么拿数据、五态与重试 | `<skill_dir>/references/03-provide-ui/data-in-ui.md` |
| 客户端半的构建与打包（双入口、banner、verify-pack） | `<skill_dir>/templates/provider/src/client/README.md` |
| 真实浏览器验收 | `<skill_dir>/references/08-testing.md` §4 |
