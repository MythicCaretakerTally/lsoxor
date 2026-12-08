# dsh-invest-provider-ecb

把**欧洲央行（ECB）的宏观序列与外汇参考汇率**注册进核心 `dsh-invest` 的数据面。

装上它，宿主多出三个可订阅的 dataset：

```text
ecb:yield-curve   欧元区 AAA 收益率曲线（日频，按期限取一条）
ecb:policy-rate   ECB 关键利率（日频，只在政策变动日有观测）
ecb:hicp          欧元区 HICP 同比（月频）
```

以及一个可画图的外汇 venue：

```text
ecb.fx            欧元直盘与主要交叉盘（日线，周/月由日线聚合，免 Key）
```

卸掉它，依赖它们的卡片显示 `dataset-missing`，其它界面不受影响。

## 它接什么

ECB Data API 的 `csvdata` 端点，免 Key：

```text
https://data-api.ecb.europa.eu/service/data/{flow}/{key}?format=csvdata
```

| dataset | 上游 series key | 参数 |
|---|---|---|
| `ecb:yield-curve` | `YC/B.U2.EUR.4F.G_N_A.SV_C_YM.SR_{2Y,5Y,10Y}` | `maturity`、`from`、`to`、`limit` |
| `ecb:policy-rate` | `FM/B.U2.EUR.4F.KR.{MRR_FR,DFR,MLFR}.LEV` | `rate`、`from`、`to`、`limit` |
| `ecb:hicp` | `ICP/M.{area}.N.000000.4.ANR` | `area`、`from`、`to`、`limit` |

> ⚠️ **`ecb:hicp` 的 `ICP` 数据流已被上游停用**：`OBS_COM` 原文写明自 2026-02-04 起
> 由新的 HICP 数据集替代，所以 `ICP` 序列的最新观测停在 **2025-12**，2026 年起的窗口
> 会回空 `points`。新 flow 的 series key 与旧 key 不同（`HICP/M.U2.N.000000.4.ANR` 回 404），
> 切换跟进见 ROADMAP §10。

`csvdata` 每行前面挂着一整排 SDMX 维表列（`KEY` / `FREQ` / `REF_AREA` / `TITLE_COMPL` / …），
本包只取 `TIME_PERIOD` 与 `OBS_VALUE`。维表列增删不影响载荷。

## `ecb.fx`（venue）

`ecb.fx` 把 ECB 的每日欧元参考汇率接成 K 线：

- 标的目录是静态白名单（`EURUSD` / `EURJPY` / `USDJPY` …），不额外请求上游；
- 每个交易日一个参考价，日线开高低收都取这个值；
- 交叉盘（`USDJPY`）由两条欧元序列相除，日期取交集；
- 只有日线；周/月由日线聚合；没有成交量与盘口。

选中一个货币对后，图表若停在分钟周期，Vela 会按 `/sources` 的周期表切到最近
的可用档位（日线）。

## 参数

### 共同

| 参数 | 说明 |
|---|---|
| `from` / `to` | 时间窗口，映射到上游的 `startPeriod` / `endPeriod`。日频（`yield-curve`、`policy-rate`）是 `YYYY-MM-DD`；月频（`hicp`）是 `YYYY-MM`。`from` 晚于 `to` 是参数错。 |
| `limit` | 保留**最新**几个点，1–2000，缺省 250。落到上游的 `lastNObservations`，与 `from`/`to` 叠加时表示「区间内最新的 N 个」。 |

### `ecb:yield-curve`

| 参数 | 说明 |
|---|---|
| `maturity` | `2Y` / `5Y` / `10Y`，缺省 `10Y`。白名单，因为期限直接进 series key。 |

### `ecb:policy-rate`

| 参数 | 说明 |
|---|---|
| `rate` | `MRO`（主要再融资）/ `DFR`（存款便利）/ `MLF`（边际贷款便利），缺省 `DFR`。 |

### `ecb:hicp`

| 参数 | 说明 |
|---|---|
| `area` | ECB 的 `REF_AREA`，缺省 `U2`（欧元区）。只做形状白名单 `^[A-Z0-9]{2,4}$` —— `U2` 不是 ISO 国家码，`EA19` 这类历史口径也用过。不认识的地区由上游回 404。 |

## 载荷

```json
{
  "readings": [
    {
      "id": "YC.B.U2.EUR.4F.G_N_A.SV_C_YM.SR_10Y",
      "label": "AAA euro area yield curve - 10Y spot rate",
      "unit": "percent",
      "points": [
        { "date": "2026-11-25", "value": 3.2591807487 },
        { "date": "2026-11-26", "value": 3.3053343107 }
      ]
    }
  ]
}
```

- `id` 是上游 series key（`KEY` 列的点分形式），可以拿它回查 ECB 的序列页。
- `points` 升序（旧 → 新）。
- 一次读取只装**一条** reading。
- 空序列是合法的：`points: []`（见下面「0 字节」）。

## 单位与口径（别顺手换算）

- 值是**百分数本身**：`3.3053` 就是 3.3053%，不乘 100、不转小数。
- 日频 `date` 是 `YYYY-MM-DD`，月频是 `YYYY-MM` —— **月频不假装成某一天**。
- `ecb:policy-rate` 是**阶梯序列**：只在政策变动日有一个观测，所以点很稀
  （1999 年至今约 69 个）。它不是日频时间序列，做曲线时按阶梯处理。
- `ecb:hicp` 的 `area` 换掉的是 `REF_AREA` 这一维，其余维（未调整、总指数、同比
  `ANR`）固定。

## 限流与失败

- 免 Key。ECB 的公开端点有隐性配额（本次未压测）：日频 dataset 声明 **1 小时**、
  月频 **6 小时**一读，`cacheTtlMs` 取同一值。
- `lastNObservations` 必须显式给：不带它时 10Y 日频会回整段历史（约 5 MB），
  而 dataset 载荷上限是 512 KiB。
- 错误映射：参数错 → `bad-request`；429 → `rate-limited`；404/410 → `not-covered`
  （系列被上游搬走/改名）；5xx、非 CSV、缺 `TIME_PERIOD`/`OBS_VALUE`、日期形状变了
  → `upstream-error`。
- **0 字节响应是空序列**：上游对「这段区间没有观测」就回 200 + 空体，本包折成
  `points: []`，不是错误。

## 上游的坑（实测，2026-11-28）

- `FM` 的 FREQ 是 **`B`（工作日）**。写成 `F` 直接 **404**。
- `csvdata` 的 `TITLE_COMPL` / `OBS_COM` 里有逗号且被引号包住 —— 按 `split(',')`
  拆列会让后面的列全部错位，必须按引号拆。
- 空结果返回 200 + 0 字节（连表头都没有）。
- `OBS_VALUE` 可能缺值（`OBS_VALUE` 空着、`OBS_STATUS` 另有标记），跳过而不是写 0。

## 与核心的许可边界

核心 `dsh-invest` 是 MIT，本包也是 MIT。`dsh-invest` 只作为 `peerDependencies` 引用，
不随本包分发；本包零运行期依赖。
