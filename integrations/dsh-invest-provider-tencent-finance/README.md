# dsh-invest-provider-tencent-finance

把**腾讯 A 股 / 指数公开行情**注册进核心 `dsh-invest` 的微内核。

装上它，核心就多出这些东西：

```text
图表:  TENCENT:600519       (或 TENCENT:sh600519)
自选:  tencent:600519
搜索:  A 股目录（约 5500 只）+ 指数静态目录（常见 A 股 / 港美指数）
行情湖: tencent / stock / trade / 1d
侧栏:  tencent:index-quotes
首页:  发现页「成交趋势」「全球机会」两张卡的数据（组件在 `dsh-invest-home`）
```

卸掉它，图表里就没有 `TENCENT`，自选里 `tencent:600519` 只会得到一条明确的
失败说明，湖里也没有 `tencent/stock` 这一格 —— 不会留下一个永远空白的价。

## 行情通道（stream）

`ticker`、`orderbook`、`trades` 是**三条独立的按标的连接**，各自读、各自退订：

| 通道 | connKey | 间隔 | 载荷 |
|---|---|---|---|
| `ticker` | `tencent#ticker#<symbol>` | 5s | 最新 / 买卖一 / 昨收 / 开高低 / 涨跌幅 / 量额 |
| `orderbook` | `tencent#orderbook#<symbol>` | 3s | 五档 + 最新 / 昨收 / 开高低 / 量额 / 换手 / 涨跌停 |
| `trades` | `tencent#trades#<symbol>` | 3s | 当日分笔（约 3 秒一笔）：价 / 手 / 额 / 主动买卖 |

- `ticker` 只读 `qt.gtimg.cn` 的全量报价（只解析报价字段）；`orderbook` 首次用
  `fqkline/get` 拿 UTF-8 名称，之后轮询 `qt.gtimg.cn`。
- 上游还有简版报价 `qt.gtimg.cn/q=s_<code>`，但只有价/涨跌/量/额 —— 没有开高低与
  昨收，所以 ticker 不用它。
- 覆盖 0/3/6 开头的 A 股；场内基金（5/1 开头）三条都不提供。
- 科创板（688/689）的量按股，其余按手 ×100。
- 行情时间不再前进（休市 / 午休 / 停牌）时降到 60s，一动就回到正常间隔；不清空最后一帧。
- `trades` 读 `stock.gtimg.cn` 的成交明细：一页 70 笔、翻到空页为止，没有「取最近 N 笔」
  的参数，所以冷启动用倍增 + 折半找末页（实测 1.3s），之后只重读末页并按序号增量发。
  回填只发最新 60 笔（客户端只留 60 条，`trades` 的 journal 窗口是 64 帧）。
  只有最近一个交易日、不含北交所与指数；量是手，驱动折成股后放进 `amount`。

不提供 `news` / `profile`；资讯与简况由东财 provider 提供。

## dataset（行情侧栏）

三个只读 dataset，走 `ctx.invest.provideDatasets`（不是 venue 切面 —— 它们没有
标的与周期轴）。形状不同：`tencent:index-quotes` / `tencent:quotes` 是横截面快照，
`tencent:turnover` 是按交易日的**时间序列**：

| id | 载荷 | 取数 |
|---|---|---|
| `tencent:index-quotes` | `{ marketStatus, quotes: [{ id, ticker, price, previousClose, open, high, low, change, changePct, amount, marketTime }], unavailable }` | `qt.gtimg.cn` 一次取四个指数（上证/深成/创业板/科创综指）；5s |
| `tencent:turnover` | `{ points: [{ date, amount }] }`（元；升序） | 近 N 个交易日两市成交额：沪 `sh000001` + 深 `sz399001` 的**日成交额**相加；60s |
| `tencent:quotes` | `{ quotes: [{ symbol, price, previousClose, open, high, low, change, changePct, amount, marketTime }], unavailable }` | `qt.gtimg.cn` 一次取 `symbols` 里的最多 100 只（`sh/sz/bj` + 6 位，逗号分隔）；5s |

- `marketStatus` 是 `preopen | auction | trading | break | closed`，按上海墙钟与
  「行情日期是不是今天」判；节假日不在这里维护日历，直接折 `closed`。
- **成交趋势**走 `newfqkline/get` 的日线：`fqkline/get` 的行只有
  `[date, open, close, high, low, volume]`，**没有成交额**；`newfqkline` 的行下标 8
  是成交额，单位**万元**，host 乘 10^4 换成元。每次读固定两个请求（沪、深各一），
  按交易日取交集再相加，升序返回最近 `limit` 个交易日。
- `limit` 夹到 1–100、缺省 30（首页 seed 的 `{ limit: 30 }`）；内部多取 5 根再截断，
  避免上游偶尔缺一根时少画一天。
