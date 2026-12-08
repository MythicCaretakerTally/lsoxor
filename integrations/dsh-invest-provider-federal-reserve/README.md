# dsh-invest-provider-federal-reserve

把**美联储的国债收益率曲线（H.15）**与**纽约联储的 SOFR / EFFR 日频利率**注册进核心
`dsh-invest` 的数据面。

装上它，宿主多出两个可订阅的 dataset：

```text
dataset:  fed:h15    （美国国债常数到期收益率，1m–30y 任选一个期限的日频序列）
dataset:  fed:sofr   （SOFR 或 EFFR 隔夜利率的日频序列）
```

卸掉它，依赖它们的卡片显示 `dataset-missing`，其它界面不受影响。

## 它接什么

| dataset | 上游 | 说明 |
|---|---|---|
| `fed:h15` | `federalreserve.gov/datadownload/Output.aspx?rel=H15&series=bf17364827e38702b42a58cf8eaa3f78&…` | 一份 CSV 装 11 个期限，本包按 `maturity` 只取一列 |
| `fed:sofr` | `markets.newyorkfed.org/api/rates/{secured,unsecured}/{sofr,effr}/search.json?startDate=&endDate=` | `sofr` 在 `secured` 下、`effr` 在 `unsecured` 下 |

两个都是**日频宏观序列**，不是可交易标的：所以只有 dataset，没有 venue / K 线。

## 参数

`fed:h15`

| 参数 | 必填 | 说明 |
|---|---|---|
| `maturity` | 否 | `1m` / `3m` / `6m` / `1y` / `2y` / `3y` / `5y` / `7y` / `10y` / `20y` / `30y`，缺省 `10y`。 |
| `from` | 否 | 起始日 `YYYY-MM-DD`；缺省一年前。 |
| `to` | 否 | 结束日 `YYYY-MM-DD`；缺省今天。 |
| `limit` | 否 | 最多几个点（取末尾），1–2000，缺省 250。 |

`fed:sofr`

| 参数 | 必填 | 说明 |
|---|---|---|
| `rate` | 否 | `sofr`（有担保）或 `effr`（无担保），缺省 `sofr`。 |
| `from` | 否 | 起始日 `YYYY-MM-DD`；缺省一年前。 |
| `to` | 否 | 结束日 `YYYY-MM-DD`；缺省今天。 |
| `limit` | 否 | 最多几个点（取末尾），1–1000，缺省 250。 |

## 载荷

一次 read 只回**一条** reading：

```json
{
  "readings": [
    {
      "id": "H15/RIFLGFCY10_N.B",
      "label": "US Treasury 10-year constant maturity",
      "unit": "percent",
      "points": [
        { "date": "2026-11-24", "value": 4.91 },
        { "date": "2026-11-25", "value": 4.85 }
      ]
    }
  ]
}
```

- `unit` 恒为 `percent`，`value` 就是**百分数数值**（`4.85` 就是 4.85%），不乘 100、不转小数。
- `points` 一律**升序**（旧 → 新）。NY Fed 上游是倒序，本包翻转。
- `id`：H.15 用上游 CSV 第 6 行表头的系列 key（`H15/<表头>`）；SOFR/EFFR 用上游 `type`
  字段（`SOFR` / `EFFR`）。
- 空序列是合法的：`points: []`，不是错误。

## 口径

- H.15 是**常数到期**（constant maturity）收益率，报价口径 `investment basis`（`Unit:` 行是
  `Percent:_Per_Year`）；不是新发债的中标利率。
- 非交易日上游写 `ND`，本包**跳过**该点，绝不当 0。
- H.15 的日期是**观测日**；联邦储备的 H.15 在每个工作日下午发布，最新一天常是「上一工作日」。
- SOFR / EFFR 的值是当日**生效**的隔夜利率；`revisionIndicator` 非空的修正行按上游原样保留
  （上游只给一份生效值，没有第二列可选）。
- `sofr` = 有担保隔夜融资利率（国债抵押），`effr` = 有效联邦基金利率（无担保）。

## 限流

- 免 Key，两个源都是公开端点。
- 每个 dataset 都声明 `minIntervalMs` 与 `cacheTtlMs` = **1 小时**：日频数据一小时一读足够，
  也免得把联邦储备的站点当成实时行情轮询。
- 上游 429 → `rate-limited`；5xx / 形状变化 → `upstream-error`；参数错 → `bad-request`（核心折叠）。
- 出站一律走宿主 `port.fetchJson`（代理、超时、UA 归核心），本包只补 `user-agent`。

## 上游的坑（都写在测试里）

- **H.15 的 `from`/`to` 只认 `MM/DD/YYYY`**：写 ISO 会回 **HTTP 200 + 0 字节**，不是报错。
- **日期里的 `/` 不能被百分号编码**：`from=03%2F01%2F2026` 同样是 **HTTP 200 + 0 字节**
  （上游不解码 `%2F`）。所以 URL 是手拼查询串的，不走 `URLSearchParams`。
- **期限与列的对应只在第 1 行的描述里**（`at 10-year   constant maturity`），而且上游在词之间
  塞了多个空格；列序不能写死。第 6 行才是表头，首列是 `Time Period`。
- **区间里没有观测时也是 0 字节**（合法空序列）：所以「0 字节」两种含义只能靠 URL 构造正确来区分。
  另有一次实测到**同样的 URL 偶发先回 0 字节**；空 body 会被核心当成功缓存一小时，所以读路径
  对空 body 再问一次，两次都空才认「这个区间没有观测」。
- NY Fed 在区间内没有观测时回 `{ "refRates": [] }`，不是 404；`refRates` 缺失才是形状变化。

## 与核心的许可边界

核心 `dsh-invest` 是 MIT，本包也是 MIT。`dsh-invest` 只作为 `peerDependencies` 引用，
不随本包分发；本包零运行期依赖。
