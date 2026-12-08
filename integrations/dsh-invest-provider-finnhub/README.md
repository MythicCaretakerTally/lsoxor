# dsh-invest-provider-finnhub

Finnhub 的美股、外汇与加密数据面：3 个 venue、107 个 dataset、1 个下载动作与 `trades` 推送。

| venue | 市场 | 标的写法 | 切面 |
|---|---|---|---|
| `finnhub` | 美股 | `AAPL` / `BRK.B` | 目录 / K 线 / 报价 / 详情 / trades |
| `finnhub.forex` | 外汇 | `OANDA:EUR_USD` / `EUR_USD` | 目录 / K 线 / trades |
| `finnhub.crypto` | 加密 | `BINANCE:BTCUSDT` / `BTCUSDT` | 目录 / K 线 / 简况 / trades |

## 配置

| 字段 | 说明 |
|---|---|
| `FINNHUB_API_KEY` | 设置页或工作区 `.env`。认证头 `X-Finnhub-Token`，不进 URL。 |
| `plan` | `free` / `basic` / `premium`，对应 60 / 150 / 300 次/分；注册期读取，改档需重载插件。 |

## 数据面

- **行情**：全量美股目录、分钟与日线（周/月由日线聚合）、实时报价、外汇与加密目录/K 线。
- **详情**：个股新闻、公司简况（免费版 + 付费版合并）、币种简况。
- **dataset**：公司档案、财报与一致预期、股东与内部人、基金/ETF、债券、宏观、另类数据、全球公告搜索、AI Copilot 等 107 个端点。完整映射见
  spec §2.2。
- **动作**：`finnhub.download_filing` 把全球公告原文写到工作区 `.dsh/invest/filings/`。
- **推送**：`trades`，`wss://ws.finnhub.io`，30 秒心跳，支持退订。

## 限制

- 免费档 60 次/分钟；K 线、财报、预期、基金、债券、逐笔、AI 等端点需要付费档，403 会显示成
  `not-covered` 并指向套餐。
- dataset 单份载荷 ≤ 512 KiB（`finnhub:transcript` 与 `finnhub:ai-chat` 为 1 MiB）；大端点默认
  收窄日期窗口与行数。
- 加密目录聚合 40 家交易所、外汇全量（上限 100 家）；其余交易所用 `finnhub:crypto-symbols` /
  `finnhub:forex-symbols` 单点读。
- 新闻免费档只覆盖最近一年；财报惊人免费档最近 4 季、财报日历 1 个月。
