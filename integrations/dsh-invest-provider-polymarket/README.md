# dsh-invest-provider-polymarket

把 **Polymarket 预测市场**接进 [dsh-invest](../../packages/dsh-invest) 的微内核：
活跃市场的标的目录、outcome 的 0–1 概率 K 线、自选快照、「简况」详情，
以及 **本地 paper 模拟盘 + 原生 CLOB 实盘执行器**。

包含 host 半（数据切面、执行器、交易所适配器）与轻量浏览器半（执行器 UI 注册、
自选 24h 成交额列）。

## 为什么是独立包（而不是 ccxt）

CCXT 4.5.90 **确实**支持 Polymarket，而且是两条线：

| ccxt 入口 | 是什么 |
|---|---|
| `ccxt.polymarket` | Polymarket 的**永续合约**站（`api.perpetuals.polymarket.com`） |
| `ccxt.prediction.polymarket` | **预测市场**站（Gamma + CLOB）：`fetchMarkets` / `fetchOutcomes` / `fetchOHLCV` / `fetchOrderBook` / 下单签名 |

本仓库的 `dsh-invest-provider-ccxt` 只消费 `ccxt.exchanges`（标准交易所类），
所以它今天把 `polymarket` 当成**一个永续交易所**来发现 —— 预测市场那一套
（事件 → 市场 → outcome、概率而不是价格、CLOB token id）不会出现在界面上。

预测市场也不是「又一个 K 线源」：

- 标的是 **outcome**（`Yes` / `No` / 候选人），不是一个交易对。ccxt 的统一符号
  （`BTC/USDT`）在这里没有对应物；
- 价格是 **0–1 的概率**；K 线要从 `(t, p)` 点聚出来，没有成交量；
- 目录的粒度是「事件里的市场」，搜索要按问题文本，不按币种。

所以这里按仓库的规矩（**一个上游源一个包**）直接走 Polymarket 的公开 REST：
`gamma-api.polymarket.com`（元数据）、`clob.polymarket.com`（概率序列 / 盘口 / 下单）、
`data-api.polymarket.com`（live 持仓），出站全部经宿主注入的出站面（代理 / 并发闸 / 计量 / 超时）。

## 市场家族

预测市场是核心的独立市场家族：`family: 'prediction'`（非合约）+ `assetClass: 'prediction'`。
它不是伪装的现货 —— outcome 没有交易对、没有复权、没有保证金；身份与概率语义见
[`docs/architecture/21-prediction-venues.md`](../../docs/architecture/21-prediction-venues.md)。

## 标的写法

```
polymarket:<marketId>            ← 第一个 outcome（通常是 Yes）
polymarket:<marketId>.<index>    ← 第 index 个 outcome（0 起）
```

`marketId` 是 Gamma 的数字 id（如 `559652`），`index` 对应 `clobTokenIds`
（CTF）或 `positionIds`（Polymarket Protocol V2）的数组下标。**不用 slug**：
slug 在重名时会被上游改成 `<slug>-568` 这类形式，拿它当持久身份会让已存的图
某天指向另一个市场。可读性由目录里的 `description`（`问题 · outcome`）提供。

```ts
// 例：2028 民主党提名的 Gavin Newsom 市场
'polymarket:559652'    // Yes
'polymarket:559652.1'  // No
```

## 数据切面

| 切面 | 做什么 | 关键取舍 |
|---|---|---|
| `catalog` | 按 24h 成交额排序的前 3 页（300 个市场、约 600 个 outcome） | Gamma 单页上限 100；再多会让图表预注册的标的表变成几 MB |
| `history` | `1h` / `4h` / `1d` / `1w` / `1M` 的概率 K 线 | 上游只接受 ≤15 天窗口；按 15 天切片、从 `to` 往过去走 |
| `snapshot` | 最新概率、24h 涨跌、24h 成交额 | 与目录同一次读取；`changePct` 只给第一个 outcome |
| `detail` | 简况：结果、概率、结算时间、全部 outcome、结算规则 | 一次 `GET /markets/<id>` |
| `execution` | 本地 paper + 原生 CLOB live | 见下一节；live 需要钱包私钥 / API 凭据 / allowance |

### K 线怎么来的

`prices-history` 给的是 `{history:[{t,p}]}`：某一刻的中间价，**没有 OHLC、没有
成交量**。所以：

