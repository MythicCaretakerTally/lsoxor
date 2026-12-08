# dsh-invest-provider-futu

通过本机 **FutuOpenD**（WebSocket 33333）取港股 / 美股 / A 股 K 线，并通过同一个本地网关做原生交易（Futu 模拟账户 / 真实账户）。

| venue | 市场 | 标的写法 | 周期 |
|---|---|---|---|
| `futu.hk` | 港股 | `700.HK` | `1m / 5m / 15m / 30m / 1h / 1d` |
| `futu.us` | 美股 | `AAPL.US` | 同上 |
| `futu.sh` | 沪股 | `600519.SH` | 同上 |
| `futu.sz` | 深股 | `000001.SZ` | 同上 |

另有聚合行情 venue `futu`（仅数据面）：原生交易执行器的 `venue` 是 `futu`，所以它把四个市场的目录 / K 线 / 推送按 ticker 后缀委派回来，图表票据按 `executor.venue === chart.venue` 才能命中它。四个行情 venue 不变。

## 前置条件

1. 本机运行 **FutuOpenD** 并登录，开启 WebSocket 端口（默认 `33333`，地址 `ws://127.0.0.1:33333`）。
2. 账户有对应市场的**行情权限**；没有权限时上游在 `retMsg` 里说原因，图表显示 `not-covered`。
3. 宿主部署打开了 `EgressPort.openWebSocket`（只允许 loopback）。没有时本源的端点不存在。
4. **原生交易**还需要：在 OpenD 里已登录交易账户并**手动解锁交易**（如在 OpenD 界面解锁）。本插件不保存交易密码，也不调用 `Trd_UnlockTrade`——未解锁时上游会说「请先解锁交易」，执行器把它归为 `unauthorized`，请用户去 OpenD 处理。

不需要 API Key：凭据是「本机 OpenD 已经登录并解锁」。

## 原生交易

- 模式：`testnet` = `TrdEnv_Simulate (0)` 的 Futu 模拟账户；`live` = `TrdEnv_Real (1)` 的真实账户。`paper` 仍是本地的现金模拟盘（四个行情 venue 各一份），完全不出网。
- 执行器 id：`testnet:futu:stock` / `live:futu:stock`；`paper` 沿用 `paper:<venue>:stock`。
- 账号选择：探针只调用 `Trd_GetAccList`。适配器为每个 `TrdAcc × trdMarketAuthList` 生成一张账户卡，`TradingAccount.market` 写 `hk-<accID>` / `us-<accID>` / `cn-<accID>`，执行器据此还原 `TrdHeader`。手工账户可用凭据里可选的 `accId` / `trdMarket`；都没有时按 `Trd_GetAccList` 自动选（同环境、有对应市场权限的第一个账号）。账户卡按模式过滤（`live` 只看 `trdEnv=1`）。
- 可选凭据（都**不是秘密**）：`opendUrl`（默认 `ws://127.0.0.1:33333`，也读 `FUTU_OPEND_URL`）、`accId`（`FUTU_ACC_ID`）、`trdMarket`（`HK`/`US`/`CN`，`FUTU_TRD_MARKET`）。**没有交易密码字段**。
- 订单类型：`limit → Normal`、`market → Market`、止损 `stop-limit → StopLimit` / `stop-market → Stop`、止盈 `take-profit-limit → LimitifTouched` / `take-profit-market → MarketifTouched`、`trailing-stop → TrailingStopLimit/TrailingStop`（`TrailType_Ratio`，`trailValue` 用百分比）。条件单的 `auxPrice` 是 `stopPrice`；追踪止损的 `activationPrice` 作为 `auxPrice`。`timeInForce` 只映射 `GTC` / `IOC`，未给时用 `DAY`（Futu 的 `DAY=0`）；`FOK` 明确拒绝。`postOnly` 与 `reduceOnly` Futu 没有对应字段，**明确拒绝**。
- 下单返回：`Trd_PlaceOrder` 只返回 `orderID`，执行器返回 `RestingOrder`、`filledQty=0`，**不把「已受理」记成成交**；后续靠 `orderStatus` / `openOrders` / 推送收口。`clientOrderId` 原样写进 `remark`（≤64 UTF-8 字节，超长直接拒单，不截断）。`orderID` / `accID` / `connID` 等 64 位整数全程用 bigint / 十进制字符串，不经过 `number` 丢精度。
- `PacketID`：`InitConnect` 的 `connID` + 该连接内从 1 单调递增的 `serialNo`，写进 `Trd_PlaceOrder` / `Trd_ModifyOrder` 的 field 1。写请求绝不自动重试；超时/网络失败按 `venue-error`（核心记 unknown），不会重复下单。
- 查询：`snapshot` = `Trd_GetFunds` + `Trd_GetPositionList`；`openOrders` = 当日 `Trd_GetOrderList` 里未终态的订单；`orderStatus` 先查当日订单，找不到再查最近 90 天的历史订单；`cancel` 用当日订单或内存映射把 `clientOrderId` 换成 `orderID` 后发 `Trd_ModifyOrder(Cancel)`。上游拒撤会重查一次，已终态则返回 `false`。
- **多币种**：`snapshot` 的 `cash` 只取主币种（`funds.currency` 对应的 `cashInfoList` 项，否则第一项，否则 `funds.cash`），**不跨币种求和**；`equity` 用该 `trdMarket` 的 `totalAssets`。执行器不声明 `settleCurrency`（Futu 账户跨 HKD/USD/CNY），`accountKind='cash'`、`supportsLeverage=false`、`supportsShort=false` 是保守的静态声明。
- 推送：`watch` 用独立连接调用 `Trd_SubAccPush`，把 cmd 2208 (`Trd_UpdateOrder`) / 2218 (`Trd_UpdateOrderFill`) 折成核心的 `{kind:'order', at, clientOrderId?}` 刷新事件（成交推送用 `orderID` 映射回 `clientOrderId`）。断线按 1s→30s 有界退避重连并重新 `Trd_SubAccPush`；退订函数会清掉重试定时器、监听并关闭连接。Futu 这条协议没有资金/持仓推送，没伪造 `account` 事件。
- 认证失败：OpenD 返回「请先解锁交易 / 未登录 / 权限不足」→ `unauthorized`；本机连不上 → `unreachable`。probe 只读 `Trd_GetAccList`，绝不下单、不改账户状态。
- `fetchOrders` 指 `openOrders`；`fetchBalance` / `fetchPositions` 共用 `snapshot`。核心目前没有改单（amend）契约，执行器也不声明；`Trd_ModifyOrder` 只实现了 Cancel。执行器没有 dispose 钩子：交易请求按次建连并在 `finally` 关闭，`watch` 的连接由退订函数负责关闭。

