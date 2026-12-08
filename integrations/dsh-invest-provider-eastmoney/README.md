# dsh-invest-provider-eastmoney

把**东方财富的场内 ETF 目录与前复权 K 线**注册进核心 `dsh-invest` 的微内核。

装上它，核心就多出四样东西：

```text
图表:  EASTMONEY.SH.ETF:510050  (深市 EASTMONEY.SZ.ETF:159915；北交所 EASTMONEY.BJ.STOCK:830799)
搜索:  场内 ETF 目录（约 1000 只，按 `type: etf` 归到 Vela 的 ETFs 页签）
首页:  发现页八张卡（并购重组 / 数据中心 / 风险警示 / 解禁日历 / 龙虎榜 / 重点监控 /
       严重异动 / 新股申购）与七个详情（数据中心没有详情，整卡与四个入口都切到行情页）；
       通用卡（热门股票 / 热门板块 / 涨停聚焦 / 主力资金 / 财经日历 / 人气榜）的组件在
       `dsh-invest-home`，本包只供数据
详情:  个股/ETF 详情页多一个「分时」tab（价格 + 均价 + 昨收，A 股 / 港股 / 美股，
       `eastmoney:symbol-trends`）
```

卸掉它，图表里就没有 `EASTMONEY`，ETF 搜索也少这一份目录 —— 不会留下一个
永远空白的价。

## 详情面板

本包在 manifest 的 `detail` 切面提供 `eastmoney:detail`：

- `news`：A 股个股新闻与场内 ETF 新闻（标题/摘要/来源/时间/外链，支持翻页）；
- `profile`：A 股是 15 段 F10（公司概况、发行上市、所属板块、核心题材、主要财务、
  盈利预测、机构观点、股东结构、分红送转、主营构成、经营评述、最新公告、
  公司简介、经营范围、特色指标）；
- `profile`（ETF）：**基金资料**，不是公司 F10 —— 基金概况（全称/简称/类型/成立日/
  上市日/管理人/托管人/经理/跟踪指数/业绩比较基准）、费率（管理/托管/销售服务）、
  规模（净资产/份额/截止日）、折溢价（最新价/最新净值/净值日期/折溢价）；
- 可选段（净值/行情）各自失败只进 `warnings`，不拖垮整块简况；F10 各段同样独立降级；
- 标的范围：按「交易所 × 品种」的五个 venue：`eastmoney.sh.etf`（5）、`eastmoney.sh.stock`（6/11）、
  `eastmoney.sz.etf`（15/16/18）、`eastmoney.sz.stock`（0/2/3/12/13）、`eastmoney.bj.stock`（4/8/920）；
  港股、美股、加密不提供，面板会显示空态。
- 另有五个 history-only venue：`eastmoney.index`（沪深指数，`1.<code>`）、
  `eastmoney.board`（板块，`90.BKxxxx`）、`eastmoney.index.world`（海外指数，
  `100.N225` / `100.FTSE` / `100.GDAXI` / `100.FCHI`）、`eastmoney.hk.stock`
  （港股个股，`116.<5 位>`）、`eastmoney.us.stock`（美股个股，依次探测
  `105/106/107.<代码>`）。它们没有拉取式目录/快照/详情，只给行情页的详情图供 K 线；
  港股/美股的目录走各自市场的 `clist` 全量（`src/host/overseas-catalog.ts`）；
  指数/板块/全球指数仍是策展静态表。

### 周期

| venue | 日/周/月 | 5–60 分钟 | 1 分钟 |
|---|---|---|---|
| 五个 A 股 / ETF venue | 有 | 有 | 有（最近 5 个交易日） |
| `eastmoney.hk.stock` | 有 | 有 | 有（最近 5 个交易日） |
| `eastmoney.us.stock` | 有 | **无**（上游没有美股分钟 K 线） | 有（最近 5 个交易日） |
| `eastmoney.index` / `eastmoney.board` | 有 | 无 | 有（最近 5 个交易日） |
| `eastmoney.index.world`（海外指数） | 有 | 无 | **无**（时区未核实） |

一分钟走 `trends2`（上游没有 1 分钟的 `kline`），所以只有最近 5 个交易日；
更早的窗口返回空页。港美股个股分时的时间戳是**北京时间**（实测美股首根为 `22:30`，
即 09:30 ET），包内统一换算成 epoch 毫秒。世界指数不声明 1 分钟：其时间字符串的
时区尚未核实，先保持日/周/月。

