# dsh-invest-provider-binance

DSH 应用插件:把 **Binance** 接入 [`dsh-invest`](../../packages/dsh-invest) 的微内核。

它是 [D-18 / 微内核拆分](../../docs/architecture/17-data-source-plugins.md) 的第一个落地:
核心只保留契约与空注册表,交易所实现全部在这里。

## 从旧身份升级

核心不再接受 `BINANCEFUTURES:` / `BINANCECOINM:` 与 `.P` 写法。已有工作区用一次性脚本迁移
（只改图库/自选文件，不改运行时）：

```bash
node packages/dsh-invest/scripts/migrate-binance-identity.mjs <workspace> --write
```

脚本默认只打印将改的文件；`--write` 落盘并留 `.bak-identity`。

## 注册的身份与切面

只注册两份 manifest：`binance`（一个身份，三个市场）与 `binance-testnet`
（独立上游）。四个上游 origin 仍在切面内部分派，但不再是四个 venue。

| manifest facet | 内容 |
| --- | --- |
| `catalog` / `history` / `snapshot` | 现货、USDⓈ-M 与 COIN-M 的公开行情（三个市场都可读） |
| `stream` | 现货 / USDⓈ-M / COIN-M 的 K 线推送；一条连接只装一个市场（三个 origin） |
| `lake` | 三个驱动（spot / linear-usdt / inverse-btc），三个市场都可热读 |
| `execution` | `paper`（现货 / USDⓈ-M / COIN-M）/ `testnet` / `live` 执行器 + Binance 交易所适配器；`instrumentIdOf` 提供图表下单的标的身份 |
| `detail` | 币种资料 + Binance 公告（盘口走 `stream` 的 `orderbook`） |

市场写在 ticker 里，标的用**规范写法**（`BASE/QUOTE[:SETTLE]`），两者一起构成
行情面身份：

| 市场 | ticker | 交易面 instrumentId |
| --- | --- | --- |
| 现货 | `BINANCE:spot:BTC/USDT` | `BTC/USDT` |
| USDⓈ-M | `BINANCE:linear-usdt:BTC/USDT:USDT` | `BTC/USDT:USDT` |
| COIN-M | `BINANCE:inverse-btc:BTC/USD:BTC` | `BTC/USD:BTC` |

上游 API 前会把市场键与结算段摘掉（`BTCUSD_PERP` / `BTCUSDT`）；不再接受
`BINANCEFUTURES:` 这类旧 venue 名。旧 ticker（`BINANCE:BTCUSDT`、
`BINANCE:BTCUSD_PERP`、`BINANCE:linear-usdt:BTCUSDT`）只在**读取**时兼容，
跑一次 `node packages/dsh-invest/scripts/migrate-binance-identity.mjs <workspace> --write`
就会全部改写成新写法。

### COIN-M 的单位（与现货 / USDⓈ-M 不同）

| 位置 | 单位 | 说明 |
| --- | --- | --- |
| K 线 `volume` | **币**（BTC） | dapi 第 8 列就是币量；第 6 列是张数，不用 |
| K 线成交额 | 省略 | 上游不给 USD 额；拿币量或张数冒充会让同一个字段变意思 |
| 24h 快照 `quoteVolume` | USD | `baseVolume × weightedAvgPrice` |
| 24h 量 / 额（详情） | 币 / USD | 同上两个字段 |
| 盘口数量 | **币**（已换算） | dapi 的 `@depth` / `@bookTicker` 给的是张；按 `张 × contractSize / price` 折算（面值读 `dapi/exchangeInfo`，缓存 10 分钟），读不到就让这条订阅可重试地失败 |
| 推送帧 `volume` | **币** | kline 帧里 `v` 是张数、`q` 才是币量（与 REST 第 6/8 列同义）；取错会让最新一根跳三个数量级 |

交易面（下单 / 持仓 / 风控白名单）用另一套写法：行情面 ticker 由
`execution.instrumentIdOf` 折成 `BTC/USD:BTC`（反向永续）或 `BTC/USDT`（现货与
USDⓈ-M），图表下单不再自己拼字符串。

### 标的详情：币种资料 + Binance 公告