- 空 `day` 是 `{ points: [] }`（空态），缺 `day`/行里没有成交额/`code != 0` 折
  `upstream-error`；HTTP 429 折 `rate-limited`。主备主机与日线 K 共用
  `ifzq.gtimg.cn` / `web.ifzq.gtimg.cn`，429 不换主机。
- 载荷**只有 `points`**。行情页与首页卡片都从最后两个点自己算「最新交易日 /
  上一交易日」，没有为日频序列保留「今日累计 / 同一分钟」一类的兼容字段 —— 那组
  字段在日频数据上会把全天总额标成盘中累计。
- **口径**：卡片/详情/行情页的「较前日」比较最后两根**日线**。收盘后是全天对全天；
  盘中最后一根是当日累计到此刻的部分值，百分比因此偏低。界面会把这句话写出来，
  不要把它当成同比（引用方也不要自己补 0 或拿全天额冒充）。
- 上游是 GBK；本包只读数值与 ASCII 时间，**载荷不带中文名**，标签由界面自己写。
- 空/部分：一个指数坏行只进 `unavailable`；四个全坏才折 `upstream-error`。
- **批量行情**（`tencent:quotes`）给成分股/持仓的**当前可见块**用：`symbols` 去重后
  最多 100 只，空/非法/超量都是 `bad-args` 且不发请求；一行坏只进 `unavailable`，
  整个响应没有 `v_` 行才折 `upstream-error`。载荷只带代码与数值，不带中文名
  （名字由成分/持仓 dataset 给）。

## 首页发现页的两张卡（组件已归首页）

`tencent:turnover` 与 `sina:global` 两条数据仍由本包注册（后者只做场景绑定），但
**卡片与详情组件在 `dsh-invest-home`**：换源只换场景绑定，不动界面。本包不再向
`dsh-invest-home.cards` 注册任何组件，浏览器半只剩自选表的「开盘价」一列。

- 成交趋势的载荷是 `{ points: [{ date, amount }] }`，金额单位是元；卡片由首页按
  语言缩写成亿/万或 B/M/K。
- 「全球机会」的数据不来自腾讯：场景 `market:global` 的候选是新浪与腾讯
  （腾讯只有 5/7 个资产，缺的进 `unavailable`）；七个固定资产的标签与分组属于
  首页那张卡的词汇表。

## 安装

```bash
pnpm add dsh-invest-provider-tencent-finance
```

然后把下面的 patch 插进 profile（包内 `cordis.patch.yml` 就是它，`dsh.bundle.patch`
已声明）：

```yaml
- insert:
    - id: dsh-invest-provider-tencent-finance
      name: dsh-invest-provider-tencent-finance
```

**「全球机会」卡还要求装上 `dsh-invest-provider-sina`**：场景 `market:global` 的
主源是新浪的 `sina:global`，本包不代理那份数据。只装腾讯包时场景仍能出数（腾讯自己
的 5/7 个资产），装上新浪包才是全量。

本包是**双半**插件：host 半注册行情、横截面数据与场景绑定；浏览器半只剩自选表的
「开盘价」一列。React / ReactDOM / `dsh-invest-home` 都是可选的 peer 依赖，由宿主
提供。

## 契约

一份 manifest（`catalog` / `history` / `lake` / `detail` 四个切面）；注册包在
`ctx.effect` 里，失败回滚与卸载都由它管：

```ts
// 核心把 manifest 投影成的取数面（history/catalog 两个切面）
interface Venue {
  id: 'tencent'; provider: 'tencent';
  timeframes: ['1m', '5m', '15m', '30m', '1h', '1d', '1w', '1M'];
  maxLimit: 320;
  clock: { timezone: 'Asia/Shanghai',         // 连续竞价，午休两段
           sessions: [{open:'09:30',close:'11:30'},{open:'13:00',close:'15:00'}] };
  accepts(ticker): boolean;
  bars(query, ports): Promise<FeedBar[]>;     // 日/周/月 + 分钟
  symbols?(ports): Promise<VenueSymbol[]>;   // 分页读 A 股目录
  classifyError?(error): 'rate-limited' | 'upstream-error' | undefined;
}

// 行情湖（历史）
interface BarSource {
  id: 'tencent'; marketTypes: ['stock']; kinds: ['trade'];
  listInstruments(): Promise<InstrumentFile[]>;
  fetchBars(request): Promise<BarPage>;      // 只承诺 1d
}
```

插件只向 `ctx.invest.provideVenues` 注册一份 manifest：

```ts
ctx.effect(() => ctx.invest.provideVenues(tencentManifests()), 'tencent:venues');
```

