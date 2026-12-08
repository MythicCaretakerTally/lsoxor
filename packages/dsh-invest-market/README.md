# dsh-invest-market

把**行情页**挂进核心 `dsh-invest` 的导航组（一级页面）：页头 + 粘滞分类条 + 十个分类
页（全球 / A 股 / 港股 / 美股 / 加密货币 / ETF / 期货 / 黄金 / 可转债 / 全部分类），
左右滑动或点分类切换。全球页是九格指数（亚太 / 欧非中东 / 美洲）、八格股指期货、
港美异动与财经资讯；**详情页**：A 股指数用腾讯指数 venue（`tencent.index`，K 线稳定）；
恒生/国企/恒生科技/道指/纳指/标普走腾讯的 `tencent.index.world`（仅日 / 周 / 月），
日经/富时/DAX/CAC 走东财的
`eastmoney.index.world`，九个指数都有 K 线；港美股个股走东财的 `eastmoney.hk.stock` /
`eastmoney.us.stock`，期货与贵金属走 `sina.futures`，可转债走东财股票 venue，
点开也都是图；ETF 用腾讯 venue + `market:etf` 模板（行情页自己的 ETF hero
与持仓 tab；核心 tab 只留 news/profile）。指数页与个股页共用
同一套 StandardLayout（header / 价格 / facts / 图表 / tabs），指数 facts 由
`tencent:index-quotes` 补上今开/最高/最低/昨收/成交额。

页头正中是**标的搜索**（与首页头部同一份 symbol search：宽屏弹窗、窄屏整页），
选中一个标的即打开详情。每个分类页底部有**「自定义布局」**：按分类列出模块（A 股按
当前分段），可以开关、上下排序、恢复默认；隐藏的模块连数据订阅都不发。设置存在浏览器
本地（`dsh-invest-market:modules:v1`），刷新后仍生效。

A 股页内分「大盘 / 板块 / 个股」三段（指数含分时、脉搏、涨跌分布、大小盘、涨跌停、
昨日涨停表现、资金、涨停、龙虎榜、排行、板块热力与热点）；港股/美股是分组报价板 + 涨跌榜（指数与个股点开都有 K 线），期货/黄金是分组报价板（同样有 K 线）；ETF 是一张行情板
（读数带 + 成交额/涨幅/跌幅切换，宽栏并排），可转债画三张榜，加密货币是总览 +
四张榜单，点一行打开 Binance 详情（有 K 线）。配了理杏仁
Token 时，A 股/港股/美股页会多一段「指数估值」（PE/PB/股息率 + 十年分位），ETF 页多
一段「ETF 概况」（类型 / 成立日 / 最新净值）。十个分类都有真实数据源。

装上它，投资 tab 的导航组里多一项「行情」；卸掉它，这一项消失，其它页面不受影响。

## 为什么是一级页面，不是第二个右侧栏 tab

核心的右侧栏 `invest` tab 里已经有一套导航组（首页/图表/自选/策略），子插件只需
`ctx.invest.nav.register` 加一项 —— 形状照宿主的 `sidebar.panellist`。给行情再开
一个固定 tab 会多出一层 tab 条，而且页面之间互相切走后没有常驻入口。所以它与
自选、资产同形。

行情页是「投资 tab 里的一个页面」，打开投资 tab 后点「行情」即可。要变成独立 tab
是另一个产品决定，不是这个包能偷偷加的。

## 数据从哪来

页面**不抓取任何上游**，只订阅 `ctx.invest.data.scene` 的场景推送（单源槽位也走
场景，选源、熔断、降级由核心记账）；每个场景由已安装的 provider 自荐，下表是它
当前的首选候选 dataset：

