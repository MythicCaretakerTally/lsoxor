## 🔌 第三方支持

目标是**全市场**。按大类分开看，每个场所都分别回答三件事 —— **行情**（读得到）、**账户**（连得上、看得到余额与持仓）、
**交易**（能下单）。做到哪一格就勾哪一格：`✅ 已实现` · `◻ 规划中` · `— 不适用`。

两个上标：`*` = 经 CCXT 统一面接入（自备 API Key；同一套执行器代码，未按交易所逐家调优）· `ᵖ` = 只有模拟盘执行器
（paper），没有真实下单通道。

**核实时点 2026-11-29；provider 数量与 Finnhub 于 2026-12-04 补核**：`integrations/` 下 **54 个 provider 包**，一个源一个包；下表每一格按它们的注册面核对，
不按 README 的愿景。`dsh-invest-workbench` 把这 54 个包全部装进来。

### 加密

| 场所 | 品种 | 行情 | 账户 | 交易 |
| :--- | :--- | :-: | :-: | :-: |
| Binance 现货 | 现货 | ✅ | ✅ | ✅ |
| Binance 永续 | USDⓈ-M / COIN-M | ✅ | ✅ | ✅ |
| Binance Testnet | 测试网现货 | ✅ | ✅ | ✅ |
| Coinbase | 现货 | ✅ | ✅* | ✅* |
| OKX | 现货 | ✅ | ✅* | ✅* |
| Bybit | 现货 | ✅ | ✅* | ✅* |
| Kraken | 现货 | ✅ | ✅* | ✅* |
| Hyperliquid | 永续（USDC 结算） | ✅ | ✅* | ✅* |
| Polymarket 永续 | 永续（`ccxt.polymarket`） | ✅ | ✅* | ✅* |
| Deribit | 现货 / 永续（期权不建模） | ✅* | ✅* | ✅* |
| dYdX | 永续 | ✅* | ✅* | ✅* |
| Derive | 现货 / 永续（期权不建模） | ✅* | ✅* | ✅* |
| Lighter | 现货 / 永续 | ✅* | ✅* | ✅* |
| AX Exchange | 衍生品 | ◻ | ◻ | ◻ |

`binance-testnet` 只注册公开行情（目录 / K 线 / 快照 / 报价 / 盘口推送）；测试网下单走 `binance` venue 的
`testnet` 模式，所以「Binance Testnet」那行的账户与交易是 `binance` 提供的，不是 `binance-testnet`。

CCXT 4.5.90 共 **104 家交易所**，venue 一律 `ccxt.<上游 id>`。六家 curated 各只声明**一个**市场：
`ccxt.coinbase` / `ccxt.okx` / `ccxt.bybit` / `ccxt.kraken` 是现货，`ccxt.hyperliquid` / `ccxt.polymarket` 是永续。
长尾发现会跳过 curated 已认领的交易所 id，所以 OKX / Bybit 的永续、Hyperliquid 的现货目前都不在任何 venue 里 ——
要补得在 curated 表扩项。其余交易所按运行时发现注册（catalog / history / lake / quote / execution，
部分带 stream；Binance 的三个别名额外交给原生插件，不从 ccxt 再注册一份），`future` / `option` 合约类型**不建模**（到期日与行权价不在 ccxt 的静态元数据里），所以
Deribit / Derive 的期权那部分仍是空的。

### A 股

| 场所 | 行情 | 账户 | 交易 |
| :--- | :-: | :-: | :-: |
| 腾讯自选股（A 股 / 指数 / ETF / 港美指数） | ✅ | — | ✅ᵖ |
| 东方财富（沪深京股票 / ETF / 指数 / 板块 / 港美个股） | ✅ | — | ✅ᵖ |
| 同花顺（热榜 / 北向 / 涨停揭秘） | ✅ | — | — |
| TuShare（沪 / 深 / 北三份 venue + 估值 / 财务 / 资金面 dataset） | ✅ | — | ◻ |
| 上交所（ETF 官方目录与日线） | ✅ | — | ✅ᵖ |
| 深交所（ETF 官方目录与日线） | ✅ | — | ✅ᵖ |
| 中证 / 国证（指数成分、权重与估值） | ✅ | — | — |
| 新浪财经（A 股 / 全球指数快照 / 可转债 / ETF 期权链） | ✅ | — | — |
| Yahoo Finance（分钟 / 日线） | ✅ | — | — |
| 巨潮资讯（公告 + 互动问答） | ✅ | — | — |
| 理杏仁（指数 / 个股 / 基金，cn·hk·us） | ✅ | — | — |
| AkShare | ◻ | ◻ | ◻ |

