# 其它界面面：工作台 / 自选 / 图表 / 执行会话 / 插件页

这一页收的是「不属于首页与详情页」的插入点。每一个都先给结论，再给契约与先例。

## 1 · 工作台三件套

契约：描述符是 `DataRequest` / 窗口描述符，注册在 `invest` 上。

| 注册 | 什么时候用 | 你给什么 | 核心替你做什么 |
|---|---|---|---|
| `registerDataView` | **默认选它**：要取数的面板/表格 | `request(state): DataRequest`（纯函数）+ `component(props)` | 取数、缓存、单飞、三态、重试 |
| `registerWidget` | 不取数，或自己管数据的块 | `component(props)`，props 有 `visible` | 窗口几何与显隐 |
| `registerWindowType` | 一种可以多开的窗口 | `component` + 可选 `singleton` / `geometry` / `caps` / `instrumentAware` | 窗口实例、焦点、几何 |

- `DataViewProps`：
  `status: 'loading' | 'ready' | 'unavailable'`、`data?`、`error?`、`retry()`、`refresh()`、
  `stale?`。**用 DataView 就别自己再写一套 loading** —— 自己实现一定漏一支，漏掉的那支
  就是「永恒转圈」。
- `visible === false` 时**必须**停掉轮询/动画/定时器：Widget 从 props 拿 `visible`；
  DataView 的 props **没有** `visible`，要停就改用 Widget 或自己订阅 `getSnapshot()`。
- `requires` 在**打开窗口时**再查一次，与详情插槽「注册时抛」不同。
- 先例：asset 的 `asset:overview`、watchlist 的窗口。

## 2 · 自选（watchlist）

契约是 `WatchlistRegistry`。

| 方法 | 注册什么 | 先例 |
|---|---|---|
| `registerColumn` | 表格列：`id` / `title` / `width`（40–600）/ `align?` / `data?`（≤16 个字段 id）/ `cell(props)` | watchlist 自己的内建列 |
| `registerRowAction` | 行/右键动作：`label` / `when?(item)` / `run(item, api)` | 无生产先例 |
| `registerDetailTab` | 详情页 tab —— ⚠️ **桥接进核心详情，且桥接对象是合成数据** | 无生产先例 |
| `registerPanelView` | 富面板（挂进 Vela 侧栏）；`panelView()` 取**最后**注册的那个 | watchlist 自己的面板 |
| `on` / `emit` | 事件：`select` / `add` / `remove` / `move` / `import` | 无生产先例 |

**`registerDetailTab` 的合成数据**：
`groupId:'default'`、`order:0`、`addedAt:0`；`quote` 只从 `ctx.quoteHint` 造，
`prevClose = price`、`chg = 0`、`asOf = 0`、`stale:false`。**渲染期的实时 `ctx.quote` 不会进来**。
需要实时报价的 tab 不要走这条桥，直接用核心详情插槽。

`watchlist.features` 是**另一张**能力表（`WATCHLIST_FEATURES`），
与 `invest.features` 不通用。列的数据来自报价行的 `cells`（见
`<skill_dir>/references/02-provide-data/detail-quote-stream.md` §2）：
**`quote.caps.fields` 没声明的字段，核心会丢掉**，列永远是空的。

## 3 · 图表 14 个接缝

契约在 `invest.chart.*` 的注册方法上。

| 方法 | 交什么 | 生效时机 |
|---|---|---|
| `panel` | `mount(container, PanelApi)` 返回清理 | 立即；`refreshActions()` 后 |
| `action` | 顶栏 / 右键菜单项，`run(api)`，可选 `when` | 立即 |
| `icon` | `{ id, svg }` | 把一段 SVG 注册进 Vela 图标表；**不可点击、不可撤销** |
| `rank` | `(symbol) => number \| undefined` | 打开选择器时；纯函数，不联网 |
| `state` | `global` / `cell` 两段 `serialize` / `restore` | 下一次写盘/载入；没有版本字段 |
| `chartType` | 价格样式 | 立即进 Vela 表；选择器下次打开可见 |
| `nativeIndicator` | `inputsSchema` + `create` | 同上 |
| `layer` | 纯绘制，**没有 api** | 只对之后挂载的 renderer 生效 |
| `layout` | 布局定义 | 立即 |
| `legendAction` | `run(api, indicator)` —— 拿得到 api | 立即 |
| `legendCallout` | `callout(indicator)` —— 纯数据 | 立即 |
| `defaultEngine` | 某语言的默认脚本引擎 | 立即；同语言只第一个成功 |
| `attachment` | `mount(api)` 返回清理 | 立即 |
| `keybinding` | `{ keys, when? }` | 立即；`keys` 的唯一性**没人检查** |

三条**只在代码里**的约束：

1. **`panel.icon` 必填，而且是 Vela 的图标 id**。
   漏填会在 `install` 的逐条 try/catch 里变成 warn + 面板缺席。要么用内置图标名，要么先
   `chart.icon` 注册再引它的 id。
2. **`mount(container, api)` 拿到的是裸 DOM**：核心只给你一个 `div` 与 `PanelApi`。
   要用 React 就自己 `createRoot`，并把 `react`/`react-dom` 加进 peer 与构建 external。
3. **面板拿不到 dataset**：`ChartApi` 只有 `market` / `marks` / `onMarketChange` 等。
   要展示 dataset 就在 `apply` 时把 `invest.data` 闭包进 `mount`，或改用工作台
   `registerDataView`。

