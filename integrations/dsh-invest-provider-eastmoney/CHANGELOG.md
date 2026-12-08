# Changelog

## Unreleased

- **「今天炒什么」卡迁到 `dsh-invest-home`**：卡片/详情、文案与样式由首页拥有；本包只保留
  `eastmoney:headlines` 数据与 `home:today` 场景绑定，`eastmoney:today` 卡片不再注册。

- **`eastmoney:movers` 更名为 `eastmoney:a-share-movers`**：四张 A 股个股榜的 id 与新浪同义源 `sina:a-share-movers` 对齐；场景 `market:a-share-movers` 的候选顺序不变。

- **新增 `eastmoney:pledge`**：中国结算周度股权质押统计（东财转口）。两个入口：
  `ticker` 读该股历次统计，`date` 读该统计日全市场（缺省最近一期，按质押比例降序取前 N）。
  `ticker` 与 `date` 同时给是 `bad-args`；北交所不在中国结算统计里 → `not-covered`；
  非统计日的空结果是 `not-covered`，不是源坏了。无限售 + 限售 ≠ 合计时折 `upstream-error`。
  此前免费口径的质押只有理杏仁（要 Token）。

- 湖日历补齐 1990–2023 的沪深休市日，周末从 1990 生成到 2030；`firstDay` 按交易所分开（沪 1990-12-19 / 深 1991-07-03 / 北 2021-11-15）。A 股全历史回填不再对早期休市窗口逐标的取空页。


- **history-only venue 补静态目录**：`eastmoney.index` / `eastmoney.board` /
  `eastmoney.world` / `eastmoney.hk.stock` / `eastmoney.us.stock` 各自挂上一份写死的
  港股/美股目录改为 `clist` 全量（`src/host/overseas-catalog.ts`）；指数/板块/全球指数
  仍是策展静态表。
- **指数榜的行可点**：`eastmoney:index-quotes` 的四行按 `ticker` 映射到
  `tencent.index:{sh,sz}<code>`（模板 `market:index`），点击打开指数详情；K 线与
  行情页四个指数同源。
- **板块榜的行可点**：涨幅 / 行业热点 / 概念热点 / 主力资金四条板块榜按 `code` 映射到
  `eastmoney.board:<BKxxxx>`（模板 `market:board`），与发现页板块卡走同一个板块详情。

- **首页卡片失败态重做**：body 只答「为什么没有数据」（两行以内）并给「重试」，
  状态词交给外框状态章；配色从涨跌红换成警告琥珀，不再套第二层卡片框。详情页共用同一块。

- **首页卡片的过期提示统一交给外框状态章**：热门股票 / 热门板块 / 涨停聚焦 /
  今天炒什么 / 财经日历 / 并购重组，以及三张名单卡与四张信号卡，都不再在 body
  画「行情可能已过期」；详情页保留这句（详情没有状态章）。
- **宿主没注入 `useQuoteBatch` 时卡片退回 dataset 价格**：热门股票与涨停聚焦此前直接调用
  props 里的批量报价 hook，旧宿主/直挂渲染路径没有它，一次空调用就让整块发现面回退成
  默认占位。现在缺这个 hook 时只少一层实时覆盖，页面照常画。
- **目录一次多取**：`clist` 的 `pz` 从 100 提到 1000，翻页步长改成「按上一页真实行数
  自适应」。上游把 `pz` 夹小时不再把目录截断在 100 条，也不会按请求值算 offset 漏行；
  `total` 只在比这一页大时才当权威（夹小时它会跟着报成页大小）。五个市场的目录从
  70 次请求降到约 8 次（sh.stock 3 / sz.stock 4 / 其余各 1）。
- **出站按主机节流 + 封禁退避**：新增 `host/pacing.ts`，K 线 / 分时 / 目录 / 详情 / 轮询 /
  湖驱动共用一条闸。突发 5 发、稳态 2 发/秒（≤120 发/分钟）；一次暂时性失败后该主机
  退避 10s 起翻倍、封顶 10 分钟，退避期内请求不发出，直接给 `rate-limited`
  「东方财富接口正在退避（<主机> 疑似限流/风控），约 N 秒后自动重试」。原先只靠核心
  `OutboundGuard`（host+pathname、2s→60s）：粒度太细（K 线/分时/目录各退各的）、时长
  远短于一次封禁。2026-11-27 本机实测 5 秒内 59 枪到 push2 后，push2his 从 21:32 起整片
  `Empty reply`，而界面每轮只看到「上游连接失败」。超时不算封禁（链路慢 ≠ 对端在拒）。
