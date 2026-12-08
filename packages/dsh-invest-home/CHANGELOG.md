# Changelog

## [Unreleased]

### Changed
- **`home.cards.list` 默认只回卡片摘要**：`id`/`local`/名称/启停/位置/跨度与可用性；
  dataset/scene/variants 与双语描述收进 `detail:"full"`，避免一页卡片把工具结果撑到截断。

### Added
- **首页新增「引导」tab（order 50）**：用 DSH 创造模式给投资面板加页面。三步操作 + 五条
  可整段复制的示例提示词（复盘页 / 公告标签页 / 持仓分布卡片 / 财务摘要页签 / 策略迭代循环），主按钮
  直接开一个创造模式任务；「在创造模式里打开」只预填提示词，发送仍由用户确认。部署
  没有 `uiWorkspace.startSession` 时退回复制提示词并在原地说明原因。
- 「今天炒什么」卡片与详情迁入首页：数据仍订阅 `home:today` 场景（东财要闻主源、新浪快讯第二源），
  卡片 id 为 `dsh-invest-home:today`；旧 `eastmoney:today` 与 viben 的残留实现删除。
- 右上角「消息」接核心 outbox：未读徽标 + `invest:outbox` 页面栈消息页
  （宿主持久化、IndexedDB 缓存）；原来的空态弹窗删除。
- 热榜类目扩到指数 / 加密 / 黄金商品 / 全球，并把 A 股跌幅 / 主力净流出与板块主力资金接进目录。
- 榜单目录增加宿主半：`dsh-invest-home:rankings` 控制 dataset 下发场景/ dataset 解析后的订阅身份、可用性与刷新下限；下游可用 `ctx.investHomeRankings.register` 注册新榜。
- 榜单帧写宿主 SQLite 快照缓存（复用卡片缓存表），切换榜单先画缓存再等第一帧；缓存键是解析后的 identity + 规范化参数，完整载荷缓存，分页参数各成一条。
- 二级类目与 chips 水平居中；tab 面板横向留白从 14px 收到 8px，不再用负 margin。
- 榜单只在可见时订阅（tab 活跃 + 类目选中 + 文档可见），移除了相邻类目预取。
- 榜单类目懒挂载，首屏只挂当前类目；新类目先骨架、再缓存、最后实时帧。
- 榜单显示设置：类目条右侧齿轮，逐类目/逐榜隐藏，localStorage 持久化。
- 榜单数据先 `peek` store、断线保留旧行标 stale、`retry` 走 `data.refresh`。


### Changed

- **窄屏 tablist 也铺满整行**：每个 tab 按内容分剩余宽度并保留 52px 下限；装不下时
  tab 条横向滑动，不再挤在左半行或压窄标签。
- **首页头部搜索改成核心通用 symbol search**：搜索输入框夹在头像与消息之间；宽屏开弹窗，
  窄屏压页面栈的 `home-search` 整页。面板复用自选「添加标的」的 `SymbolSearchPanel`
  （单选模式），点交易所行打开标的详情；目录/预热/会话头都走核心客户端。
- **窄屏搜索页把搜索框放进页头**：去掉独立标题，返回键与搜索框同一行；市场 tab（A 股 / 港股 / 美股 / ETF…）由数据源打平生成、单行横滑；右侧过滤从市场类型换成 **venue 单选 + 全部市场**；缺省图标按资产类别画（A 股 `A`、港股 `HK`、美股 `US`、ETF…）。
- **预测市场与股票行文案**：预测市场按 event 聚合，右侧列出 multi outcome 与概率；股票行优先显示名称；tablist 高度收紧。
- **跨源代码聚合**：`hk09988`/`09988`/`09988.HK`/`9988.HK`、`000002`/`000002.SZ` 先规范化再折成一行。
- **多市场预测事件**：outcome 文案取候选名，不再重复 Yes。
- **榜单场景的展示名改成界面路径**：`主页 > 榜单 > A股 > 涨幅`；场景选择列表里不再只写
  「涨幅」这种看不出属于哪一页哪一类的名字。
