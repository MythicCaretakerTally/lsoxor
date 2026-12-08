# dsh-invest-provider-alpaca

Alpaca 的美股分钟与日线 K 线。

| venue | 市场 | 标的写法 | 周期 |
|---|---|---|---|
| `alpaca` | 美股 | `AAPL` / `BRK.B` | `1m / 5m / 15m / 30m / 1h / 1d` |

## 配置

两个 Key：`APCA_API_KEY_ID` 与 `APCA_API_SECRET_KEY`（工作区凭据 → 启动环境）。
请求头用 `APCA-API-KEY-ID` / `APCA-API-SECRET-KEY`。

## 目录

目录通过 `GET /v2/assets?status=active&asset_class=us_equity` 读取。仅配置 Paper 时只访问 Paper。若同时配置两套环境，实盘鉴权失败后用独立的 Paper 凭据查询目录。

## 限制

- 免费档：**IEX** 行情、200 请求/分钟、历史自 2016、**最近 15 分钟受限**；SIP 需付费。
- 只声明 `feed=iex`：切 `sip` 会 403，所以本包不提供这个开关。
- 不复权（`adjustment=raw`）。
- 只有美股，没有详情/盘口。
- 窗口尾部可能少几根（免费档延迟），这是上游行为，不是空页。

## 交易执行器

三种执行模式，各自独立的端点与凭据，互不降级：

| 模式 | 含义 | REST | 私有推送 |
|---|---|---|---|
| `paper` | 本地模拟盘（核心 `cashPaperExecution`） | — | — |
| `testnet` | **Alpaca 官方 Paper Trading**（券商模拟环境） | `https://paper-api.alpaca.markets` | `wss://paper-api.alpaca.markets/stream` |
| `live` | Alpaca 实盘 | `https://api.alpaca.markets` | `wss://api.alpaca.markets/stream` |

执行器 id：`paper:alpaca:stock` / `testnet:alpaca:stock` / `live:alpaca:stock`。

创建连接时可使用以下环境默认值。已连接账户只读取本环境保存的凭据。手工账户若之前只使用环境值或未区分模式的记录，需在账户页重新保存密钥。标准受管连接沿用原记录。

- live：`APCA_API_KEY_ID` / `APCA_API_SECRET_KEY`
- testnet（Paper）：`APCA_PAPER_API_KEY_ID` / `APCA_PAPER_API_SECRET_KEY`
- 请求头：`APCA-API-KEY-ID` / `APCA-API-SECRET-KEY`

官方接口（Alpaca Trading API v2，2026-12-22 官方 reference）：

- `POST /v2/orders`：`market` / `limit` / `stop` / `stop_limit` / `trailing_stop`；
  `day` / `gtc` / `ioc` / `fok`；碎股数量为十进制字符串（最多 9 位小数）。
- `GET /v2/orders:by_client_order_id?client_order_id=…`：按本地单号回查（恢复/同步用）。
- `GET /v2/orders?status=open`、`GET /v2/orders/{id}`。
- `DELETE /v2/orders/{id}`（先按 client id 找到订单号再撤单）。
- `GET /v2/account`、`GET /v2/positions`、`GET /v2/assets/{symbol}`。
- 用户数据流：`{action:"auth",key,secret}` → `authorized` → `listen: ["trade_updates"]`（Paper 的帧是二进制，按 UTF-8 解码）。

**明确不支持**（本执行器拒绝，不会偷偷改名）：原生 post-only、reduce-only、独立止盈单。
Alpaca 的 `bracket` / `oco` / `oto` 与 extended_hours 本轮未接（核心 OrderIntent 没有对应字段）。

成本计算：股票数量按股，`notional = qty × 成交均价`；费用不由订单响应返回，本包**不估算为 0**。
Alpaca 股票结算 T+1（`settlement.days = 1`）。账户 `cash`、`equity` 与 `buying_power`
（写入 `availableCash`）是三个不同口径，分别读取，不互相替代。

测试：80 个离线用例（mock HTTP / 假 socket，无真实订单、无真实凭据）覆盖签名头、请求体、
状态映射、部分成交、按 id 回查、撤单、快照、探针、订单表单、私有推送与断线重连。
真实 sandbox/live 联调尚未进行（需要用户自己的 Key）。
