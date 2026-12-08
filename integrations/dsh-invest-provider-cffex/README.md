# dsh-invest-provider-cffex

把**中国金融期货交易所（中金所）的日行情与会员持仓排名**注册进核心 `dsh-invest` 的数据面。

装上它，宿主多出三个可订阅的 dataset：

```text
dataset:  cffex:futures-daily    某交易日的全部期货合约（开高低收 / 结算 / 成交 / 持仓）
dataset:  cffex:option-daily     同一张表里的期权合约（含 Delta）
dataset:  cffex:position-rank    会员成交量 / 持买单 / 持卖单前 20 名
```

卸掉它，依赖它们的卡片显示 `dataset-missing`，其它界面不受影响。

## 它接什么

中金所官网「数据」栏目按日发布的**静态 CSV**（不是 API，也不是网页抓取）：

| 数据 | 地址 |
|---|---|
| 日行情（期货 + 期权同一张表） | `http://www.cffex.com.cn/fzjy/mrhq/{yyyymm}/{dd}/{yyyymmdd}_1.csv` |
| 会员持仓排名（按品种） | `http://www.cffex.com.cn/sj/ccpm/{yyyymm}/{dd}/{product}_1.csv` |

- 文件是 **GBK** 编码、无 BOM；数值缺失写成空串或 `--`。
- 非交易日 / 尚未发布时上游 **302 到 `error_page/error_404.html`**，跟随重定向后拿到的是一页 HTML。
  本包把这种响应折成「这天没有数据」，继续往前找，而不是 `upstream-error`。
- 日行情 CSV 里混着每个品种的 `小计` 行，解析时丢弃。
- 期货与期权**在同一个文件里**，靠合约代码形状拆分：`IF2612`（品种 + 交割年月）是期货，
  `HO2612-C-2450`（品种 + 交割年月 + 方向 + 行权价）是期权。

## 参数

三个 dataset 共用：

| 参数 | 必填 | 说明 |
|---|---|---|
| `date` | 否 | 交易日 `YYYY-MM-DD`。**不给就从今天往回找 14 天**（含周末与长假），载荷里的 `date` 是实际那天。 |
| `product` | 否 | 只看一个品种。期货：`IF` `IH` `IC` `IM` `T` `TF` `TS` `TL`；期权：`IO` `MO` `HO`。大小写不敏感；不在白名单里是 `bad-args`。 |
| `limit` | 否 | 最多几行，1–4000，缺省 1000。截断时 `total` 仍报截断前的行数。 |

`product` 缺省时，`position-rank` 会读全部 11 个品种（没上市的那天文件是 302，直接跳过）。

## 载荷

```json
{
  "date": "2026-11-27",
  "total": 28,
  "rows": [
    { "symbol": "IF2612", "product": "IF", "deliveryMonth": "2612",
      "open": 3862, "high": 4084.8, "low": 3848.6, "close": 4075,
      "settle": 4058.6, "prevSettle": 3844,
      "volume": 159665, "openInterest": 191400, "openInterestChange": 26347,
      "turnover": 190623361080 }
  ]
}
```

- `turnover` 是**元**：上游给万元，解析时已乘 10000。
- `volume` / `openInterest` 是**手**。
- 缺失的键**不出现**（不是 `null`），所以「0」与「没有」不会混。

期权行多四个键：`underlying`、`right`（`call` / `put`）、`strike`、`delta`。
中金所只给 Delta，**没有**隐含波动率 —— 这一列不会出现在载荷里。

排名行是**摊平**的：一行 = 一个合约在一个口径下的一个名次。

```json
{ "date": "2026-11-27", "total": 660, "products": ["IF", "IH"],
  "rows": [
    { "symbol": "IF2612", "product": "IF", "level": "contract",
      "kind": "volume", "rank": 1, "member": "中信期货(代客)", "value": 62543, "change": 32578 }
  ] }
```

`kind` 三选一：`volume`（成交量）/ `long`（持买单）/ `short`（持卖单）。三组列各排各的，
所以同一个 `rank` 在三个口径下是**不同**会员 —— 这就是不把它们塞进一行的理由。

## 失败分类

| 情形 | 码 |
|---|---|
| 参数不合法（日期、品种、limit） | `bad-args` |
| 要求的日期没有文件，或往回找 14 天都没有 | `not-covered` |
| 上游 429 | `rate-limited` |
| 5xx / 表头变了 / 出现不认识的合约代码 / 排名文件的交易日与请求不符 | `upstream-error` |

**表头变了必须报错，不能按原列序硬解**：错一列的表现是「把结算价画成收盘价」而不会报错。

## 限流与许可

- 每个 dataset 的轮询下限与读缓存都是 **6 小时**（日频数据一天只更新一次）。
- 一次冷读最多 1 个文件（日行情）或 12 个文件（全品种排名），没有批量回填。
- 交易所只有通用版权声明；本包按需读取、界面标注来源、不转载原始文件。

## 与图表的关系

这里只有**横截面**。单个合约的连续 K 线需要 `expiry` 与周期轴，属于 venue 的 history 面；
本包不注册 venue（判据见调研文档 §5.9 与 §12）。
