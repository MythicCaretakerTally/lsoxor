# home —— 首页用户故事

首页是投资 tab 的默认落点（`home`，`order: 0`）。这套故事覆盖「首页壳 + 发现卡片面 + 热榜分类榜单 + 下游注入的 tab」：
头像/搜索/消息、可注入 tablist、滑页/粘滞/视差、发现页卡片网格与详情栈、自定义布局、
热榜(二级类目 + 类目内榜单 chips + 滚动自动加载)、创造模式引导页、以及**每张卡片的详情页**。

上游是 `e2e/fixtures/mock-viben.mjs`（真实 HTTP，固定演示数据；`scripts/e2e.mjs` 把
Viben 的 `baseUrl` 指过去）与东财、腾讯、新浪、同花顺的公开端点。所以断言可以落到可读文案
与形状，但**不**绑定真实 Viben 部署的排序/计数，也不绑定某一刻的行情数字。

| 故事 | 用户轨迹 | 关键断言 | 截图（`testInfo.outputPath`） |
|---|---|---|---|
| `01-home` | 打开首页 → 切关注看登录 → 滑动切 tab → 滚动看粘滞/视差 → 宽屏 symbol search 弹窗 → 消息页空态 → Token Plan 用户名/密码登录与退出 → 窄屏再登一次 | 5 个 tab；匿名首屏先给内容；tab 条粘在顶部且头部淡出；symbol search 结果与登录态；消息是页面栈整页；深色/320 仍可读 | `home-top.png`、`home-scrolled.png`、`home-search.png`、`home-messages.png`、`home-login.png`、`home-signed-in.png`、`home-login-dark.png`、`home-login-320.png`、`home-dark.png`、`home-narrow.png` |
| `02-discover` | 进入「发现」→ 看 10 张真卡（今天炒什么来自东财要闻，第二源新浪；日历数据来源华尔街见闻；成交趋势来自腾讯公开日线；全球机会来自新浪/腾讯的全球快照）与 0 个非真卡位置 → 点卡片进详情 → Esc 返回 → 数据中心卡的入口/标题切到行情页 → 自定义首页关一张卡/下移 → 保存 → 刷新 → 恢复默认 → symbol search 弹窗 → 全部关掉看空态 → 深色/390 窄屏 | 10 张真卡 `data-available="true"` 且至少一张真的取到数据；0 个占位；今天炒什么的 6 行来自 `home:today`（东财要闻）；成交趋势卡挂上且有截图；全球机会卡挂上，就绪时七个资产 + 可读的数据来源标注（新浪或腾讯），详情七行；数据中心是静态入口（4 个入口、0 个标的行），入口与标题都落到行情页；masonry 是 grid 且末尾是「自定义首页」；保存后网格立刻变、刷新后仍在；symbol search 落到有行/空/错态之一；空态有出路；窄屏单列不横向溢出 | `us2-discover.png`、`us2-today.png`、`us2-today-detail.png`、`us2-turnover.png`、`us2-global.png`、`us2-global-detail.png`、`us2-calendar.png`、`us2-ma.png`、`us2-ma-detail.png`、`us2-detail.png`、`us2-data-center.png`、`us2-data-center-card.png`、`us2-data-center-page.png`、`us2-customize.png`、`us2-search.png`、`us2-empty.png`、`us2-dark.png`、`us2-narrow.png` |
| `04-ranking` | 进「热榜」→ 看二级类目（A股/板块/ETF/可转债/期货…）→ 点未挂载的可转债（懒挂载：骨架→缓存→实时）→ 可转债涨幅行（新浪公开端点，比东财榜单稳）→ 切「成交额」chip → 滚到底自动加载到全部 → 切 ETF/A股 → A股「人气」chip 点第一个标的行 → 返回 → 回可转债 → 深色/窄屏 | 类目条有 A股/板块/ETF/可转债；可转债行涨跌幅是形状、行数 ≥5；chips >1；滚动后行数 >20 且表尾说全部加载；切换类目/chips 有行；人气榜的标的行打开详情且标题含行内股票名；深色可读、窄屏表格不横向溢出 | `ranking-convertible.png`、`ranking-turnover.png`、`ranking-loaded.png`、`ranking-etf.png`、`ranking-a-share.png`、`ranking-row-detail.png`、`ranking-dark.png`、`ranking-narrow.png` |
| `05-card-details` | 发现页按顺序点开全部 10 张卡 → 每页详情首屏（页面自身可滚时再滚到底补一张）→ 数据中心卡进行情页后从导航回首页 | 10 张卡都点得开；详情都画出了内容；返回键退栈后回到网格；每页留图（含长页的 `-end`） | `card-<序号>-<card-id>.png`，如 `card-1-dsh-invest-home-today.png`、`card-9-dsh-invest-home-calendar.png`、`card-10-data-center.png`（长页另有 `-end`；结尾补一张 `card-9-dsh-invest-home-calendar-dark.png` 守住深色底） |
| `07-wide` | 1440 的右栏看两列 → 点右栏全屏键 → 窗口拉到 2400 / 3000 | 网格按**容器宽度**涨列：右栏 2 列、全屏 4 列、2400 六列、3000 八列；每一步卡片两两不相交、面板不横向溢出；末尾动作条收窄居中；信息流到位时是 ≥2 列的网格 | `us7-panel-2col.png`、`us7-wide-6col.png`、`us7-wide-8col.png` |
| `08-ranking-wide` | 1440 点右栏全屏 → 进「热榜」→ 可转债列表 → 拉到 1960 | 宽屏下 secondary 指标（成交额）可见；表格不横向溢出；1960 仍不溢出 | `us8-ranking-1440.png`、`us8-ranking-1960.png` |
| `09-search-page` | 390×844 触摸屏：点头像与消息之间的搜索输入框 → 进页面栈的 symbol search 整页 → 输入 → 点一只票 → 详情页 → Esc 回首页 | 搜索框与头像/消息同一行、夹在两者之间且宽度 > 首页 50%；搜索框就是页头（无独立标题，左侧返回键）；市场 tab（A 股/港股/美股/ETF…）单行横滑、高度 ≤40px；股票行主文案是名称；右侧 venue 单选含「全部市场」；`.adddialog.is-panel` 在页面里、没有遮罩/Modal；触屏不自动聚焦；选中后详情页替换搜索页（过渡页）；返回后焦点回到触发器 | `mobile-home-search-trigger.png`、`mobile-search-page.png`、`mobile-search-picked.png` |
| `10-scene-second-sources` | 逐个场景排除主源、钉住第二源 → 打开榜单/行情卡 | 宿主 `/scenes` 的 next 换成第二源；榜单出数且主列有值。⚠️ 隔离 e2e 里首页控制 dataset 不到页面，榜单会回落到主源，页面侧只有 `market:breadth` 是实际换源 | `<slug>.png`，如 `etf-amount-sina.png`、`breadth-tushare.png` |
| `11-ranking-layout` | 1960 宽进「热榜」→ 看类目条与表格几何 → 点最右齿轮 | 类目齐全（e2e profile 装了的源）；类目条在可用区水平居中；榜单根距面板左边 8px、表格只再缩进 ≤6px；齿轮贴右并能打开设置弹窗 | `ranking-layout.png`、`ranking-settings.png` |
| `12-page-stack-gesture` | 390×844 触摸屏：点开热股卡详情 → 从左缘右滑（不松手看跟手）→ 松手退栈 → 重开 → 从中间右滑不误触 → `history.back()` 退栈 | 跟手时 `data-dragging="true"` 且 sheet 右移、页面仍在；松手后整页层消失、底页不再 `inert`；非左缘手势不退栈；浏览器后退退栈 | `mobile-swipe-following.png` |
| `13-search-tabs` | 1440 打开 symbol search → 看市场分类 → 切「港股」→ 切「大宗商品」 | 分类是 A 股/港股/美股 各一席，没有「港美股」「股票」兜底席；港股 tab 的 `/catalog/search` 源子集含 `tencent.hk` 而不含 A 股的 `tencent`；大宗商品 tab 按行把 `sina.futures` 的商品行与期货行分开 | `search-tabs-split.png`、`search-tabs-hk.png`、`search-tabs-commodities.png` |
| `14-login-narrow` | 390×844 触摸屏：点头像 → 登录/注册弹窗 → 深色 → 320 回归 → 登录 → 退出 | 卡片 ≤342、正文 >260；输入框 16px 且 ≥40px 高；主操作 ≥44px、注册入口是 ≥40px 的带边框次级按钮；320 注册入口仍在视口；无横向溢出；登录后退出键铺满、退出回到匿名 | `us14-login-390.png`、`us14-login-390-dark.png`、`us14-login-320.png`、`us14-signed-in-390.png` |
| `15-guide` | 进「引导」→ 看三步与五条示例提示词 → 复制第一条 → 深色 → 390 窄屏 → 点「在创造模式里新建任务」 | 3 步、5 条示例；策略迭代示例含最大回撤与夏普；第一条含位置与验收；剪贴板是整段提示词且原地显示「已复制」；深色可读；390 下动作按钮铺满、不横向溢出；新任务输入框里是开场提示词 | `guide.png`、`guide-loop.png`、`guide-dark.png`、`guide-narrow.png`、`guide-creator-task.png` |