- **热榜重建为分类榜单页**（id 仍为 `hot`）：二级类目 A 股 / 板块 / ETF / 可转债 /
  期货 / 港股 / 美股 / 指数 / 加密 / 黄金商品 / 全球，每个类目下一条或多条榜；一条榜
  一次读完整、首屏 20 行、滚到底自动补到全部。新增 `dsh-invest-home.rankings` 席位：
  一条榜一个条目，描述符挂在注册组件的 `.ranking` 上（宿主 list 席位只保留
  options 的 id/order/priority）。东财、新浪各自注册自己的榜；同花顺人气、四家
  期货与 CoinGecko 三条币榜由首页客户端半注册（这些 provider 没有客户端半）。
- **原「热榜」tab 的卡片迁到发现面**：同花顺热榜、全市场龙虎榜、东财人气榜现在和别的
  发现面卡片走同一条注册路径；发现页热榜卡不再有「查看更多」，旧 `home:hot` 整页退役。
- **移除发现页的 7×24 资讯卡片**：发现页末尾本来就有同一条 `eastmoney:flash` 的无限加载
  信息流，卡片是同一份数据的第二遍。

- **卡片的失败态重做**：外框状态章把「离线」改成「读取失败」，并改用警告琥珀而不是
  涨跌红（这个界面里红/绿是涨跌方向）；body 不再画第二遍状态词，只给原因（最多两行）
  与「重试」。热榜的两张卡补上失败态与加载骨架 —— 此前它们在失败时只说「暂无数据」。
  12 张首页卡（本包两张 + 东财 / 腾讯 / Viben）共用同一套读法：左侧一道警告色状态轨，
  内容贴宽，不做卡片套卡片。

### Fixed

- **窄屏搜索选中标的**:详情页替换搜索页(过渡页),不再出现「打开详情又被退栈」。

- **热榜的标的行可点**：A 股人气（同花顺）、指数、加密三张榜，以及东财的板块/行业/概念
  榜，行点击打开对应标的详情。期货榜是具体交割月的合约（`IF2612` 这类），没有单合约
  venue，这些行保持不可点并把光标从 pointer 改回默认，不再假装能点。
- **卡片滚出视口后仍在订阅**：发现页与热榜页的卡片原来只认第一次进入视口，之后一直
  挂着 dataset 订阅。`useCardData` 改为双向跟随 IntersectionObserver：卡不可见就退订
  （已经画出来的画面保留，滚回来重新订阅），并去掉一屏预取边距 —— 不可见的卡不再
  订阅上游。
- **发现 tab 整页空白**：外壳不再把自己的 `renderSlot` 透传进发现面的 owner props。
  宿主把 owner props 排在 entry kit 之后，透传会顶掉发现面自己那一席的绑定（那里才
  声明了 `dsh-invest-home.cards`），卡片一渲染就抛 `slot ... not declared`，发现页只
  剩一个空面板。
- 卡片详情页的入口把外壳手里那份卡片视图一起带进页面参数：详情首帧不再因为自己
  那份布局快照未到而闪「暂无详情」；只带 `cardId` 的旧调用方在布局读取中显示
  「正在读取详情…」。

### Added

- **热榜 tab 回到首页，并与发现页成为同一个「卡片面」**（order 40）：同一套期望目录/
  宿主 join/布局持久化/自定义弹窗/masonry 容器，只是 `board = 'hotboard'`。布局库从
  「单行」扩成「按面一行」（旧单行库打开时原地迁移成发现页那一行）；布局控制 dataset
  与 `/layout`、`/reset`、`home.cards.*` 动作都接受 `board`（缺省 discover）。
  `home.sqlite` 里发现页与热榜的布局互不影响。
