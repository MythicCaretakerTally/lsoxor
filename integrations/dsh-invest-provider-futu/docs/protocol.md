# FutuOpenD 协议事实

来源：`futu-api@10.12.7208`（npm），逐条取自包内 `proto/*.proto` 与 `main.js` / `base.js`。
**只读事实，不进依赖**：本包不引 `futu-api`、不引 `protobufjs`。

## 1 · 两种传输

| 传输 | 默认端口 | 帧 | 帧内结构 |
|---|---|---|---|
| TCP | 11111 | `u32` 长度前缀 + 两个 protobuf（`Common.PacketID` + 业务包） | SDK 不在本包里，未核实逐字节布局 |
| **WebSocket** | **33333** | 一个二进制消息 = 一个包 | 44 字节头 + protobuf 业务包（见下） |

选 **WebSocket**：Node 22 起有全局 `WebSocket`，零运行期依赖；TCP 那条要自己实现
`PacketID` 封装与长度前缀，而 SDK 在本机没有可读的实现可供对照。

## 2 · WebSocket 帧头（`base.js:32-33, 134-160`）

**请求与响应的头不一样长**：`packBuff` 只写 sign + cmd + section（20 字节）就接 body；
`unpackBuff` 读的是 44 字节（多 error i32 + errmsg 20）。

```
偏移  长度  字段
0     8     sign      固定 "ft-v1.0"，不足 8 字节补 0
8     4     cmd       协议号，大端 u32
12    8     section   大端 u64（请求里用 0）
20    4     error     大端 i32（响应里 0 = 成功）
24    20    errmsg    UTF-8，补 0
44    —     body      protobuf
```

## 3 · 协议号（`main.js:11-37`）

