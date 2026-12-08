# Changelog

## Unreleased

- **模拟盘维持保证金与强制平仓**：`paper:binance:{linear-usdt,inverse-btc}` 在每个
  tick 检查 `equity <= maintenance`；触发时按标记价全平、收强平费、坏账封顶为 0，
  并撤掉所有挂单。强平写成 `source:'external'` + `kind:'liquidation'` 的合成
  订单/成交，外加新的一等事件 `risk/liquidation`；agent 的
  `session-execution-events` 会把强平提示排在同单的 fill 之前。COIN-M 的维持
  保证金/费用以币计；强平后 `place` 返回 `rejected` / `liquidated`。
- **模拟盘补齐订单生命周期**：`paper:binance:{spot,linear-usdt,inverse-btc}` 现在支持
  挂单、撤单、条件单/追踪单、`GTC`/`IOC`/`FOK`、post-only 与 maker/taker 分档费率。
  限价单不再因为「这一刻没穿过」被拒，而是挂进订单簿等更晚的 bar；`orderStatus` /
  `openOrders` / checkpoint 都带上挂单与历史单。核心的 tick 对 paper 账户周期性
  调用 `orderStatus` 收敛成交（新增可选的 `Executor.syncOrders`），live/testnet 不轮询。
  账户级 `snapshot` 改为取最近一本账，不再永远空仓。
- 湖驱动与 `lake.caps.calendars` 显式提供 24×7 交易日历（UTC 全天开市）。

- **市场身份迁到规范市场键**：湖与执行器 id 里的 `usdm` / `coinm` 统一改成
  `linear-usdt` / `inverse-btc`（`marketKey()` 的口径）。执行器自带的 `marketType` 与
  **paper/live/testnet 的 id 段都按市场键命名**（`paper:binance:linear-usdt` /
  `live:binance:inverse-btc`，日线变体加 `:1d`），与湖安装、图表标的同一条命名；
  旧 id 不做兼容。跟着换的：湖的 `maps` / 驱动 `marketTypes`、paper 执行器读湖的市场参数，
  以及 `instrument.json` 与 parquet 里的 `instrumentId`。本机旧湖数据已一次性迁移（目录 +
  `_cache/lake.sqlite` 行 + 文件内 id）。
- **币本位盘口数量重新折成「币」**：`张 × contractSize / price` 那套换算只挂在已被删掉的
  detail `depth` 上；盘口改走 WS 之后，`@depth` / `@bookTicker` 的「张」被当成「币」画
  （差 `contractSize / price` 倍，约两个数量级）。现在建币本位连接前读一次
  `dapi/exchangeInfo`（缓存 10 分钟），读不到就让这条订阅可重试地失败。
- **清掉 detail depth 的残留**：`5ac66dc4` 摘掉了 `DetailProvider.depth`，但 REST 盘口读取器
  （`parseBinanceDepth` / `depthDataOf` / `coinmDepthOf` / 合约面值缓存）连同它的测试与
  README 段落都留了下来 —— 一并删除；详情只剩 `news` / `profile`。
- **永续 / 币本位的盘口一直空着**：部分档位流两处写错 —— 频道名固定带 `@1000ms`，而
  期货上游只认 `100ms` / `500ms`（多余的后缀不报错，但**不发帧**）；帧里的档位字段是
  `b` / `a` 而不是现货的 `bids` / `asks`。现在按市场取速度、两种字段都读，永续票据与
  详情面板的五档能出来（2026-11 实测 `antusdt@depth5@500ms`：修前无帧，修前即使有帧也是
  空档位）。
- **提供商配置按会话工作区读 `.env`**：`read`/`write` 接收宿主给的 `workspaceRoot`，
  不再用进程 cwd；桌面端因此能看到用户工作区里的 `BINANCE_*` / `BINANCE_TESTNET_*`。

- **ticker 补开高低**：`@ticker` 的 `o/h/l` 折进 `open/high/low`。24h 滚动窗口没有
  昨收，`prevClose` 缺省。

