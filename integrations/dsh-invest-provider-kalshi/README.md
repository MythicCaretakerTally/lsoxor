# dsh-invest-provider-kalshi

把 **Kalshi 预测市场（事件合约）** 注册进核心 `dsh-invest`。

装上它，宿主多出一个行情源：

```text
venue:  kalshi   （catalog + history + quote + detail + stream + execution；图表里写 kalshi:KXBTCD-26NOV2817-T58999.99）
```

它提供**目录**（活跃、非组合市场）、**概率 K 线**（1h 原生 / 1d 本地聚合）、
**批量报价**（买一 / 卖一 / 最近成交）、**简况**（结算规则、结算时间、行权价）、
**盘口与逐笔成交**，以及 **paper / testnet（Kalshi demo）/ live** 三种执行模式。

卸掉它，图表里就没有 `Kalshi` 这个源，自选里它的行没有价；其它界面不受影响。

## 三条必须先知道的事

1. **公开行情、不需要 key。** 目录、K 线、单市场详情、盘口都在
   `https://api.elections.kalshi.com/trade-api/v2` 下免认证可读（2026-11-28 实测 200）。
   行情请求只带一个 UA。
2. **交易分三种模式。** `paper:kalshi:prediction` 仍是核心的本地现金模拟盘（只盯市，
   不自动兑付）；`testnet:kalshi:prediction` 连 Kalshi **demo** 环境；
   `live:kalshi:prediction` 连生产环境。真账户要签 `ts + METHOD + path` 并带
   `KALSHI-ACCESS-KEY` / `-TIMESTAMP` / `-SIGNATURE` 三个头；细节见下面「交易执行」。
3. **价格就是概率。** `yes_bid_dollars` / `yes_ask_dollars` / `last_price_dollars` 都是
   **美元字符串**（`"0.9100"`），0–1 之间的这个数既是价格也是概率。不要把它当币价做
   缩放：`1.0` 表示市场认为「一定发生」，`0` 表示「一定不发生」。

## 它接什么