- **财经日历的事件标题可点**：上游给了原文页（华尔街见闻 `uri`）时标题是链接，新标签页打开；
  非 http(s) 的 uri 丢弃。载荷新增 `CalendarRow.url`。
- **财经日历显示前瞻**：载荷新增 `CalendarRow.foresight`（上游 `foresight`，去空白）；卡片只画
  第一条有前瞻的行的正文（截两行，首行常常没有），详情每行都画。
- **并购重组卡显示上市公司**：载荷新增 `MaRow.listedName`（`SNAME`）；卡片与详情在标的下方
  画「上市公司 名称 代码」按钮，点进该标的详情。交易标的仍不挂动作 —— 它未必是上市公司。
- **热门板块的行可点**：卡片与详情的板块行都是按钮，点进 `eastmoney.board:<BK>` 的板块
  详情（K 线 + 成分股），与整卡点击进卡片详情分开；板块名随行带进 header。之前行内没有
  动作，只有整卡点击。
- **今天炒什么卡的标题可点**：每条要闻的标题在有原文地址时就是链接（新标签页打开
  东财原文），点标题不再先进详情栈；没有地址的行仍是纯文本，照旧整卡点击进详情。
- **个股分时**：新增 dataset `eastmoney:symbol-trends`（`{ ticker }` → 当天价格 +
  均价 + 昨收，A 股/港股/美股，`trends2` 的 `ndays=1`），并在个股/ETF 详情页注册
  「分时」tab。与自选详情那条用 1m 收盘连点画的分时不同，这条有上游的 `f58` 均价
  与昨收基线。美股按 `105/106/107` 探交易所，A 股按代码段定沪深；折叠不出 `secid`
  的代码给 `not-covered`，空 `trends` 是合法空页（「今日暂无分时」）；`EASTMONEY_TRENDS_ORIGIN`
  是 e2e 替身用的端点接缝。
- **分时按分时图的画法重做**：纵轴以昨收为中轴（上下等距，涨跌方向可直接比）、横轴按
  交易时段铺（A 股 240 / 港股 330 / 美股 390 分钟，上午十点只画左边四分之一）、左右
  分别给价格与涨跌幅刻度、底部时间刻度、价格区下方两成是分钟量柱；图按详情正文区的
  剩余高度伸缩（dock 里不需要滚动才能看到刻度）。
- **首页热门股票卡收窄**：默认跨度改为 1 列，去掉行内涨跌条；行内只留 排名 /
  名称+代码 / 价格 / 涨跌幅，单列宽度也放得下。
- **首页主力资金卡收窄**：默认跨度改为 1 列，去掉行内的发散条；卡片改成与详情同源的
  表格（表头 + 名称+代码 / 涨跌幅 / 主力净流入 / 主力净占比，subgrid 共享列宽所以对齐），
  底部加「查看更多」进详情，行内仍进标的详情。卡片 body 里重复的「行情可能已过期」
  也去掉了 —— 外框右上角的状态章已经说明缓存/过期。
- **补 `ticker` 通道**：五个 A 股 venue 都提供 `ticker`（个股 + ETF），读
  `push2/stock/get` 的报价字段；与只给 ETF 的 `orderbook` 分开 connKey，一条盘口
  订阅不会把 ticker 一起拖垮。ticker 5s、盘口 3s。
- **行情快照补 `fltt=2&invt=2`**：不带上游按 `f59` 给整数（`f43=146900`、
  `f170=-40`），价格与涨跌幅会被放大 100 倍。

- 分钟线补齐：A 股 / ETF 的 `1m` 改走 `trends2`（上游 `kline` 没有 1 分钟序列），
  港股的 `5m/15m/30m/1h` 走 `kline` 的 `klt`，港美股再各加一条 `1m`（`trends2`，
  最近 5 个交易日）。美股仍然**没有** 5–60 分钟 —— 上游没有，周期表里不声明。
- `beg`/`end` 改按**市场本地日期**计算。原先是 UTC 日期，美股晚上 22:00 ET 已经是
  UTC 次日，分钟窗口翻到当天会被上游裁掉，表现为「翻页翻到当天就空」。
- 窗口内没有交易日现在是**合法空页**（`{ bars: [] }`），不再折成错误 ——
  错误会杀掉图表的回溯分页。

- 新增 history-only venue `eastmoney.world`：海外指数 K 线走 `push2his` 的
  `100.<CODE>`（日经 `N225`、富时 `FTSE`、DAX `GDAXI`、CAC `FCHI`）。与
  `eastmoney.index`（`1.`）/ `eastmoney.board`（`90.`）分开三个 venue，避免
  两种代码形状挤进同一个符号 matcher。行情页的日经/富时/DAX/CAC 详情因此有图。
