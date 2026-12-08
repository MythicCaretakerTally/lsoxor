# Changelog

## [Unreleased]

- 新增原生 Polymarket CLOB 实盘执行器 `live:polymarket:prediction`：
  - L1 `ClobAuth` EIP-712、L2 HMAC-SHA256、CLOB v2 `Order` EIP-712 签名
    （CTF 域版本 2 / Protocol V2 域版本 3，含 Deposit Wallet ERC-7739 包装）；
  - `GET /balance-allowance`、`POST /order`、`GET /data/order/{id}`、
    `GET /data/orders`、`DELETE /order`、`GET /data/trades` 与 Data API `/v2/positions`；
  - `snapshot`（pUSD 余额 + 官方 Data API 持仓）、`orderStatus`、`openOrders`、
    `cancel`、`probe`、`orderForm`、`previewOrder`、`watch`（用户 WebSocket）；
  - 交易所适配器（`polymarket`，live 账户卡）、凭据字段
    `POLYMARKET_PRIVATE_KEY / ADDRESS / FUNDER_ADDRESS / SIGNATURE_TYPE / API_KEY /
    API_SECRET / PASSPHRASE`，以及缺 API 三元组时的 L1 派生/创建流程；
  - 新增纯 TS keccak256 / EIP-712 / secp256k1（RFC6979、low-s、公钥恢复）实现，
    无新增依赖；离线向量测试覆盖官方 `clob-client-v2` 签名/ HMAC / 金额向量与
    viem 独立生成的订单摘要。
  - 已知边界：不提交任何链上 allowance / split / merge / redeem；不暴露 GTD、
    `reduceOnly` 或条件单；本地 `clientOrderId ↔ orderID` 映射只在进程内存。

- `createPolymarketLake` 改名 `createPolymarketDriver`（行为不变）。


- 湖驱动与 `lake.caps.calendars` 显式提供 24×7 交易日历（UTC 全天开市）。

- `profile` 增加结构化的 `prediction` 字段（结算时间与 closed），供图表面板倒计时/结算标记使用；既有 sections 不变。
- `history` 按 token / 周期 / 15 天窗口缓存历史页；已收盘窗口长期有效，包含当前时间的窗口 60 秒，`limit<=2` 的实时尾巴不吃缓存。

## 0.1.0 - 2026-11-17

- 首个版本:向 `ctx.invest.provideVenues` 注册 venue `polymarket`(预测市场)。
  - `catalog`:Gamma 活跃市场按 24h 成交额取前 3 页(300 个市场),一个 outcome
    一行;ticker 是 `<marketId>.<outcomeIndex>`。
  - `history`:CLOB `prices-history` → 1h / 4h / 1d / 1w / 1M 的概率 K 线。采样
    `fidelity`(5/15/60/240 分钟)一律比周期细 —— 按周期取值会让每根 K 线都是零振幅
    十字星,Vela 不画,整张图看起来是空的。
    上游只接受 ≤15 天窗口,所以按 15 天切片、从 `to` 往过去走(单次最多 24 片),
    图表回溯分页不会断;空页返回 `{ bars: [] }`。
  - `snapshot`:与目录同一次读取,给自选最新概率与 24h 涨跌。
  - `detail`:简况(结果 / 概率 / 结算时间 / 全部 outcome / 结算规则)。
  - 市场家族是核心新增的 `prediction`(非合约家族),不是伪装的 `spot`。
  - 只读:不签名、不下单、不触达钱包。
- 核心新增资产类别 `prediction`(`ASSET_CLASSES` 与 `assetClass` 联合类型):
  预测市场的价格天然落在 0–1、没有复权、结算只有归 1 / 归 0,不能塞进 `crypto`。


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