| 面 | 上游 |
|---|---|
| 目录 | `GET /markets?status=open&mve_filter=exclude&limit=100&cursor=…` |
| 历史 | `GET /series/{series}/markets/{ticker}/candlesticks?start_ts&end_ts&period_interval=60` |
| 报价 | `GET /markets/{ticker}`（每只一次） |
| 盘口 | [GET /markets/{ticker}/orderbook](https://docs.kalshi.com/api-reference/market/get-market-orderbook) |
| 逐笔成交 | [GET /markets/trades](https://docs.kalshi.com/api-reference/market/get-trades)，排除大宗交易 |
| 简况 | 同一个 `GET /markets/{ticker}` |
| 下单 / 撤单 | `POST /portfolio/events/orders`、`DELETE /portfolio/events/orders/{order_id}?market_ticker=…`（v2；旧写端点返回 410） |
| 查单 / 挂单 | `GET /portfolio/orders`（按 `client_order_id` 有界翻页） |
| 余额 / 持仓 | `GET /portfolio/balance`、`GET /portfolio/positions?count_filter=position` |
| 账户推送 | WebSocket `user_orders` / `fill` / `market_positions`（`fill` 不是 `user_fills`） |

`series` 从 market 详情的 `event_ticker` 推：`KXBTCD-26NOV2817` → `KXBTCD`（第一个 `-`
之前的段）。market 详情里**没有** series 字段，这是上游的形状，不是我们的近似。

### 目录为什么带 `mve_filter=exclude`

上游把「多条合约拼成一个组合」的 multivariate 市场也列在 `/markets` 里，ticker 以
`KXMVE` 开头，title 是一长串拼接条件。**2026-11-28 实测：不带 `mve_filter=exclude` 时，
`status=open` 的前 1000 个市场全部是 `KXMVE…`（100/100、1000/1000 都是）** ——
只做本地前缀过滤，目录会是空的。所以请求带上游的过滤参数，本地再过一遍
`KXMVE` 前缀与 `status !== 'active'`（上游若忽略参数，契约仍成立）。

目录读 **3 页 × 100**，短页/无 cursor 就停。不在目录里的市场仍可按 ticker 画图 ——
历史只按标的自己回数，不依赖目录。

### 为什么没有日线 `period_interval=1440`

`period_interval=1440` 实测**恒回空数组**；`1` 与 `60` 可用。所以：

- `1h` = 上游原生 60 分钟桶，`eventTime` = `end_period_ts − 1 小时`（上游给的是**区间
  结束**时刻，bar 的契约时刻是**开盘**）；
- `1d` = 本地由 1h 聚：open = 当天第一根的开盘、high/low = 全天极值、close = 最后一根
  的收盘、volume 求和、openInterest 取当天最后一个已知值，`eventTime` = **`00:00 UTC`**
  （核心对所有市场的日线都用这个口径）。

不声明 `1m`：预测市场是阶梯价，分钟级只剩噪音与请求量。

### 空桶不造零振幅假 K 线

上游对「这一小时没有成交」的桶会给 `price: { previous_dollars }`，**没有 OHLC**。
本包**跳过**这种桶（记进 `CandlePage.empty`），而不是把四个价格都填成
`previous_dollars`：零振幅的蜡烛 Vela 什么都不画，却会污染日线聚合出来的开收盘。
跳过之后 1h 图上会出现空洞 —— 那是「这一小时没有成交」的事实。

## 价格口径（报价）

| 字段 | 取值 |
|---|---|
| `price` | 买一/卖一**中间价**（两侧都 > 0 且卖一 ≥ 买一时）；否则退 `last_price`（> 0）；再退 `previous_price`（> 0）；都没有 → 放 `missing` |
| `prevClose` | 只在 `previous_price > 0` 时给（上游的 `0.0000` 是「还没成交过」，当昨收会让核心算出 +∞%） |
| `cells.bid` / `.ask` / `.last` | 三个美元价，原样 |
| `cells.trade-volume` / `.open-interest` | 合约张数（不是美元成交额） |

`cells.volume` **不能**叫 `volume`：它在核心的 `BASE_QUOTE_FIELDS` 里，会被 `cells` 的
过滤丢掉（列在菜单里、永远显示 `—`）。

批量报价**没有**上游批量端点：每只标的一次 `/markets/{ticker}`，一次最多 10 个并发。
所以 `caps.batch` 刻意不声明 —— 上游没有「单次最多 N 只」这回事，写一个数就是撒谎。
未覆盖的 id（404 / 写不对）放 `missing`，不抛整批错；429 / 5xx 才抛（那批的共同条件，
吞掉会让自选少一行而没有可重试的说明）。

## 标的形式

ticker 就是上游的 market ticker 原文，**允许小数点**（行权价写进代码）：

```text
KXBTCD-26NOV2817-T58999.99      （BTC 日线，行权价 58999.99）
KXNBATOTAL-26NOV27NOPLAC-198    （一场比赛的总分盘）
KXESOCCERGAME-26NOV280219TRINGIGI-TRIN
```

语法是 `^[A-Z0-9][A-Z0-9.-]*$`，大小写不敏感（读的时候折成大写）。**不要**用
`event_ticker` 当 ticker：一个 event 下几十个合约（不同行权价 / outcome）必须能分开画图。

## 分页与错误

上游单次 candlesticks 请求**最多 5000 根**（400 的正文：`max candlesticks: 5000`；
实测 5000 小时可、5001 回 400）。所以窗口按 5000 根切段，从 `to` 往过去走：

1. 解析 → 升序；
2. 按 `eventTime` 去重，保留**最后**一条（段边界可能共享同一根）；
3. `1d` 时先聚成日线；
4. 裁到 `[from, to]` 闭区间；
5. 还多于 `limit` 时取**尾部** `limit` 根（离 `to` 最近的那一页）。

取头部会让图表第二页什么都没加；忽略 `to` 会让「往左拖」永远停在一页上。
窗口里一根都没有是**合法的一页**（`{ bars: [] }`），不是错误。

| 情况 | 折成 |
|---|---|
| 404（市场 / series 不存在） | `not-covered` |
| 429 | `rate-limited` |
| 5xx / 400 / 形状不认识 | `upstream-error` |
| 200 但窗口内没有 K 线 | 空页（不抛） |
| 报表里的 404（quote） | 该 id 进 `missing` |

`from > to` 是 `bad-args`，`classifyError` 把它折成 `not-covered`（用户写错了，不重试）。

## 交易执行（paper / testnet / live）

三种模式共用同一份执行切面（`market: prediction`）：

| 执行器 id | 环境 | 说明 |
|---|---|---|
| `paper:kalshi:prediction` | 本地 | 核心 `cashPaperExecution`，只盯市、不自动兑付 |
| `testnet:kalshi:prediction` | Kalshi demo | REST `https://demo-api.kalshi.co/trade-api/v2`；WS `wss://demo-api.kalshi.co/trade-api/ws/v2` |
| `live:kalshi:prediction` | 生产 | REST `https://api.elections.kalshi.com/trade-api/v2`；WS `wss://api.elections.kalshi.com/trade-api/ws/v2` |

### 认证与凭据

- 请求头 `KALSHI-ACCESS-KEY` / `KALSHI-ACCESS-TIMESTAMP`（**毫秒**）/ `KALSHI-ACCESS-SIGNATURE`。
- 签名原文 `timestamp + METHOD + path`：path **含** `/trade-api/v2`（WS 握手是
  `/trade-api/ws/v2`）但**不含** query string；METHOD 大写。
- RSA 私钥用 RSA-PSS / SHA-256 / MGF1-SHA-256 / salt = digest length；Ed25519 直接签原文。
  PKCS#1 与 PKCS#8 PEM 都认；环境变量里用 `\n` 转成一行的 PEM 也认。
- 凭据字段：`keyId`（明文）与 `privateKey`（PEM，secret）。走 `ctx.invest.credentialStore`
  的记录（作用域是插件包名），默认值来自环境变量：
  - live：`KALSHI_API_KEY_ID` / `KALSHI_PRIVATE_KEY`
  - testnet（Kalshi demo）：`KALSHI_DEMO_API_KEY_ID` / `KALSHI_DEMO_PRIVATE_KEY`
- 没有凭据时执行器仍可构造；`probe` / `place` / `snapshot` 以 `unauthorized` 失败（不发网络请求）。
  错误消息、日志、异常里都不出现私钥或完整 PEM。

### 订单映射

- 核心的方向是「买/卖 YES」，Kalshi 的 `book_side` 也是 YES 单边本：
  **`buy` → `bid`，`sell` → `ask`**；`price` 永远直接送 YES 价（不乘 100、不做 `1 - p`）。
  `sell YES` 等价于买 NO，所以 `supportsShort: true`。
- `count` 是固定点合约数（0.01 张粒度，`"10.00"`）；`price` 是 4 位小数的美元 YES 价
  （`"0.4200"`，必须落在 (0,1)）。不合精度直接 `rejected`，不隐式取整。
- `timeInForce`：`GTC` → `good_till_canceled`、`IOC` → `immediate_or_cancel`、
  `FOK` → `fill_or_kill`。市价单强制 `immediate_or_cancel` 并用下单参考价作为 `price`
  （Kalshi v2 必须带价格）。`self_trade_prevention_type` 固定送 `taker_at_cross`。
- `post_only` 只允许 GTC 限价单；`reduce_only` 只允许 IOC（市价单算 IOC）；违反的组合在
  发单前拒绝。
- 条件单（`stopPrice` / `trailingStop`）不支持：`orderTypes` / `orderEntryTypes` 只声明
  `limit` / `market`，`supportsTpSl: false`。不实现 amend / decrease（核心
  `TradingExecutor` 契约没有对应方法）。
- 201 响应按 `fill_count` / `remaining_count` 判定：remaining>0 返回 `RestingOrder`
  （带 `filledQty` / `filledNotional` / 均价 / 费用）；remaining=0 且 fill>0 返回
  `OrderFill`（`average_fill_price` 是成交均价，`average_fee_paid` 是**每张**均价 →
  费用 = `fill_count × average_fee_paid`）；201 且两者都是 0 是明确没成交的 IOC/FOK，按
  `rejected`。201 缺关键字段、写单 408/5xx、网络丢包折成 `unknown`，**绝不伪造为成交**，
  调用方不得自动重发。
- `cancel` 先按 `client_order_id` 翻列表找单，再
  `DELETE /portfolio/events/orders/{order_id}?market_ticker=…`；只给 order_id 不能自动
  路由分片。找不到 / 已终结 / DELETE 404 返回 `false`。撤单请求被受理不等于已撤，最终
  状态看 `orderStatus`（读侧有异步延迟，查不到返回 `unknown`，不会当成交）。
- 外部（别的系统下的）单没有 `client_order_id` 时，`openOrders` 的 `clientOrderId` 退回
  venue order id，也能按它撤。

### 持仓 / 余额语义

- `snapshot` 的 `cash` 取 `balance_dollars`，`equity` 取 `portfolio_value_dollars`
  （美元固定点字符串；缺任一字段就抛错，不返回空账户）。持仓读失败也抛错。
- Kalshi `position_fp` 是**带符号的 YES 张数**：正 = 多 YES，负 = 空 YES（等价于多 NO）。
  本包保持这个唯一账本，**不**把负仓拆成一行正 NO：
  - `qty` 保留符号；
  - `avgPrice = market_exposure_dollars / |qty|`（负仓时这是 NO 方向的成本）；
  - `markPrice` 取当前 YES 价（`GET /markets/{ticker}` 的 `last_price_dollars`，
    没有则买卖一中间价；行情读不到退回 `avgPrice`）；
  - `notional = markPrice × qty`（带符号）。
- `openOrders` 只返回 `resting`，行里有 `clientOrderId` / `instrument` / `side` / `qty` /
  `price` / `filledQty` / `status` / `type` / `venueOrderId`。
- 私有推送 `watch()` 在握手请求头里签名 `GET /trade-api/ws/v2`，订阅 `user_orders` /
  `fill` / `market_positions`（文档里的 fill 频道就叫 `fill`，不是 `user_fills`）。它把
  订单/成交帧报成 `kind:'order'`、仓位帧报成 `kind:'account'`，只让 runtime 去拉最新状态，
  不在推送里解析第二本账。断线按 1s → 2s → … → 30s 的指数退避重连；socket 每 20s 发
  ping，10s 无 pong 判死；退订清理定时器并关闭连接。

## 它不接什么

- **未接入的行情切面**：
  `lake`（合约几天就结算，回填价值低）、`snapshot`（全市场快照要翻很多页，自选走
  `quote` 已经够）。
- **不接条件单 / 改单 / 减仓 / 杠杆保证金**：核心执行器没有 amend 接口；本包只实现
  `limit` / `market`、`GTC` / `IOC` / `FOK`、`post_only` 与 `reduce_only`，不做止盈止损或杠杆。
- **不通过执行器契约拉历史成交**：`GET /portfolio/fills` 上游有，但
  `TradingExecutor` 没有 `fetchMyTrades` 对应方法；实时变化由 `watch` 推送。也不设
  `execution.caps.methods` 里的 `fetchMyTrades` / `fetchOrders`。
- **连接不派生行情源**：`ExchangeAdapter.venue()` 返回 undefined。行情 venue 是公开的
  `kalshi`，与连接里的密钥无关，拿不到连接 secret 也就无法给私有请求签名。
- **不碰 `KXMVECROSSCATEGORY-*`**：组合市场没有可交易的单一问题，已在目录剔掉；
  直接按 ticker 读它们会走 `not-covered`/空页（上游的组合市场 ticker 有时 404）。
- **不缓存 bar**：内存 LRU、单飞、落盘回退、湖热读都在宿主。只缓存
  `ticker → series` 这条推导（它不随行情变）。

## 验证

```bash
pnpm --filter dsh-invest-provider-kalshi exec vitest run tests/conformance.spec.ts
pnpm --filter dsh-invest-provider-kalshi run check:all
```

交易相关只跑包内单测（**不发真实订单、不用真实凭据**）：测试用 `node:crypto` 现生成的
RSA / Ed25519 测试密钥、mock 的 `fetch` 与 mock 的 WebSocket，覆盖签名原文/算法、下单
方向与字符串格式化、成交/挂单/未知结果的区分、查单分页、撤单按 clientOrderId 解析、
余额/正负持仓映射、探针、凭据缺失/环境变量兜底、watch 的订阅/重连/退订与 manifest
接线。`tests/wiring.spec.ts` 还跑 `describeVenue` 一致性套件。

2026-11-28 的真实读取（`to` 按核心的算法取到当前 bar 的末尾）：

- 目录 **300 行**（3 页 × 100，组合市场 0 条；不带 `mve_filter=exclude` 时首批
  100 条全是组合）；
- `KXBTCD-26NOV2817-T58999.99` 的 1h **8 根**（11-27 21:00 → 11-28 04:00 开盘，
  合约前一天 21:00 才开的盘）；最后一根是形成中的 `O/H/L/C = 0.90/0.91/0.90/0.90`、
  `volume 4638.30`（不取到当前 bar 末尾时它不出现 —— 上游按 `end_period_ts` 给桶）；
- 同一合约的报价：`yes_bid 0.9000` / `yes_ask 0.9100` / `last 0.9000` →
  `price 0.905`、`prevClose` 缺席（`previous_price` 是 `0.0000`）；
- `1d` 由同一批 1h 聚出两天：11-27 `O/H/L/C = 0.82/0.86/0.77/0.86`、
  `volume 33613.61`；11-28 `0.87/0.94/0.87/0.90`、`volume 26908.37`；
- 简况：标题 `Bitcoin price on Nov 28, 2026?`、行权价 `≥ 58999.99`、结算时间
  `2026年11月28日 22:00 UTC`、规则段就是上游 `rules_primary` 原文。

## 与核心的许可边界

核心 `dsh-invest` 是 MIT，本包也是 MIT。`dsh-invest` 只作为 `peerDependencies` 引用，
不随本包分发；本包零运行期依赖。

`Kalshi` 是 Kalshi 的商标。本包只是引用这些名字来标识数据，与 Kalshi 没有隶属、代理或
背书关系。上游没有对本包的 SLA；请低频读取，不要抓取后再分发。