| 分区 | dataset | provider |
|---|---|---|
| 全球指数（九格） | `sina:world-indices` | `dsh-invest-provider-sina` |
| 股指期货（八格） | `sina:futures` | `dsh-invest-provider-sina` |
| A 股指数（4 个）与交易状态 | `tencent:index-quotes` | `dsh-invest-provider-tencent-finance` |
| 涨跌家数 | `eastmoney:breadth` | `dsh-invest-provider-eastmoney` |
| 两市成交额 | `tencent:turnover` | `dsh-invest-provider-tencent-finance` |
| 指数分时（画进指数卡） | `eastmoney:trends` | `dsh-invest-provider-eastmoney` |
| 个股排行 | `eastmoney:a-share-movers` | `dsh-invest-provider-eastmoney` |
| 板块热点 / 热门板块 | `eastmoney:hotspots` / `hot-sectors` | `dsh-invest-provider-eastmoney` |
| 主力资金 / 涨停池 | `eastmoney:capital-flow` / `limit-up` | `dsh-invest-provider-eastmoney` |
| 涨跌停情绪（涨停 / 跌停 / 炸板率 / 连板梯队 / 晋级率） | `eastmoney:limit-pools` | `dsh-invest-provider-eastmoney` |
| 全市场涨跌分布（13 档） | `eastmoney:distribution` | `dsh-invest-provider-eastmoney` |
| 大小盘对比（四个规模指数） | `tencent:size-style` / `eastmoney:size-style` | 腾讯 / 东财 |
| 昨日涨停表现（均值 / 中位数 / 晋级率） | `eastmoney:limit-pools`（昨日段） | `dsh-invest-provider-eastmoney` |
| 跨资产条（VIX / 美元指数 / 美债 10Y / WTI / 布伦特 / 黄金） | `cboe:vix` / `sina:cross-asset` / `fed:h15` | Cboe / 新浪 / 美联储 |
| 板块热力（行业 × 涨跌幅 × 主力净额） | `eastmoney:board-flow` | `dsh-invest-provider-eastmoney` |
| 两融（沪市官方，多源契约） | `market:a-share-margin` 场景：`sse:margin-trading` | `dsh-invest-provider-sse` |
| 龙虎榜（多源） | `market:a-share-lhb` 场景：`eastmoney:lhb` / `sse:dragon-tiger` / `tushare:top-list` | 东财 / 上交所 / TuShare |
| 港股（三指数 + 7 蓝筹 + 5 科技） | `sina:hk` | `dsh-invest-provider-sina` |
| 美股（三指数 + 7 龙头 + 5 中概） | `sina:us` | `dsh-invest-provider-sina` |
| 期货（股指 + 国债 + 国内商品主连 + 外盘） | `sina:futures` | `dsh-invest-provider-sina` |
| 黄金（伦敦/纽约/上海金银 + 黄金/白银 ETF） | `sina:metals` | `dsh-invest-provider-sina` |
| 可转债（成交额 / 涨幅 / 跌幅） | `sina:convertibles` | `dsh-invest-provider-sina` |
| 场内 ETF（成交额 / 涨幅 / 跌幅各前 10） | `eastmoney:etf-quotes` | `dsh-invest-provider-eastmoney` |
| 加密货币（市值 / 成交额 / 24h 涨跌） | `coingecko:top-coins` | `dsh-invest-provider-coingecko` |
| 加密市场总览（总市值 / 24h 成交额 / BTC 占比） | `coingecko:global-stats` | `dsh-invest-provider-coingecko` |
| 要闻 / 快讯 | `eastmoney:headlines` / `flash` | `dsh-invest-provider-eastmoney` |
| 指数成分股（详情页 tab） | `eastmoney:index-constituents` | `dsh-invest-provider-eastmoney` |
| 指数估值（A 股 / 港股 / 美股，需 Token） | `lixinger:index-fundamental` | `dsh-invest-provider-lixinger` |
| ETF 概况（类型 / 成立 / 最新净值，需 Token） | `lixinger:fund-profile` / `fund-net-value` | `dsh-invest-provider-lixinger` |
| 指数 K 线（A 股指数） | venue `tencent.index` | `dsh-invest-provider-tencent-finance` |
| 指数 K 线（港股 / 美股指数，仅日周月） | venue `tencent.index.world` | `dsh-invest-provider-tencent-finance` |
| 指数 K 线（日经 / 富时 / DAX / CAC） | venue `eastmoney.index.world` | `dsh-invest-provider-eastmoney` |
| 期货 / 贵金属 K 线（中金所、商品主连、外盘） | venue `sina.futures` | `dsh-invest-provider-sina` |
| 可转债 K 线 | venue `eastmoney.sh.stock` / `eastmoney.sz.stock` | `dsh-invest-provider-eastmoney` |
| 港美股个股 K 线 | venue `eastmoney.hk.stock` / `eastmoney.us.stock` | `dsh-invest-provider-eastmoney` |
| 港股 / 美股涨跌榜 | `eastmoney:hk-movers` / `us-movers` | `dsh-invest-provider-eastmoney` |

没装某个 provider 时，对应分区显示可重试的失败说明（不会永远转圈）；页面其余
分区照常。重开页面时分区先画上次的缓存帧（标「上次数据」），不先闪骨架。

`tencent:turnover` 是**逐日**序列（`{ points: [{ date, amount }] }`），不是盘中
累计。脉搏区取最后两个交易日，标「最新交易日 / 上一交易日」；盘中最后一根是当日
累计到此刻的部分成交额，所以「较上一交易日」会偏低。空序列画「暂无数据」，
不画 `0.00`。