- **COIN-M 接入行情面**：`catalog` / `history` / `snapshot` / `stream` / `lake` 与
  详情都覆盖三个市场。dapi 的 `exchangeInfo` 用 `contractStatus`（没有 `status`）、
  `ticker/24hr` 没有 `quoteVolume`、K 线第 8 列是**币量**——三处都按币本位口径处理：
  K 线量=币、成交额省略、24h 额=`baseVolume × weightedAvgPrice`、盘口由张换算成币；
  推送帧取 `q`（币量）而不是 `v`（张数）。
- **行情面 ticker 迁移**：ticker 改成「市场键 + 规范标的」——
  `BINANCE:spot:BTC/USDT` / `BINANCE:linear-usdt:BTC/USDT:USDT` /
  `BINANCE:inverse-btc:BTC/USD:BTC`。旧写法只在读取期兼容；
  `scripts/migrate-binance-identity.mjs` 负责把图库/自选里的旧值改写成新值。
- **交易面标的身份**：行情面 ticker 经 `execution.instrumentIdOf` 折成
  `BTC/USD:BTC`（COIN-M）/ `BTC/USDT`（现货与 USDⓈ-M）。`paper:binance:inverse-btc`
  的账本键改用 DAPI 符号、持仓与成交报统一形式；旧的 `BTCUSDPERP` 形式不再产生。
  图表下单通过 `/trading/instrument` 取这个映射，宿主没有这条路由时回退原启发式。
- 湖的币本位驱动按市场区分 `quoteAsset`（`USD`），名录不再恒为空。

- 诊断改走宿主 context 的 `ctx.logger`（缺席时 console 后备）；不再直接写 console。

- **凭据交给 provider**：三个执行器与交易所适配器改用 `ctx.invest.credentialStore`，记录按连接共享，环境变量前缀（`BINANCE*` / `BINANCE_FUTURES*` / `BINANCE_COINM*`）只作默认值；核心不再保存 `credentials.json`。

- **本地模拟盘执行器**:新增 `paper:binance:spot` / `paper:binance:linear-usdt` / `paper:binance:inverse-btc`（现货、U 本位与币本位是**独立实现**，不共用账户/费用模型）。它们实现核心的
  `TradingExecutor`，但账本**按 Run** 由执行器在内存计算、核心写进该 Run 的
  `checkpoint.json`；价格与资金费只读本地湖，不拉线上行情。永续带保证金检查、
  固定档费率与资金费结算(多头付/空头收)，现货保持只做多、零费率。核心只认接口，
  不感知 `fundingRate` 这类交易所细节。
- 核心 `TradingExecutor` 增加可选 `snapshotRun`：按 Run 记账的 paper 执行器可以回答
  「点名的这条 Run」的账户快照；核心不再为自持账本的 paper 账户另建内存纸面账。

- 增加 `locale/en.json` 与 `locale/zh.json`:插件页「包含的组件」里这一行的开关标题与
  说明改成可读文案(缺元数据时 DSH 会回退成包名)。

- 声明加密标的图标模板 `{base}`。
- **标的详情**:注册 `binance:market` 详情 provider,提供现货 / USDⓈ-M
  永续 / 测试网的 `/depth` 五档与 `/ticker/24hr` 快照(`timezone: 'UTC'`)。
  新增 `profile`(Binance 资产目录：全名/标签/上线时间/介绍链接 + 24h 行情)
  与 `news`(Binance CMS 公告按资产代码/全名过滤)。`profile` 是币种资料，不是
  公司 F10；`news` 是币安公告，不是通用币圈新闻。另实现 `live`：
  盘口订阅 Binance `depth5@100ms`，宿主优先用 WS，失败才回退 5 分钟 REST。
  请求串行 + 250ms 最小间隔,429/418 后冷却 30s,不补 0 档、不编造盘口。

- **执行器工厂注册修正**:执行器工厂改用 `registerFactory`;误用 `register`
  会让 `/executors` 里只有 id、没有 modes,交易账户页看不到 Binance 提供商。

## 0.1.0

- 从核心拆出 Binance 实现:公开 K 线 venue、WebSocket 推送、交易执行器、
  交易所适配器与行情湖驱动,全部改由本包向核心的四张注册表注册。
