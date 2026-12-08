# dsh-invest-provider-twelvedata

Twelve Data 的美股与外汇分钟 / 日线 K 线。

| venue | 市场 | 标的写法 | 周期 |
|---|---|---|---|
| `twelvedata` | 美股 | `AAPL` / `BRK.B` | `1m / 5m / 15m / 30m / 1h / 1d` |
| `twelvedata.fx` | 外汇 | `EURUSD` / `EUR/USD` | `1m / 5m / 15m / 30m / 1h / 1d` |

## 配置

只要一个 Key：`TWELVEDATA_API_KEY`（工作区凭据 → 启动环境）。本包没有插件配置表单。

## 目录

全量美股目录：`/stocks?country=United States&type=Common Stock`，按 `count` 逐页补齐。
外汇目录：`/forex_pairs`，一次返回约 1399 个货币对，契约 ticker 统一成 `EURUSD`。
两个目录都需要 `TWELVEDATA_API_KEY`。

## 限制

- 免费 **Basic**：8 credits/分钟、800/天。包内令牌闸在额度用完时最多等 5 秒，再抛 `rate-limited`。
- `1min` 数据只从 **2020-02-10** 开始；intraday 一般只有几年。
- **只开美股与外汇**：HKEX 与 A 股交易所需要 Pro 及以上档位，本包不声明这两个市场（声明了就是让用户点了才 403）。
- 不复权；`status:'error'` 的 200 响应会当错误抛，不折成空页。
