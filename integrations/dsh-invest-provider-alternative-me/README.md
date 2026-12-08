# dsh-invest-provider-alternative-me

把 **Alternative.me 的加密恐慌贪婪指数**（Crypto Fear & Greed Index）注册进核心
`dsh-invest` 的数据面。

装上它，宿主多出一个可订阅的 dataset：

```text
dataset:  alternative-me:fear-greed   （0–100 的情绪指数：最新读数与分类 + 历史日序列）
```

卸掉它，依赖它的卡片显示 `dataset-missing`，其它界面不受影响。

## 端点

```text
GET https://api.alternative.me/fng/?limit=N
```

实测（2026-11-28）返回 200，形状：

```json
{
  "name": "Fear and Greed Index",
  "data": [
    {
      "value": "10",
      "value_classification": "Extreme Fear",
      "timestamp": "1795824000",
      "time_until_update": "70310"
    },
    { "value": "12", "value_classification": "Extreme Fear", "timestamp": "1795737600" }
  ],
  "metadata": { "error": null }
}
```

- `data` 按时间**倒序**（最新在前）；`value` / `timestamp` 都是**字符串**。
- `timestamp` 是**秒**，取日必须按 **UTC**。
- `time_until_update` 只有最新一行有，本包忽略它（刷新倒计时不是历史事实）。

## 参数

| 参数 | 必填 | 说明 |
|---|---|---|
| `limit` | 否 | 最多回几个日点（从最新往前取），1–1000，缺省 30。 |

`limit` 会原样传给上游。**不要给 0**：上游 `limit=0` 表示全量历史（数千条），而 dataset
载荷上限是 512 KiB，所以本包把下限钉在 1、上限钉在 1000（实测约 60 KB）。

## 载荷

```json
{
  "latest": { "date": "2026-11-28", "value": 10, "classification": "Extreme Fear" },
  "points": [
    { "date": "2026-11-26", "value": 11, "classification": "Extreme Fear" },
    { "date": "2026-11-27", "value": 12, "classification": "Extreme Fear" },
    { "date": "2026-11-28", "value": 10, "classification": "Extreme Fear" }
  ]
}
```

- `points` 按日期**升序**（旧 → 新）；上游的倒序在这里已经翻过来，调用方不必再排。
- `latest` 是 `points` 的最后一条（最新一天）；同一份数据在 `points` 里也能找到。
- `data: []` 是合法的空：载荷是 `{ "points": [] }`，**没有** `latest` 键，也不是错误。

## 单位与口径（别顺手换算）

- 这是 **0–100 的情绪指数**，不是价格、不是收益率、不是波动率。`value` 是整数分值。
- `classification` 是上游原文（`Extreme Fear` / `Fear` / `Neutral` / `Greed` /
  `Extreme Greed`），不翻译、不映射成数字。
- 日期是上游时间戳的 **UTC 日**。本机在 +08 时区，按本地时区取日会把 UTC 午夜的点
  算到第二天，整条序列错一天。
- 它是一份**市场情绪读数**，不是交易信号：买卖判断请自行叠加其它证据。

## 限流与错误

- 免 Key。上游对匿名请求有隐性配额（本次未压测），本包把轮询下限声明为 **1 小时**
  （日频，一小时一读足够），`cacheTtlMs` 是同一值。
- 上游 429 → `rate-limited`；5xx / 形状变化 → `upstream-error`；参数错 → `bad-request`。
- 出站只走核心的 `EgressPort.fetchJson`，UA 为
  `dsh-invest-provider-alternative-me/0.1 (+https://github.com/LinXueyuanStdio/dsh-invest)`。

## 与核心的许可边界

核心 `dsh-invest` 是 MIT，本包也是 MIT。`dsh-invest` 只作为 `peerDependencies` 引用，
不随本包分发；本包零运行期依赖。