- 新增 `dsh-invest-home.hotboard`（single）与 `dsh-invest-home.hotboard.cards`（list）
  两个席位；热榜默认的两张卡（`dsh-invest-home:hot` 人气榜 / `dsh-invest-home:wire`
  7×24 快讯）由宿主半 `register({ board: 'hotboard' })` 注册元数据、客户端半注册组件。
  卡片 target 新增 `{ kind: 'stack' }`（「查看更多」→ 页面栈整页 `home:hot`）。
  `ctx.investHomeCards.features` 增加 `hotboard`。
- **tab 顺序改为 关注(10) / 推荐(20) / 发现(30) / 热榜(40)**：发现从 order 20 挪到 30。
- **内建「发现」页**（0.2.0 的主功能）：masonry 卡片网格 + 卡片详情栈 + 自定义布局。
  首页自己注册 `discover` tab（priority `-1`）；viben 包里同名的那条已在本批删除，
  本版起发现页只有这一份实现（viben 此后只保留关注 / 推荐两个 tab，热榜也回了首页）。
- **卡片两半契约**：host 用 `ctx.investHomeCards.register` 注册元数据（名字 / 跨度 /
  dataset / `target`），浏览器用 `dsh-invest-home.cards` 与
  `dsh-invest-home.card-details` 注册组件，按 `<plugin>:<local>` 对齐。可用性由宿主
  算（`no-provider` / `dataset-missing`），组件只画 body，五态视图 `HomeCardData`
  由核心 WS 推送。
- **10 张真卡、0 个占位**：Viben 的今天炒什么；东财的热门股票 / 热门板块 / 涨停聚焦 /
  暗盘资金 / 并购重组 / 财经日历（+ 静态入口数据中心）；腾讯的成交趋势与全球机会
  （后者数据来自新浪 `sina:global`）。每张都有宿主元数据、客户端组件、五态与
  （除数据中心外）自己的详情。没有数据源插件时仍画「待安装数据源 + 装哪个插件」，
  数据源注册了但组件没跟上时画「卡片组件未加载」—— 那是降级路径，不是本版留的空位。
- **布局持久化与并发**：`$DSH_HOME/invest/home/home.sqlite` 存 `{ id, enabled, span }`
  行；写入带 `baseRevision` 的 CAS（409 保留草稿），页面读布局只走控制 dataset
  `dsh-invest-home:layout`（WS，无地板/读缓存），写只有 `PUT /dsh-invest-home/layout`
  与 `POST /dsh-invest-home/reset`；`GET /layout`、`/health` 只给诊断。
- **自定义首页弹窗**：顺序 / 启停 / 单双列 / 恢复默认。保存发完整 order + 用户真改
  过的 per-card 补丁 + 保存那一刻的 revision；布局读不到时整份只读。
- **发现面替换与逃生口**：默认面 priority `1000`，下游更低 priority 可整页替换；
  `?dsh-invest-home=default` 是只活本次页面的逃生口。默认面抛错时回退到带可断言
  文案的占位，不把整页带走。
- **搜索改成跨来源的模态浮层**：默认来源是核心的目录索引，250ms 防抖、新查询 abort
  旧查询、不轮询；下游可用更小的 `order` 整条替换。状态 idle / loading / ready /
  empty / error / warming / unavailable 各有文案。首页对内建发现面的数据一律走
  `ctx.invest.data`（只有 subscribe / refresh / peek / status，没有 read）。
- 服务面 `ctx.investHome` 新增 `features`（`cards` / `cardDetails` / `surfaces` /
  `search` / `layout`）、`subscribeLayout` / `saveLayout` / `registerSearch`；旧
  `registerAccount` / `setDefaultTab` 不变。
- 对外类型产物：`scripts/build-types.mjs` 从 `src/index.ts` 与 `src/client/service.ts`
  emit `.d.ts` 到 `lib/`，`exports["."].types` / `exports["./client/service"].types`
  指过去，`files` 收 `lib/**/*.d.ts`。下游不再需要把首页源码目录当类型 ABI。