每个 manifest 的详情切面只认**自己的 venue**：`binance` 认线上交易对，
`binance-testnet` 认测试网交易对；两份不会再同时接受同一个请求。USDⓈ-M 用
`linear-usdt:` 前缀指认（`AAPL` 不算）。

盘口不在详情里（详情只剩 `news` / `profile`）：五档走 market 的 `orderbook`
通道，与图表/详情面板的盘口 tab 同一份上游；买一/卖一在前，价或量为 0/负数的
坏档直接丢掉，**不补 0**。
- **24h 快照**：`/api/v3/ticker/24hr` 的最新价、24h 开/高/低、涨跌、成交量与
  成交额；`timezone: 'UTC'`。24h 统计不是「昨收」，字段名仍按面板契约放在
  `prevClose`/`open` 等格子里。
- **币种资料**：Binance 公开资产目录 `bapi/asset/v2/.../get-all-asset` 的
  全名/中文名/标签/上线时间/精度/币安介绍链接，加同一交易对的 24h 行情。
  它是**币种资料**，不是公司 F10；目录按 10 分钟缓存，避免每次打开都拉 1 MB。
- **资讯**：Binance CMS 公告 `bapi/composite/v1/public/cms/article/list/query`，
  按标题里的资产代码/全名过滤（如 `BTC` / `Bitcoin`）。这是**币安公告**
  （上币/产品/活动），不是通用币圈新闻；没有命中时给空列表，不拿公告冒充新闻。
- 未挂牌/不存在的交易对由上游 `-1121 Invalid symbol` 折成 `not-covered`；
  429/418 折成 `rate-limited` 并进入 30s 冷却，冷却期内不再打上游。
- 所有请求只走 `ports.fetchJson`；串行 + 250ms 最小间隔，不新增依赖。

本包没有浏览器半（`package.json` 没有 `./client` 导出）:图表数据经宿主 `/data/:venue/*`，浏览器不再直连交易所
（浏览器直连的 `BinanceProvider` 已退役，见 02 §数据源插件）。

缺了这个包,界面上的表现是:图表里没有 `BINANCE`,交易账户页没有 Binance
连接卡,行情湖里没有这一格,盘口与 Binance 公告都读不到 —— 核心本身不会因此报错。

### 本地模拟盘(paper):和线上同一个执行器接口

`paper:binance:spot` / `paper:binance:linear-usdt` / `paper:binance:inverse-btc` 是**三个独立执行器**（现货、U 本位与币本位的账户与费用模型不同），
都实现核心的 `TradingExecutor`，所以订单门、
风控、账户页、`result.json` 采样与资金费路由都和实盘走同一条路径。不同之处都在本包内：

- **订单生命周期与线上同接口**：限价单可以**挂着等价格**（不再用
  `paper-limit-not-crossed` 直接拒单）；`cancel` / `openOrders` / `orderStatus` 都是真的，
  挂单与历史单随 checkpoint 一起往返。
- **成交价不占便宜**：可立即成交的限价按对手价成交；挂单要等**更晚的 bar** 穿过，
  开盘跳过限价时按开盘价（价格改善）成交；同一根 bar 不重复撮合。
- **条件单/追踪单**：stop-limit / stop-market / take-profit-limit / take-profit-market
  （永续另有 trailing-stop）在触发价未被穿过时挂着；触发后按市价或限价腿成交。
  追踪止损按极值回撤触发，回撤判定用收盘价，避免同一根宽幅 bar 里「先涨后跌」被
  当成两次行情。
- **费用分档**：挂单成交按 maker 基点、吃单/触发按 taker 基点。现货 10/10，
  USDⓈ-M 与 COIN-M 2/5（与线上 VIP0 同档）。
- **TIF / post-only**：`GTC` / `IOC` / `FOK` 与 post-only 都按线上语义执行 ——
  会立即吃单的 post-only 被拒，IOC/FOK 不能立即成交时被拒，不会留在簿子上。
- **账本按 Executor Session 记，落在 Executor Session 目录**：执行器只持有内存账本，`readState` 交给核心写进
  `strategies/<slug>/sessions/<slug>/checkpoint.json` 的 `state`；重启时核心把 state 交回
  `restoreState`。执行器自己不落任何文件，工作区根没有 `paper/` 目录。