- 桶内 `open` = 第一个点、`close` = 最后一个点、`high/low` = 极值；
- `fidelity` **必须比周期细**（1h → 5 分钟点、日线 → 60 分钟点 …）。按「fidelity = 周期」
  取值时一个桶只有一个点，每根 K 线都是 `O=H=L=C` 的十字星；Vela 不画零振幅蜡烛 ——
  表现是图例有 OHLC、价格轴也对，画面却是空的（2026-11-17 的实测事故）；
- `volume` 不填（上游没有这个数；补 0 会被画成「零成交」）；
- 日线桶是 `00:00 UTC`，周线是周一，月线是 1 日 —— 与核心的日界约定一致；
- 空页是合法页：上市前 / 还没成交 → `{ bars: [] }`，不是 502。

⚠️ 概率是**阶梯**：一个小时内价格没变时，那根蜡烛就是零振幅，Vela 不画它。所以蜡烛图
上会有一些「空档」，那是价格真的没动，不是缺数据。看连续曲线请切到 `Line` / `Step line`
（图表顶栏的样式菜单）；我们不会为了让每根都画满而伪造 high/low。

## 执行：本地 paper 和原生 CLOB live

两条执行器：

- `paper:polymarket:prediction` —— 本地模拟盘（无凭据、无网络下单）；
- `live:polymarket:prediction` —— 原生 CLOB 执行器。订单用 **EIP-712 签名**、
  请求用 **L2 HMAC-SHA256**，取消走 `DELETE /order`，余额/持仓读 CLOB 与官方 Data API。

### 需要用户配置的运行期凭据

凭据只从宿主 `ProviderCredentials` 读；下面每个字段声明了环境变量兜底（工作区 `.env` /
启动环境 / 全局凭据域）。**值不进 manifest、日志、错误消息或界面**。

| 字段 | 环境变量 | 说明 |
|---|---|---|
| `privateKey` | `POLYMARKET_PRIVATE_KEY` | 钱包私钥（32 字节 hex，`0x` 可省）。用于 L1 `ClobAuth` 与订单 EIP-712 签名；交易必需、绝不记录。 |
| `address` | `POLYMARKET_ADDRESS` | signer（EOA）地址；可省，由私钥派生；给了就必须与私钥匹配。 |
| `funderAddress` | `POLYMARKET_FUNDER_ADDRESS` | 持有资金/仓位的 maker 地址。EOA 省略（= signer）；`signatureType` 1（Proxy）/ 2（Safe）/ 3（Deposit Wallet）时必填。 |
| `signatureType` | `POLYMARKET_SIGNATURE_TYPE` | `0` EOA、`1` Proxy Wallet、`2` Safe Wallet、`3` Deposit Wallet（POLY_1271）。缺省 `0`。 |
| `apiKey` | `POLYMARKET_API_KEY` | CLOB L2 API key。可省：有私钥时执行器会用 L1 签名调 `GET /auth/derive-api-key`，该 nonce 没有 key 再用 `POST /auth/api-key` 创建（只认证地址，不动资金）。派生的三元组只留在执行器进程内存里。 |
| `apiSecret` | `POLYMARKET_API_SECRET` | CLOB API secret（base64 / base64url）。 |
| `passphrase` | `POLYMARKET_PASSPHRASE` | CLOB API passphrase。 |

**Allowance（必须由用户/官方 SDK 预先完成，本包不提交任何链上交易）：**
Polymarket 的抵押品是 pUSD（6 位小数，1 pUSD = 1 USD）。
- BUY 需要 pUSD → 对应 Exchange 的 ERC-20 allowance（从 2026-12-29 起覆盖不足也会被拒，建议 `max`）；
- SELL 需要 outcome token（CTF 的 Conditional Tokens 或 V2 的 PositionManager）→ Exchange 的
  ERC-1155 `setApprovalForAll`（负风险市场还包括 Neg Risk Adapter）。
- 官方 `setupTradingApprovals()` 只覆盖交易所；负面风险 Adapter 的授权要另外做。

