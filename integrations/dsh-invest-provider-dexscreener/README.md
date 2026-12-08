# dsh-invest-provider-dexscreener

把 **DexScreener** 的跨链 DEX 交易对搜索注册进核心 `dsh-invest` 的数据面。

装上它，宿主多出一个可订阅的 dataset：

```text
dataset:  dexscreener:pairs   （按关键词搜交易对：价格 / 24h 涨跌 / 成交额 / 流动性）
```

卸掉它，依赖它的卡片显示 `dataset-missing`，其它界面不受影响。

## 它接什么

`https://api.dexscreener.com/latest/dex/search?q=<关键词>`，一次搜索覆盖所有它索引的链
（Ethereum / Solana / Base / BNB Chain …）。免 Key、免注册，也没有配额文档。

**⚠️ 这是社区维护的非官方端点**：官方文档只写 `api.dexscreener.com/latest/dex/*` 系列的
一部分，`search` 这条既没有 SLA、也没有版本化承诺。上游随时可能改字段名、改路径、
按 IP 限流或直接下线。本包对形状的假设由 `tests/` 钉住（fixture 是 2026-11-28 的真实
响应片段），上游一改会先在测试里红；但**线上不会有人替你保证它明天还在**。

## 参数

| 参数 | 必填 | 说明 |
|---|---|---|
| `q` | 是 | 关键词：交易对或项目名，如 `pepe`、`bonk`、`0x6982`。1–64 字符，只允许字母、数字、空格与 `.` `-` `_`。 |
| `limit` | 否 | 按流动性排序后最多返回几对，1–30，缺省 10。 |

`limit` 不发给上游：搜索接口一次固定回最多 30 对（没有 `limit` 参数），截断在本地做。

## 载荷

```json
{
  "query": "pepe",
  "pairs": [
    {
      "chainId": "ethereum",
      "dexId": "uniswap",
      "pairAddress": "0xA43fe16908251ee70EF74718545e4FE6C5cCEc9f",
      "baseSymbol": "PEPE",
      "quoteSymbol": "WETH",
      "priceUsd": 0.000003533,
      "priceChangeH24": -1.39,
      "volumeH24": 965085.99,
      "liquidityUsd": 23045438.05,
      "fdv": 1461861682,
      "url": "https://dexscreener.com/ethereum/0xa43fe16908251ee70ef74718545e4fe6c5ccec9f"
    }
  ]
}
```

- `priceUsd` 上游给的是**字符串**（`"0.000003533"`），载荷里已转成 number ——
  否则排序与展示都要在调用方各写一次解析。字符串转不出有限数的**那一对会被跳过**，
  不会变成 `0`。
- `priceChangeH24` / `volumeH24` / `liquidityUsd` / `fdv` / `url` 是可选键：上游缺哪个
  就不出现哪个，不补 `0`。
- 排序按 `liquidityUsd` 降序；没有流动性的对（pumpfun 新盘常见）排最后。
  上游自己的顺序是相关度，不是流动性。
- `baseSymbol` 保留上游原文大小写（`PEPE` 与 `pepe` 都是它给的原样），不归一。
- 上游的 `priceNative` / `marketCap` / `txns` / token 地址不进载荷：前者与 `priceUsd`
  /`fdv` 重复，交易笔数没有消费者。
- 关键词没有匹配时是合法的空结果：`{ "query": "zzz", "pairs": [] }`，不是错误。

## 错误映射

| 情况 | 折成的码 | 界面行为 |
|---|---|---|
| 参数不合法（`q` 缺失/超长/含非法字符、`limit` 越界） | `bad-args` → `bad-request` | 重试无用 |
| 上游 429 | `rate-limited` | 可重试，等一会儿 |
| 上游 5xx / 响应形状不认识 | `upstream-error` | 可重试 |
| 出站失败（DNS/连接重置/超时） | `upstream-error` | 可重试 |

「非空 `pairs` 里一对都认不出」算 `upstream-error`：那是上游改版，不是查无此币 ——
两种情况都折成空载荷会让改版看起来像「这个词没人交易」。

## 轮询下限

`minIntervalMs` 与 `cacheTtlMs` 都是 **30 秒**（核心会把它们抬到 5 秒地板以上）。
价格是秒级的，但这是个没有 SLA 的社区端点，30 秒一读已经是本包愿意承诺的最快节奏；
不要拿它做高频抓取或再分发数据。

实测（2026-11-28）：`q=pepe` → 200 / 30 KB / 30 对。

## 与核心的许可边界

核心 `dsh-invest` 是 MIT，本包也是 MIT。`dsh-invest` 只作为 `peerDependencies` 引用，
不随本包分发；本包零运行期依赖。
