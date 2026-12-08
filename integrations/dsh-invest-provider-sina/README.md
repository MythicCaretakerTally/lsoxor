# dsh-invest-provider-sina

把**新浪财经的全球行情快照**注册进核心 `dsh-invest` 的发现页数据面。

装上它，宿主多出一个可订阅的 dataset：

```text
dataset:  sina:global   （上证 / 恒生 / 纳指 / 韩综 / 日经 / 布伦特 / 纽约金）
```

另有一个 K 线 venue（不是 dataset）：

```text
venue:    sina.futures   （期货 / 贵金属的日线；id 与 sina:futures / sina:metals 的资产 id 一致）
```

另有三个新浪行情 venue，复用同一套 `getKLineData` 的 1 分钟到周线：

- `sina.cn`：沪深 A 股（目录 `hs_a`）
- `sina.cn.etf`：沪深场内基金（目录 `etf_hq_fund`，按 ETF 代码段过滤）
- `sina.cn.index`：沪深常见指数（静态种子；新浪没有稳定的全量指数节点）

`sina.cn` 的 1 分钟线带成交额；ETF 与指数 venue 的 `history` 分别声明
`etf:cn` / `index:cn` 平面。

`sina.futures` 提供 `catalog` 与 `history` 两个切面：目录是 `src/shared/futures.ts` 里那张
显式认过的连续合约表（不联网）；K 线中金所与国内商品走
`InnerFuturesNewService.getDailyKLine`，外盘走
`GlobalFuturesService.getGlobalFuturesDailyKLine`；上游只有日线，周/月由本包从
日线聚合。行情页的期货/黄金详情靠它画图，快照仍走 dataset。

卸掉它，依赖它的卡片显示 `dataset-missing`，其它界面不受影响。

首页的「全球机会」卡（`tencent:global`，组件在 `dsh-invest-provider-tencent-finance`
的浏览器半）消费这条 dataset：卡片的宿主元数据把 dataset 指向 `sina:global`
且**不带参数**，所以界面上七个资产的数据口径全部来自本包，不是腾讯。

## 它接什么、不接什么

**接**：`hq.sinajs.cn` 的 `list=` 批量报价 —— 只读**数值字段**与行情时间；
另外两条期货日线端点（`stock2.finance.sina.com.cn/futures/api/jsonp.php` 的
`InnerFuturesNewService` / `GlobalFuturesService`）—— 只给 `sina.futures` 的
history 切面用，不进 dataset。

**也接**：`finance.sina.com.cn/realstock/company/<symbol>/{qfq,hfq}.js` 的复权因子
（`sina:adjust-factor`）。它不是 JSON 文件：形如 `var sh600519qfq={…}`，末尾还挂着
一段 base64 块注释。本包按 `binary: true` 取字节、自己按「第一个 `{` 到配平处」截，
所以不依赖上游把文件写成合法 JSON。

**不接**：新浪的板块目录、HTML 页面、个股公告页。它们是 GBK，而宿主的出站口
（`host/feed/index.ts`）把响应体一律按 UTF-8 解码 —— 中文名必然是乱码。数值是
ASCII，所以行情快照不受影响；需要中文名的数据走东财的 UTF-8 JSON。

**为什么整张卡只用一个源**：腾讯的 `qt.gtimg.cn` 能取恒生/纳指/布伦特/纽约金，
但取不到 KOSPI/日经（实测返回 `pv_none_match`）。如果五个走腾讯、两个走新浪，
同一张卡里两个数字的口径可能不一致（实测两边给纳指的值差很多）。所以七个资产
全部走新浪。

## 复权因子（`sina:adjust-factor`）

参数：`ticker`（6 位，或带 `sh` / `sz` / `bj` 前缀）、`kind`（`qfq` 缺省 / `hfq`）。
载荷里 `mode` 说明用哪套算式，**两套不能混**：

| mode | 场景 | qfq | hfq |
|---|---|---|---|
| `stock` | 个股 | `价 ÷ factor` | `价 × factor` |
| `fund` | ETF / LOF | `价 ÷ split − dividend` | `(价 + dividend) × split` |

个股传错方向不会报错，只会把历史价格整体放大或缩小几倍。基金每行同时带
`split`（份额折算比例，`s`）与 `dividend`（每份累计分红，`u`）；`factor` 在基金口径下
恒为 1。北交所没有因子文件（404 → `not-covered`）；`data` 为空也是 `not-covered`。