## 行情通道（stream）

两条都是按标的的 HTTP 轮询（连接/宽限/重连归 Hub），payload 就是 `StreamTicker` 与
`DepthSnapshot`：

| 通道 | 覆盖 | 间隔 | 载荷 |
|---|---|---|---|
| `ticker` | 个股 + ETF（五个 A 股 venue） | 5s | `push2/stock/get`：最新/买卖一/昨收/开高低/涨跌幅/量额 |
| `orderbook` | 只场内 ETF | 3s | 五档 + 最新价/昨收/开高低/成交量额/换手率/涨跌停 |

- 两路**分开 connKey**（`<venue>#ticker#<symbol>` / `<venue>#orderbook#<symbol>`）：
  个股的盘口是 `not-covered`，共用一条连接会让盘口订阅把 ticker 一起拖垮。
- 报价 URL 带 `fltt=2&invt=2`，否则上游按 `f59` 给整数（`f43=146900`、`f170=-40`），
  价格与涨跌幅会放大 100 倍。
- `volume` 统一成**股/份**（上游手 ×100），`timezone` 固定 `Asia/Shanghai`。

## 标的 id 与迁移（破坏性）

一个市场一个 venue（对齐 ccxt 的 `ccxt.<exchange>:<symbol>`），instrument id 是
`<venue>:<code>`：

| 旧 id | 新 id | 备注 |
|---|---|---|
| `eastmoney:600519` | `eastmoney.sh.stock:600519` | 沪市股票 |
| `eastmoney:510050` | `eastmoney.sh.etf:510050` | 沪市 ETF |
| `eastmoney:301348` | `eastmoney.sz.stock:301348` | 深市股票 |
| `eastmoney:159915` | `eastmoney.sz.etf:159915` | 深市 ETF |
| `eastmoney:830799` | `eastmoney.bj.stock:830799` | 北交所 |

旧 `eastmoney:<code>` 与 `eastmoney.<exchange>:<code>` 都不再解析；lake 也按新 venue 落盘，旧本地缓存不会被混读。

ETF 数据来源（均为东财公开 JSON）：

| 段 | 端点 | 取什么 |
|---|---|---|
| 基金资料（必需） | `fundmobapi.eastmoney.com/FundMApi/FundDetailInformation.ashx?FCODE=<code>` | 全称、跟踪指数、费率、净资产规模、成立日 |
| 基金净值（可选） | `fundmobapi.eastmoney.com/FundMApi/FundBaseTypeInformation.ashx?FCODE=<code>` | `DWJZ`/`FSRQ`（折溢价口径）、份额规模 |
| ETF 行情（可选） | `push2.eastmoney.com/api/qt/stock/get?secid=<market>.<code>` | 五档、上市日期 `f26`、行情时间 `f86` |

折溢价按「最新价 vs 最新公布净值」计算，**不是** IOPV —— 东财这份 JSON 没有 IOPV，
所以标签写的是「折溢价（按最新净值）」。行情快照失败时，上市日期与折溢价段会缺席，
其余基金资料照常返回，并在 `warnings` 里说明。

> 已知网络差异：`push2.eastmoney.com` 在部分网络（含本仓库 CI 的开发机）会
> 连接直接失败。此时 ETF 的 `orderbook`/`ticker` 返回 `upstream-error`（可重试），`profile` 仍可用，
> 只是少上市日期/折溢价。E2E 用固定响应注入，不依赖该端点的实时可达性。

## 安装

```bash
pnpm add dsh-invest-provider-eastmoney
```

然后把包内 `cordis.patch.yml` 插进 profile（`dsh.bundle.patch` 已声明）：

```yaml
- insert:
    - id: dsh-invest-provider-eastmoney
      name: dsh-invest-provider-eastmoney
```

## 提供什么

| 面 | 内容 |
|---|---|
| venue | `eastmoney`，路由前缀 `/dsh-invest/data/eastmoney` |
| 周期 | `1 / 5 / 15 / 30 / 60 / D / W / M`（上游 `klt` 1/5/15/30/60/101/102/103） |
| 复权 | 前复权（`fqt=1`），与腾讯源同一口径 |
| 目录 | `clist` 的四个 `MK` 板块（沪/深 ETF、沪/深 LOF），按 `type: etf` 上报 |
| dataset | `eastmoney:hot-stocks` / `hot-sectors` / `limit-up` / `breadth` / `index-quotes` / `movers` / `hotspots` / `capital-flow` / `calendar` / `headlines` / `flash` / `trends` / `symbol-trends` / `index-constituents` / `board-members` / `stock-sectors` / `stock-fund-flow` / `stock-research` / `stock-ownership` / `etf-holdings` / `etf-quotes` |

