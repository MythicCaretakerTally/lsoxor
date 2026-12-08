# Changelog

## 0.6.0

- 新增 **十一张表**，一共二十个 dataset：
  - 两融：`margin`（交易所汇总）/ `margin-detail`（按标的；不给 ticker 时按融资余额倒序）。
  - 打板：`limit-list`（涨停/跌停/炸板，含连板数、封单额、首封时间、炸板次数）/
    `stk-limit`（每日涨跌停价与昨收）。
  - 事件与参考：`share-float`（解禁，120 积分档）/ `block-trade`（大宗交易）/
    `holder-trade`（增减持）/ `suspend`（停复牌）/ `trade-calendar`（交易日历）/
    `top-inst`（龙虎榜机构席位）/ `cyq`（筹码成本与胜率）。
- 新增三条场景自荐：`market:a-share-margin` ↔ `margin-detail`、`market:a-share-limit-up` ↔
  `limit-list`（都排在东财之后，只在前者失败时接）、`instrument:company-fundamental` ↔
  `daily-basic`（估值卡在理杏仁缺席时的候选）。
- 日频表缺省取**最近一个交易日**（最多回退 14 天），并把 `exchange` / `type` / `ticker`
  这些收窄条件带进回退。
- 权限不足的报错按接口说清门槛（`API_POINTS`）：以前一律说「2000 积分起」，现在
  `daily` 说 120、`limit_list_d` 说 5000。
- dataset 声明 60 秒轮询下限与读缓存：页面 5 秒一轮不再烧上游额度。
- 修正 `index_dailybasic` 的三处口径错误：`total_mv` 单位是**元**（原先乘了 10000）；
  这张表**没有** PS-TTM 与股息率（原先读的 `ps_ttm` / `dv_ttm` 永远是空）；
  指数代码改按上游枚举表映射（`399006` → `399006.SZ`，不再按首位猜）。
- 修正周线/月线的量价口径：上游 `weekly` / `monthly` 的 `vol` 是**股**、`amount` 是**元**，
  与日线（手 / 千元）不同。原先按日线口径读，周/月图的成交量高 100 倍、成交额高 1000 倍。
  现在统一折成契约层的「手 / 元」。
- 指数估值读不到数据时回 `not-covered`，让场景换下一个候选（理杏仁/中证），而不是
  返回一个「读到了、只是没有值」的空载荷把估值卡压成空白。

## 0.4.0

- 新增 `stk_mins` 分钟线：`1m / 5m / 15m / 30m / 1h`（需单独开通「A股历史分钟」权限）。
- 分钟线不复权；`vol` 按股、`amount` 按元解析。


## 0.1.0

- 首个版本：**按交易所三份 venue** —— `tushare.sh.stock` / `tushare.sz.stock` /
  `tushare.bj.stock`（与东财的 `eastmoney.<exchange>.stock` 同构）。交易所进 venue id，
  上游的 `600519.SH` 由 venue 直接拼出，不靠号段猜；号段只用来拒绝「不属于这个 venue」的票。
  - `catalog`：每个 venue 只拉自己那一家（`stock_basic` 的 `exchange=SSE|SZSE|BSE`），ticker 用**裸 6 位代码**
    （与腾讯/东财/交易所源一致），交易所只在发请求时由号段折成上游的 `600519.SH`；
    粘上游写法也认，但目录只产出裸码。
  - `history`：日 / 周 / 月三个**原生**上游端点；前复权（默认）与后复权，按 `adj_factor` 自算，
    前复权的基期是该股票最新因子（跨页同一基期，不会在图中间跳一下）。
- 八个只读 dataset：`daily-basic`（估值）、`financials`（三表，按 `statement` 选表）、
  `fina-indicator`、`moneyflow`、`top-list`、`holder-number`、`dividend`、
  `index-valuation`（`index_dailybasic` 归一成 `market:index-valuation` 的载荷，
  与理杏仁共同自荐该场景；两个都缺 Token 时估值卡默认隐藏）。参数名统一是
  `ticker`（`tsCode` / `ts_code` 作别名），与其它 provider 的 dataset 同名。
- 配置卡片：一个 secret 字段，引用名 `TUSHARE_TOKEN`；读写走官方凭据域，空值写入表示不改。
- 错误面：HTTP 200 + `code !== 0` 折成可读错误（权限说清 2000 积分门槛，「每分钟」措辞折成
  `rate-limited`），缺 Token 时给一条可操作的说明。


---

📡 daily picks: [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