### Changed

- **搜索不再过滤当前 tab**：点击头部搜索打开模态浮层，输入即跨全部来源查一次；
  `Cancel` / `Esc` / 关闭键退出。切 tab 不再保留搜索词（浮层不属于某个 tab）。
- 发现页的滚动/焦点行为：push 详情时记录滚动位置，pop 后写回并把焦点还给打开它的
  卡片标题；`Esc` 只关栈顶，在别的 tab 里不监听。
- masonry 在窄容器里压成一列；卡片的 hover 与触控目标按容器查询与 `(hover: hover)`
  分开。
- **卡片的旧值阈值按 dataset 的有效刷新间隔推导**（3×，地板 15s）：`HomeCardView`
  带上核心已取过地板的 `minIntervalMs`，`useCardData` 据它推导 `stale` 阈值。60s
  轮询的日历 / 并购重组 / 今天炒什么 / 成交趋势不再在 15s 就被标成过期（此前每分钟
  有 45 秒把刚取到的数据说成旧的），新浪 10s 卡按 30s。

### 已知边界

- 卡片数据的「上/下/炸板」市场统计与板块排序不在首批载荷里（由东财 dataset 后续补，
  见其 CHANGELOG），首页不画没有的字段。

## [0.1.0] - 2026-11-16

### Added

- 新插件 `dsh-invest-home`：投资 tab 的「首页」一级页面（`home`，`order: 0`）。
  - 第一行登录头像 / 搜索 / 消息；第二行可被下游注入的 tablist；下面是 tab 详情。
  - 左右滑动切换 tab（pointer 手势，端点有阻尼），点标签与方向键走同一个选择状态。
  - tablist 上下滚动时粘滞在顶部；头部内容与光晕按不同比例跟随并把淡出进度写进
    CSS 变量（视差），滚动不触发重渲染。
- tablist 席位 `dsh-invest-home.tabs`：下游插件注册 `{ id, order, label, component }`，
  首页自己渲染；条目形状见 `src/client/tab.ts` 的 `InvestHomeTabProps`。
- 登录协议服务 `ctx.investHome`：下游插件注册 `getSnapshot / subscribe / AuthPanel /
  signOut / refresh`（AuthPanel 同时负责登录与注册），首页提供头像与账号面板外壳。
- 空态：没有 tab / 没有登录方式 / 登录不可用都有明确文案与下一步。

### Changed

- **布局修正(按 UI 评审)**：头图改 `border-box`(82→62px)；宽容器四个 tab 均分并
  对齐内容轴；tab/链接改用业务蓝与 `label-secondary`(亮色对比度 ≥4.5:1)；sticky 条
  改为不透明 + 可见分隔线；空态统一 radius 10、字重 500；去掉装饰用的语义红。
- **滑动改成一条可预览相邻页的 track**：视口用 `overflow: clip`（不是 hidden，避免
  浏览器把视口横向滚走后与 tab 条错位），翻页变量控制位移，非当前页 `aria-hidden` +
  `inert`。
- **搜索/消息移出文档流**：搜索原地替换导航行（Cancel / Esc 关闭），消息改成宿主
  `Modal`；删掉 `search.hint` / `messages.emptyHint`。
- **默认 tab 协议**：`ctx.investHome.setDefaultTab(id)`；Viben 提名「发现」。
- **tab 契约新增 `onSignIn`**：未登录的关注流可以就地给登录按钮。
- **账号面板改成宿主 `Modal` 弹窗**：portal 到 `body`、遮罩、只关最上层的 Esc、焦点
  归还都交给 `@deepseek-ai/dsh-client-ui-primitives`；首页只保留账号状态与认证面板
  内容，不再手画一层固定定位的卡片。协议里的 `LoginPanel` 改名 `AuthPanel`（登录与
  注册都由提供方渲染）。


---

📡 daily picks: [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
