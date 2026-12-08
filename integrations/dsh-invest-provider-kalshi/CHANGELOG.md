# Changelog

## Unreleased

- **原生 Kalshi 执行器（testnet / live）**：之前只有本地模拟盘。现在同一份
  `execution` 切面里同时挂 `paper:kalshi:prediction`、`testnet:kalshi:prediction`
  （Kalshi demo）与 `live:kalshi:prediction`。走 `POST /portfolio/events/orders`（v2；
  旧 `/portfolio/orders` 写端点已 410）与 `DELETE ...?market_ticker=…`；实现
  `place` / `orderStatus` / `openOrders` / `cancel` / `snapshot` / `probe` /
  `watch` / `reconcile` / `previewOrder` / `orderForm`。
- **认证**：`KALSHI-ACCESS-*` 头，签 `ts + METHOD + path`（含 `/trade-api/v2`、不含
  query）；支持 RSA-PSS(SHA-256, salt=digest length) 与 Ed25519 PEM。凭据走
  `ctx.invest.credentialStore`，环境默认 live 用 `KALSHI_API_KEY_ID` /
  `KALSHI_PRIVATE_KEY`，demo 用 `KALSHI_DEMO_API_KEY_ID` / `KALSHI_DEMO_PRIVATE_KEY`。
  没配凭据时执行器仍可构造，只在使用时返回 `unauthorized`。
- **订单语义**：核心 `buy`/`sell` → Kalshi `bid`/`ask`（YES 单边本，价格不翻转）；
  `GTC`/`IOC`/`FOK`、`post_only`（仅 GTC 限价）、`reduce_only`（仅 IOC）；市价单按 IOC
  提交并用参考价；201 的 `fill_count` / `remaining_count` 决定返回成交还是挂单，未知结果
  折成 `unknown`，绝不伪造成交。撤单按 `client_order_id` 找单后带 `market_ticker` 删除。
- **账户快照**：`balance_dollars` / `portfolio_value_dollars` 读现金与权益；持仓保留
  Kalshi 带符号的 YES 张数（负 = 多 NO），`avgPrice` 由 `market_exposure_dollars` /
  `|qty|` 推出，`markPrice` 取当前 YES 价（读不到退回成本）。缺字段/读失败抛错。
- **私有推送**：`watch()` 用带签名握手头的原生 WebSocket（本包仍零运行期依赖）订阅
  `user_orders` / `fill` / `market_positions`，指数退避重连、ping/pong 心跳、退订清理。
- **交易所适配器**：`kalshi` 的 probe 走签名 `GET /portfolio/balance`，派生 `prediction`
  账户卡；适配器声明三个执行器 id。
- **测试**：新增签名（RSA-PSS / Ed25519 验签）、执行器（下单映射/成交与挂单/查单/撤单/
  快照/探针/凭据/环境变量/watch 重连）、适配器与 manifest 接线的 mock-fetch 用例；一致性
  套件覆盖新的三模式切面。全部不触网、不发真实订单。

## 0.1.0

- 首个版本：注册 venue `kalshi`（预测市场 / 事件合约），四个切面：
  `catalog`（活跃、非组合市场）+ `history`（0–1 概率 K 线：1h 原生、1d 本地聚合）+
  `quote`（按 ticker 的批量报价：买一 / 卖一 / 最近成交）+ `detail`（结算规则、结算时间、行权价）。
- 上游是 `api.elections.kalshi.com/trade-api/v2` 的**公开行情**，免认证；所有出站只带一个 UA。
- **不做下单**：交易要 RSA-PSS(SHA256) 签名（ROADMAP §5.1 记了形状），本包不声明 `execution`。
- 目录带 `mve_filter=exclude`：不带它时 `status=open` 的前 1000 个市场全是 `KXMVE…` 组合
  （2026-11-28 实测），本地前缀过滤会得到空目录；本地仍保留前缀 + `status` 两道兜底。
- `1d` 由 1h 聚合：上游 `period_interval=1440` **恒回空数组**，所以不声明上游日线。
- 上游给的是**区间结束**时刻（`end_period_ts`），bar 的 `eventTime` 是开盘（减 1 小时）。
- 没有 OHLC 的小时（上游只给 `previous_dollars`）跳过，不造零振幅假 K 线。
- 分页：升序 → 去重留最后 → 裁 `[from, to]` → 取尾部 `limit` 根；单次上游请求按 5000 根切段。
- 报价：价格取买卖一中间价，`prevClose` 只在 `previous_price > 0` 时给，未覆盖的 id 放 `missing`。


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