### dataset（发现页卡片 + 行情侧栏的数据源）

四十四个横截面 dataset 加一份按标的读的分时，走 `ctx.invest.provideDatasets`（不是 venue 切面 —— 它们没有标的与周期）。
**读取节奏**：首页四个榜单 10s、财经日历 60s、涨跌家数/个股排行 30s、ETF 榜 20s、板块热点/资讯 60s；
核心按 `(dataset, params)` 单飞，经同一条 WS 推给页面。dataset 之间仍不排队：一个 provider
内部的多张榜用 `Promise.allSettled` 并发，缺一张只记 `unavailable`。真正管风控的是
`host/pacing.ts` 的**按主机配额**（K 线、分时、目录、详情、轮询、湖驱动、海外目录翻页
全部同一条闸），按社区实测的四条红线（>5 次/秒、并发 ≥10、1 分钟 ≥200、5 分钟 ≥300）留了余量：

- **串行排队**：同一台主机的请求按到达顺序一个个放行，不是「大家一起等、到点一起发」；
  突发 3 发，之后稳态 **0.8 发/秒**（≈50 发/分钟、≈240 发/5 分钟），另有 90/分钟、
  260/5 分钟两个**滑动窗口硬顶**兜住突发。
- **排队有上限**：等满 8 秒（与宿主 dataset 读超时同值）还轮不到就抛 `rate-limited` ——
  宿主的 dataset reader 会拿上一次的成功载荷顶上并标 `stale`，**慢一点好过白屏**
  （重复读取本身由 provider 声明的 10s 缓存下限与核心的单飞挡住）。
- **退避**：403 / 429 / 5xx / 连接被掐都算对端在拒我们，该主机退避 10s 起、逐回合翻倍、
  封顶 10 分钟，退避期内请求**不发出**；冷却结束先只放一枪试探，不三连发。

配额按主机（push2 / push2his / push2ex 各一份）记，不按 dataset 或切面记 ——
东财掐的是 IP 与子域，不是某条路径；403 也不换镜像主机（同一张 IP 换哪台都一样）。