## ETF 期权链（`sina:option-chain`）

参数：`underlying`（510050 / 510300 / 588000 / 510500）、`month`（`YYYY-MM`，或 `all`
取前 8 个月；缺省近月）、`count`（每侧档数 1–10，缺省 5）。

- 每行是 T 型报价的一档：`code` / `name` / `month` / `type` / `strike` / 最新价 / 持仓 / 成交量，
  以及同一合约的 `delta` / `gamma` / `theta` / `vega` / `ivPct`。
- **希腊字母的行权价必须与报价一致**：对不上时整组不返回（不贴别人的 Delta）。
- `month=all` 一次取前 8 个月；每多一个月是 3 次上游请求，所以更远的月份请点名要。
- 上游没有这个月份 / 没有这个 ETF 的期权 → `not-covered`；`month` 写法不对 → `bad-args`。

## 载荷

```json
{
  "quotes": [
    {
      "id": "sse",
      "price": 3587.8317,
      "previousClose": 3584.5794,
      "open": 3596.5501,
      "high": 3596.5501,
      "low": 3560.4494,
      "change": 3.2523,
      "changePct": 0.09073,
      "marketTime": "2026-11-18 15:35:59"
    }
  ],
  "unavailable": []
}
```

| 字段 | 说明 |
|---|---|
| `id` | `sse` / `hangSeng` / `nasdaq` / `kospi` / `nikkei` / `brent` / `newYorkGold` |
| `price` | 最新价；上游给不出正数时整行进 `unavailable` |
| `previousClose` / `open` / `high` / `low` | 上游没有这一格时 `null`，**不补 0** |
| `change` / `changePct` | 涨跌额 / 百分数（`-0.91` = −0.91%） |
| `marketTime` | 上游的日期 + 时间原样拼接；恒生/纳指没有这一格时省略 |
| `unavailable` | 这次没解析出有效行情的资产 id；界面画灰行，不把整张卡说成失败 |

**没有中文名**：上游是 GBK，中文名会乱码；标签由界面按 `id` 自己写。

## 参数

没有参数。任何 `params` 都会得到 `bad-args` —— 这个 dataset 的身份就是
「七个固定资产」，让调用方传 `symbols` 会把它变成第二个报价接口。

订阅方因此必须把 `params` 留空：首页 seed 里旧的 `{ limit: 20 }` 是给
`tencent:global` 那个占位 id 写的；「全球机会」卡注册时换了 dataset id，也**不声明
参数**，订阅的才是这条无参数的快照。

## 失败语义

| 情况 | 结果 |
|---|---|
| 响应里没有 `hq_str_` 行 | `upstream-error`（**不**当空表） |
| 有行但**所有**资产都解析失败 | `upstream-error`（接口结构变了） |
| 部分资产缺失/坏行 | `quotes` + `unavailable`（200，部分可用） |
| HTTP 非 2xx / 网络失败 | `upstream-error` |
| 带任何参数 | `bad-args` |

## 数据完整性

- 上证用 A 股格式（`name, open, prevClose, price, high, low, …, date, time`）；
- 恒生/纳指用 `name, price, change, changePct`，昨收由 `price - change` 推出；
- 韩综/日经用 `name, price, change, changePct, …, date, time, open, prevClose, high, low`；
- 国际期货用 `price, …, high, low, time, prevClose, open, …, date, name`；
- 数值统一保留 6 位小数；`0` 不是「缺失」，但价格/昨收为 0 视为不可用。

四条列序来自 2026-11-18 的真实响应，`tests/` 用 fixture 钉住；上游改列序时先红。

## 轮询

`minIntervalMs` / `cacheTtlMs` 都是 10s（全球行情卡按 10s 刷新）。
核心地板是 5s，这里显式声明是为了让 `/datasets` 的投影可读，而不是靠默认值。

## 安装

```bash
pnpm add dsh-invest-provider-sina
```

## 许可

MIT。上游端点是公开接口，没有 SLA；使用前请自行确认服务条款。


## 指数成分

`Market_Center.getHQNodeDataSimple?node=zhishu_<code>&num=5000` 优先（JSON，一次全量；
上证 2221 行）；空数组/结构不认时回退 `vII_NewestComponent.php` 的 GBK 分页，最多
12 页，绝不截断。旧 HTML 只作为小指数/异常时的回退。