## 版式

版式与 `dsh-invest-home` 同源（复制而非 import：子插件之间不横向依赖）：根节点是唯一
纵向滚动容器，滚动只写 `--market-scroll` / `--market-fade` / `data-scrolled`（见
`src/client/scroll.ts`），页头据此做视差与淡出；分类条粘在顶部；横向翻页由
`components/pager.tsx` 的指针/触控板手势接管。每个分类页自己订阅 dataset，壳只额外
订阅一条指数来回答「A 股现在是什么时段」。完整结构、懒挂载与覆盖矩阵见
`docs/market/13-market-layout.md`。

十个分类的覆盖度**按现有 provider 如实标注**：全球、A 股、黄金（伦敦/纽约/上海金银）
与加密货币（市值前 12）是完整面板；港股、美股、期货、ETF、可转债是部分覆盖 ——
页面画有代表性的那一批，覆盖度只落在分类徽标上。没有数据源时不画 0、不报错、
不转圈，只给缺口说明。

分区内部仍然**按自己的内容排版**，不共用一张「标题 + 灰盒子」：

| 分区 | 版式 | 为什么 |
|---|---|---|
| 全球指数 | 按亚太 / 欧非中东 / 美洲三组（名字 / 价格 / 涨跌药丸） | 同一交易时段自然落在一起；休市与「这一帧没有它」在行内小字标出 |
| A 股指数 | 四张指数卡：名字 + 涨跌 + 大号价格 + 分时面积图 | 分时与报价本来就是同一件事，不再单独占一个分区 |
| 市场脉搏 | 左：涨跌家数两端对峙 + 红绿比例条；右：成交额大数 + 日频柱 | 一个是比例，一个是时间序列，形状不同 |
| 涨跌分布 | 13 档柱形（红涨绿跌，柱高按本帧最大档归一），两端是下跌/上涨家数 | 三面数字只回答「涨的多还是跌的多」，分布才看得出是普跌还是二八分化 |
| 大小盘对比 | 四格规模指数（大盘/中盘/小盘/微盘）+ 小盘减大盘的差值 | 四个规模指数同刻比较，比一句「小盘更弱」可核对 |
| 涨跌停情绪 | 四个计数（涨停 / 跌停 / 炸板率 / 最高连板）+ 一条占比条 + 连板梯队柱 | 空间板行情与首板普涨是两种市场，只看涨停总数看不出来 |
| 昨日涨停表现 | 今日均涨 / 中位数 / 晋级率 + 涨跌平占比条 + 昨涨停计数 | 昨日涨停是打板情绪的 T+1 检验，和昨日涨停的「晋级/被埋」放在一起读 |
| 跨资产 | 六格：VIX / 美元指数 / 美债 10Y / WTI / 布伦特 / 黄金 | 风险偏好与商品/利率同屏；10Y 按收益率显示，变化用百分点 |
| 板块热力 | 行业板块网格，颜色深浅 = 涨跌幅（四档），格内带主力净额 | 排行榜回答「谁第一」，热力回答「整片市场长什么样」 |
| 主力资金 | 净流入榜（名次 / 名称 / 金额药丸 / 净占比） | 载荷是个股级的榜，不把榜单合计冒充全市场 |
| 涨停池 | 总数一行 + 连板池（名字带连板徽标；代码 · 封板时间 · 原因） | 涨停的关键信息是连板与封板时间，不是名次 |
| 个股排行 | 四张名次榜（涨幅/跌幅/净流入/净流出），名次徽标标方向 | 同一结构里的四种榜单，靠方向色区分 |
| 场内 ETF | 一张行情板：读数带（前 10 合计成交额 / 涨跌分布 / 领涨领跌）+ 四列榜单；窄栏用分段控件切换，宽栏三列并排 | 三张同样的灰卡在 640px 面板里会叠成 2000px 的重复列表，涨跌与金额也各占一行、横向对不齐 |
| 板块热点 | 两列热度带（行背景宽度 = 幅度，开方压缩） | 一眼看出「哪个板块最热」，不必逐行比百分比 |
| 热门板块 | 行业板块榜（名次 / 涨幅 / 领涨股或净流入） | 「哪个行业在涨、谁带的头」；与概念热榜并列 |
| 财经资讯 | 头条第 1 条导语化（带摘要），其余单行；快讯是时间轴 | 同一条载荷的两种读法 |

分时失败只让指数卡少一条曲线（卡片上写「分时不可用」，标题行给重试），
指数报价照常显示 —— 两条 dataset 各自独立。