| id | 载荷 | 水印 |
|---|---|---|
| `hot-stocks` | `{ rows: [{ ticker, name, price, changePct, turnover }] }` | 沪深京 A 股涨幅榜（`fid=f3`，一次 `clist`） |
| `hot-sectors` | `{ rows: [{ code, name, changePct, leader?, inflow? }] }` | 行业板块（`m:90+t:2`，一次 `clist`；`inflow` 是 `f62` 主力净流入，元） |
| `limit-up` | `{ count, rows: [{ ticker, name, price, changePct, streak?, time?, reason?, industry? }] }` | 当日涨停池（`push2ex`，一次请求；`date` 缺省北京时间今天） |
| `breadth` | `{ rising, falling, flat }` | 沪深两市涨/跌/平家数（`ulist` 的 `f104/f105/f106`，一次请求） |
| `index-quotes` | `{ marketStatus, quotes: [{ id, ticker, price, previousClose, open, high, low, change, changePct, amount, marketTime }], unavailable }` | 上证/深证/创业板/科创 50 的最新快照（`ulist` 的四个 `secid`，一次请求；与腾讯 `tencent:index-quotes` 同义，供 `market:a-share-indices` 场景换源） |
| `movers` | `{ gainers, losers, netInflow, netOutflow, unavailable }` | 四张个股榜（`clist` 的 `fid=f3/f62` 与 `po`，最多 20 行/张） |
| `hotspots` | `{ industry, concept, unavailable }` | 行业/概念板块涨幅榜（`fs=m:90+t:2` / `t:3`，最多 20 行/组） |
| `capital-flow` | `{ rows: [{ ticker, name, price, changePct, mainNet, mainPct }] }` | 主力净流入榜（`fid=f62` + `po=1`，一次 `clist`；`mainNet` 是 `f62` 元、`mainPct` 是 `f184` 百分数，首页「主力资金」卡） |
| `calendar` | `{ rows: [{ date, time?, event, importance?, country?, previous?, forecast?, actual? }] }` | 财经日历（华尔街见闻 `macrodatas`，一次请求取北京时间今天起 7 天，返回前过滤已发布、升序；`importance` 1–4，时间统一北京时间，`previous/forecast/actual` 已拼上上游单位；60s；首页「财经日历」卡） |
| `ma` | `{ rows: [{ date, code?, name, acquirer?, progress, amount?, industry? }] }` | 并购重组（东财数据中心 `RPTA_WEB_BGCZMX`，按披露日期降序取前 `limit` 条；`name` 是交易标的、`code` 是所属上市公司、`acquirer` 是买方、`amount` 是人民币元（上游 `JYJE` 是万元，已 ×10^4）；60s；首页「并购重组」卡） |
| `headlines` | `{ items: [{ id, title, time, summary, url? }] }` | 要闻头条（`newsapi` 的 column 101，60s） |
| `flash` | 同上 | 7×24 快讯（column 102，60s） |
| `trends` | `{ series: [{ id, previousClose, points: [{ time, price, averagePrice }] }], unavailable }` | 四个 A 股指数的分时与均价（`trends2` 的 `f58`，30s；缺一个指数进 `unavailable`） |
| `symbol-trends` | `{ ticker, market, previousClose?, points: [{ time, price, averagePrice }] }` | 一只标的当天的分时（`trends2`，`ndays=1`，30s）。`ticker` 认 `600519` / `hk00700` / `AAPL`；A 股按代码段定沪深，美股依次试 `105/106/107` 并把命中的记进进程缓存；`points: []` 是「今天还没有成交」 |
| `index-constituents` | `{ index, rows: [{ code, name, market? }] }` | 指定 6 位指数的最新成分（`slist` 的 `spt=11`，`secid` 沪深 1/深市 0；`market` 是 `f13`：1 沪 / 0 深；60s 下限、10min 缓存；成分按季度调整，不参与行情轮询） |
| `board-members` | `{ board, rows: [{ code, name, market? }] }` | 指定 BK 板块的成员（`slist` 的 `spt=11`，`secid=90.<BK>`；与指数同一套解析；60s 下限、10min 缓存） |
| `stock-sectors` | `{ venue, ticker, sectors: [{ code, name, price?, changePct? }] }` | 个股所属板块（`slist` 的 `spt=3`，`secid` 由 venue 推：沪 1/深京 0；只保留 BK 行；60s 下限、5min 缓存） |
| `etf-holdings` | `{ venue, ticker, asOf?, rows: [{ code, name, weightPercent? }] }` | A 股 ETF 持仓（天天基金 F10 `jjcc`；解析 JS 包 HTML；60s 下限、6h 缓存） |
| `etf-quotes` | `{ rows: [{ code, name, price, change?, changePct, amount?, volume?, market?, open?, high?, low? }] }` | 活跃场内 ETF 成交额榜（`clist` 的 `fid=f6` + `po=1`，`fs=b:MK0021,b:MK0023`；`change` 优先用昨收 `f18` 算，缺失退 `f4`，两者都没有就不出现；20s；行情页「ETF」分类） |
| `stock-ownership` | `{ venue, ticker, sections: { dragonTiger, margin, holders, dividends, blockTrades } }` | 五段并行；每段 `{ status, rows, message? }`，单段失败不影响其它段（`datacenter-web` 的 5 个 reportName；60s 下限、15min 缓存） |
| `stock-research` | `{ venue, ticker, hits, items: [{ id, title, org, publishedAt, rating?, url? }] }` | 个股研报（`reportapi` 的 `report/list`，`qType=0`；60s 下限、15min 缓存） |
| `stock-fund-flow` | `{ venue, ticker, summary?, points: [{ date, mainNet, mainPct, ... }] }` | 个股日频资金流（`push2his` 的 `fflow/daykline`，`lmt` 5–120；金额单位元；60s 下限、5min 缓存） |

- `count` 是当日涨停池的总只数（`data.tc`，可能大于本次返回的 `rows.length`）；`streak`
  是连板数，`time` 是首次封板时间 `HH:MM:SS`（缺 `fbt` 时退到 `lbt`），`reason` / `industry`
  都来自 `hybk`（东财把行业板块名当涨停原因）。
