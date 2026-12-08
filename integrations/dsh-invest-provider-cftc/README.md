# dsh-invest-provider-cftc

把**美国商品期货交易委员会（CFTC）的持仓报告**（Commitments of Traders, COT）注册进
核心 `dsh-invest` 的数据面。

装上它，宿主多出一个可订阅的 dataset：

```text
dataset:  cftc:cot   （某一市场最新一期的多空持仓：商业 / 非商业 / 管理基金 …）
```

卸掉它，依赖它的卡片显示 `dataset-missing`，其它界面不受影响。

## 它接什么

CFTC 的公开报表站点 `publicreporting.cftc.gov`（Socrata）。只接三份 **futures-only** 报表：

| `report` | 上游报表 | 分类 |
|---|---|---|
| `legacy`（缺省） | `6dca-aqww` | non-commercial / commercial / non-reportable |
| `disaggregated` | `72hh-3qpy` | producer-merchant / swap-dealer / managed-money / other-reportable / non-reportable |
| `tff` | `gpe5-46if` | dealer-intermediary / asset-manager / leveraged-funds / other-reportable / non-reportable |

**不接** `jun7-fc8e`（futures + options 合并口径）与 `4zgm-a668`（补充报告）：它们报的
「持仓」与期货本身不是同一个东西，混进同一个载荷会让读者以为是同一份数。

## 参数

| 参数 | 必填 | 说明 |
|---|---|---|
| `market` | 是 | 市场名的一段，如 `CRUDE OIL`、`S&P 500`。上游用 `upper(...) like` 匹配，所以大小写不敏感；只允许字母/数字/空格与 `# $ & ( ) , . / -`。 |
| `report` | 否 | `legacy` / `disaggregated` / `tff`，缺省 `legacy`。 |
| `date` | 否 | 报告日 `YYYY-MM-DD`（周二，如 `2026-11-17`）；不给取最新一期。 |
| `limit` | 否 | 最多几个合约，1–100，缺省 20。 |

## 载荷

```json
{
  "report": "legacy",
  "date": "2026-11-17",
  "markets": [
    {
      "market": "CRUDE OIL, LIGHT SWEET - NEW YORK MERCANTILE EXCHANGE",
      "contract": "CRUDE OIL, LIGHT SWEET",
      "code": "067651",
      "openInterest": 123456,
      "categories": [
        {
          "category": "non-commercial",
          "long": 200000,
          "short": 100000,
          "spread": 30000,
          "changeLong": 1000,
          "changeShort": -500
        }
      ]
    }
  ]
}
```

- 数值一律是**合约张数**，不是金额；`openInterest` 是该合约的总持仓。
- 只装**最新一期**：同一市场名跨周会回多期，混在一起会让「本周增了多少仓」变成猜时间轴。
- 空数组是合法的：上游确实没有这个市场名的行时返回 `markets: []`（带 `date` 的话原样回填）。

## 限流

- 免 Key。Socrata 对匿名请求有隐性配额（本次未压测），本包把轮询下限声明为 **1 小时**
  （周报，一小时一读足够），并把 `cacheTtlMs` 设成同一值。
- 查询必须用 `$where` 圈市场、`$select` 圈列：整周全市场切片约 **1.8 MB**（2026-11-28 实测），
  而 dataset 载荷上限是 512 KiB。
- 上游报 429 时折 `rate-limited`，5xx / 形状变化折 `upstream-error`，参数错折 `bad-request`。

## 单位与口径（别顺手换算）

- `changeLong` / `changeShort` 是**本周相比上周的合约张数变化**，不是百分比。
- 拆解报表的列名是上游原文：`swap__positions_short_all` 是双下划线，
  `noncomm_postions_spread_all` 少一个 `i`。改动列名映射前先跑一次真实查询。
- 报告日是**周二**（CFTC 的 as-of 日期），不是发布日（周五）。

## 与核心的许可边界

核心 `dsh-invest` 是 MIT，本包也是 MIT。`dsh-invest` 只作为 `peerDependencies` 引用，
不随本包分发；本包零运行期依赖。