其余规则：id 必须 `<plugin>:<local>`；失败只让一条缺席（`when` 抛错按 false，
`run`/`mount` 抛错只 warn）；`api.marks` 不是注册方法，换标的/周期会被清空。

先例：pine 的 `defaultEngine`；ccxt / longbridge 的周期表（见
`<skill_dir>/references/02-provide-data/bars.md`）。其余 13 项没有生产先例。

### 3.1 `charts`（周期表 / 浏览器直连）

```ts
invest.charts.register({ id: 'acme', timeframes: ['1', '5', '60', 'D'] });
```

契约是 `ChartProviderRegistry`（`register` / `list` / `get`；id 小写化、同 id 抛错）。

- **裁定是「前端不取数」**：`ccxt` / `longbridge` 都只登记 `timeframes`，数据一律走宿主
  `/data/:venue/*`。除非数据只在浏览器里，否则**不要**给 `create`。
- 它是宿主 `/sources` 到达前的**兜底周期表**；常规路径以 `venue.timeframes` 为准。
- 注册的 id 直接就是 Vela 的 provider 段（图表标的 `<ID>:<TICKER>` 的前缀），
  别拿它当任意命名空间。
- 类型不在 `dsh-invest/client/service` 的 type barrel 里，只能经
  `InvestWorkbenchServiceLike['charts']` 间接拿到，或自己重述最小切面。

## 4 · 执行会话页签

给**打开中的执行会话**加一个 tab。正文只拿只读快照，**不取数、不提交、不轮询**。

⚠️ 注册面在 `dsh-invest-executor-ui`，它是**核心私有包**（入口直接指向源码，没有发布到
npm）。所以**外部第三方插件装不上、也注册不了这个页签**；只有与核心同仓构建的包能用。
外部包需要执行会话里的视图时，有两条路：

1. 向上游提交一个页签贡献（改核心私有包）；
2. 用一级页面 / 工作台窗口展示自己的视图，从执行会话的动作/快照读数据。

页签的 `id` / `label` / `order` / `component` 规则只对能消费该包的插件成立；页签与内建五页
混排在同一个 tablist，More 菜单里没有页签。

## 5 · 宿主插件页与分类表

### 5.1 五个席位

宿主插件页里「一个 bundle / 一行 provider」的详情由**席位**贡献：

| 宿主席位 | kind | 什么时候用 |
|---|---|---|
| `plugins.detail.actions` | list | 详情页 header 的动作 |
| `plugins.detail.badge` | list | 标题旁的短标签 |
| `plugins.bundle.config` | keyed（key = bundle 包名） | 一个 bundle 的配置区 |
| `plugins.row.config` | keyed（key = `<bundle>#<行 id>`） | 每个 provider 的行页 |
| `plugins.detail.section` | list | 正文末尾的分区 |

去重：list 用 `entrySeated(ctx, name, id)`，keyed 用 `entrySeated(ctx, name, key)`。
subject 只有三种：`bundle` / `row` / `item`；**认不领就返回 `null`**，不要画空 div。

### 5.2 分类行是核心静态目录

宿主插件页的分组板与行页由核心的**静态目录**维护。外部包不在目录里时：

- 数据照常工作，`/provider-status` 也按 `manifest.plugin` 归属；
- 但设置 → 插件 → 数据源里**没有这个包的分组行**、chips、coverage 与配置齿轮。

这不是安装失败。想让它出现，需要向上游提交一次目录登记（加包名、双语标题、分组、
chips、summary/coverage 与 `configurable` 标记）。`configurable: true` 对应的是
「注册了 `provideProviderConfig` 的包」，漏了会让行页永远显示没有字段，管理板的齿轮也
不出现。

**外部包能做的是徽章与分区**：`plugins.detail.badge` / `plugins.detail.section` 等席位仍
按包名工作。去重：list 用 `entrySeated(ctx, name, id)`，keyed 用
`entrySeated(ctx, name, key)`；subject 只有 `bundle` / `row` / `item` 三种，
**认不领就返回 `null`**，不要画空 div。

## 6 · 三个小面

- **`providerConfigPanels.register({ id, component })`**：自定义配置面板，props 与通用表单
  同一份视图。⚠️ `id` 要等于**provider 配置后端的 id**（不是包名）：编辑面按
  `panel.id === view.id` 匹配，例如 binance 的两张卡是 `binance` / `binance-testnet`。
  这一面不在 `features` 里，只能 `typeof` 探测。
- **`onboarding.request()`**：请求重开首次引导。
- **`report(event, fields)`**：浏览器侧行为事件，只收低基数标量；不要放标的代码、
  账户 id、金额。

## 7 · 坑

1. **`registerDetailTab` 的桥接是合成数据**：报价只来自 `quoteHint`，`asOf` 是 0。
2. **面板 `icon` 漏填 = 静默缺席**，不是编译错误。
3. **`chart.icon` 不可撤销**：Vela 不导出 unregister。
4. **`rank` 的变更检测只看 id 集合**：同一组 id 的实现改了不会重装。
5. **插件页签不在 More 菜单里**，与内建页混排。
6. **`dsh-invest-executor-ui` 是 private**：外部插件装不上。
7. **DataView 的 props 没有 `visible`**：要停轮询用 Widget 或自己订阅 snapshot。
8. **`entrySeated` 只对宿主 slots 有效**：详情插槽、图表、执行页签各自靠「同 id 抛错」。
9. **自选列的空值**：`quote.caps.fields` 没声明的字段被核心丢弃，不是你没取到。


---

📡 daily picks: [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