- `params` 只有 `limit`（1–100 或更小的上限，按 dataset 不同，越界夹住）；`symbol-trends` 只认 `ticker`（别名 `symbol` / `code`）；`limit-up` 另有 `date`
  （`YYYY-MM-DD`）；`index-constituents` 要一个 `index`（6 位指数代码，如 `000300`），`board-members` 要一个 `board`（`BK` 开头，如 `BK0475`）；`calendar` 的上游窗口固定为北京时间今天 00:00 起 7 天（全天事件用当天
  00:00 表示，必须从零点取），返回前只留**未发布**的条目并升序，所以卡片/详情不会画昨天
  已经公布完的数据。`breadth` 与 `index-quotes` 没有参数。
- 空就是空：`data:null` / 空 `diff` / 空 `pool` 返回 `{ rows: [] }`（涨停池是
  `{ count: 0, rows: [] }`），不是错误；日历的 `items:null` 也按空表，**缺** `items` 键才是
  结构错误。429 折成 `rate-limited` 交给核心按限速处理；
  网络失败、5xx 与「HTTP 200 但 body 不是 JSON 对象」的响应结构错误会换下一台主机
  （榜单按 `CATALOG_HOSTS`，日历按 `CALENDAR_HOSTS`；429 与 4xx 不换 —— 换一台也一样）。
  日历上游目前只有一个公开主机，生产没有第二台可退；`calendarHosts` 只是把「网络/5xx
  才换主机」的降级接缝留给以后加镜像（测试用注入的镜像钉住这条纪律）。并购重组的
  `datacenter-web.eastmoney.com` 与旧域名 `datacenter.eastmoney.com` 也都在东财的 WAF
  后面，互为 failover，**不是**相互独立的双源。
- 单位口径：涨停池 `price` 上游是「元 × 1000」（已除），`changePct` 上游已是百分数（未除）；
  `turnover` / `inflow` / `mainNet` 单位元，`mainPct` 是百分数（`12.3` 即 12.3%）。
  并购重组的 `name` 是**交易标的**（东财 `H_COMNAME`），`code` 是事件所属上市公司
  （`SCODE`，可能缺席）；`amount` 是人民币元（上游 `JYJE` 的单位是万元，host 已乘
  10^4 换算成元），外币交易（币种不是人民币 /
  CNY）不输出 `amount` —— 载荷没有币种字段，把港元数字标成元就是假数；上游给 0 也
  按缺失处理。这份报表没有行业列，所以 `industry` 目前从不出现。
  日历的 `previous/forecast/actual` 是**展示文本**：上游独立的 `unit`（`%`、`亿日元`、`万人`）
  已拼在值后面，卡片画 `13.5%` 而不是 `13.5`；空单位不拼。
- 排行/热点/资讯的失败是**部分失败**：能取到的榜单照常返回，失败的那张进 `unavailable`
  （四张全失败才抛 `upstream-error`）；资讯缺 `LivesList` 是结构错误，空 `LivesList`
  是空表。

代码写法：裸 6 位（`510050`）或带前缀（`sh510050` / `sz159915`）。只认场内基金
代码段（`5` 开头沪市、`15/16/18` 开头深市），且**前缀不能覆盖代码段**：`sh600519`
（股票）与 `sh159915`（深市代码写沪市前缀）都是 `not-covered`，不打上游 ——
否则这个「ETF 源」会静默去拉股票或一个不存在的 secid。

### 发现页卡片（浏览器半）

通用卡（热门股票 / 热门板块 / 涨停聚焦 / 主力资金 / 财经日历 / 人气榜）的组件、详情与
样式已归 `dsh-invest-home`：本包只提供 dataset、场景绑定与 `adapt`。浏览器半仍注册东财
自己的八张卡与七个详情，id 与上表的 `ma`、静态入口 `data-center`，以及 `st-risk` /
`lockup` / `lhb` / `monitor` / `anomaly` / `ipo-calendar` 对齐：

