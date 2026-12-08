# 07 · 浏览器半

适用：你要在界面里加东西 —— 窗口、磁贴、表格、图表面板/动作、自选列、一级页面、详情页
tab/模板、报价订阅。

先读 `<skill_dir>/references/03-provide-ui/README.md`（插入点位总表）与
`<skill_dir>/references/03-provide-ui/data-in-ui.md`（取数入口）。

## 1 · 挂载与生命周期（先看这一节，它挡住整类 bug）

- [ ] **P0** 静态 `inject` **只有** `['slots']`。其它服务一律 `ctx.inject([...], cb)` +
  形状再证。（把别的服务写进静态 inject，会让整个 Web UI 起不来。）
- [ ] **P0** 每个注册都在 `ctx.effect` 里，disposer 真的撤销 —— 包括**详情插槽/模板**、页面、
  自选扩展、图表贡献与 **`quotes.subscribe` 的退订**。
- [ ] **P0** 二次挂载去重分清账本：
  - 宿主**席位**（`sidebar.*`、`shell.overlay`、`plugins.*`）用 `entrySeated()`，且**失败
    开放**（探测失误只该重复注册，绝不该不注册）。
  - **详情插槽/模板**不用 `entrySeated`：它们是核心自己的账本，`entrySeated` 只读
    `ctx.slots.entries()`，永远查不到。重复注册同 id 会**抛错**。
  - 页面栈/窗口/自选注册表则靠各自的「同 id/同 kind 抛错」。
- [ ] **P0** 不 value-import `dsh-invest` 或 Vela 的注册面。类型从
  `dsh-invest/client/service` **type-only** 取。`dsh-invest/client` 是运行期外部模块：
  `PageHeader` 这类组件可以值导入，但构建里必须标 external（否则产物里会有第二份核心）。
- [ ] **P1** 服务缺席时**少一个功能**，不抛、不空白整页。
- [ ] **P0** 卸载时把 `quotes.subscribe` 返回的停订函数、`pages`/`detail` 的 disposer、
  定时器与 `ChartApi` 订阅全部放掉（`undefined` = 这个部署不支持订阅，见
  `<skill_dir>/references/03-provide-ui/data-in-ui.md` §4）。

## 2 · 注册项

- [ ] **P0** 贡献 id 一律 `<plugin>:<local>`（`:` 会被核心转成 DOM id 的 `--`）。
- [ ] **P0** 数据视图用 `registerDataView`（核心负责三态/重试/缓存），不要自己再写一套
  `loading/ready/unavailable`。
- [ ] **P0** `title` 写成 **thunk** 才会跟随语言。
- [ ] **P1** `requires: [...]` 用的是**同一张 `INVEST_FEATURES`**（注册/打开时替你查），
  不是另一套能力名；别拿它代替运行时的 `features` 探测。
- [ ] **P1** 同类窗口只该有一个时用 `singleton`。
- [ ] **P1** `instrumentAware: false` 给日历/任务栏这类不跟标的的窗口。
- [ ] **P0** 要「在投资面板里打开一整页」就用 `ctx.invest.pages`（
  `<skill_dir>/references/03-provide-ui/pages.md` §2）：`register` 在 `ctx.effect`
  里，`open` 的 kind 必须先注册；页面自己画 `PageHeader`，Esc / 焦点 / 滚动交给栈。
  **不要**自己造全屏覆盖层。
- [ ] **P0** 不要从左栏全局面板压栈：栈只画在右栏 tab 席位，压进去就是「点了没反应」。
- [ ] **P0** 打开详情走 `invest.openInstrument(id, template?)`（压 `instrument` 页，返回
  boolean；`pages` 缺席或 `open` 抛错时返回 false），老核心退回
  `instrumentDetail.open()`。

**详情页（`instrumentDetail`）—— 要加 tab / 模板 / header 动作时：**

