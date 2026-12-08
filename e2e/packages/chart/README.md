# 图表标签页：真实 DSH 点击验证

多图（`.dsh/invest/charts/{slug}/chart.json`）是「一份文件一张图」的界面。这里存的
是在**真的 DSH 页面里点出来**的轨迹，并且除了界面断言，还用 `DSH_E2E_WORKSPACE`
直接读磁盘 —— 「关 tab 不删文件」「删除进回收站」这两条只能这样证明。

## 用户故事

| 故事 | 用户行为轨迹 | 关键断言 / 证据 |
|---|---|---|
| **图表标签页** | 打开图表 → 点 `+` 新建 → 切回第一张 → 右键 tab 改名 → 关掉当前 tab → 在「我的全部布局」里重新打开 → 菜单「导入 chart.json」选 `fixtures/friend-chart.json` → 确认页 → 导入 → 在「我的全部布局」里删除它 → 刷新 | 标签数随建/关/重开/导入增减；`aria-selected` 跟着切换；× 的悬停底色与图标同心（宿主按钮重置的内边距被抹掉）；右键菜单有「重命名」、弹窗预填当前名字、保存后只改显示名（目录名不变）；**关 tab 后目录仍在**；导入确认页写明脚本指标数与「会在你的浏览器里运行」；**删除后 `.trash/` 里出现同名目录**；刷新后当前 tab 仍是同一张；截图 `charts-tabs.png`/`charts-tabs-created.png`/`charts-tab-rename.png`/`charts-import-confirm.png`/`charts-after-reload.png` |
| **面板其余操作** | 菜单「复制当前布局」→ 菜单搜索一个不存在的名字 → 关掉一个**非当前** tab → 点左侧导航「策略」再点「图表」→ 点设置按钮（设置对话框出现再关掉）→ 在磁盘上放一份坏的 `chart.json` 并刷新 → 从「我的全部布局」打开它 → 把 tab 全关掉 → 在空态里新建 | 复制出的 tab 名字带「副本」（再复制一份会自动编号为 `X 副本 2`）且 slug 不同、成为当前；搜索无命中显示空说明；关非当前 tab 后 active 不变且文件还在；导航切到策略页再切回图表、设置按钮打开对话框；坏图在「我的全部布局」里带「读不出来」、打开后 tab 上有 `data-broken` + 警告点、图表仍能降级画出；关到 0 张出现空态、空态里能新建；截图 `charts-menu-search.png`/`charts-broken-tab.png`/`charts-empty.png` |
| **我的布局管理弹窗** | 菜单「我的布局」→ 列表（活跃徽标 / 排序 / 行尾 `…`）→ 打开行尾菜单 → 点行进详情（窗格、指标、收藏）→ 返回 → 行尾菜单改名 → 切排序 → 详情底部「打开布局」→ 弹窗里「新建布局」→ 再打开它并删除 → 560px 窄视口再看一次 | 弹窗是宿主的 modal（`aria-modal`，portal 到 body）；未接云端时只有「布局」一个页签；活跃行带徽标；行尾菜单有打开/重命名/复制/导出/删除；详情显示窗格数、指标空态、私密徽标与修改日期；收藏写 `localStorage` 且 `aria-pressed` 跟随；改名只改显示名；「打开布局」关弹窗并选中对应 tab；新建/删除后 tab 数跟着增减、删除仍需二次确认且文案含 `.trash`；560px 下弹窗不出视口；排序是自定义菜单（当前项填色高亮，不是原生 select）；截图 `my-layouts-list.png`/`my-layouts-menu.png`/`my-layouts-sort.png`/`my-layouts-detail.png`/`my-layouts-narrow.png` |
| **预测市场价格视图** | 在磁盘上种一张 Prediction（POLYMARKET）和一张 Crypto 图 → 打开真实图表 → 看价格轴/outcomes 面板 → 点 sibling outcome → 点 Crypto 标签；另一条用 mock 目录种 5 个 Fed 候选，验证多 outcome 事件聚合与切换 | 价格 y 轴按原始价格显示；outcomes 面板列出 Yes/No 价格且选中项只有一个；点 sibling 后选中项与顶栏 outcome 都切换；切到 Crypto 后面板收起、价格轴恢复；事件面板列出 5 个候选、点第二个候选后高亮切换；截图 `01-prediction.png`/`02-switched-outcome.png`/`03-crypto-restored.png`/`04-event.png`/`05-event-switched.png`/`06-overlay-off.png` |
| **布局菜单改名** | 打开布局菜单 → 重命名 → 菜单收起、弹出改名弹窗 → 自动跟随标的的图输入框为空（占位提示）→ 填新名字保存 → 再进一次看到名字被预填并全选 → 清空保存 → 再进一次按 Esc → 深色下看留空提示 | 点「重命名」后菜单关闭、宿主弹窗出现（`role=dialog`），焦点在弹窗输入框；自动跟随标的的图输入框为空、占位提示「留空则跟随标的名称」，显式名字则被整段选中；点保存后弹窗关闭、标签页与磁盘 `chart.json` 的 `name` 一起变；清空名字时保存仍可用，保存后磁盘 `name` 为空、标签页回到标的默认名，再打开输入框仍为空；Esc 取消不改名字、菜单不会重新出现；深色下输入框有 1px 描边、弹窗不是白底、保存按钮主色与文字色不同；截图 `charts-menu-rename-dialog.png`/`charts-menu-rename-saved.png`/`charts-menu-rename-prefilled.png`/`charts-menu-rename-empty.png`/`charts-menu-rename-dark.png` |
| **预测市场 Symbol Search** | 打开图表 → 顶栏 symbol → Predictions 页签 → 搜 Presidential → 点事件行 → 点候选 | 自定义搜索里能选到 Polymarket 事件与候选；选中后图表切到 POLYMARKET；面板显示事件问题/价格/结算倒计时；图内 legend 8 个候选一行一个；叠加开关可开可关；截图 `01-search.png`/`02-event.png`/`03-overlay-off.png`/`04-polymarket.png` |
| **导航图表浮层** | 打开图表（至少两张）→ 再建一张并关掉（磁盘上比打开的多）→ 悬停「图表」导航按钮 → 点列表里的另一张 → 再点一次当前「图表」按钮 → 点画布空白处 → 切全屏后再展开 | 悬停 150ms 后浮层出现、只列**打开着的**布局（与顶部标签条同源、个数相同）并标出当前图（`data-active`）；列表 `overflow-y: auto`；点一行后标签条 `aria-selected` 换到目标 slug 且浮层收起；当前页再点一次也展开；点空白收起；全屏后导航为竖栏、浮层左缘在导航条右缘之外且不越出 app；截图 `nav-chart-quick-open.png`/`nav-chart-quick-rail.png` |
| **导航自定义** | 触发长按 → 打开自定义弹窗 → 取消勾选「自选」→ 把「策略」拖到第一位 → 保存 → 刷新；再在 390 下走一遍底部 sheet | 宽屏 left sheet（`animation-name: dsh-invest-sheet-left-in`）、窄屏 bottom sheet（`dsh-invest-sheet-up-in`）；卡片有图标/标题/说明/勾选/手柄；保存后导航两项且顺序为策略/图表；localStorage 的 `dsh-invest:nav:v1` 三行 position/visible 正确；刷新后仍在；`nav-sheet-wide.png`、`nav-sheet-saved.png`、`nav-sheet-mobile.png` |
| **Vela 界面跟随宿主语言** | 打开图表（默认英文）→ 宿主设置切中文 → 等 Vela 原地重绘 → 切回英文 | Vela 根元素 `lang` 从 `en` 变 `zh-Hans`（只能由 `setLocale()` 写入）；图例 `Volume`→`成交量`、范围条 `ALL`→`全部`、顶栏按钮 aria-label `Indicators`→`指标`（截图里时间轴 `Nov 9`→`11月9日` 也可见）；截图 `charts-language-en.png`/`charts-language-zh.png` |
| **画线工具开关** | 打开图表 → 展开全屏侧栏 → 看左侧与顶栏的默认状态 → 点右上角铅笔 → 再点一次收起 | 共享画线栏（`.vela-ws-toolbar`）不再创建；默认 `.vela-dtb` 与顶栏撤销/重做都隐藏（走 Vela 的 `showToolbar` / `topbar.setVisible`，不是 CSS）；点铅笔后三者一起出现、左侧留出 gutter，再点一次全部收起；截图 `chart-drawing-tools-shown.png`/`chart-drawing-tools-hidden.png` |
| **提醒入口** | 打开图表 → 全屏 → 点顶栏铃铛 → 点页面返回键 | Vela 自带 alerts 铃铛已被 `dsh-invest.outbox` 替换（整张图只剩一个「提醒」）；点开后是宿主页面栈里的消息页（`.dsh-invest-page-stack` + 返回键），空态有标题与说明；返回键回到图表；截图 `chart-outbox.png` |
| **设置里的数据与交易分区** | 打开图表 → 设置 → 确认没有「金融数据」→ 交易账户页看交易所连接 → 提供商配置页打开选择器搜索 binance → 选中 | 六个分区；交易账户页有交易所连接表单与已连接列表、没有保存 footer；选择器可搜索，选中后出现字段与「插件详情」入口；截图 `prefs-tabs.png`/`prefs-trading-tab.png`/`prefs-provider-picker.png`/`prefs-provider-selected.png` |
| **关于页的发布通道** | 打开图表 → 设置 → 关于 → 通道显示 `latest` → 切到 `next` → 刷新页面再进关于 → 切回 `latest` | 通道名就是 npm dist-tag（`latest` / `next`）；切换后标签立刻变；刷新后仍是 `next`（宿主落盘）；收尾切回 `latest`；截图 `update-channel-stable.png`/`update-channel-preview.png`/`update-channel-persisted.png` |
| **顶栏窄档折叠** | 打开图表 → 全屏（1200：面板开关在顶栏）→ 点「标的详情」开面板再关掉 → 收到 900（面板开关进「面板」菜单）→ 菜单点「交易」→ 收到 660（截图/画线工具/回放/布局也进菜单）→ 菜单点「布局」打开弹层 → 回到 1440 | 宽档 `.vela-widget-panels` 可见、面板入口隐藏；「标的详情」在指标右边、回放仍在指标左边（量坐标），点它开/关面板且按下态跟随，面板组里没有重复的详情开关；≤1000 面板开关隐藏、带面板图标+「面板」文字的入口出现；900/660 顶栏最右按钮不越过画布右边界（裁剪不报错，必须量）；900 的菜单行顺序固定为 标的详情/自选/交易/代码编辑器/叠加/数据窗口/对象树，660 时含回放/布局，点「交易」真开面板、点「布局」真开弹层；回宽档按钮全部回来；截图 `topbar-wide.png`/`topbar-detail-right-of-indicators.png`/`topbar-more-open.png`/`topbar-more-orders.png`/`topbar-more-tight.png` |
| **Pine 编辑器** | 打开图表 → 顶栏面板菜单打开 Pine → 清空编辑器 → 写一段脚本 → 添加到图表 → 下拉框选中它 → 改脚本等自动保存 | 添加后下拉框出现脚本、编辑模式隐藏「添加到图表」；停手后状态变「已保存」（前端引擎先校验再 apply）；截图 `pine-created.png`/`pine-saved.png` |
| **叠加 K 线** | 种一张贵州茅台（日线）+ 沪深300ETF 叠加的图 → 打开真实图表 → 「叠加」面板看到名称/代码、价格/涨跌/相关性/迷你走势 → 图左上角 legend 出现叠加行 → 「添加 K 线」搜中证500ETF → 设置弹窗里改名称、线型与颜色 → 移除一条 → 刷新页面 → 切深色 | 两条叠加在 `.vela-cell` 的 legend 里各占一行；面板行的 `data-symbol` 随添加/移除增减；标题来自目录、代码在副标题；读数（`candle-overlay-price`/`-change`/`-meta`）与 `-spark` SVG 出现；设置弹窗写回名称/线型/颜色并刷新后恢复；叠加与主图共用时间轴、各自的价格轴列可见；深色下 `data-ds-dark-theme` 生效；截图 `01-seeded-overlay.png`/`02-picker.png`/`03-two-overlays.png`/`04-after-remove.png`/`05-after-reload.png`/`06-overlay-editor.png`/`07-overlay-dark.png`/`08-two-legends.png` |
| **图表的手机 chrome** | 390×844（触屏）打开图表 → 打开标签菜单 → 打开布局弹层再点一次关掉 → 打开「更多」抽屉 → 点底栏标的格开切换标的搜索 → 压到 320、横屏 844×390、平板 768×1024 | Vela `data-layout=mobile` 且 topbar 退场、底栏出现；底栏有布局/回放/更多；布局弹层贴边、不出视口、不盖住底栏，再点一次能关；菜单行高 44；导航三个按钮 ≥48 且水平排列（图标上文字下）、设置与标签关闭 ≥40、底栏项 ≥44；搜索页行内「加入自选」收起后标的名 ≥150px、价格仍在（1440 上面板里它仍可见）；四档都没有横向溢出；桌面 1440 回归仍是 topbar + 左侧竖排导航（图标上文字下）；截图 `chart-mobile-390.png`/`chart-mobile-menu.png`/`chart-mobile-layout.png`/`chart-mobile-more.png`/`chart-mobile-symbol-search.png`/`chart-mobile-320.png`/`chart-mobile-landscape.png`/`chart-mobile-tablet.png`/`chart-desktop.png`/`chart-desktop-symbol-search.png` |
| **指标库宿主动作** | 读取宿主端点记录 → 通过 `POST /dsh-invest/actions/:name` 调 `indicator.search` → 取第一条 id → `indicator.get` | 返回 `ok:true`；搜索条目有中文名；源码含 `//@version=6`，sha256 为 64 位；不需要浏览器页面 |
| **详情页指标入口** | 行情页打开指数详情 → 详情图表顶栏点「指标」 | 使用与图表页相同的 `dsh-invest-indicator--picker`；弹窗只有「已在图上 / 热门 / 全部」三个视图，6 条原生指标；截图 `indicator-detail.png` |
| **指标选择器** | 打开图表 → 顶栏「指标」→ 热门 6 条内置 + 4 条官方 → 切全部看来源分组 → 搜 EMA → 添加内置指标 → 已在图上移除 → 收藏官方 EMA → 收藏 tab → 我的 tab（保存/删除）→ 指标库管理 → 390 页面栈 → 深色 | 5 个视图 tab；热门固定顺序；全部显示 249 条与内置/官方分组；添加后计数增加、移除后恢复；收藏后收藏 tab 只剩该条；我的能通过新建弹窗保存全局脚本、读出并删除；来源管理器分内置来源、第三方来源与添加来源，官方源只读并显示同步状态，Git 字段只在 Git 地址下展开；390 下来源行收成下拉且无横向溢出；390 / 320 下改成列表页与详情页，返回键回列表；320 下 5 个视图不裁切；768 平板与 844 横屏能打开；深色下主按钮文字可见；截图 `indicator-popular.png`/`indicator-all.png`/`indicator-tooltip.png`/`indicator-library-failed.png`/`indicator-added.png`/`indicator-favorites.png`/`indicator-mine.png`/`indicator-mine-edited.png`/`indicator-mine-empty.png`/`indicator-sources.png`/`indicator-source-preview.png`/`indicator-source-history.png`/`indicator-thirdparty.png`/`indicator-confirm.png`/`indicator-source.png`/`indicator-pine.png`/`indicator-mobile.png`/`indicator-mobile-filters.png`/`indicator-mobile-detail.png`/`indicator-mobile-320.png`/`indicator-mobile-320-detail.png`/`indicator-tablet.png`/`indicator-landscape.png`/`indicator-dark.png`/`indicator-detail.png` |
| **图表页回测** | 打开图表 → Pine 编辑器写一段带 `strategy()` 的脚本并添加 → 顶栏「回测」→ 清空日期 → 运行两次 → 点历史里的旧运行 → 切深色 → 收到 390 → 另开一张新图再打开回测 | 弹窗是宿主 modal；策略下拉列出脚本声明的名字；结果有收益率、期末净值、回撤、夏普、成交笔数、结算方式与净值曲线；两次运行各进历史，点旧运行仍读回明细；深色下卡片与日期框不再是白底；390 下按 设置 → 结果 → 历史 堆叠且运行按钮在视口内；新图没有策略时给出空状态、运行禁用；截图 `backtest-result.png` / `backtest-result-dark.png` / `backtest-result-narrow.png` / `backtest-empty.png` |
| **分时（Vela 原生）** | seed 一张 `sina.cn:sh600519` → 打开图表 → 点顶栏「分时」 | 图表在 Vela workspace 内切到 `priceStyle=dsh-intraday` + 1m；右轴涨跌幅、左轴价格、均价/昨收/量柱/事实条由 layer 画；K线动作出现；截图 `us31-intraday-vela.png` |