### 港股

| 场所 | 行情 | 账户 | 交易 |
| :--- | :-: | :-: | :-: |
| 长桥 | ✅ | ✅ | ✅ |
| Infoway | ✅ | — | ✅ᵖ |
| 东方财富 | ✅ | — | — |
| Yahoo Finance | ✅ | — | — |
| 富途（本机 FutuOpenD） | ✅ | ◻ | ◻ |
| 老虎证券 | ◻ | ◻ | ◻ |
| AkShare | ◻ | ◻ | ◻ |

### 美股

| 场所 | 行情 | 账户 | 交易 |
| :--- | :-: | :-: | :-: |
| FMP（EOD；分钟需在设置里开 `intraday`） | ✅ | — | ✅ᵖ |
| 长桥 | ✅ | ✅ | ✅ |
| Infoway | ✅ | — | ✅ᵖ |
| Polygon（分钟 / 日线） | ✅ | — | — |
| Yahoo Finance（分钟 / 日线） | ✅ | — | — |
| Twelve Data（分钟 / 日线） | ✅ | — | — |
| Tiingo（分钟 / 日线） | ✅ | — | — |
| Alpaca（分钟 / 日线） | ✅ | — | ◻ |
| 东方财富 | ✅ | — | — |
| 富途（本机 FutuOpenD） | ✅ | ◻ | ◻ |
| SEC EDGAR（公告 / XBRL） | ✅ | — | — |
| Finnhub | ✅ | — | — |
| AkShare | ◻ | ◻ | ◻ |

### 多市场券商

| 场所 | 覆盖 | 行情 | 账户 | 交易 |
| :--- | :--- | :-: | :-: | :-: |
| 长桥 | 港股 / 美股 | ✅ | ✅ | ✅ |
| Infoway | 美 / 港 / A / 日 / 印 / 韩 / 台 / 加密 / 外汇 | ✅ | — | ✅ᵖ |
| 富途 | 港 / 美 / 沪深 | ✅ | ◻ | ◻ |
| Interactive Brokers | A 股 / 港股 / 美股 / 期货 | ◻ | ◻ | ◻ |

### 期货 · 期权 · 外汇 · 债券 · 指数

| 品种 | 场所 / 面 | 行情 | 账户 | 交易 |
| :--- | :--- | :-: | :-: | :-: |
| 商品 / 股指期货 K 线 | 新浪期货 `sina.futures`（连续合约，日 / 周 / 月） | ✅ | — | — |
| 股指 / 国债期货日行情 | 中金所 `cffex:futures-daily` | ✅ | — | ◻ |
| 商品期货日行情 | 上期所 / 上期能源 / 郑商所（`shfe:*` / `ine:*` / `czce:*`） | ✅ | — | ◻ |
| 商品价格（月度参考） | World Bank Pink Sheet `worldbank:commodities` | ✅ | — | — |
| 期货持仓 | CFTC `cftc:cot`；四家国内交易所 `*:position-rank` | ✅ | — | — |
| 商品期权 | 中金所 / 上期所 / 上期能源 / 郑商所 `*:option-daily` | ✅ | — | ◻ |
| ETF 期权链 | 新浪 `sina:option-chain` | ✅ | — | — |
| 外汇 | Infoway `infoway.fx`；新浪快照 | ✅ | — | ✅ᵖ |
| 债券收益率 / 政策利率 | 美联储 `fed:h15` / `fed:sofr`、ECB、BIS | ✅ | — | — |
| 波动率指数 | Cboe `cboe`（VIX / VVIX / SKEW 等日线） | ✅ | — | — |
| 指数 | 中证 / 国证、理杏仁、东财、腾讯、新浪 | ✅ | — | — |
| 场外基金净值 | 理杏仁 `lixinger:fund-net-value` | ✅ | — | — |

期货与期权的「行情」是**日频横截面 dataset**（或连续合约日线），不是带到期日 / 行权价的合约 K 线：
venue 模型的 `future` / `option` 市场还没有任何源注册（见上面 CCXT 那段的能力边界）。

### 预测市场 · 体育博彩

| 场所 | 品种 | 行情 | 账户 | 交易 |
| :--- | :--- | :-: | :-: | :-: |
| Polymarket | 预测市场 | ✅ | — | ✅ᵖ |
| Kalshi | 预测市场 | ✅ | — | ◻ |
| Betfair | 体育博彩 | ◻ | ◻ | ◻ |

### 数据服务（宏观 / 链上 / 资讯 / 标识）