| cmd | 协议 | 用途 |
|---|---|---|
| 1001 | `InitConnect` | 建连后必须先发；回 `connID`、`keepAliveInterval` |
| 1004 | [KeepAlive](https://openapi.futunn.com/futu-api-doc/en/ftapi/protocol.html) | 心跳，C2S.time 为 Unix 秒 |
| 3001 | [Qot_Sub](https://openapi.futunn.com/futu-api-doc/en/quote/sub.html) | 订阅盘口和逐笔，不注册推送 |
| 3010 | [Qot_GetTicker](https://openapi.futunn.com/futu-api-doc/quote/get-ticker.html) | 逐笔成交，序号为 int64 |
| 3012 | [Qot_GetOrderBook](https://openapi.futunn.com/futu-api-doc/quote/get-order-book.html) | 卖盘字段 2，买盘字段 3 |
| 3103 | `Qot_RequestHistoryKL` | 拉历史 K 线 |
| 3202 | `Qot_GetStaticInfo` | 按市场拉全市场静态信息（目录） |

## 4 · `Qot_RequestHistoryKL`（`proto/Qot_RequestHistoryKL.proto`）

请求 `Request{ c2s = 1: C2S }`，`C2S` 字段：

| 号 | 字段 | 类型 | 说明 |
|---|---|---|---|
| 1 | rehabType | int32 | `Qot_Common.RehabType`：0 不复权，1 前复权，2 后复权 |
| 2 | klType | int32 | `Qot_Common.KLType` |
| 3 | security | Security | `{ market = 1, code = 2 }` |
| 4 | beginTime | string | `YYYY-MM-DD` |
| 5 | endTime | string | `YYYY-MM-DD` |
| 6 | maxAckKLNum | int32 | 单次最多返回根数（本包用 1000） |
| 8 | nextReqKey | bytes | 分页 key |

响应 `Response{ retType = 1, retMsg = 2, errCode = 3, s2c = 4 }`；
`s2c.klList`（号 2，repeated `Qot_Common.KLine`），`nextReqKey`（号 3）。
**`retType != 0` 即失败**，`retMsg` 给原因（无权限/订阅不足都在这里）。

`Qot_Common.KLine` 字段：`time = 1`（`YYYY-MM-DD HH:mm:ss` 本地串）、`isBlank = 2`、
`high = 3`、`open = 4`、`low = 5`、`close = 6`、`lastClose = 7`、`volume = 8`（int64）、
`turnover = 9`。**`isBlank = true` 的点只有时间**，必须丢。

`Qot_Common.KLType`：`1Min = 1`、`Day = 2`、`5Min = 6`、`15Min = 7`、`30Min = 8`、`60Min = 9`。

## 5 · 行情权限

- `RequestHistoryKL` 需要对应的市场行情权限（港股/A 股 LV1、美股视账户）。
- 无权限时 `retType` 非 0、`retMsg` 含权限说明 —— 这是**配置问题**，不是空页。
- 单次最多 1000 根；更多要带 `nextReqKey` 翻页。

## 6 · `Qot_GetStaticInfo`（`proto/Qot_GetStaticInfo.proto`、`Qot_Common.proto`）

请求 `Request{ c2s = 1: C2S }`，`C2S` 字段：

| 号 | 字段 | 类型 | 说明 |
|---|---|---|---|
| 1 | market | int32 | `Qot_Common.QotMarket` |
| 2 | secType | int32 | `Qot_Common.SecurityType`；目录用 `3`（正股） |
| 3 | securityList | repeated Security | 不传：按 market + secType 返回全市场 |

响应 `s2c`（号 4）的 `staticInfoList`（号 1，repeated `SecurityStaticInfo`）；
每条取 `basic`（号 1）里的 `security`（号 1，`{market = 1, code = 2}`）、
`secType`（号 4）、`name`（号 5）、`delisting`（号 7，可选 bool）。
退市行为不进目录。

## 7 · 交易协议（`main.js:148-162`）

| cmd | 协议 | 用途 |
|---|---|---|
| 2001 | `Trd_GetAccList` | 账户列表（探针只读这步） |
| 2005 | `Trd_UnlockTrade` | 解锁交易（**本包从不调用**，用户必须在 OpenD 里解锁） |
| 2008 | `Trd_SubAccPush` | 订阅某个 accID 的推送 |
| 2101 | `Trd_GetFunds` | 账户资金 |
| 2102 | `Trd_GetPositionList` | 持仓 |
| 2111 | `Trd_GetMaxTrdQtys` | 最大可交易数量（未接入） |
| 2201 | `Trd_GetOrderList` | 当日订单 |
| 2202 | `Trd_PlaceOrder` | 下单 |
| 2205 | `Trd_ModifyOrder` | 改单 / 撤单（本包只发 `ModifyOrderOp_Cancel=2`） |
| 2208 | `Trd_UpdateOrder` | 订单推送 |
| 2211 | `Trd_GetOrderFillList` | 当日成交（未接入） |
| 2218 | `Trd_UpdateOrderFill` | 成交推送 |
| 2221 | `Trd_GetHistoryOrderList` | 历史订单（`orderStatus` 兜底） |
| 2222 | `Trd_GetHistoryOrderFillList` | 历史成交（未接入） |

### 7.1 公共结构

`Common.PacketID`：`connID = 1` (uint64，取自 `InitConnect.S2C` field 3)、`serialNo = 2`
(uint32，每条连接从 1 单调递增)。`Trd_Common.TrdHeader`：`trdEnv = 1`、
`accID = 2` (uint64)、`trdMarket = 3`。**`Trd_PlaceOrder.C2S` 与
`Trd_ModifyOrder.C2S` 的 field 1 必须是 PacketID**；`Trd_Header` 占据 field 2。

枚举：`TrdEnv_Simulate=0 / Real=1`；`TrdMarket_HK=1 / US=2 / CN=3`；
`TrdSecMarket_HK=1 / US=2 / CN_SH=31 / CN_SZ=32`；`TrdSide_Buy=1 / Sell=2`
（服务端可能返回 SellShort=3 / BuyBack=4）；`OrderType_Normal=1 / Market=2 /
Stop=10 / StopLimit=11 / MarketifTouched=12 / LimitifTouched=13 / TrailingStop=14 /
TrailingStopLimit=15`；`TimeInForce_DAY=0 / GTC=1 / IOC=2 / GTD=3`（没有 FOK）；
`TrailType_Ratio=1 / Amount=2`。

代码格式：`PlaceOrder.code` 港股必须 5 位、A 股 6 位（补前导零），美股原样；
`remark` 最多 64 **字节**（本包把核心的 `clientOrderId` 原样放进去，超长拒单）。
`OrderStatus`：0/1/2/5 → open；3/21 → rejected；4/-1/24 → unknown；
10/12 → partial；11 → filled；13 → open；14/15/23 → canceled；22 → expired。
`fillQty` / `fillAvgPrice` 是累计值，`filledNotional = fillQty × fillAvgPrice`。

### 7.2 响应结构（`futu-api` proto）

- `Trd_GetAccList.S2C.accList` (field 1)：`TrdAcc{ trdEnv=1, accID=2(uint64),
  trdMarketAuthList=3(repeated), accType=4, simAccType=7, accStatus=9 }`。
- `Trd_GetFunds.S2C.funds` (field 2)：`power=1, totalAssets=2, cash=3, marketVal=4,
  frozenCash=5, avlWithdrawalCash=7, currency=8, availableFunds=9, unrealizedPL=10,
  realizedPL=11, cashInfoList=15{currency=1, cash=2, availableBalance=3, netCashPower=4}`。
- `Trd_GetPositionList.S2C.positionList` (field 2)：`positionID=1, positionSide=2,
  code=3, name=4, qty=5, canSellQty=6, price=7, costPrice=8, val=9, plVal=10,
  secMarket=12, td_buyQty=24, currency=30, trdMarket=31, dilutedCostPrice=32,
  averageCostPrice=33`。
- `Trd_GetOrderList.S2C.orderList` (field 2) / `Trd_GetHistoryOrderList` 同形：
  `trdSide=1, orderType=2, orderStatus=3, orderID=4(uint64), orderIDEx=5, code=6,
  name=7, qty=8, price=9, createTime=10, updateTime=11, fillQty=12, fillAvgPrice=13,
  lastErrMsg=14, secMarket=15, createTimestamp=16, updateTimestamp=17, remark=18,
  timeInForce=19, auxPrice=21, trailType=22, trailValue=23, trdMarket=26`。
  时间戳若 `< 1e12` 按秒处理（×1000）。
- `Trd_PlaceOrder.S2C`：`header=1, orderID=2(uint64), orderIDEx=3`。
- `Trd_ModifyOrder.S2C`：`header=1, orderID=2, orderIDEx=3`；C2S 里
  `orderID=3, modifyOrderOp=4, forAll=5`（本包 `forAll` 不填）。
- 推送 `Trd_UpdateOrder.Response.S2C{ header=1, order=2 }`；
  `Trd_UpdateOrderFill.Response.S2C{ header=1, orderFill=2 }`（`OrderFill`：
  `trdSide=1, fillID=2, fillIDEx=3, orderID=4, orderIDEx=5, code=6, name=7, qty=8,
  price=9, createTime=10, secMarket=13, createTimestamp=14, status=16, trdMarket=17`）。
- 历史订单 `Trd_GetHistoryOrderList.C2S.filterConditions` 必有
  `beginTime=3` / `endTime=4`（`YYYY-MM-DD HH:MM:SS`，按市场时区）。

### 7.3 连接与多路复用

`InitConnect` 的响应 `s2c`：`serverVer=1, loginUserID=2, connID=3, connAESKey=4,
keepAliveInterval=5`。交易请求走一个串行的读循环：读到的帧若 cmd 是 2208/2218
先分发给 `onPush`，否则按 cmd 与唯一的等待中请求匹配；未匹配的迟到响应丢弃。
有 `keepAliveInterval` 时按一半间隔发 `KeepAlive`（1004），使空闲的推送连接
也能收到响应，不会撞上宿主 10 秒的 `receive` 超时。读循环失败会清空 socket、
让进行中的请求 reject，并触发 `onDisconnect`；下一次请求重新 `InitConnect`。


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