## 本地运行

前置：`dsh` 在 PATH、本机有 Chrome、能访问 Binance 公共行情端点（图表首屏）。
第二条故事里的「设置」会弹出首启的 API key 引导；`dismissStartupGates` 在每次 `reload`
之后负责关掉这些启动门，否则遮罩会让后续每一次点击都等满超时。

```bash
pnpm run build:all
DSH_E2E_PATH=e2e/packages/chart/01-tabs.spec.ts node scripts/e2e.mjs
DSH_E2E_PATH=e2e/packages/chart/24-layout-rename.spec.ts node scripts/e2e.mjs   # 布局菜单改名
DSH_E2E_PATH=e2e/packages/chart/16-intraday-vela.spec.ts node scripts/e2e.mjs # Vela 原生分时（新浪 A 股）
DSH_E2E_PATH=e2e/packages/chart/02-layouts.spec.ts node scripts/e2e.mjs   # 管理弹窗
DSH_E2E_PATH=e2e/packages/chart/04-mobile.spec.ts node scripts/e2e.mjs    # 手机/平板 + 桌面回归
DSH_E2E_PATH=e2e/packages/chart/06-vela-language.spec.ts node scripts/e2e.mjs  # Vela 跟随宿主语言
DSH_E2E_PATH=e2e/packages/chart/07-drawing-tools.spec.ts node scripts/e2e.mjs   # 画线工具开关
DSH_E2E_PATH=e2e/packages/chart/08-preferences-providers.spec.ts node scripts/e2e.mjs  # 设置分区
DSH_E2E_PATH=e2e/packages/chart/09-topbar-more.spec.ts node scripts/e2e.mjs            # 顶栏窄档折叠
DSH_E2E_PATH=e2e/packages/chart/10-update-channel.spec.ts node scripts/e2e.mjs          # 关于页的发布通道
DSH_E2E_PATH=e2e/packages/chart/11-nav-chart-switch.spec.ts node scripts/e2e.mjs       # 导航图表浮层
DSH_E2E_PATH=e2e/packages/chart/12-prediction.spec.ts node scripts/e2e.mjs         # 预测市场价格视图
DSH_E2E_PATH=e2e/packages/chart/17-polymarket-search.spec.ts node scripts/e2e.mjs  # 预测市场 Symbol Search
DSH_E2E_PATH=e2e/packages/chart/13-candle-overlay.spec.ts node scripts/e2e.mjs    # 叠加 K 线
DSH_E2E_PATH=e2e/packages/chart/14-pine-editor.spec.ts node scripts/e2e.mjs      # Pine 编辑器
DSH_E2E_PATH=e2e/packages/chart/19-backtest.spec.ts node scripts/e2e.mjs       # 回测对话框
```

`scripts/e2e.mjs` 会建临时 `DSH_HOME` + 临时工作区、注册核心包、起 `dsh web --no-open`，
再把带 token 的 URL 与工作区路径（`DSH_E2E_WORKSPACE`）交给 Playwright。