## 数据态

每个分类页的每条 dataset 各自独立，且都有**可断言的完整状态面**：

| 状态 | 界面 |
|---|---|
| loading | 骨架行 + 可读的「正在加载」（屏幕阅读器可见）；只在该分区从未有过任何数据时出现 |
| live | 正常数据；交易中的分区不挂状态条，页头写着「交易中」 |
| cached | 「上次数据」—— 重开页面时先画上次的帧，WS 的新帧到了就覆盖 |
| stale | 「旧数据」—— 断线/上游失败时保留画面，不把已有数据换成错误卡；分区标题旁给重试 |
| empty | 「暂无数据」+ 一句解释（休市时换成「休市期间没有新数据」） |
| closed | A 股非交易时段：休市 / 午间休市 / 未开盘；数据照常显示，**整页只说一次**（不是每个分区挂一条）。全球资产按各自报价日期单独判断（新浪时间戳可能是交易所当地时钟或北京时间，任一等于今天就不标休市） |
| unavailable | 某个标的这一帧不在载荷里（全球资产还会按当地日期判断「那个市场休市」） |
| error | 「加载失败」+ 可重试按钮；只在该分区还没有任何数据时出现 |

页头不再提供整页刷新；每个分区自己的重试只重订阅对应的那一条。

## 缓存（重开不闪加载）

每个分类页第一次挂载都会订阅自己的 dataset，但**第一次渲染不等网络**：

1. **浏览器 IndexedDB**（`dsh-invest:datasets`，核心的 dataset 缓存）在页面启动时读进内存，
   重开页面（含整页刷新）先画上一次的数据。
2. **宿主 SQLite**（`$DSH_HOME/invest/cache/datasets.sqlite`）在冷订阅时回放一份
   `stale` 数据，进程重启、换浏览器后仍有旧值可画。
3. 收到新帧后按 `dataset + 规范化参数 + via + 版本` 合并；版本不符的旧帧直接丢弃。
4. 缓存只存成功帧；上次是空态/失败时重开重新等第一帧，不再缓存终态标记。

缓存只回答「上次看到的那一帧是什么」，**不**替代订阅、不轮询、不参与上游调度：
读不到缓存只是分区晚一点出数；写不进去只是下一次再带上。上限与版本判据在核心的
`dataset-cache-persistence.ts` 与 `snapshot-store.ts`；provider 升版后旧数据按版本丢弃。

没有 IndexedDB 或宿主缓存时退回「等推送」，页面其余行为不变。

## 点击与详情

点任何一张卡/一行都会进**整页详情**，走核心的页面栈（D-18，与首页的卡片详情同一条路）：
详情留在投资面板里、带返回键、Esc 可退，对话区与侧栏都还在。旧宿主没有
`pages` 时退回窗口级浮层（`instrumentDetail.open`）—— 宁可整窗，也不要「点了没反应」。
左栏全局面板（`pinToSidebar`）也走浮层：页面栈只画在右侧栏 tab 里（核心 D-18 的席位
约定），导航页从 `InvestNavPageProps.seat` 知道自己在哪个席位。

- **指数卡** → `template: 'index'`，带名称与报价 hint；「成分股」tab 由本插件经
  `ctx.invest.instrumentDetail.slots` 挂进去，数据是 `eastmoney:index-constituents`
  的 dataset 推送。名单是自选列表同款的两行版式（名称 + 代码·市场、权重条、
  30 行以上带搜索、滚动加载）；当前可见块再叠 `tencent:quotes` 的现价/涨跌幅
  （一块一次请求、5s 轮询；需要 `dsh-invest-provider-tencent-finance`，缺席时价格列只有 `—`）。点一行**压进页面栈**，返回回到指数页；浮层里没有
  栈可压，退回原地换标的。
- **ETF 榜单的行** → `template: 'market:etf'`（腾讯 venue 画 K 线）：详情页用自己的
  基金报价带 —— 交易所 / 基金类型 / 最新净值与溢价折价 / 今日区间 / 今开·昨收·振幅·成交额；
  「持仓」是默认第一项，核心 tab 只留资讯与简况（场内基金没有腾讯盘口，`core:depth`
  只会是一张失败卡）。净值与折溢价要理杏仁 Token，没有时整块不画。
- **ETF 持仓** → A 股持仓用 `tencent:` 打开并叠同一份可见块行情，美股持仓用
  `fmp:` 打开（FMP 暂无批量报价，只画权重）；与成分股共用同一份名单。
