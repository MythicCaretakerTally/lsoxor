# dsh-invest-provider-fortytwo

把 **42.space** 的事件结果代币注册进核心 `dsh-invest`。

```text
venue:  fortytwo
ticker: 0x38d8ca35d8662b2c6c94199497d787c93aa34fee.2
```

四个行情切面：

| 面 | 上游 |
|---|---|
| 目录 | `GET /api/v1/markets?limit=100&offset=…&order=volume&ascending=false&status=live` |
| 历史 | `GET /api/v1/market-data/ohlc?market&token_id&interval&start_ts&end_ts&limit` |
| 报价 | `GET /api/v1/market-data/prices?market&token_ids=…`（同一市场最多 50 个） |
| 简况 | `GET /api/v1/markets/{address}?locale=…` |

## 三条必须先知道的事

1. **公开只读、不需要 Key。** 目录、K 线、价格与市场详情都在
   `https://rest.ft.42.space` 下免认证可读。文档标注这是 **REST API (Alpha)**，
   字段可能变化。本包只带一个 UA，不读凭据。
2. **仅支持本地模拟盘。** 42 的 mint / redeem / claim 是 BNB Chain（ChainId 56）上的合约调用，
   REST 没有下单接口。`paper:fortytwo:prediction` 按 USDT 模拟买卖，只盯市，不自动兑付。
3. **价格不是概率。** 42 的 outcome token 用 USDT 计价，结算按资金池比例分配，
   payout 不是固定 1 美元。一个市场里所有 outcome 的价格之和**不必**等于 1；本包把
   上游 `price` 原样交给核心，核心按原始价格展示、不做 0–1 夹逼、不要求价格和为 1。

## 标的形式

`<marketAddress>.<tokenId>`：

- 地址大小写不敏感；读的时候折成小写。
- token id 是结果代币的 ERC-6909 token id（十进制），去掉前导零。
- 一个市场有多种 outcome；每个 outcome 是独立标的。`description` 写成
  `问题 · 结果名`，预测面板靠这个前缀把同一市场的全部 outcome 聚回来。
- 语法：`^0x[0-9a-fA-F]{40}\.[0-9]+$`。

## 周期

42 的原生桶：`1s / 10s / 1m / 3m / 30m / 2h / 6h / 12h / 1d`。没有 `5m`、`15m`、`1h`、
`4h`、`1w`、`1M`；核心会让这些档位置灰。周期由本包的 `history.caps.timeframes`
声明，核心不维护固定允许清单。

`limit` 在窗口比它大时**不是截尾，而是抽稀**：实测 41 根、`limit=3` 会返回首中尾三根。
所以每次请求的窗口按 `limit` 根限制，再取尾部；大的回溯由核心用 `to` 往前分页。

## 分页与错误

- 目录：`limit=100`（超过 100 上游要求 gzip，取 100 避免 406），按 volume 倒序读前 3 页；
  短页或 `hasMore=false` 就停。不在目录里的市场仍可按 ticker 画图。
- 历史：时间参数是 Unix **秒**；返回的 `t` 也按秒转成毫秒。空窗口是合法的空页。
- 报价：按市场聚合，一批最多 50 个 token（`caps.batch = 50`）；未被覆盖的目标进
  `missing`，不编 0。429 / 5xx 才让整批失败。
- 价格：`price` 缺失或 ≤ 0 视为没有报价，不放 0。

| 情况 | 折成 |
|---|---|
| 404（市场 / token 不存在） | `not-covered` |
| 400（参数不合法） | `not-covered`（写错了，不是上游故障） |
| 429 | `rate-limited` |
| 5xx / 形状不认识 | `upstream-error` |
| 200 但窗口内没有 K 线 | 空页 |
| 200 但市场没有价格 | quote 的 `missing` |

## 不接什么

- 实盘交易需要钱包、合约 ABI、签名与资金管理，不在本包。
- `stream`：公开文档里没有 WebSocket，报价靠轮询。
- `lake`：先不接（事件市场结算后历史价值有限，且 42 的 OHLC 窗口语义需要单独验证）。
- `snapshot`：价格走批量 `quote`。