地址与强制授权见 <https://docs.polymarket.com/trading/wallets-auth.md#set-up-trading-approvals>。
本包**不**签名、不提交 approve / split / merge / redeem 这些资金交易；只在下单前读取
`GET /balance-allowance?asset_type=COLLATERAL&signature_type=<n>`（`balance` 是 6 位小数的 pUSD）。
持仓来自官方 Data API：`GET https://data-api.polymarket.com/v2/positions?user=<funderAddress>&status=OPEN`；
不能映射到 Gamma ticker 的非零持仓会让快照失败，而不是被悄悄丢掉。

### 下单语义（2026-12 的 CLOB v2）

- 价格是 outcome 份额的美元价，范围 0–1；`tick_size` / `min_order_size` 从 `GET /book?token_id=<assetId>`
  读取（Gamma 的 `orderPriceMinTickSize` / `orderMinSize` 只作兜底）。
- 精度按官方表：`0.1` → 价格 1 位 / 金额 3 位；`0.01` → 2 / 4；`0.005` → 3 / 5；
  `0.0025` → 4 / 6；`0.001` → 3 / 5；`0.0001` → 4 / 6。份额**向下截断到 2 位**，
  不在 tick 网格上的价格直接拒单。
- **BUY**：`makerAmount` = price × size 的 pUSD（6 位小数），`takerAmount` = 份额；
  **SELL** 反过来。例：`10` 份 @ `0.52` → `makerAmount: "5200000"`、`takerAmount: "10000000"`。
- 核心 `timeInForce` 映射：limit 的 `GTC → GTC`、`IOC → FAK`、`FOK → FOK`。
  market 意图没有可定的时效力：执行器从 `/book` 逐档算出**可成交的上限/下限价**并以
  **FAK** 提交（深度不足时可能部分成交；没有档位才退回 `referencePrice`）。
- 只声明 `orderTypes: ['limit', 'market']`。`postOnly` 只对 GTC limit 生效。
  不支持的 `reduceOnly`、止损/止盈/追踪止损返回 `not-covered`，不会悄悄降级成普通单。
  `supportsShort: false`（CLOB 卖单需要实际持有 outcome token）。
- `expiration` 只在 `POST /order` 的 wire body 里（GTC/FAK/FOK 都是 `"0"`），
  **不在** EIP-712 `Order` 结构里；本执行器不暴露 GTD（核心的 `TimeInForce` 没有到期字段）。

### 签名与域名（官方）

- L1：`ClobAuthDomain` v1、chainId `137`，字段 `address/timestamp/nonce/message`
  （`message` = `This message attests that I control the given wallet`），`signatureType` 不影响 L1。
- L2：`timestamp + METHOD + path（不含 query） + 精确的 body 字符串` 的 HMAC-SHA256，
  以 API secret 的 base64 解码字节为 key；base64url、保留 `=`。
- 订单：domain `Polymarket CTF Exchange`、chainId `137`。
  CTF（标准 / 负风险）domain version `2`，Exchange 分别为
  `0xE111180000d2663C0091e4f400237545B87B996B` / `0xe2222d279d744050d28e00520010520000310F59`；
  Protocol V2 订单簿（`book.version === "v2"`）domain version `3`，ExchangeV3
  `0xe3333700cA9d93003F00f0F71f8515005F6c00Aa`。
- CLOB v2 的 `Order` 结构（11 字段，顺序即 typehash）：
  `salt, maker, signer, tokenId, makerAmount, takerAmount, side, signatureType, timestamp, metadata, builder`。
  注意：**没有** `expiration` / `nonce` / `feeRateBps` / `taker`。side `0=BUY, 1=SELL`。
- `signatureType` 3（Deposit Wallet）按官方做 ERC-7739 `TypedDataSign` 包装
  （innerSig ‖ appDomainSep ‖ contentsHash ‖ typeString ‖ uint16 长度），不是把 3 当 EOA 签。
- L1 头：`POLY_ADDRESS/POLY_SIGNATURE/POLY_TIMESTAMP/POLY_NONCE`；L2 头：
  `POLY_ADDRESS/POLY_SIGNATURE/POLY_TIMESTAMP/POLY_API_KEY/POLY_PASSPHRASE`。