- 新增 history-only venue `eastmoney.hk.stock`（`116.<5 位代码>`）与
  `eastmoney.us.stock`（美股按 `105/106/107` 依次探测交易所，命中后进程内记住）：
  港股/美股页的个股与涨跌榜因此也能画日线。两只都只做日/周/月。

- 首页卡片详情重做：**财经日历**与**并购重组**从 6–8 列桌面表格改成与卡片同源的
  时间轴（修掉日历日期/时间粘连、表头互压，以及并购日期被截断）；**今天炒什么**
  标题即原文链接、去掉每行「查看原文」、摘要里与标题重复的【…】不再画第二遍；
  **热门股票 / 主力资金 / 涨停聚焦**的代码压到名称下面、涨跌幅去掉淡底胶囊、列距
  加大；**热门板块**详情去掉行底强弱条；连板 1 板写「首板」而不是「1 boards」。

- 新增 `eastmoney:index-quotes`：上证/深证/创业板/科创 50 的指数快照（`ulist` 一次请求），
  载荷与腾讯 `tencent:index-quotes` 同义，并通过 `provideSceneBinding` 自荐
  `market:a-share-indices@1` —— 行情页的 A 股指数场景由此有了真实第二源。

- 承接首页「今天炒什么」卡：数据用 `eastmoney:headlines` 要闻头条（卡片 id `eastmoney:today`），Viben 只保留登录；`eastmoney:capital-flow` 的展示名从「暗盘资金」改为「主力资金」，与取数口径一致。

- 首页七张卡的视觉重做：表头/行分隔、前三名序号牌、涨跌幅胶囊、板块相对强弱条、
  涨停数大字与连板胶囊、日历日期牌、并购时间轴、数据中心四宫格图标入口；只改
  结构与样式，数据解析与文本不变。热门股票改成带涨跌条的热度榜（前三名加重、
  行内带代码与成交额）；热门板块改成领涨摘要 + 相对强弱条；涨停卡加入连板
  梯队；暗盘资金改成净流入/流出摘要 + 发散条。表头与每个数据行改用同一个 subgrid 列宽，
  涨跌幅/连板/时间列右对齐；行距与卡片内边距收紧。日历/并购详情的列宽从 `em`
  改为固定像素，表头字号小于数据行时列边界不再漂移。

## 0.3.0 - 2026-11-18

- 首页发现页：注册七张卡（热门股票 / 热门板块 / 涨停聚焦 / 暗盘资金 / 财经日历 / 并购重组 /
  数据中心）与六个详情组件到
  `dsh-invest-home.cards` / `dsh-invest-home.card-details`，宿主元数据走
  `ctx.investHomeCards.register`。卡片只画 body（标题/状态点/整卡点击归首页外框），
  数据走 `dataset` 推送，五态分派与行内动作复用 `cards/common.tsx`；暗盘资金卡画
  6 行主力净流入榜，行点进标的、整卡进详情；财经日历卡画 6 个**即将发布**的事件（日期/时间、
  事件、重要度、地区、公布值/预期/前值，值已拼上上游单位），没有标的行，整卡进详情，
  卡片与详情底部标注「数据来源：华尔街见闻」；并购重组卡画 6 个最近披露的事件（日期、
  交易标的、买方、进展、金额），没有标的行（并购标的未必上市），整卡进详情；数据中心是
  **静态入口**卡（没有 dataset），卡片 body 只画公告/研报/数据/资讯四个按钮，整卡与入口都
  切到行情页（`market`），没有详情组件。
- 新增 `lake` 切面：场内基金**日线**进湖（市场类型 `etf`，`fqt=1` 前复权，只存已收线
  的 bar，整日口径日历）。此前 ETF 日线不进湖 —— 离线/重启后自选没有历史。
  周/月不进湖：那是上游聚合口径，与日线混存会出现两套数。

