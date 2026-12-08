# dsh-invest-provider-blockchain-com

把 **Blockchain.com 的比特币链上数据**注册进核心 `dsh-invest` 的数据面。

装上它，宿主多出两个可订阅的 dataset：

```text
dataset:  blockchain-com:stats   此刻的链上一眼（价格 / 哈希率 / 交易数 / 总供应 / 难度 / 内存池）
dataset:  blockchain-com:chart   一条按时间铺开的序列（价格 / 哈希率 / 交易数 / 难度 / 内存池）
```

卸掉它，依赖它们的卡片显示 `dataset-missing`，其它界面不受影响。

## 它接什么

`api.blockchain.info`，两条端点都免 Key：

| dataset | 端点 | 上游形状 |
|---|---|---|
| `blockchain-com:stats` | `GET /stats` | 一个大对象，`timestamp`（毫秒）+ 二十来个当日统计字段（实测 578 B） |
| `blockchain-com:chart` | `GET /charts/{chart}?timespan=<窗口>&format=json` | `{status, name, unit, period, description, values:[{x: epoch秒, y: number}]}` |

`stats` 的 `mempoolSize` 来自第二个请求 `GET /charts/mempool-size?timespan=3days&format=json`
的最后一点：`/stats` 本身没有内存池字段。这条补丁**失败不影响统计**（取不到就省略该键）。

`chart` 只接五个实测过 `200 + values` 的图表：

| `chart` | 单位（上游 `unit` 原文） | `period` |
|---|---|---|
| `market-price` | `USD` | day |
| `hash-rate` | `Hash Rate TH/s` | day |
| `n-transactions` | `Transactions` | day |
| `difficulty` | `Difficulty` | day |
| `mempool-size` | `Bytes` | **minute**（分钟级采样，点数随窗口降采样） |

## 参数

### `blockchain-com:stats`

无参数。上游的多字段一次就够，`fields` 这类裁剪留到真有人要再说。

### `blockchain-com:chart`

| 参数 | 必填 | 说明 |
|---|---|---|
| `chart` | 否 | 上表五个之一，缺省 `market-price`。 |
| `timespan` | 否 | `1week` / `1month` / `1year` / `5years`，缺省 `1year`。 |
| `limit` | 否 | 最多几个点（**取末尾 = 最近的一段**），1–2000，缺省 500。 |

## 载荷

`blockchain-com:stats`（2026-11-28 真实读取，值原样）：

```json
{
  "asOf": "2026-11-28",
  "marketPriceUsd": 59853.56,
  "hashRate": 9.953126174535925e11,
  "nTx": 561418,
  "totalBtc": 2011840625000000,
  "difficulty": 145088938867954,
  "mempoolSize": 29014593.5
}
```

`asOf` 由上游 `timestamp`（毫秒）折成 UTC 日；其余字段上游缺哪个就少哪个键。
`mempoolSize` 只在内存池那条序列取得到点时出现。

`blockchain-com:chart`：

```json
{
  "chart": "market-price",
  "unit": "USD",
  "points": [
    { "date": "2026-11-26", "value": 60383.43 },
    { "date": "2026-11-27", "value": 60500.92 }
  ]
}
```

`points` 升序（旧 → 新）。上游 `x` 是 epoch **秒**，这里折成 UTC 日 `YYYY-MM-DD`
（日频序列的点都落在 00:00 UTC）。

## 单位与口径（别顺手换算）

- **不换算**：载荷里的数一律是上游原值。要 BTC、要 H/s、要 GB，让读数的人自己决定。
- `hashRate` 是上游 `/stats` 的 `hash_rate`。上游没在载荷里声明它的单位；把同时段
  `charts/hash-rate`（`Hash Rate TH/s`）拿来对照，两者相差约 1000 倍
  （2026-11-28：`9.95e11` vs `9.05e8` TH/s），所以 `stats.hashRate` 的口径是 **GH/s**。
  这只是实测推断，不是上游的文档承诺 —— 所以本包原样保留，绝不乘除。
- `totalBtc` 是上游 `totalbc`，单位是**聪**：`2011840625000000` 即 20,118,406.25 BTC。
  字段名照契约走，值不除 `1e8`。
- `chart` 的 `unit` 取上游 `unit` 原文；上游把它改名（例如 TH/s 换 EH/s）时，报的是
  改后的那一份，不是本包里的常量。只有上游连 `unit` 都不给时才用实测兜底。
- `mempool-size` 是**分钟级采样**（上游 `period: minute`），所以同一天会出现好几个点；
  点数还随窗口降采样（2026-11-28 实测 3 天窗口 178 点、1 年窗口 1519 点）。载荷不按日
  聚合 —— 聚合成哪个值（均值？收盘？）是读数的人的选择，替它决定就等于藏掉信息。
- `mempool-size` 这条序列在上游**本身滞后**（2026-11-28 实测最后一点落后约 27 小时），
  而 `stats.asOf` 说的是统计快照的时刻。所以内存池探针只取 3 天窗口：上游停更超过
  3 天就拿不到点，`mempoolSize` 直接省略，而不是把一个月前的数当成今天的。

## 坑：`timespan=1month` 上游回 404

2026-11-28 连测两次一致：`charts/market-price?timespan=1month` → **HTTP 404 +
`{"status":"not-found","error":null}`**，而 `1months`（以及 `30days`）是 200、同样是
30 个点。

所以对外的窗口叫 `1month`（人话），请求时换成 `1months`。要是把 `1month` 原样发出去，
用户会为自己的正确拼写收到一个「不支持」。

顺带：`1day`、`alltime` 也是 404；`3days`、`2weeks`、`10years`、`all` 能用，但没进
枚举 —— 声明了就得替它服务。

## 限流

- **免 Key**。上游走 Cloudflare，`/stats` 回 `cache-control: public, max-age=60`，没有
  公开的配额承诺。
- 本包声明的轮询下限：`stats` **5 分钟**、`chart` **1 小时**；`cacheTtlMs` 与它们同值。
  `stats` 一次读会打两个请求（统计 + 内存池），下游别把它当免费端点高频轮询。
- 上游 429 → `rate-limited`（可重试）；本包不做包内串行，靠上面的下限与核心的缓存/单飞。

## 错误分类

| 情形 | `code` | 界面该怎么办 |
|---|---|---|
| `chart` / `timespan` / `limit` 不合法 | `bad-args`（核心折 `bad-request`） | 改参数，重试无用 |
| HTTP 429 | `rate-limited` | 等一会儿重试 |
| `stats` 回 404（端点下线） | `not-covered` | 这个源不再有这个面，重试无用 |
| `chart` 回 404 / 200 但形状不认识 | `not-covered` | 同上（映射见下） |
| 5xx / 形状变化 / 出站抛错 | `upstream-error` | 可重试 |
| `values: []` | —— 合法空序列，`points: []` | 不是错误 |

`chart` 的「200 但形状不认识」也折 `not-covered` 是有意的：`chart` 与 `timespan` 都是
枚举，补参数已无从补起，重试只会刷日志。代价是上游偶发坏响应会被当成「不支持」，
好在它不会让界面无限重试。

## 与核心的许可边界

核心 `dsh-invest` 是 MIT，本包也是 MIT。`dsh-invest` 只作为 `peerDependencies` 引用，
不随本包分发；本包零运行期依赖。