| 源 | 覆盖 | 行情 | 账户 | 交易 |
| :--- | :--- | :-: | :-: | :-: |
| 美联储 | H.15 国债收益率曲线、SOFR / EFFR | ✅ | — | — |
| 欧洲央行 | 欧元区收益率曲线、关键利率、HICP | ✅ | — | — |
| 国际清算银行 | 政策利率、信贷缺口、房价、实际有效汇率 | ✅ | — | — |
| World Bank | 商品月度价格与指数（Pink Sheet） | ✅ | — | — |
| CFTC | 期货持仓报告（COT） | ✅ | — | — |
| Forex Factory | 本周财经日历 | ✅ | — | — |
| OpenFIGI | 证券标识映射（TICKER / ISIN / CUSIP / SEDOL → FIGI） | ✅ | — | — |
| 理杏仁 | 估值、成分、财务、分红、股本、质押、公告、净值 | ✅ | — | — |
| 巨潮资讯 | A 股公告 | ✅ | — | — |
| SEC EDGAR | 美股申报与 XBRL 指标 | ✅ | — | — |
| CoinDesk / The Block | 加密资讯 RSS | ✅ | — | — |
| CoinGecko | 币种资料、市值榜、全局统计 | ✅ | — | — |
| DeFiLlama | 链 TVL、稳定币流通量 | ✅ | — | — |
| DexScreener | DEX 交易对搜索 | ✅ | — | — |
| Alternative.me | 加密恐慌贪婪指数 | ✅ | — | — |
| Blockchain.com | BTC 链上统计与图表 | ✅ | — | — |
| Viben | 社区关注 / 推荐（首页应用，不注册 invest 数据面；只发 next，不随 workbench 安装） | ◻ | — | — |
| Databento / Tardis / CoinAPI / FinFeed | 美股期货 / 加密 tick 级数据 | ◻ | — | — |

已经能用的引擎与规则（同样挂在注册面上）：

| 组件 | 现状 | 来源 |
| :--- | :--- | :--- |
| 执行器 | `paper` 模拟盘；`testnet` / `live` 由交易所适配器派生 | 内置 |
| 指标引擎 | Pine 脚本 | [`dsh-invest-pine`](./packages/dsh-invest-pine) |
| 回测引擎 | 核心内置的确定性引擎；独立插件 `dsh-invest-backtest` 规划中 | 内置 |
| 风控规则 | `full-access` / `human-approval`，插件可注册新规则 | 内置 |
| 自选视图 | 自选主表、分组与动态分组 | [`dsh-invest-watchlist`](./packages/dsh-invest-watchlist) |
| 投资画布 | 自由卡片 + 因果连线；只发 `next`，不随 workbench 安装 | [`dsh-invest-canvas`](./packages/dsh-invest-canvas) |

**场所**是交易所 / 券商 / 数据商；**品种**是 `AssetClass`（`crypto` / `equity` / `future` / `option` / `fx` / `bond` / `index` / `etf` / `fund`），
它决定归一化规则（复权、结算、涨跌停、合约乘数），所以是封闭集合而不是自由文本。交易所接入全部是**应用插件**（核心是微内核）：Binance 由
[`dsh-invest-provider-binance`](./integrations/dsh-invest-provider-binance) 提供，腾讯 A 股由
[`dsh-invest-provider-tencent-finance`](./integrations/dsh-invest-provider-tencent-finance) 提供，
CCXT 多交易所由 [`dsh-invest-provider-ccxt`](./integrations/dsh-invest-provider-ccxt) 提供。
54 个包与它们各自的面见 [README「整合包支持的数据源和交易所」](./README.md#整合包支持的数据源和交易所)：
东财、上交所、深交所、TuShare、理杏仁、中证国证、巨潮、同花顺、新浪、CoinDesk、The Block、
CoinGecko、Polymarket、Kalshi、FMP、Finnhub、长桥、富途、Infoway、Viben、Yahoo、Polygon、Twelve Data、
Alpaca、Tiingo、SEC、Cboe、CFTC、World Bank、中金所、上期所、上期能源、郑商所、美联储、ECB、
BIS、Forex Factory、OpenFIGI、DeFiLlama、DexScreener、Alternative.me、Blockchain.com。

图表标的 `BINANCE:BTCUSDT` 的 provider 段来自 venue id：Binance 插件给 `binance` / `binance-testnet`；
CCXT 插件给 `ccxt.<上游 id>`（`ccxt.coinbase` / `ccxt.okx` / `ccxt.bybit` / `ccxt.kraken` /
`ccxt.hyperliquid` / `ccxt.polymarket` …）；腾讯是 `tencent`（另有 `tencent-1d` / `tencent.index` /
`tencent.index.world`）。核心自带的公开源为空。


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