## 跑

```bash
# 第一次/改过 src：先构建（会重建所有包的 lib/）
DSH_E2E_PATH=e2e/packages/home pnpm run e2e

# 已构建过，只重跑
DSH_E2E_PATH=e2e/packages/home/02-discover.spec.ts pnpm run e2e:run

# 只跑一条标题
DSH_E2E_GREP='US-2' pnpm run e2e:run
```

**需要公网**（东财的排行榜/涨停池、腾讯的日线、新浪的全球快照）。没有网络时真卡会
落到 `data-card-state="error"`，`02-discover` 会在「十张真卡至少一张取到数据」处
失败 —— 那是数据面的失败，不是布局的。
数据中心卡本身不需要网络（没有 dataset），但它切到的行情页会自己取数。
关注/推荐两个 tab 的数据走 Viben mock；首页账号(头像与登录弹窗)由 Token Plan 的 mock 提供
(`e2e/fixtures/mock-token-plan.mjs`,用户名与密码都是 `e2e-token-plan`)。今天炒什么卡与其余真卡一样走公开端点。

## 已知边界

- 卡片五态里的 `loading` / `error` / `stale` **不**在 e2e 里造（要上游时序或失败注入）：
  五态分派在首页与东财的 vitest 里，e2e 只证明真页面上用户看得到什么。
- 自定义弹窗的**只读态**（布局同步不可用）同样需要注入失败，e2e 只覆盖可写路径。
- 搜索只有在目录索引已经建好时才会出结果；刚启动的运行多半是
  `warming`/`empty`，所以故事接受这三种落定状态，命中时才顺带点开第一条。
- 本目录已登记进 `.github/workflows/e2e.yml` 的 `SUITES`（id `home`）与
  `e2e/README.md` 的套件表。CI 的 push/PR 默认集仍只跑 `watchlist`;手动 `all`
  或 `home` 才会跑这里。
