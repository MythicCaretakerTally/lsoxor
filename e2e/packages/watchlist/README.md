# 真实 DSH 用户故事点击验证

这里存的是**在真实 DSH Web 页面上点出来**的回归轨迹，不是组件测试。
`scripts/e2e.mjs` 会：

1. 建一个**临时 DSH_HOME** 和临时工作区；
2. 把 `packages/dsh-invest`、`integrations/dsh-invest-provider-tencent-finance` 与
   `packages/dsh-invest-watchlist` 注册进 `web` profile；
3. 临时工作区的 `settings.json` 直接指向 **Binance 公共行情端点**
   （`https://data-api.binance.vision`）；A 股故事则走真实腾讯公开端点
   （`ifzq.gtimg.cn`）—— 真实 provider、真实 HostFeed、真实 1m/日线，不用本地模拟行情；
4. `dsh web --no-open`，把带 token 的 URL 交给 Playwright；
5. 按下面的用户故事逐条点击，截图存到 `artifacts/e2e/`。

## 用户故事与行为轨迹

| 故事 | 用户行为轨迹 | 关键断言 / 证据 |
|---|---|---|
| **US-1 打开自选并浏览行情** | 展开右侧栏 → 投资 tab → 左侧导航「自选」→ 输入 `BTCUSDT`/`ETHUSDT` → 添加 → 点行看概览 | 空态、两只行、真实价格/涨跌幅格式、`走势` SVG 面积图、实时/BINANCE、概览前收/开/高/低/量/额、没有“盘口”；`us1-market.png` |
| **US-2 管理自选** | 加 BTC → 重复添加 → 读提示 → 选中 → Delete → 取消 → Delete → 确认移除 | 重复不产生第二行；删除弹窗出现两次；取消保留、确认后回到空态；`us2-remove-confirm.png` |
| **US-3 排序 / 列 / 详情** | 加三只 → 点「涨跌幅」表头两次 → 列菜单关/开「走势」→ 显式勾上再取消「24H」→ 选中 → 概览/分时/派生 | `aria-sort` 降序/升序且行序改变；走势列真实消失/回来；24H 列隐藏后价格格仍显示涨幅（合并列读同一行 pct）；派生 tab 文案承认 48 根 1 分钟、没有“盘口”；`us3-detail.png` |
| **US-4 持久化与工作台** | 加两只 → 刷新页面 → 再看自选 → 输入框 `/watchlist` | 刷新后两行仍在；屏幕上同时有 tab 与窗口两个自选面；`us4-workbench.png` |
| **US-5 窄屏 / 主题 / 语言** | 1024 视口 → 切深色 → 切中文 → 切回英文 → 看表头 | 窄屏出现分组下拉且仍保留「走势」；深色背景不是白底；中文 `名称 / 代码`、`走势` 与英文 `Name / Code`、`Trend` 都真的切换；`us5-narrow.png`/`us5-dark.png`/`us5-chinese.png`/`us5-english.png` |
| **US-6 一万行长列表** | 分组栏 + → 导入 10k JSON → 滚到底 → 搜 `TST9999` | 元信息 `10000 只`；DOM 行数 `<60`；底部命中最后一只；搜索只剩一行；`us6-10k.png` |
| **US-8 批量加入** | 自选「+」→ 一次输入 BTC/ETH/SOL → 加入 | 一次加入 3 只且都出现在表格；`us8-batch-link.png` |
| **US-10 表格设置** | 加 BTC/ETH → 表格设置：列里开关换手并 Alt+↑ 排序 → 外观切单色/全名/symbol 面板/K 线配色 → 工具栏 Alt+↑ 再复位 → 自选分组里新建、选中、用文件选择器导入 TradingView 列表、设「首先打开」、刷新、把分组**拖到最前**（Alt+↑/↓ 作附加路径） | 添加列五段都在、`.hcg-column-resizer` 随可拖动列宽出现/消失、换手列真的多/少、设置列表与真实表头同序（含拖动后）；单色根类、详情提示随 symbol 面板显隐、K 线配色根类、无 funding 时开关禁用并有注解；工具栏与预览同序、复位回默认；导入提示 `2 added / 1 skipped` 且 AAPL 不入表、刷新后仍打开新分组、分组拖动顺序落进 `watchlist.json` 且刷新后下拉第一项就是它；`settings-columns-final.png`/`settings-appearance-final.png`/`settings-hotbar-final.png`/`settings-watchlists-final.png`/`settings-final.png` |
| **US-11 动态分组入口** | 分组下拉 → 新建动态分组 → 看自然语言问句/名称/模型；390 窄屏再走一遍；再切进一个动态分组，看工具栏的 + 换成设置 | 入口可点；宽屏弹窗走宿主 Modal（标题/说明/页脚），390 窄屏是页面栈的一页（有自己的返回，不再出 Modal）；模型来自宿主（或明确“没有可用模型”）；分组栏末尾的 + 一直可用；动态分组里工具栏的 + 是「动态分组设置」，点开是带预填的编辑表单（窄屏为整页）；第二行图标按钮同宽同距；`us11-dynamic-dialog.png`/`us11-dynamic-page-390.png`/`us11-dynamic-page-320.png`/`us11-dynamic-toolbar.png`/`us11-dynamic-settings.png`/`us11-dynamic-toolbar-390.png`/`us11-dynamic-settings-390.png` |
| **US-12 动态分组模型与刷新路径** | 用真实宿主模型创建动态分组 → 强制 `refreshMode=sql` 后离开再进入，自动跑一次 → 强制 `refreshMode=prompt` 后进入不自动跑，点刷新才更新 | `lastStatus=ok`、`refreshMode` 随文档保存、sql 路径进入即刷新、prompt 路径只手动刷新；`us12-dynamic-model-cycle.png`。**默认跳过**，需要真实模型凭据 |
| **US-14 标的详情主从布局** | 默认右侧栏加 BTC → 看右详情（Vela 顶栏的周期全 pin）→ 切 1h → 齿轮开 Vela 设置 → 工作台窗口加 BTC/ETH → 拖分隔条 → 390 视口点行 → 整页详情、下滑看 header 第二行变价格、横滑 tab 内容 → 切标的、上滑看 tab 条吸附 → 返回 | 默认侧栏（约 647）就有 `watchlist-detail-pane`；Vela 顶栏没有 symbol/layout，1D/1M 等支持周期都是 pinned chips，style/indicators 可用；切 1h 后 `data-period=60` 仍 ready；设置对话框有 Canvas/Scales and lines；窗口里拖动后详情变宽；窄面无分栏，整页 `data-variant="full"`，下滑后 `data-condensed=true` 且 header 第二行是价格+涨跌幅，横向 swipe 把 tab 从盘口切到资讯，tab 条吸在 header 下沿，返回后列表还在；`us14-default-sidebar.png`/`us14-dark-chart.png`/`us14-timeframe-1h.png`/`us14-chart-settings.png`/`us14-mobile-detail.png`/`us14-mobile-header-quote.png`/`us14-mobile-swipe-news.png`/`us14-mobile-chart-settings.png`/`us14-mobile-sticky.png`/`us14-wide-split.png`；深色下断言 K 线根背景不是白色，右轴/底部与图同色 |
| **US-15 自选分组 tablist 与管理页** | 直接 seed 两组两只（不依赖 catalog）→ 看顶部 tablist/第二行工具栏 → 切「核心持仓」→ 打开管理页（描述/动态标签/浏览天数）→ 分享 Menu → 分享图片 → 创建分组 Menu → 新建分组填名创建 | 顶部分组 tablist 一行、工具栏独立第二行；分组切换只留该组行；管理页显示描述、动态标签、浏览天数和今日涨跌；分享菜单有 Markdown/图片；图片浮层渲染长图头+行；新建分组是宿主弹窗（标题/关闭/页脚按钮），创建后切到新分组；`us15-group-tabs.png`/`us15-group-manager.png`/`us15-share-menu.png`/`us15-share-image.png`/`us15-create-menu.png`/`us15-group-dialog.png`/`us15-narrow-columns.png` |
| **US-24 分组页签右键菜单** | 直接 seed 两组两只 → 右键分组页签 → 看菜单与目标高亮 → 菜单里改名 / 上移 / 删除 → `Shift+F10` 再开一次 → 390 触屏长按 | 右键不切组、菜单首行是组名与成员数、被点页签有 `data-tab-menu-target`；改名写回页签；上移后页签顺序变化；删除先确认、确认后分组与成员消失；键盘打开后 Esc 关闭且焦点回页签；390 长按打开且卡片不出视口；`us24-context-menu.png`/`us24-rename-dialog.png`/`us24-delete-confirm.png`/`us24-keyboard-menu.png`/`us24-touch-menu-390.png`；深色一张 `us24-menu-dark.png` 需要宿主有设置入口（没有时跳过） |
| **US-28 导航自选浮层切组** | seed 两组两只 → 打开自选 → 悬停导航「自选」按钮 → 看分组浮层（含计数与平均涨幅）→ 点「趋势」→ 再悬停看选中态 → 点「全部」 | 浮层列出「全部/核心持仓/趋势」且计数与文档一致，每组带平均涨幅；点一行后浮层收起、分组页签选中该组、表格只剩该组的行；再悬停标出当前组；点「全部」回到两行；`us28-nav-groups-open.png`/`us28-nav-groups-trend.png` |
| **US-30 自选分时列 · A 股真实联网（新浪）** | seed `sina.cn:sh600519` → 打开自选 → 点行 | 宿主 `bar-quotes` 读新浪日线 + 1m（amount）；走势格价格线 + 虚线均价 + 零点虚线；`cellColors` > 2；截图 `us30-watchlist-sina-spark.png`/`us30-watchlist-sina.png` |
| **US-25 自选分时列 · 真实联网** | 空自选 → 加入 BTCUSDT → 真实 Binance 报价/1m | 宿主批量报价走 `bar-quotes`（读 1m，带 `spark`）；走势格出现真实价格线，线色取最后一点对昨收，并画零点虚线；`cellColors` > 2；截图 `us25-watchlist-spark-real.png`/`us25-watchlist-real.png` |
| **US-23 自选分时列** | 空自选 → 加入 BTCUSDT → 走势格（价格 + 均价） | 走势格画价格线、虚线均价与零点虚线；`spark;sparkAverage` 两段都到渲染层；推送帧不带慢字段时用一次 HTTP 快照补、之后不轮询；截图 `us23-watchlist-spark.png`/`us23-watchlist.png` |
| **US-16 详情图设置与画线工具开关** | seed 自选 510300 → 打开详情 → 点顶栏 Chart settings；再点右上角 Drawing tools | 设置对话框走 body 上的 dialogHost,完整落在视口内、面板不透明,不被固定高度 stage/页面 header 裁掉,Canvas / Up color / Down color 可见；默认隐藏左侧画线工具栏和撤销/重做,右上角按钮切换后一起出现;`us16-detail-chart-settings.png`/`us16-drawing-tools-shown.png` |
| **US-13 腾讯 A 股数据源** | 自选「+」→ 手动输入 `tencent:600519` → 加入 → 刷新确认落盘 → 点行 → 新 tab → Invest | 行上有 `TENCENT`、真实价格/涨跌幅（收盘后是 Stale，不是 `—`）；图表源为 `TENCENT`、标题 `600519`、有 K 线与成交量；`/sources` 里注册了 `tencent`；`us13-tencent-watchlist.png`/`us13-tencent-chart.png` |
| **US-7 投资 tab 里的富自选表** | 建 BTC/ETH → 切「投资」→ 打开图表侧栏「自选」→ 加 SOL → 点 ETH | 富表在图表侧栏出现；三行/走势；**header 只有标题与面板按钮(与订单/详情面板同为 32px)，分组栏和工具栏在 header 下方**；点 ETH 后图表标题变 `ETHUSDT 1h` 且源为 `BINANCE`，**标的详情画在自选面板内部**(`watchlist-detail-pane`，不再有 dock strip)；侧栏面板截图 `us7-invest-watchlist-panel.png`、`us7-invest-rich-table.png` |
| **US-19 自选文档变更推送** | 打开自选 → 跨两个 `refreshSec` 观察网络 → 直接改工作区的 `watchlist.json` | 初次读取后没有周期性的 `GET /watchlist`；mux 的 `watchlist` 订阅已连上；外部改文件后新分组「推送组」出现在 tablist，且只触发一次重读；`us19-document-push.png` |
| **US-20 手机上的自选主表** | seed 两只 → 390 触屏量工具栏/搜索/行高 → 长按一行 → 缩到 320 | 工具栏折行、每个按钮 ≥40px、搜索 16px/40px、分组页签与行高 ≥40px、长按开行菜单且不压进详情页、320 无横向溢出；1440 鼠标下工具栏仍是一行、控件 <36px；`us20-mobile-table.png`/`us20-mobile-row-menu.png`/`us20-mobile-320.png` |
| **US-21 弹层锚点** | 桌面逐个打开更多/筛选/列/行模式/分组新建/分享 → 量卡片 rect；390 与 320 再各来一遍 | 右侧触发器的卡片贴右缘、左缘不进负坐标、整卡在视口内；列弹层 portal 到 body，勾选框能接到点击(不被工具栏的 overflow 裁掉)；`menu-more.png`/`menu-columns.png`/`menu-group-create.png`/`menu-share.png`/`menu-more-390.png`/`menu-group-create-320.png`/`menu-rowmode-320.png` |
| **US-18 自选持仓页签** | 分组页签第二个固定项「持仓」→ 看两个组合的持仓分段 → 宿主推一帧新持仓 | 「全部」「持仓」在用户分组之前；按组合分段、同一 BTC 在两个组合各一行；持仓行有真实行情；push 后多出 SOL 行且不刷新页面；全程没有 `/dsh-invest/trading/portfolios` 的 HTTP 请求；`us18-positions.png`/`us18-positions-pushed.png` |