- **个股榜的行** → `template: 'stock'`，`tencent:<ticker>`。
- **板块热点** → `template: 'market:board'`（K 线 + 成员），`eastmoney.board:<BKxxxx>`。
- **全球指数** → 腾讯有 K 线的六个走 `tencent.index.world:<CODE>`，日经/富时/DAX/CAC 走
  `eastmoney.index.world:<CODE>`；两者都是 `market:index` 模板（报价 + 图）。
- **港美股** → 指数是 `tencent.index.world`（`hkHSI` / `usINX` 等），个股与涨跌榜的行走
  `eastmoney.hk.stock:<5 位>` / `eastmoney.us.stock:<TICKER>`；都是 `market:index`。
- **期货 / 贵金属** → `template: 'market:index'`，venue `sina.futures:<id>`；周/月线由
  provider 从日线聚合。黄金页的两只场内基金仍走 `market:etf`（腾讯画图、东财给持仓）。
- **可转债** → `template: 'market:bond'`，venue `eastmoney.sh.stock` / `eastmoney.sz.stock`；
  不挂研报/股东/资金流 tab（那些面只对正股有意义）。
- **全球资产**（首页的 `sina-global:` 七资产）→ `template: 'market:quote'`
  （只有报价，没有 K 线；报价 tab 画关键数字 + 日内区间）。
- 沪深指数的核心 tab（资讯/简况/公告/盘口）在**这个插件提供成分股时**被 tab filter 藏掉：
  东财/巨潮的 `accepts` 会把 `sh000001` 当成个股 `000001`，不藏会画成平安银行。
- **不点的**：资讯标题（外链，新窗口）。

## 交互

- 新闻标题有 URL 时是外链（`target="_blank"` + `rel="noreferrer noopener"`）。
- 没有下单：这是只读行情页（详情里的交易入口属于核心/执行器插件）；设置只到模块开关
  与顺序（每个分类页底部的「自定义布局」）。

## 样式与可达性

- 作用域 `.dsh-invest-market-*`；主题令牌都带 fallback；涨红跌绿与自选/K 线一致。
- 响应式走容器查询：区域网格 4 → 3 → 2 列，指数卡 4 → 2 → 1 列，排行 4 → 2 → 1 列，
  资讯两列收成一列；不用视口 media query。分类条在窄容器横滑（宽容器 ≥900px 才均分）。
- 涨跌色与卡片材质都从页根的一小组变量派生；页面之外（核心渲染的详情 tab）由同一组
  变量声明覆盖，换主题不需要逐个模块改。
- 触屏下按钮至少 40×40；所有按钮有 `aria-label`，状态与空态都有可断言文本。
- 时间/数字用 `Intl`，跟随宿主语言。

## 安装

```bash
pnpm add dsh-invest-market
```

然后把包内 `cordis.patch.yml` 插进 profile（`dsh.bundle.patch` 已声明）：

```yaml
- insert:
    - id: dsh-invest-market
      name: dsh-invest-market
```

同时需要至少装一个数据 provider（推荐 `sina` + `tencent-finance` + `eastmoney` +
`coingecko`；港股/美股/期货/黄金/可转债都来自 `sina`，ETF 来自 `eastmoney`，
加密货币来自 `coingecko`）。

## 许可

MIT。Lucide 图标随客户端产物分发，许可见 `THIRD-PARTY-NOTICES.md`。


## 详情 tab

行情页的指数/个股/ETF/板块/全球资产都能打开核心详情页。`market` 独占 tab UI，
provider 只提供 dataset：

- 指数：成分（`instrument:index-constituents` 场景：东财 / 中证 / 国证 / 新浪 / 理杏仁，由**核心**选源与回退）、估值；
- 个股：所属板块、资金流、研报、资金与股东（龙虎榜/两融/股东户数/分红/大宗）；基本面（估值 + `instrument:financials` 财务 / `instrument:dividend` 分红，理杏仁主源、TuShare 兜底）；
- ETF：持仓（天天基金 F10 / FMP，`market:etf` 模板默认第一项）、期权链（新浪近月）；
- 板块：成员；
- 全球资产：`market:quote` 模板 + 只读报价 tab。

每个 tab 共用 `src/client/detail-tabs/frame.tsx` 的四态外壳（loading / empty / error / unconfigured）。

**选源在后端**：同义源（如成分股的 5 家）由核心的场景运行时挑（打分、粘滞、熔断、
降级），客户端只订阅一个场景 id。这里以前有一个 `use-detail-sources.ts` 在浏览器里排
来源顺序 —— 那是错的位置，已删除。单源 tab 仍按 dataset 直连。
目录见 `docs/instrument-detail/tabs.md`。