- 新增行情侧栏/9 工具用的 6 个 dataset：
  - `eastmoney:breadth` → `{ rising, falling, flat }`（沪深两市涨跌家数）；
  - `eastmoney:movers` → `{ gainers, losers, netInflow, netOutflow, unavailable }`（四张个股榜）；
  - `eastmoney:hotspots` → `{ industry, concept, unavailable }`（行业/概念板块）；
  - `eastmoney:capital-flow` → `{ rows: [{ ticker, name, price, changePct, mainNet, mainPct }] }`
    （主力净流入榜 `fid=f62`，`f62`/`f184` 映射为净额/净占比；首页「暗盘资金」卡）；
  - `eastmoney:calendar` → `{ rows: [{ date, time?, event, importance?, country?, previous?,
    forecast?, actual? }] }`（华尔街见闻 `macrodatas`，北京时间今天 00:00 起 7 天，返回前
    过滤已发布、升序；`previous/forecast/actual` 已拼上上游 `unit`，全天事件不出现 `time`；
    首页第五张卡；60s 轮询；卡片/详情标注数据来源）。上游**只有一个公开主机**，网络/5xx
    的镜像重试只是留给以后加镜像的降级接缝，不是当前的双活保证；
  - `eastmoney:ma` → `{ rows: [{ date, code?, name, acquirer?, progress, amount?, industry? }] }`
    （东财数据中心 `RPTA_WEB_BGCZMX`，按披露日期降序；`name` 是交易标的、`code` 是事件所属
    上市公司、`acquirer` 是买方；`amount` 只对人民币交易输出，上游 `JYJE` 是万元、host 已
    乘 10^4 换算成元，外币不输出；首页第六张卡；60s 轮询；`datacenter-web` 与旧域名
    `datacenter` 互为网络/5xx 镜像 —— 两台都在东财 WAF 后面，是 failover，不是独立双源）。
  - `eastmoney:headlines` / `eastmoney:flash` → `{ items: [{ id, title, time, summary, url? }] }`
    （`newsapi` 的 column 101/102，解 `var ajaxResult={…}`）。
  轮询节奏：首页榜单 5s、财经日历/并购重组 60s、涨跌家数/排行 30s、板块热点/资讯 60s；多张榜用 `Promise.allSettled`，
  缺一张只记 `unavailable`，全失败才抛 `upstream-error`。
- 新增 `dataset` 面（`ctx.invest.provideDatasets`），首批三个榜单：
  - `eastmoney:hot-stocks` → `{ rows: [{ ticker, name, price, changePct, turnover }] }`（涨幅榜，一次 `clist`）；
  - `eastmoney:hot-sectors` → `{ rows: [{ code, name, changePct, leader?, inflow? }] }`
    （行业板块；`inflow` 来自 `f62` 主力净流入）；
  - `eastmoney:limit-up` → `{ count, rows: [{ ticker, name, price, changePct, streak?, time?,
    reason?, industry? }] }`（涨停池；`count` = `data.tc`，`time` = 首次封板 `HH:MM:SS`，
    `reason`/`industry` 来自 `hybk`；`date` 缺省北京时间今天）。
  每次 `read()` 一次上游请求，不翻页；不再有跨 dataset 的串行闸（核心按 key 单飞 + 5s 地板）。
- 空就是空：`data:null` / 空 `diff` / 空 `pool` 返回 `{ rows: [] }` / `{ count: 0, rows: [] }`；
  `diff`/`pool` 结构不对、或上游自报还有行却没有行集合，折成 `upstream-error`。
  429 折成 `rate-limited`；网络失败与 5xx 按 `CATALOG_HOSTS` 换镜像主机（429 不换）。
- 市场级 `up/down/broken` 统计与 `hot-sectors` 的 `sort` 参数不在首批载荷内，留待后续数据扩展。

## 0.2.0 - 2026-11-16

- 增加 `locale/en.json` 与 `locale/zh.json`:插件页「包含的组件」里这一行的开关标题与
  说明改成可读文案(缺元数据时 DSH 会回退成包名)。

- 详情面板扩到**场内 ETF**（代码段 5/15/16/18）：
  - `profile` 返回基金资料（基金概况/费率/规模/折溢价），不复用公司 F10；
  - `depth` 返回东财行情快照五档（份为单位，`Asia/Shanghai`）；A 股盘口仍由腾讯
    provider 负责，本 provider 对 A 股的行为不变；
  - ETF 新闻沿用同一个东财搜索端点（按代码检索）。
- 注册 `eastmoney:stock` 详情 provider：A 股个股新闻与 15 段 F10
  （公司概况/发行/板块/题材/财务/预测/观点/股东/分红/主营/评述/公告/简介/
  经营范围/特色指标）；东财请求串行 1s + 抖动，可选段失败降级为 `warnings`。
- 声明 A 股交易时钟（`Asia/Shanghai`，09:30–11:30 / 13:00–15:00）；并声明 2026 年沪深交易所休市日。


## 0.1.0

- 首个版本：注册 venue `eastmoney`（场内 ETF）。
- 目录：`clist` 四个场内基金板块（沪/深 ETF、沪/深 LOF），`type: etf`，
  只收场内基金代码段。
- K 线：东财 `kline/get` 前复权，支持 `1/5/15/30/60/D/W/M`。
- 形状不对的 ticker 在请求前折成 `not-covered`，不打上游。


---

📡 daily picks: [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