`catalog` / `history` / `lake` / `detail` 都是这份 manifest 的切面 —— 没有第二张
注册表，也没有「事后补一个卸载守卫」的窗口。

`dsh-invest` 只在 `peerDependencies`——**绝不**进 `dependencies`，否则 profile 里会装出
第二份核心（两份注册表、两套状态）。

## 标的写法

| 输入 | 归一化 | 说明 |
|---|---|---|
| `sh600519` / `SH600519` | `sh600519` | 显式前缀优先 |
| `600519` | `sh600519` | `6` / `9` 开头 → 上交所 |
| `000001` | `sz000001` | `0` / `3` 开头 → 深交所（**平安银行**） |
| `430047` | `bj430047` | `4` / `8` 开头 → 北交所 |
| `sh000001` | `sh000001` | 显式前缀 → **上证指数**（与 `000001` 不同） |
| `BTCUSDT` | 拒绝 | 不是 6 位 A 股代码，路由回 `not-covered` |

`000001` 永远不会被猜成上证指数：指数的代码必须写全 `sh000001`。目录里股票用裸
6 位代码，所以搜索出来的标的直接就是 `TENCENT:600519`。

源的 `aliases` 是 `['SSE', 'SZSE', 'BSE']`：自选/TradingView 导入里的
`SSE:600519` / `SZSE:000001` / `BSE:430047` 会按前缀解析成 `tencent:` 下的标的
（客户端只认 `/sources` 投影的 id/aliases，不再有静态交易所前缀表）。

## 标的目录

`Venue.symbols` 走腾讯的排行榜端点，**逐页**读完 A 股（一页最多 200 条）：

```text
GET https://proxy.finance.qq.com/cgi/cgi-bin/rank/hs/getBoardRankList
    ?_appver=11.17.0&board_code=aStock&sort_type=price&direct=down&offset=0&count=200
```

- 响应 `data.rank_list[]` 的 `code` 是 `sh600519` / `sz000001` / `bj430047`，`name`
  是中文名，`stock_type` 区分 `GP-A` / `GP-A-KCB` 等。
- 只有 `stock_type` 以 `GP-A` 开头的行才折成裸 6 位；其它标的保留交易所前缀
  （否则 `sh000001` 会和 `000001` 撞成同一只票）。
- 单行形状不对只丢那一行；分页游标按**原始行数**推进，不会因为丢行漏页。
- 目录按页有界并发（8 路）读取，单页失败重试一次；宿主把整份目录缓存一小时。
  目录只服务搜索，取不到时用户仍然可以手写 `TENCENT:600519`。
- 目录声明 `caps.names`：每一行都有中文简称，有行情湖的源在湖里只有代码时会据此
  改走这个目录切面 —— 选标的与自选表才会显示「贵州茅台」而不是裸代码。

### 指数目录

指数没有上游目录端点，`tencent.index` 与 `tencent.index.world` 各自带一份**静态
蓝筹种子**（常见 A 股指数 11 个、港 / 美指数 6 个，中文名 + 腾讯写法）。它只让这些
代码进入搜索与图表选择器，不访问网络。

### 港股目录

`tencent.hk` 的目录是一份 HKEX 全量名单（2824 行，中文名取自腾讯行情），生成在
`src/host/hk-seed.generated.ts`，静态不访问网络；名单更新时重新生成该文件。

## 行情湖

湖是历史存储，按 `[from, to]` 一页页回填，要求驱动给出确定区间内的已收线 K 线。

- **只做日线**（`1d`）。日/周/月端点支持日期区间，分钟端点只给「最近 N 根」，
  拿不到一段历史；订阅分钟周期会得到一句明确的 `只支持日线(1d)`，而不是安静地
  反复拉同一段最新分钟线。
- 驱动 id 是 `tencent`，市场类型是 `stock`，目录来自上面的 A 股列表；湖里的
  symbol 是裸 6 位代码（`600519`），`instrument.json` 的 `name` 是中文简称。
- `eventTime` 仍是该交易日的 `00:00 UTC`；驱动按「收盘 15:00 CST（07:00 UTC）」
  判断当天这根是否已收线，所以收盘后当天日线就能入库，不必等第二天 UTC 零点。
- `volume` 保留上游单位（手）；`amount` 用 `volume × 100 × close` 近似
  （与图表侧的 `quoteVolume` 同一份近似，不是逐笔成交额）。

## 数据事实（2026-10-20 实测）