每个故事的 `beforeEach` 都会直接写一份空文档回到空态，所以故事之间
不靠执行顺序传状态；Playwright `workers: 1` 则是因为 DSH 本身是单进程单工作区。

## 本地运行

前置：`dsh` 在 PATH（`npm i -g @deepseek-ai/dsh@next`）、本机有 Chrome。

US-12 需要真实宿主模型凭据。显式打开（凭据只会复制到本次临时 HOME，退出即删）：

```bash
DSH_E2E_REAL_MODEL=1 DSH_E2E_REUSE_CREDENTIALS=1 \
DSH_E2E_PATH=e2e/packages/watchlist/12-dynamic-model-cycle.spec.ts pnpm run e2e:run
```

普通 `DSH_E2E_PATH=e2e/packages/watchlist` 会**跳过** US-12，不需要任何模型 key。

```bash
pnpm run e2e        # 构建 core/provider/watchlist/pine，然后跑 e2e/ 下全部故事（含交易）
DSH_E2E_PATH=e2e/packages/watchlist pnpm run e2e:run   # 只跑本目录这些自选故事
```

保留现场（临时 DSH_HOME / 工作区路径会打印出来）：

```bash
DSH_E2E_KEEP=1 pnpm run e2e:run
```

截图和 HTML 报告在 `artifacts/e2e/`（已 gitignore；CI 作为 artifact 上传）。
本地失败时会保留 Playwright trace；截图与 HTML 报告同在 `artifacts/e2e/`。