- [ ] **P0** 只用 `invest.instrumentDetail.slots` / `.templates`（
  `<skill_dir>/references/03-provide-ui/instrument-detail.md` §1）；
  不要自己造详情面板。先按 `features` 探 `instrumentDetailSlots` /
  `instrumentDetailTemplate`。
- [ ] **P0** 插槽方法就是 8 个：`registerTab` / `registerTabFilter` / `registerHeader` /
  `registerHeaderAction` / `registerFact` / `registerChart` / `registerChartOverlay` /
  `registerChartToolbar`。没有 `registerPanel` / `registerSection` 这类名字。
- [ ] **P0** id 是 `<plugin>:<local>`；不带命名空间、`requires` 不满足都在注册时**抛错**。
  **不要设 `core: true`**（那是核心保留）。
- [ ] **P0** tab 要出现：`templates` 缺省/`'*'` 才对所有模板生效；给了数组就只在列出的
  **解析后模板 id** 下出现。自带模板就写自己的 id。
- [ ] **P0** 模板 `defaults` 里**只有 `tabs` 被消费**；`defaults.chart` /
  `defaults.chrome` 现在没有消费者。模板 `render` 必须自己调
  `slots.header()/tabs()/tabBody()/…`，否则插件贡献不出现。
- [ ] **P1** `when` 在解析 tab 列表时求值一次，当前 tab 正文渲染前再求值一次；抛错按隐藏。
  解析期的 ctx **没有 `quote`**，别按价格决定 tab。
- [ ] **P1** `toast()` 是**可见**提示（核心已接到通知面），可以当用户反馈；每个状态仍要有
  自己的可断言文本。

**报价（`quotes`）—— 自选批量行情（任何 quotes 订阅者）：**

- [ ] **P0** 按 `typeof invest.quotes?.subscribe === 'function'` 探测；它**不在
  `features`**。
- [ ] **P0** 签名是 `subscribe(ids, { refreshSec? }, onQuotes, onError?, onStatus?)`，
  返回 `(() => void) | undefined`。
- [ ] **P0** 返回 `undefined` = 这个部署不支持 → **回退 HTTP
  `GET /dsh-invest/watchlist/quotes`**，不是把表压成空白；`onStatus === 'down'` 也要摘订阅
  回退。
- [ ] **P1** 推送在管时不要再发 HTTP；`refreshSec` 是宿主节流**下限**，实际间隔可能更慢。
- [ ] **P0** 不可见时停订阅，可见时按「ids + 节奏 + 作用域」重订。

**插件页 / 配置面：**

- [ ] **P1** 要往宿主插件页加「标签 / 分区」用 `plugins.detail.badge` /
  `plugins.detail.section`（**list** 席位）：按 `subject.kind` 自己认领（bundle / row /
  item），不认领就返回 `null`；去重用 `entrySeated(ctx, name, id)`。
- [ ] **P0** 老宿主没有 `pages`（或 `register` 不是函数）时**降级**到窗口/浮层，不抛。
- [ ] **P0** 注册 dataset 时带 `plugin: <包名>`（venue 的 manifest 同理）：
  `/provider-status` 按它归属，插件页那一行才数得出「N 个数据面」。不带会被记成那一行
  「未注册」，不报错。
- [ ] **P0** 插件页的分组行由核心**静态目录**维护：外部包不在目录里就没有分组行 /
  coverage / 文档链接，这不是安装失败。想做徽章/分区仍可注入 `plugins.*` 席位。
- [ ] **P1** 自定义配置面板的 `providerConfigPanels.register({ id, component })`：`id` 要
  等于**provider 配置后端 id**（不是包名）。
- [ ] **P0** 执行会话页签的注册面在核心私有包里，**外部插件装不上**；需要时只能向上游提交
  贡献，或用一级页面/工作台窗口展示自己的视图。

## 3 · 运行时行为

- [ ] **P0** `props.visible === false` 时暂停轮询、动画、定时器；详情贡献里的 `ctx.visible`
  同理。
