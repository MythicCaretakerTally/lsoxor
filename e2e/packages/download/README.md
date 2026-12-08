# downloads —— 执行器的数据下载全形状

| 故事 | 回答什么 |
|---|---|
| `01-executor-ledger` | `/executors` 里的每个 paper 执行器都在管理页有一行，且每个代表市场的台账能打开「补齐缺口」弹窗、周期与湖的市场元数据一致 |
| `02-data-matrix` | 代表执行器（binance spot/coinm/usdm、腾讯 A 股、上交所/深交所 ETF、东财 ETF、ccxt.okx mock、Polymarket）的下载矩阵：最近 1 年、从最早到现在、指定 6 个月、多周期、多标的、组合、1 分钟单日、按成交量前 N、latest、follow；每条都真的由湖调度器取数、落盘、结算，断言读 `/lake/intents/:id` 与 `/lake/series?intentId=` |
| `03-rank-api` | 用户原请求的接口级回归：binance 现货 rank 100（按成交量）、100 只全部可交易、全部 done、没有 400 |
| `04-progress-restore` | 下载中离开数据台账再回来，进度卡片从湖里的 Intent 恢复（不是页面内存） |
| `05-upstream-budget` | 一次真实公网下载的上游预算 + 数据完整性：没有重复请求窗口、请求间隔不小于市场声明的 `60000/weightPerMinute`、任意 60 秒不超过权重、没有被限流的 attempt；落盘行按市场日历校验 |
| `06-selectors` | 选择器/窗口/去重场景（ccxt mock，不碰公网）：`all`、`list`、`rank`、单日 `1m`、同一请求再次提交复用同一条 Intent |
| `07-lifecycle` | 生命周期：follow 的 live → 暂停 → 恢复 → 删除；静态任务的暂停/恢复/延长（换更远的 `to`，旧 Intent 暂停、新 Intent 重新下完） |
| `08-a-share-history` | A 股十年窗口：`000001` 从 2016-12-06 到最近的日线，单标的 done + 行级日历校验（全市场十年不进 CI） |

## 跑

```bash
DSH_E2E_PATH=e2e/packages/download pnpm run e2e                 # 默认矩阵：binance:spot + ccxt.okx:spot
DSH_E2E_DOWNLOAD_MARKETS=binance:spot,binance:inverse-btc,tencent:stock,sse:etf,eastmoney.sh.etf,ccxt.okx:spot,polymarket:prediction \
  DSH_E2E_PATH=e2e/packages/download pnpm run e2e               # 全部代表市场
```

默认只用 binance 公网 + ccxt mock，是因为 1 年/全史的矩阵在真实 provider 上是分钟级 +
真实配额；全量代表市场是手动/夜间跑的。账户类 provider（FMP/Longbridge/Infoway）不在
矩阵里：没有凭据时它们的下载与目录都不可用，故事会在枚举阶段发现它们不在管理页。

## 场景覆盖

故事回答的是「用户会怎么下」，矩阵负责把维度铺开。当前覆盖与缺口：

| 维度 | 取值 | 覆盖 |
|---|---|---|
| 市场 | binance spot/usdm/coinm、tencent、sse、szse、eastmoney、ccxt mock、polymarket | `02`（`DSH_E2E_DOWNLOAD_MARKETS` 全量；默认 binance:spot + ccxt.okx:spot） |
| action | `static` / `latest` / `follow` | `02`、`03`、`04` |
| selector | `all` / `list` / `rank` | `02`（list、rank-volume）、`03`（rank 100）、`06`（all、list、rank） |
| 窗口 | 最近 1 年 / 全史 / 6 个月 / 90 天 / 十年 / 单日 / 单根 / 周末边界 | `02`（前五种）、`06`（单日 1m）、`08`（十年与晚上市）；单根与周末边界待补 |
| timeframe | `1d` / `1m` / 多周期 | `02`、`06` |
| 标的数 | 1 / 多只 / rank N | `02`、`03`、`06` |
| 生命周期 | create / pause / resume / retry / delete / extend / dedupe | `04`（跨页恢复）、`06`（dedupe）、`07`（全部动作） |
| 数据状态 | 正常 / verified-empty / 上市前 / 已退市 / fatal | `02`（polymarket 的 verified-empty）；退市与 fatal 待补 |
| 上游预算 | 请求窗口去重、间隔、每分钟上限、限流 | `05` |
| 数据完整性 | parquet 行、日历开市日、session、网格、OHLC | `02`、`05`、`06` 共用 `expectSeriesData` |

## 已实跑过的市场（2026-12-05，本机）

