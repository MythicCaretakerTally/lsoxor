# dsh-invest-provider-ine

把**上海国际能源交易中心（上期能源，INE）的日行情与会员持仓排名**注册进核心 `dsh-invest` 的数据面。

装上它，宿主多出三个可订阅的 dataset：

```text
dataset:  ine:futures-daily    某交易日的全部期货合约（原油 / 低硫燃料油 / 20 号胶 / 国际铜 / 集运指数）
dataset:  ine:option-daily     能源化工期权行情（含 Delta）
dataset:  ine:position-rank    会员成交量 / 持买单 / 持卖单前 20 名
```

卸掉它，依赖它们的卡片显示 `dataset-missing`，其它界面不受影响。

## 它接什么

上期能源官网**按日发布的 JSON 文件**（与上期所同一套格式、不同主机）：

| 数据 | 地址 |
|---|---|
| 期货日行情 | `https://www.ine.cn/data/tradedata/future/dailydata/kx{yyyymmdd}.dat` |
| 期权日行情 | `https://www.ine.cn/data/tradedata/option/dailydata/kx{yyyymmdd}.dat` |
| 会员持仓排名 | `https://www.ine.cn/data/tradedata/future/dailydata/pm{yyyymmdd}.dat` |

- 后缀是 `.dat`，内容是 UTF-8 JSON；数组在 `o_curinstrument`（行情）或 `o_cursor`（排名）里。
- `report_date` 是交易日真源：文件里的日期与请求的 `date` 不符即报错。
- 文件里也**混着上期所的品种**（铜 `cu`、白银 `ag` …）。本包只保留
  `bc` / `ec` / `lu` / `nr` / `sc` 五个品种，其余剔除 —— 另一半归 `provider-shfe`。
- 汇总行（`总计`、`TAS`、`RANK` 为 -1 / 0 / 999）不是合约，解析时丢掉。
- 还没发布的交易日，行情数组里照样有行、但价格全是空串 —— 本包把它当「没有数据」。

## 参数

| 参数 | 必填 | 说明 |
|---|---|---|
| `date` | 否 | 交易日 `YYYY-MM-DD`。**不给就从今天往回找 14 天**，载荷里的 `date` 是实际那天。 |
| `product` | 否 | 只看一个品种（`sc` / `lu` / `nr` / `bc` / `ec`），大小写不敏感。 |
| `level` | 否 | 只给 `position-rank`：`contract`（缺省，`sc2701`）或 `product`（品种合计 `sc`）。 |
| `limit` | 否 | 最多几行，1–4000，缺省 1000。截断时 `total` 仍报截断前的行数。 |

上期能源一天只有几百个期权合约（约 900 行、385 KB），所以 `product` 不必填。

## 载荷

```json
{
  "date": "2026-11-27",
  "total": 63,
  "rows": [
    { "symbol": "sc2701", "product": "sc", "deliveryMonth": "2701",
      "open": 605.8, "high": 612, "low": 596.9, "close": 602.4,
      "settle": 597.9, "prevSettle": 605.6,
      "volume": 111734, "openInterest": 60268, "openInterestChange": 1204,
      "turnover": 6739000000 }
  ]
}
```

- `turnover` 是**元**（上游给万元，解析时已乘 10000）；`volume` / `openInterest` 是**手**。
- 缺失的键**不出现**（不是 `null`）。
- 期权行多四个键：`underlying`、`right`（`call` / `put`）、`strike`、`delta`。
- 排名行是摊平的：一行 = 一个合约（或品种合计）在一个口径下的一个名次，
  `kind` 三选一：`volume` / `long` / `short`。

**已知覆盖**：上期能源的持仓排名只覆盖部分品种（2026-11-27 的 `pm` 文件里只有 `lu` / `nr`
等 5 个合约，没有原油 `sc`）。载荷如实反映这个事实，不做补齐，也不拿别的表填空。

## 失败分类

| 情形 | 码 |
|---|---|
| 参数不合法（日期、品种、limit、level） | `bad-args` |
| 要求的日期没有文件，或往回找 14 天都没有 | `not-covered` |
| 上游 429 | `rate-limited` |
| 5xx / 缺 `o_curinstrument` / 文件里的 `report_date` 与请求不符 | `upstream-error` |

## 限流与许可

- 每个 dataset 的轮询下限与读缓存都是 **6 小时**。
- 一次冷读最多 1 个文件。没有批量回填。
- 交易所只有通用版权声明；本包按需读取、界面标注来源、不转载原始文件。

## 与图表的关系

这里只有**横截面**。单个合约的连续 K 线需要 `expiry` 与周期轴，属于 venue 的 history 面；
本包不注册 venue。
