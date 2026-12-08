# dsh-invest-provider-bis

把**国际清算银行（BIS）的四个宏观序列**注册进核心 `dsh-invest` 的数据面。

装上它，宿主多出四个可订阅的 dataset：

| dataset | 上游 flow | 请求 key | 频率 | 单位 |
|---|---|---|---|---|
| `bis:policy-rate` | `WS_CBPOL` | `D.{area}` | 日 | `percent` |
| `bis:credit-gap` | `WS_CREDIT_GAP` | `Q.{area}` | 季 | `percent` |
| `bis:house-price` | `WS_SPP` | `Q.{area}` | 季 | `index` |
| `bis:reer` | `WS_EER` | `M.R.B.{area}` | 月 | `index` |

端点统一：

```text
https://stats.bis.org/api/v1/data/{flow}/{key}/all?format=csv&lastNObservations=N
```

卸掉它，依赖它的卡片显示 `dataset-missing`，其它界面不受影响。

## 一次读回什么

同一个请求 key 下，上游往往放出**多条序列**，所以一个 dataset 会返回 1–n 条 `readings`：

| dataset | readings |
|---|---|
| `bis:policy-rate` | 该区域的央行政策利率 |
| `bis:credit-gap` | 信贷/GDP 的**实际比率**、**HP 趋势**、**缺口**（`CG_DTYPE` = `A` / `B` / `C`） |
| `bis:house-price` | **实际**与**名义**住宅价格指数（`VALUE` = `R` / `N`，`UNIT_MEASURE` = `628`） |
| `bis:reer` | 宽口径（broad）实际有效汇率 |

`readings[].id` 是上游 series key，能直接拿去 BIS 的 `/api/v1/data/...` 核对，例如
`Q.US.P.A.C.E`。

## 参数

| 参数 | 必填 | 说明 |
|---|---|---|
| `area` | 否 | BIS 区域代码，必须是 2–3 位字母（`^[A-Z]{2,3}$`，大小写不敏感）。缺省 `US`；`XM` 是**欧元区**，不是 ISO 国家码。 |
| `limit` | 否 | 每条序列最多几个观测，1–500，缺省 60。会作为 `lastNObservations` 显式传给上游。 |

`lastNObservations` 必须显式给：不给时上游回**整段历史**（政策利率能到 2 MB）。

## 载荷

```json
{
  "readings": [
    {
      "id": "Q.US.P.A.C.E",
      "label": "Credit-to-GDP gap (actual − trend) — US",
      "unit": "percent",
      "points": [{ "date": "2026-Q1", "value": -11.3204 }]
    }
  ]
}
```

- `date` **原样**沿用上游：日频 `YYYY-MM-DD`、月频 `YYYY-MM`、季频 `YYYY-Qn`。不把月/季
  假装成某一天。
- `points` 升序（旧 → 新）。上游把缺测写成 `NaN`（实测印度政策利率），这种期直接跳过，
  不当 0。
- 表头齐全但**没有数据行**是合法的空序列：每条 `reading` 都出现，`points` 为空。

## 口径（别顺手换算）

- `percent` 就是百分数数值：`3.875` 表示 3.875%，不乘 100、不转小数。
- **信贷/GDP**：`WS_CREDIT_GAP` 的三条序列都是「占 GDP 的百分比」，但不是同一个东西 ——
  `A` 是实际比率（US 2026-Q1 = 139.678），`B` 是 HP 滤波趋势（150.9985），
  **`C` 才是缺口**（`actual − trend` = −11.3204）。本包三条都返回，选哪条由消费方决定。
- **房价**：`628` 是指数（本包只接这个）；`771` 是环比/同比百分比变化，不接 —— 否则同一个
  dataset 里会混进两种单位。
- **政策利率**：`WS_CBPOL` 是**日频、期末值**（`COLLECTION=E`），不是日内成交。
- **有效汇率**：`M.R.B` = 月频、实际（real）、宽口径（broad）。基期与篮子由 BIS 定，
  指数不能跨篮子比较。

## 限流与缓存

- 免 Key。日频（政策利率）的 `minIntervalMs` / `cacheTtlMs` 是 **1 小时**；月/季频是
  **6 小时**。
- 出站带 UA（`dsh-invest-provider-bis/0.1 …`）；代理、超时与重定向归核心。
- 上游 429 折 `rate-limited`，5xx / 形状变化折 `upstream-error`，参数错折 `bad-request`，
  **404 折 `not-covered`**（两种：flow 改名，或该区域不在这个 flow 的覆盖范围）。

## 上游坑

- 旧 flow 名 `WS_CRD` / `WS_HP` / `WS_REER` 现在都是 **404**（2026-11-28 核实）；
  `WS_CREDIT_GAP` / `WS_SPP` / `WS_EER` 才是现在的名字。
- `lastNObservations` 按**单条序列**算，不是整个响应。
- 同一个 key 下的序列数随维度变化（`WS_SPP` 有 4 条、`WS_CREDIT_GAP` 有 3 条），
  别按行数猜点数。
- 区域码不是纯 ISO：`XM`（欧元区）这类聚合码只有 BIS 有。

## 与核心的许可边界

核心 `dsh-invest` 是 MIT，本包也是 MIT。`dsh-invest` 只作为 `peerDependencies` 引用，
不随本包分发；本包零运行期依赖。