| 市场 | 结果 |
|---|---|
| `binance:spot` | ✅ 11 条全部 done，整条 2.0 分钟；全史 1d 3259 根 24s（走归档） |
| `binance:spot` + `ccxt.okx:spot` | ✅ 22 条全部 done，2.8 分钟（默认矩阵；ccxt 走 mock） |
| `binance:inverse-btc` | ✅ 11 条，全史 12s；目录状态读 `contractStatus` 后才可选标的 |
| `binance:linear-usdt` | ✅ 11 条，全史 10s；rank 按 24h 成交量解析 |
| `tencent:stock` | ✅ 11 条（20/min 按 3 秒摊平，日线跨休市合并请求窗口） |
| `sse:etf` | ✅ 11 条，全史 26s（休市日历 + 30/min） |
| `szse:etf` | ⛔ 上游目录本机不可达（502），故事按 `skip ... catalog empty` 跳过，不伪装通过 |
| `eastmoney.sh.etf:etf` | 本轮不测（本机 clist 不可达，用户要求先跳过） |
| `polymarket:prediction` | ✅ 8 条。事件合约没有成交的日子没有 bar：驱动声明 `emptyIsVerified`，调度器把空窗口写成 verified-empty；`latest` 的 `resolvedTo` 比覆盖结算晚一拍，测试等它落盘 |

两条数据边界：

- A 股/ETF 的「从最早到现在」从 **2024-01-01** 起：providers 的休市日清单只覆盖
  2024–2026，更早的工作日休市没有日历可判，湖会诚实地算成缺口。加密市场没有这个问题
  （2018/2019 起）。
- 日线全史按 90 天切窗；跨休市日会合并成同一个请求窗口（否则 A 股每个交易周
  一个请求，T 腾讯的 WAF 配额几十个请求就挡）。分钟级仍按 session 切。

- **上市前窗口**（合约/ETF 的第一根 bar 之前）湖没有「已知为空」的依据，会记成
  `missing`：从标的上市前开始的全史下载不会自动 `done`。矩阵里的全史起点按数据
  可用性收敛（加密现货 2018、永续 2021、A 股/ETF 2024），这个语义要等
  「instrument listings → verified-empty」接进覆盖解析后再放开。

## 上游限流（我们怎么不把上游打挂）

| 上游 | 公开依据 | 我们的设置 |
|---|---|---|
| Binance 现货 | 官方硬限制 6000 weight/min；klines limit≤1000 固定 weight 2 | 1200/min、cost 2（约 20%），请求间隔 50ms |
| Binance 合约 | 2400 weight/min；klines weight 随 limit 变 | 2400/min、costOf(limit)，间隔 25ms |
| 腾讯 A 股 | 不公开配额；WAF 对突发/总量都限制，封禁数分钟 | 20/min（3 秒一个），日线跨休市合并请求 |
| 沪深 ETF | 不公开配额；交易所 edge 对突发敏感 | 30/min（2 秒一个） |
| 东财 ETF | 不公开配额；push2 对突发敏感 | 30/min（2 秒一个） |
| Polymarket | CLOB 有 Cloudflare IP 限流（docs.polymarket.com/api-reference/rate-limits） | 30/min，远低于文档额度 |

调度器按市场维护 `nextSlotAt`：每个请求前等 `60000 / weightPerMinute`，把 tick
开头的突发摊平；token bucket 仍是每分钟硬上限。摊平后 tick 可能超过 60 秒，所以
加了 in-flight 守卫，下一拍不会叠上来重复取同一批窗口。

## 批量下载（Binance 归档）

Binance 的整月 K 线走官方 Public Data 归档（`data.binance.vision` 的月度 ZIP，CDN 直下、
无鉴权、不占 API 权重），只对**下载 Intent**启用，且窗口要超过一页 REST 才值得；图表 /
reader 读路径仍走 REST。当月、归档还没发布的月份、以及归档失败时都回退 REST，所以
数据不会缺月份。

实测全史 1d（ETHUSDT 2018→2026、3259 根）从 130s 降到 12–24s；映射关系：

| 市场 | 归档目录 | 归档起点 |
|---|---|---|
| binance spot | `spot/monthly/klines` | 2017-07 |
| binance linear-usdt | `futures/um/monthly/klines` | 2020-01 |
| binance inverse-btc | `futures/cm/monthly/klines` | 2020-08 |

## 验收方案

`state = done` 只说明调度器认为窗口试完了，**不说明数据对**。一次下载通过必须同时满足 L0–L4；任何一层不过都算失败，报告要写清哪层、哪条 `symbol × tf`、哪个窗口。

### 证据源

