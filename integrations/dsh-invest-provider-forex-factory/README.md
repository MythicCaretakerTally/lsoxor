# dsh-invest-provider-forex-factory

把 **Forex Factory 的本周财经日历**（经济事件日历）注册进核心 `dsh-invest` 的数据面。

装上它，宿主多出一个可订阅的 dataset：

```text
dataset:  forex-factory:calendar   （本周经济事件：时间 / 国家 / 影响级别 / 预期 / 前值）
```

卸掉它，依赖它的卡片显示 `dataset-missing`，其它界面不受影响。

## 端点

`https://nfs.faireconomy.media/ff_calendar_thisweek.json`（免 Key，约每小时刷新一次）。

**只覆盖本周**：文件名里的 `thisweek` 就是全部语义 —— 上游没有按周、按日的查询参数。
所以「上周的高影响事件」或「下周的日历」都读不到，要历史日历得另找源。返回的
`weekOf` 也只是**本页覆盖的第一天**（导出本身没有周标识，取所有事件日期的最小值），
不是可查询的周参数。

## 参数

| 参数 | 必填 | 说明 |
|---|---|---|
| `impact` | 否 | `all` / `low` / `medium` / `high`，缺省 `all`。比较时忽略大小写。 |
| `country` | 否 | 三位国家/货币代码（如 `USD`、`CNY`、`NZD`），或 `all`（缺省）。忽略大小写。 |
| `limit` | 否 | 最多几条事件，1–200，缺省 100。 |

## 载荷

```json
{
  "weekOf": "2026-11-22",
  "events": [
    {
      "title": "CPI m/m",
      "country": "AUD",
      "date": "2026-11-24T19:30:00-05:00",
      "impact": "High",
      "forecast": "0.4%",
      "previous": "0.8%"
    }
  ]
}
```

- `events` 按 `date` **升序**（按时刻排，不是按字符串排 —— 偏移不同时两者不一致）；
  `limit` 在这一步之后截断。
- `date` 是上游原文：**ISO-8601 带时区**，不换算、不丢偏移。
- `forecast` / `previous` 是上游的**文本**（`0.8%`、`201K`、`-27`、`3.37|1.1`），
  不解析成数。上游给空串时不出现这两个键（缺失 ≠ 空字符串）。
- **空数组是合法的**：参数收窄到没有匹配事件时返回 `events: []`，不是错误。

## 错误分类

| 情况 | 折成 |
|---|---|
| 参数不合法（`impact` / `country` / `limit`） | `bad-args`（核心折 `bad-request`） |
| 上游 HTTP 429 | `rate-limited` |
| 上游 5xx、非 2xx、响应不是数组、数组里一行都认不出 | `upstream-error` |

## 限流与缓存

上游对**重复下载回 429**（2026-11-28 实测），因此：

- `minIntervalMs` 与 `cacheTtlMs` 都是 **15 分钟**；
- 包内还对整份上游响应做 **15 分钟 TTL 缓存 + 单飞**：这份 URL 不带参数，
  一份响应就够 `impact=high`、`impact=low` 等所有参数组合用，不会因为换参数再打一次上游；
- 失败（429 / 5xx / 网络）**不进**这个缓存，下次读会重新尝试（核心另有 5 秒负缓存）。

## 口径与坑

- `impact` 的真实取值不止需求里那三档：本周导出里还有 **`Holiday`**（银行假日），
  历史上也出现过 `Non-Economic`。所以 `impact` 字段保留上游原文（`Low` / `Medium` /
  `High` / `Holiday`），而 `impact` **参数**只认 `all` / `low` / `medium` / `high`；
  只有 `all` 会带出 `Holiday`。
- 事件时间用上游的 **ET 偏移（`-05:00` / `-04:00`）**。想按本地日切分要向消费者自己换算，
  本包不猜用户时区。
- 日期必须带时区，裸日期（`2026-11-24`）按坏行跳过：没有偏移就无法排序。
- 上游对同一时刻会并列多条事件（同一国家的 CPI 系列），本包保持上游顺序。

## 与核心的许可边界

核心 `dsh-invest` 是 MIT，本包也是 MIT。`dsh-invest` 只作为 `peerDependencies` 引用，
不随本包分发；本包零运行期依赖。