- **日 / 周 / 月**：`https://ifzq.gtimg.cn/appstock/app/fqkline/get`，前复权（`qfq`）。
  行序是 `[date, open, close, high, low, volume]`——**不是 OHLC 顺序**。
  腾讯的 WAF 会在 `ifzq.gtimg.cn` 与 `web.ifzq.gtimg.cn` 之间**来回切**（11-16 是
  `ifzq` 501、11-17 反过来）：请求按主/备两台回退，被 501/403 或网络错误挡住就换
  另一台，并把能用的那台记在进程里；不会因为一次 WAF 让整条日线链路进入退避。
- **分钟**：`https://ifzq.gtimg.cn/appstock/app/kline/mkline`，支持 `m1/m5/m15/m30/m60`。
  只返回**最近 N 根**，没有 `from/to`：分钟图不承诺历史窗口。
- **分钟只认沪深代码**：`hk00700` / `hkHSI` / `usINX` 打 `mkline` 回 `param error`
  （11-26 实测）。所以 `tencent.hk`（港股）与 `tencent.index.world`（港 / 美指数）
  只声明日 / 周 / 月；港美指数的日线走 `fqkline`，正常。
- **没有 4 小时**：腾讯只有上面八档，所以图表周期选择器里没有 `4 小时`。
- **日线时间戳是 UTC 日界**：`2026-10-20` 的日线记作 `2026-10-20T00:00:00Z`。
  这是为了让自选的「今天有没有日线」判断在 A 股非 24/7 的交易日历下仍然成立；
  图上的日期不变。
- **成交量单位是手**（上游原样），没有乘 100 换成股；日/周/月额外带
  `quoteVolume = volume × 100 × close`，让自选的「成交额」不差 100 倍（近似值，
  不是逐笔均价）。
- 上游数字全是**字符串**；解析接受非空数字字符串，空串 / `"-"` / 缺列抛错。
- **目录**：`https://proxy.finance.qq.com`，与 K 线是两个主机；一页 200 条，
  `data.total` 是总数。A 股走 `rank/hs/getBoardRankList`（实测约 5577 只），
  场内基金走 `rank/fund/getList?fund_type=inner&board_type=ETF`（实测约 1743 只）。

## 休市日

`src/host/holidays.json` 是「年份 → 该年休市日」的官方清单，`src/host/holidays.ts`
只做汇总。深交所每年 12 月公布次年安排，公布后：

```bash
node scripts/update-holidays.mjs 2027
pnpm test   # tests/holidays.spec.ts 核对形态与覆盖
```

脚本按 `jybz` 判定：`1` 开市、`0` 休市；只收周一到周五里的休市日（周末由核心的
`openWindows` 默认跳过）。整年抓不到就抛错，不会写出半年的清单。

## 已知限制

- 这是**借用的公开端点**：没有 SLA，不保证实时，也不保证腾讯不改形状。上游 429
  由核心折成 `rate-limited`。
- 目录覆盖 A 股榜单与场内基金榜；指数另有静态种子目录（见「指数目录」），
  覆盖常见 A 股 / 港美指数。
- 目录的 A 股 ticker 是裸 6 位；ETF ticker 保留 `sh` / `sz` 前缀（场内基金
  由另一个端点枚举，前缀是上游写法）。显式写 `sh600519` 仍能取 K 线，但宿主的
  `/symbol` 元数据按目录里的写法查；查不到时图表退化成默认精度，不影响 K 线。
- 不做逐笔、盘口、分时均价、财务、板块、资金流。
- 不做 A 股交易日历 / 集合竞价 / 半日市模型；非交易日显示最后一根日线，自选标 stale。
- 不做交易通道。腾讯没有 A 股交易 API。
- 湖只回填日线；分钟线的历史窗口腾讯不提供。
- 港股与港美指数没有分钟线（见「数据事实」）；A 股指数在 `tencent.index`，
  港 / 美指数在 `tencent.index.world`，两个 venue 拆开是为了让周期表各说各的。
- 不做自选目录搜索的客户端适配器；A 股标的靠在图表「搜索全部标的」里选，或手动
  输入 / TradingView 导入（`SSE:600519`）加入。

## 开发

```bash
pnpm --filter dsh-invest-provider-tencent-finance test        # vitest，import src/**
pnpm --filter dsh-invest-provider-tencent-finance build       # lib/index.js
pnpm --filter dsh-invest-provider-tencent-finance check:all   # build → typecheck → verify:pack → test
```

真实端点核对（一次性，不进测试套件）：

```bash
curl -sS 'https://ifzq.gtimg.cn/appstock/app/fqkline/get?param=sh600519,day,,,5,qfq'
curl -sS 'https://ifzq.gtimg.cn/appstock/app/kline/mkline?param=sh600519,m5,,5'
curl -sS 'https://proxy.finance.qq.com/cgi/cgi-bin/rank/hs/getBoardRankList?_appver=11.17.0&board_code=aStock&sort_type=price&direct=down&offset=0&count=3'
```