| 卡 | 卡片 body | 详情 |
|---|---|---|
| 并购重组 | 6 个最近披露的事件：日期 / 交易标的 / 买方 / 进展 / 金额（上游万元→元，再缩写成亿/万）；没有标的行（并购标的未必上市），整卡进详情 | 近期事件表（最多 20 行，与卡片订阅的 limit 一致；含股票代码/买方/进展/金额） |
| 风险警示 / 解禁日历 / 全市场龙虎榜 | 摘要行 + 台账行（涨跌停状态章 / 解禁日与占比 / 净买入） | 完整表格 |
| 重点监控 / 严重异动 / 新股申购 | 时间敏感台账（监控截止 / 统计窗口 / 申购日） | 完整表格 |
| 数据中心 | **静态入口**（没有 dataset）：公告 / 研报 / 数据 / 资讯四个入口，每行都是原生按钮；没有标的行，整卡与入口都切到行情页（`market`）；底部注明「入口打开行情页；公告/研报在标的详情查看」 | 无（不注册详情，不走详情栈） |

> **依赖 `dsh-invest-market`**：数据中心卡的整卡与四个入口都切到 `market` 页，而该页由
> `dsh-invest-market` 注册。只装 `dsh-invest-home` + 本包时，`openPage('market')` 返回
> `false`（首页的 `HomeCardProps.openPage` 不向卡片暴露页面可用性），卡片看起来点了没反应。
> 这个依赖不是可选的：没有行情页，这张卡就没有目的地；workbench 与 e2e 都装了行情页。

卡片只画 body（标题、状态点与整卡点击归首页的外框），行内动作标
`[data-card-interactive]`，不会和外框的整卡打开抢事件；被截断的名称/原因带 `title`。
数据由宿主的 dataset 面推进来，**浏览器半不取数**；五态（loading / ready / empty /
error + retry / static）都有可读文本，缺可选字段显示 `—`。数据中心没有 dataset，所以它
恒为 `static`，不画五态。样式全部在 `.dsh-invest-eastmoney-*` 命名空间里，`verify` 会
检查 client 产物没有上游主机、没有核心/首页的运行期 import。

### 详情页「分时」tab（浏览器半）

个股与 ETF 的详情页多一个「分时」tab（`eastmoney:intraday`，排在「盘口」之前），
数据来自 `eastmoney:symbol-trends`：

- 画价格线（补面积）、均价细线、昨收虚线；上方是 最新 / 涨跌 / 均价 / 昨收；
- 只在 `stock` / `etf` / `market:etf` 模板出现，且 `ticker` 能折成 A/港/美股时才出现
  （`when` 是纯函数，不发请求）；指数走行情页的指数卡，加密不出现；
- 隐藏时退订；失败写「分时不可用」并给重试；12s 没首帧转失败，不留空白转圈；
- 上游不回 `preClose` 时图照画，只是没有基线与涨跌 —— 不拿开盘价冒充昨收。

## 行情湖

`manifest.facets.lake` 提供**场内基金日线**回填（市场类型 `etf`，与 manifest 的
`family` 一致）：

| 项 | 值 |
|---|---|
| 周期 | 只有 `1d`（周/月是上游聚合口径，进湖会与日线混成两套数） |
| 标的 | 东财 ETF 目录里的代码（`520x` / `159x` 等段） |
| 复权 | `fqt=1` 前复权，与 history 同一口径 |
| 只存已收线 | 当天 15:00 CST 之后才入库（日线 `eventTime` 是当天 00:00 UTC） |
| 日历 | 整日口径（00:00–24:00），周末与沪深法定休市日都列在 `holidays` |
| 权重 | 1 请求/秒（借用端点，无公开配额） |

在装上它之前，ETF 的日线**不进湖** —— 离线/重启后自选看不到历史，只有行情缓存里
的滚动窗口。现在这条缺口补上了。

## 数据完整性

- 目录分页读取：一页要 1000 条；上游把 `pz` 夹小时按**上一页真实行数**推进，
  `total` 只在比这一页大时才当权威（夹小时它会跟着报成页大小），最多翻 100 页。
- K 线列序是 `date, open, close, high, low, volume, amount`（**不是** OHLC），
  用例钉住它。
- 日线时间戳固定为该交易日的 `00:00 UTC`；分钟线按上海时区换算。
- **财经日历是第三方数据**：华尔街见闻的公开 `macrodatas`，不是东财端点、没有 SLA 与配额
  承诺；卡片/详情标注来源，轮询降到 60s，使用前请自行确认它的服务条款。上游只有一个
  公开主机，可重试失败（网络/5xx/响应结构错误）的镜像重试是留给以后加镜像的接缝，不是
  当前的双活保证。

## 许可

MIT。上游端点是公开接口，没有 SLA；使用前请自行确认服务条款。