- **价格/资金费来自湖**：成交用最后一根已安装 bar；资金费按湖的 funding 序列逐条
  入账。没有数据时明确报 `history-not-installed` / 不结算，不偷偷读实时行情。
  挂单由核心的 tick 周期（只在 paper 账户上）调 `orderStatus` 收敛，重启时
  走同一条恢复路径。
- **现货**：只做多、quote cash、10bps 手续费；没有保证金/杠杆/资金费。
- **永续**：有符号持仓、`notional / leverage` 保证金检查，平仓才把已实现盈亏
  记进现金；反手时新仓保证金不足会整张拒单，不先平旧仓。
- **维持保证金与强制平仓**：每个 tick 结算资金费后检查
  `equity <= Σ|qty|×mark×维持保证金率`；触发时按标记价**全平**、收强平费，
  `cash = max(0, equity − fee)`，不足部分记 `badDebt`。默认维持保证金 0.5%、
  强平费 1.25%（模拟盘近似值，不是交易所档位表，可用执行器参数覆盖）。
  COIN-M 的权益/维持保证金/强平费全部以**币**计；多持仓不给单仓强平价。
- **强平后的账户**：所有 open orders 立即标记 canceled，`place` 以
  `rejected` / `liquidated` 拒绝新单（直到新会话）；checkpoint 保留
  `liquidated` / `badDebt` / 待确认 effect，账户快照本身只报现金与持仓。
- **强平进 journal**：一笔强平写成 `order/filled`（`source:'external'`、
  `kind:'liquidation'`、`orderType:'market'`、`reduceOnly:true`）+
  `fill/fill` + 一等事件 `risk/liquidation`（权益、维持保证金、强平价、坏账、
  币种）+ 被撤挂单的 `order/canceled` + `book/snapshot` +
  `plugin:executor-state`。`effectId` 由持仓的 `openedSeq` 派生，重放/重启
  不会重复记账；先写成交、后写原因，崩在中间时账本仍然对。
- **资金费**：正费率多头付、空头收，单独累计，不进手续费；拉不到记录时**不推进
  游标**，下次补上；不会编一个固定费率。
- **账户页取最近一本账**：`snapshot(account)` 不再永远返回「起始现金 + 空仓」；
  带 Executor Session 的读取仍然只看点名的账本。

核心不知道 `fundingRate`、保证金或费率这些词；它只调用执行器接口。这也是
「微内核」在交易侧的判据：`dsh-invest` 里出现某个交易所的协议字段就是缺陷。

## 安装

```bash
pnpm add dsh-invest-provider-binance
```

宿主 loader 读 `dsh.bundle.patch`,把 `cordis.patch.yml` 里的
`dsh-invest-provider-binance` 插进 profile:

```yaml
- id: dsh-invest-provider-binance
  name: dsh-invest-provider-binance
```

## 凭据

实盘与测试网各一组环境变量；提供商配置卡片与 `provider.list` 按会话工作区读
`<工作区>/.env`，读不到再退启动环境、最后退官方凭据域。账户/连接自己的凭据记录
优先于这套默认值。

- 实盘：`BINANCE_API_KEY` / `BINANCE_API_SECRET`
- 测试网：`BINANCE_TESTNET_API_KEY` / `BINANCE_TESTNET_API_SECRET`

写进面板的值存官方凭据域（不是 `.env`）；`.env` 只做读取层。

## 边界

- **零运行期依赖**:产物只有 `lib/index.js`,不 import 核心(只 `import type`)。
- **不持有凭据**:API Key/Secret 由宿主凭据面持有,执行器按账户引用解析。
- **没有自己的界面**:不注册浏览器席位;左侧栏/图表/账户界面由核心按 `/sources`、
  `/exchanges` 的投影渲染。本包不注册图表 provider —— 图表侧一律走宿主路由。

## 开发

```bash
pnpm --filter dsh-invest-provider-binance test        # vitest，import src/**
pnpm --filter dsh-invest-provider-binance build       # lib/index.js
pnpm --filter dsh-invest-provider-binance check:all   # build → typecheck → verify:pack → test
```

测试不需要先构建:用例 import `src/**`。`verify:pack` 用 `pnpm pack --dry-run`
检查 tarball —— 用户装到的是那个包,`files` 写错时构建全绿也照样「什么都没发生」。

## License

MIT
