# dsh-invest-provider-shfe

把**上海期货交易所（上期所）的日行情与会员持仓排名**注册进核心 `dsh-invest` 的数据面。

装上它，宿主多出三个可订阅的 dataset：

```text
dataset:  shfe:futures-daily    某交易日的全部期货合约（开高低收 / 结算 / 成交 / 持仓）
dataset:  shfe:option-daily     商品期权行情（含 Delta；product 必填）
dataset:  shfe:position-rank    会员成交量 / 持买单 / 持卖单前 20 名
```

卸掉它，依赖它们的卡片显示 `dataset-missing`，其它界面不受影响。

## 它接什么

上期所官网**按日发布的 JSON 文件**（不是 API，也不是网页抓取）：

| 数据 | 地址 |
|---|---|
| 期货日行情 | `https://www.shfe.com.cn/data/tradedata/future/dailydata/kx{yyyymmdd}.dat` |
| 期权日行情 | `https://www.shfe.com.cn/data/tradedata/option/dailydata/kx{yyyymmdd}.dat` |
| 会员持仓排名 | `https://www.shfe.com.cn/data/tradedata/future/dailydata/pm{yyyymmdd}.dat` |

- 后缀是 `.dat`，内容是 UTF-8 JSON；数组在 `o_curinstrument`（行情）或 `o_cursor`（排名）里。
- `report_date` 是交易日真源：文件里的日期与请求的 `date` 不符即报错，不猜。
- **文件里混着上期能源（INE）的品种**：`bc` / `ec` / `lu` / `nr` / `sc`。本包按品种白名单剔除，
  另一半归 `provider-ine` —— 不剔除就是两家重复计数。
- 三类汇总行不是合约，解析时丢掉：`PRODUCTID = 总计`、`PRODUCTCLASS = 6`（TAS）、
  排名里的 `RANK = -1`（总计）/ `0`（非期货公司会员）/ `999`（合计）。
- 还没发布的交易日，行情数组里照样有行、但价格全是空串 —— 本包把它当「没有数据」。

## 参数

| 参数 | 必填 | 说明 |
|---|---|---|
| `date` | 否 | 交易日 `YYYY-MM-DD`。**不给就从今天往回找 14 天**，载荷里的 `date` 是实际那天。 |
| `product` | 见下 | 只看一个品种（`cu` / `rb` / `ag` …），大小写不敏感。`option-daily` **必填**。 |
| `level` | 否 | 只给 `position-rank`：`contract`（缺省，`cu2612`）或 `product`（品种合计 `cu`）。 |
| `limit` | 否 | 最多几行，1–4000，缺省 1000。截断时 `total` 仍报截断前的行数。 |

`option-daily` 必须给 `product`：一天 5000+ 个合约、整表约 1.5 MB，超过 dataset 载荷上限。

## 载荷

```json
{
  "date": "2026-11-27",
  "total": 258,
  "rows": [
    { "symbol": "cu2612", "product": "cu", "deliveryMonth": "2612",
      "open": 92050, "high": 96770, "low": 91600, "close": 95980,
      "settle": 94300, "prevSettle": 91610,
      "volume": 50557, "openInterest": 80872, "openInterestChange": -14197,
      "turnover": 23837918600 }
  ]
}
```

- `turnover` 是**元**（上游给万元，解析时已乘 10000）；`volume` / `openInterest` 是**手**。
- 缺失的键**不出现**（不是 `null`）。
- 期权行多四个键：`underlying`、`right`（`call` / `put`）、`strike`、`delta`。
  上期所只给 Delta，**没有**隐含波动率。
- 排名行是摊平的：一行 = 一个合约（或品种合计）在一个口径下的一个名次，
  `kind` 三选一：`volume` / `long` / `short`。三组第 N 名不是同一个会员，所以不并成一行。

## 失败分类

| 情形 | 码 |
|---|---|
| 参数不合法（日期、品种、limit、level） | `bad-args` |
| 要求的日期没有文件，或往回找 14 天都没有 | `not-covered` |
| 上游 429 | `rate-limited` |
| 5xx / 缺 `o_curinstrument` / 文件里的 `report_date` 与请求不符 | `upstream-error` |

## 限流与许可

- 每个 dataset 的轮询下限与读缓存都是 **6 小时**（日频数据一天只更新一次）。
- 一次冷读最多 1 个文件（期货 / 期权 / 排名各一个）。没有批量回填。
- 交易所只有通用版权声明；本包按需读取、界面标注来源、不转载原始文件。

## 与图表的关系

这里只有**横截面**。单个合约的连续 K 线需要 `expiry` 与周期轴，属于 venue 的 history 面；
本包不注册 venue（判据见调研文档 §5.9 与 §12）。