1. 控制面：`GET /lake/intents/:id` 的 `state`、`coveragePct`、`seriesDone/seriesTotal`、`resolvedTo`、`lastAttempt`、`blockedBy`。
2. 序列元数据：`GET /lake/series?intentId=` 的 `firstTs`、`lastTs`、`parts`、`tailRows`、`bytes`、`segments`（覆盖段闭区间）。
3. 行数据：`<lake>/series/<venue>/<marketType>/<symbol>/<kind>/<tf>/` 下的 parquet（行级校验的唯一依据）。
4. 上游/调度诊断：`/lake/markets` 的 `health.lastError`、Intent 的 `lastAttempt.code/message`。

### L0 控制面

- `state = done`；`latest` 还要 `resolvedTo` 是整数；`follow` 是 `live`。
- `coveragePct = 100`，`seriesDone = seriesTotal > 0`。
- 请求的每条 `symbol × kind × tf` 都在 `/lake/series?intentId=` 里，没有多出请求之外的序列。
- `lastAttempt` 不是 `error`/`rate-limited`/`fatal`，`blockedBy` 为空。
- 已 `done` 的 Intent 不再出现在调度器的待办里（同一窗口不会反复取）。

### L1 落盘

- 每条序列 `parts > 0`、`bytes > 0`。
- `segments` 里没有 `missing`；`closed` 必须能被市场日历解释，`verified-empty` 必须来自声明了 `emptyIsVerified` 的驱动。
- 不允许「`bytes > 0` 但只有一两根 bar」：行数必须满足 L3。

### L2 时间窗

以 `intent.target` 为唯一窗口，`tfMs` 为该周期毫秒：

- `firstTs >= from - tfMs`：没有窗口之前的 bar。
- `lastTs <= to + tfMs`：没有窗口之后的 bar。
- `lastTs` 必须到达窗口末端的最后一个有效 bar：由市场日历算 `lastClosedBar(to)`（周末/节假日回退到上一个交易日；crypto 24x7 是每一根已收盘 bar）。
- `recent-year`/`all-history`/`six-months`：`firstTs` 覆盖到窗口起点后的第一个有效时刻；`all-history` 的起点按市场声明的 `allFrom`（A 股/ETF 2024-01-01，加密 2018/2021）。
- `latest`：`lastTs` = 完成时最后一根已收盘 bar 的右边界内。
- `follow`：`pause` 时记 `lastTs`，至少等一拍再读不得增长。

### L3 行级数据（必须）

对每条序列读 parquet（与湖同一个 `hyparquet` 解析器），至少断言：

- `rows.length > 0`；`t` 严格递增、无重复。
- 每根 bar 的 `t` 属于本次请求窗口（闭区间，按周期的网格对齐）。
- OHLC 合法：`high >= max(open, close)`、`low <= min(open, close)`、`high >= low`、`volume >= 0`，价格与量都是有限数（无 NaN/null）。
- 日线 `1d`：`t` 集合等于市场日历在窗口内的开市日集合。A 股/ETF 是交易日（周末、节假日没有 bar）；crypto 是每一天。
- 分钟线：`t` 落在 session 内；`1m` 单日行数 = 当日交易分钟数（A 股 240，crypto 1440），允许首尾按请求窗口裁剪。
- 行数落在期望范围：`1d` 的 A 股 = 窗口内交易日数，加密货币 = 窗口天数；`4h`/`1h` 按 session 数；跨周期的行数不能互相顶替。
- 窗口外没有 bar；同一窗口重复下载不会新增重复行。
- 不允许用别的 Intent/别的窗口的旧数据充数：`intentId` 对应的序列行必须落在本次 `target` 内。

### L4 语义

- `rank`：解析出的标的数 = `min(rank, 目录可交易数)`，没有退市/无效标的；binance rank 100 的精确 100 由 `03` 钉。
- `multi-timeframe`：每个 `symbol × tf` 都独立满足 L3；不能只下第一个周期。
- `multi-symbol`/`combined`：每个标的、每个周期都满足 L3；不能只下第一个标的。
- `all-history`：`firstTs` 不早于上市/数据起点；上市前窗口不会伪造成 done。
- `latest`：`resolvedTo` 是完成时的最后一根已收盘 bar 的右边界；`lastTs` 在 `resolvedTo` 之内。
- `follow`：`state=live`、最近窗口有数据；`pause` 后不增长；不留下常驻订阅。
- `polymarket`：无成交的事件窗口允许 `verified-empty`，但同一市场有成交的窗口必须有 bar；「全部为空」不算通过。

### 不得通过的典型