**证据（2026-12-22 读取；都来自 Polymarket 官方）：**
<https://docs.polymarket.com/trading/place-orders.md>、
<https://docs.polymarket.com/getting-started/api.md#authentication>、
<https://docs.polymarket.com/trading/manage-orders.md>、
<https://docs.polymarket.com/trading/wallets-auth.md>、
<https://docs.polymarket.com/migrate/polymarket-v2/api-integrations.md>，
以及 `github.com/Polymarket/clob-client-v2` 的
`src/order-utils/model/ctfExchangeV2TypedData.ts`、`src/order-builder/helpers/roundingConfig.ts`、
`tests/signing/eip712.test.ts`、`tests/signing/hmac.test.ts`。

### 接口与数据

- 下单：`POST /order`（`deferExec:false`，order/owner/orderType，可选 `postOnly`）；
- 查单：`GET /data/order/<orderID>`；挂单：`GET /data/orders`（跟 `next_cursor` 到 `LTE=`）；
- 成交：`GET /data/trades?maker_address=<funder>`（`listFills` 返回 `OrderFill[]`）；
- 撤单：`DELETE /order`，body `{"orderID":"…"}`（不是 `/order/<id>`）；
- 余额/授权：`GET /balance-allowance?asset_type=COLLATERAL&signature_type=<n>`；
- 盘口/约束：`GET /book?token_id=<assetId>`；
- 账户快照：`snapshot` = 抵押品余额 + Data API `/v2/positions`；`equity = cash + Σ notional`；
- 用户 WebSocket：`wss://ws-subscriptions-clob.polymarket.com/ws/user`，订阅帧
  `{auth:{apiKey,secret,passphrase}, type:"user"}`，应用层每 10s 发 `PING`；
  收到 `order` / `trade` 事件后只通知核心去拉最新状态，不另建一份账本；
- `balanceAllowance()` / `listFills()` 是执行器上的扩展方法（不属于核心契约）。

### 已知边界

- 本地 `clientOrderId` ↔ CLOB `orderID` 的映射只在当前执行器进程内存里。
  重启后对账/停会话 drain 走 `openOrders`（返回行的 `clientOrderId` 就是 venue order id），
  但按重启前的**本地** clientOrderId 单独撤单可能解析不到 venue id（`cancel` 返回 `false`）。
- 不接组合订单、条件单、GTD、额度检查、链上仓位拆分/合并/赎回；预算与风控仍由核心的
  风控规则与 order gate 负责。
- 没有真实网络下单/批准测试。所有单测都离线（mock fetch + 固定向量），不碰真钱。
- 仓库的 `docs/architecture/21-prediction-venues.md` 里「execution 只有 paper」的描述
  写于本次之前；代码以 `src/shared/manifest.ts` 为准。

## 验证

```bash
pnpm --filter dsh-invest-provider-polymarket exec vitest run
pnpm --filter dsh-invest-provider-polymarket run typecheck
pnpm --filter dsh-invest-provider-polymarket run build
# 真实网络冒烟(只读:读目录 + 读一段真实概率序列;不触达钱包/下单)
pnpm --filter dsh-invest-provider-polymarket run smoke:network
```

单测用假的出站面，不触网；`check:all` 里的 `verify:pack` 检查 `pnpm pack` 的内容
（源码 / 脚本 / sourcemap 不进包）。

**加密向量的来源**（可复核）：

- `keccak256("") = c5d246…a470`、`keccak256("abc") = 4e0365…6c45` 等公开向量；
- EIP-712 官方的 Ether Mail 示例摘要；
- 官方 `clob-client-v2` 测试里的 `ClobAuth` 签名向量
  （`0xf62319…edc1b`，AMOY chainId 80002）与 HMAC 向量（`ZwAdJK…Vvc=`）；
- 另外用独立的 viem 2.x 生成了 Polygon chainId 137 的 ClobAuth 与 v2 订单（域版本 2/3）
  摘要/签名常量，以及 Deposit Wallet 的 ERC-7739 包装签名，钉在 `tests/crypto.spec.ts`；
- 金额编码用 `clob-client-v2` 的 `createOrder` 测试向量（BUY/SELL × 4 个 tick）；
- 签名是 RFC6979 确定性 ECDSA + low-s + 公钥恢复算出 v（纯 BigInt secp256k1 + node:crypto
  的 HMAC-SHA256），没有随机签名或假签名。

## 许可

MIT。数据来自 Polymarket 的公开 API，与 Polymarket 没有隶属关系；详见
[THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md)。