协议字段号来自 `futu-api@10.12.7208`（见 [docs/protocol.md](docs/protocol.md)），不引 SDK 也不引 protobufjs；WebSocket 用宿主注入的出站面（`scope.connect` / `EgressPort.openWebSocket`），只允许 loopback。

## 限制

- 单次最多 **1000 根**；翻页由核心按 `to` 往回走。
- 不复权（`rehabType = 0`）。
- 目录走 OpenD 的 `Qot_GetStaticInfo`（`market + secType=股票`）拉全市场；OpenD 未运行时目录读取失败，不再用内置种子冒充全市场。
- 本地模拟盘用现有行情权限订阅 [盘口](https://openapi.futunn.com/futu-api-doc/quote/get-order-book.html) 和 [逐笔成交](https://openapi.futunn.com/futu-api-doc/quote/get-ticker.html)，占用 OpenD 订阅额度。每 3 秒读取最多 10 档和最近 1000 笔，按成交序号去重。只用有主动方向的正常成交推进排队。
- 原生交易不覆盖：`reduceOnly` / `postOnly` / `FOK` / 改单 / 全部撤单的一次性入口、盘前盘后（`fillOutsideRTH` 不填，默认 false）、多币种汇总、Margin 杠杆能力的静态声明。
- 协议帧与字段号依据 `futu-api@10.12.7208`，见 [docs/protocol.md](docs/protocol.md)；上游改协议只能靠测试发现。

## 验证

```bash
pnpm --filter dsh-invest-provider-futu run check:all
```

单测用假 WebSocket（不发真连接、从不在真实 OpenD 上下单），原生交易的编解码 / 假 OpenD 应答 / 推送 / 重连都在 `tests/trade-*.spec.ts` 与 `tests/exchange.spec.ts`；真机 e2e 见 `e2e/integrations/dsh-invest-provider-futu/data/20-futu.spec.ts`，没有本机 OpenD 时跳过。