- `done` 但某序列 `bytes=0` / `parts=0` / `missing` 非空。
- `done` 但 `lastTs` 停在窗口开头或中间。
- `coveragePct=100` 但 parquet 没有行，或行数远小于交易日数。
- 只下到第一个标的/第一个周期，其余序列缺失。
- 用旧缓存/别的 Intent 的数据顶替（`intentId` 对应序列的 `parts/bytes` 与窗口不符）。
- 上游 429/超时后仍标 done（`lastAttempt` 有错误码）。

### 用例矩阵

| 用例 | 窗口 | 期望 |
|---|---|---|
| `recent-year` | 365 天 | 每条 `symbol×tf` 满足 L0–L3；1d 行数 ≈ 365（crypto）/ 交易日数（A 股/ETF） |
| `all-history` | 市场 `allFrom` | 覆盖到数据起点；1d 行数覆盖全史；首根 ≥ 上市/数据第一根 |
| `six-months` | 2025-01-01 → 2025-06-30 | 行数 = 交易日数/天数；首尾落在窗口内 |
| `multi-timeframe` | 90 天 | 每个周期各自满足 L3，行数按周期不同 |
| `multi-symbol` | 365 天 | 每个标的有独立序列与行数据 |
| `combined` | 180 天 | 每个 `symbol × tf` 组合都满足 L3 |
| `minute-day` | 单日 | 1m 行数 = 当日 session 分钟数，无跨日 bar |
| `latest` | 无 `to` | `resolvedTo` + `lastTs`；数据到最后一根已收盘 bar |
| `follow` | 无 `to` | `live` → `pause` 后不再增长 |
| `rank-volume` | 30 天 | 解析到可交易标的；每只都有行数据 |

### 当前 e2e 的落点

- L0：`expectIntentDone`。
- L1：`expectSeriesComplete`（行数 = `symbol×tf`、`bytes>0`、`missing` 为空）。
- L2：`firstTs/lastTs` 是整条序列的水位，**不是**这次 Intent 的窗口，不能用它断首尾；窗口的首尾由 L3 的 parquet 行（按 Intent target 裁剪）来钉，`lastClosedBar` 的日历回退在 L3 的日集合校验里。
- L3：`expectSeriesData` 用湖同一个 `hyparquet` 读 `<lake>/series/...` 的 parquet，断行数、时间递增、无重复、窗口内、OHLC、volume；给了市场记录时按 `calendar` 校验：bar 的本地日期不是休市日、本地时刻落在 session 内；`1d` 的日期集合等于首末 bar 之间的开市日集合；分钟/小时线在同一 session 内严格按 `tf` 连续。未过 L3 的下载不记通过。
- 上游预算：`05` 从 e2e 状态库的 `event` 表读本次 Intent 的 attempt，断「同一 `series × 窗口` 不重复请求」「相邻请求间隔 ≥ `60000/weightPerMinute`」「任意 60 秒 ≤ 权重」「没有 `rate-limited`/`upstream-error`」。目录 warm 在矩阵/预算/选择器故事里都被拦掉，避免为了下载去访问几十个 provider 目录。
- L4：`03-rank-api`、`latest` 的 `resolvedTo`、`follow` 的 `pause` 断言。

### 内容审计（跑完之后，独立复核每个文件）

用例里的 L3 已经逐条读 parquet；跑完还可以用同一条读取器把每个 Intent 的最终落盘再独立核对一遍：

```bash
node --experimental-strip-types scripts/audit-lake-content.mjs --log logs/e2e-dl2-rest-20261205f.log [--json .tmp/audit.json]
```

它按日志里的 home 与 `[dl2] <市场> <用例> -> in_...` 找出每条下载，再对每条 `symbol × kind × tf` 核：
文件字节与文件数、行数、严格时间序与去重、Intent 窗口、OHLC/量合法性、`1d` 日期集合
（A 股/ETF 按 provider 日历，加密按每天）、分钟/小时线同一 UTC 日的网格连续性。

2026-12-05 的三份日志（binance:spot 11、默认矩阵 22、六市场 40）共 73 条下载、73/73 通过。

### 跑与产物

```bash
DSH_E2E_PATH=e2e/packages/download pnpm run e2e
DSH_E2E_DOWNLOAD_MARKETS=binance:spot,binance:inverse-btc,binance:linear-usdt,tencent:stock,sse:etf,szse:etf,eastmoney.sh.etf,ccxt.okx:spot,polymarket:prediction   DSH_E2E_PATH=e2e/packages/download pnpm run e2e
```

失败时 `artifacts/e2e/results/<run>/.../error-context.md` + 截图；报告要带 L 层、市场、`symbol×tf`、窗口与具体断言。

