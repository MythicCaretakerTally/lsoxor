# dsh-invest-provider-tiingo

Tiingo 的美股与外汇分钟 / 日线 K 线。

| venue | 市场 | 标的写法 | 周期 |
|---|---|---|---|
| `tiingo` | 美股 | `AAPL` / `BRK.B` | `1m / 5m / 15m / 30m / 1h / 1d` |
| `tiingo.fx` | 外汇 | `EURUSD` / `EUR/USD` | `5m / 1h / 1d` |

## 配置

只要一个 Key：`TIINGO_API_KEY`（工作区凭据 → 启动环境），请求头 `Authorization: Token <key>`。
没有插件配置表单。

## 目录

全量美股目录：官方公开的 `supported_tickers.zip`（ZIP 内 `supported_tickers.csv`），
只取 `assetType=Stock`。清单没有名称列，目录行用 ticker 当展示名；K 线仍按
`TIINGO:TICKER` 取（注意免费档的 500 标的/月）。

外汇目录：`/tiingo/fx`，一次返回 290 个三位 ISO 货币对；`us100usd` 这类指数 /
商品行按 base/quote 字段过滤掉。

## 限制

- 免费档：**500 个唯一标的/月、50 次/小时、1000 次/天**。包内按 50 次/小时做令牌闸，
  额度用完最多等 5 秒再抛 `rate-limited`。
- 美股分钟走 `/iex/{ticker}/prices`（IEX 实时），日线走 `/tiingo/daily/{ticker}/prices`。
- 外汇走 `/tiingo/fx/{ticker}/prices`，`resampleFreq` 分别取 `5min` / `1hour` / `1day`。
- 不复权：用原始价字段，不碰 `adj*`。
- 没有详情/盘口。