- [ ] **P0** 卸载/关闭时释放所有订阅（`ChartApi`/`WatchlistApi`/`quotes` 停订/定时器）。
- [ ] **P0** 报价只有一条路：有推送走推送、没推送走 HTTP —— 不要两条同时开（推送在管时
  HTTP 一次都不该发）。
- [ ] **P1** 陈旧数据要说 `stale/asOf`，不要永远转圈。
- [ ] **P1** 每个状态都有**可断言的文本**（转圈与空白在测试里长得一样）。
- [ ] **P1** 失败自带重试按钮，重试点跟着失败点走（不要指望用户刷新页面）。

## 4 · 图表贡献

- [ ] **P0** 14 个注册方法、全部返回 disposer。
- [ ] **P0** `icon` 不可点击（要按钮用 `action`）。
- [ ] **P1** `panel`/`attachment` 的 `mount` 返回清理函数。
- [ ] **P1** `layer` 不取数（没有 api）。
- [ ] **P1** `rank` 是纯函数。
- [ ] **P1** `keybinding` 的 `keys` 没人查重 —— 自己避开核心的键位。
- [ ] **P1** `state` 的 payload 自带版本号。
- [ ] **P1** `charts.register` 只登记 `timeframes`，不用 `create`
  （`<skill_dir>/references/10-checklists/03-chart-client.md` §5）。

## 5 · 样式（与核心同一套）

- [ ] **P0** 每个顶层选择器以 `.dsh-invest-*` 开头（扁平命名空间）。
- [ ] **P0** 只用宿主**声明过**的主题令牌，且带 fallback。
- [ ] **P0** 响应式用**容器查询**，不用视口 media query。
- [ ] **P1** 全屏覆盖层 portal 到 `document.body`（`container-type` 会成为 fixed 的包含块）。
- [ ] **P1** 不声明默认快捷键（`defaults: {}`）。

## 6 · 验证

- [ ] **P0** `pnpm run check:all`（含 build/typecheck/verify-pack/test）。
- [ ] **P0** 有界面的改动必须打开真实页面点一遍，并**自己看截图**
  （见 `<skill_dir>/references/08-testing.md` §4）。
- [ ] **P1** 窄屏（390px）下测一次：不用缩，要重排。

## 7 · 症状速查

| 症状 | 先查 |
|---|---|
| 整个 Web UI 起不来 | 静态 inject 里加了 `slots` 以外的服务 |
| 面板画了两遍 | 缺 `entrySeated`（只对宿主席位有效；详情插槽不是这个账本） |
| HMR 后「已经注册过了」 | 注册没在 `ctx.effect` 里 |
| 换标的后面板不更新 | 没读 `props.activeInstrumentId`，或该用 `DataView` |
| 窗口最小化还在打请求 | `visible === false` 没停轮询 |
| 图表图标点了没反应 | `icon` 不可点击 |
| 换语言标题不跟着变 | `title` 写成了字符串而不是 thunk |
| 插件页里没有这一行 / 没有字段 | 外部包不在核心静态目录里；这是正常限制 |
| 点「详情」没反应 | 从左栏全局面板压栈（栈只画在右栏 tab），或 `open` 的 kind 没注册 |
| 整页没有返回键 / Esc 不退出 | 页面没画 `PageHeader`，或自己截了 Esc |
| 详情页里没有我的 tab | `templates` 排除了当前模板；或 id 没命名空间；或 `when` 里按 `ctx.quote` 判断了 |
| 详情页 tab 出现两遍 | 同一个插槽注册了两次（没 dispose 就重注册） |
| 详情页模板里没有插件块 | 模板 `render` 没调 `slots.*()` |
| 详情页 `toast()` 没反应 | 装配里没有通知服务，用你自己的可断言文本兜底 |
| 自选/资产一直没价格 | `quotes.subscribe` 返回 `undefined` 却没回退 HTTP；或忘了在不可见时停订 |
| 自选/资产重复打上游 | 推送在用还同时轮询 HTTP |
