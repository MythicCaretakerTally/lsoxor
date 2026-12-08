# e2e/integrations —— 每个整合包的故事

一个目录 = 一个 npm 包 `integrations/dsh-invest-provider-*`。故事按**它测的面**落位：

| 子目录 | 放什么 | 判据 |
|---|---|---|
| `venues/<venue-id>/` | 「搜到它的一只标的 → 点中 → 图上画出 K 线」 | `/data/<venue>/symbols` 200、`data-ticker` 点得中、`/data/<venue>/bars` 有请求 |
| `data/` | 直接打 `/dsh-invest/router`、`/data`、`/datasets` 的取数故事 | 响应状态与 bars/dataset 形状 |
| `ui/` | 插件详情页、设置、账户/下单、自选等界面点击 | 页面上的文案、状态与路由 |

`venues/<venue-id>` 用 provider 注册的 venue id 命名（如 `sse`、`tencent`、
`ccxt.coinbase`、`tushare.sh.stock`）。一个故事跨多个交易所时放到对应口径最窄的那个
venue 下；没有目录面的源（Yahoo）放 `data/`。

`dsh-invest-provider-ccxt/` 与 `dsh-invest-provider-longbridge/` 还是 CI 里的独立套件
（各自一个 Playwright project）；其余 provider 由 `providers` 套件用 `--project main`
一起跑。索引与运行方式见 [`../README.md`](../README.md)。

## 行情故事（搜到 → 点中 → 画出 K 线）

| 文件 | 源 | 检索词 | 需要什么 |
|---|---|---|---|
| [`dsh-invest-provider-binance/venues/binance/01-binance.spec.ts`](./dsh-invest-provider-binance/venues/binance/01-binance.spec.ts) | Binance | `ETHUSDT` | 公网 |
| [`dsh-invest-provider-binance/venues/binance/11-binance-coinm.spec.ts`](./dsh-invest-provider-binance/venues/binance/11-binance-coinm.spec.ts) | Binance COIN-M（dapi） | `BTCUSD_PERP` | 公网 |
| [`dsh-invest-provider-ccxt/venues/ccxt.coinbase/02-ccxt.spec.ts`](./dsh-invest-provider-ccxt/venues/ccxt.coinbase/02-ccxt.spec.ts) | CCXT(coinbase) | `BTC/USDT` | 公网(默认走 mock) |
| [`dsh-invest-provider-ccxt/venues/ccxt.polymarket/10-ccxt-polymarket.spec.ts`](./dsh-invest-provider-ccxt/venues/ccxt.polymarket/10-ccxt-polymarket.spec.ts) | CCXT × Polymarket 永续 | 目录第一行 | 公网(默认走 mock) |
| [`dsh-invest-provider-tencent-finance/venues/tencent/03-tencent.spec.ts`](./dsh-invest-provider-tencent-finance/venues/tencent/03-tencent.spec.ts) | 腾讯 A 股 | `600519` | 公网 |
| [`dsh-invest-provider-eastmoney/venues/eastmoney.sh.etf/04-eastmoney.spec.ts`](./dsh-invest-provider-eastmoney/venues/eastmoney.sh.etf/04-eastmoney.spec.ts) | 东方财富 ETF | `510050` | 公网 |
| [`dsh-invest-provider-sse/venues/sse/05-sse.spec.ts`](./dsh-invest-provider-sse/venues/sse/05-sse.spec.ts) | 上交所 ETF | `510050` | 公网 |
| [`dsh-invest-provider-szse/venues/szse/06-szse.spec.ts`](./dsh-invest-provider-szse/venues/szse/06-szse.spec.ts) | 深交所 ETF | `159915` | 公网 |
| [`dsh-invest-provider-fmp/venues/fmp/07-fmp.spec.ts`](./dsh-invest-provider-fmp/venues/fmp/07-fmp.spec.ts) | FMP 美股 | `NVDA` | `FMP_API_KEY` |
| [`dsh-invest-provider-longbridge/venues/longbridge/08-longbridge.spec.ts`](./dsh-invest-provider-longbridge/venues/longbridge/08-longbridge.spec.ts) | 长桥 | `700.HK` | `LONGBRIDGE_OAUTH_TOKEN` 或 Legacy token |
| [`dsh-invest-provider-polymarket/venues/polymarket/09-polymarket.spec.ts`](./dsh-invest-provider-polymarket/venues/polymarket/09-polymarket.spec.ts) | Polymarket 预测市场 | 目录第一行 | 公网 |
| [`dsh-invest-provider-tushare/venues/tushare.sh.stock/12-tushare.spec.ts`](./dsh-invest-provider-tushare/venues/tushare.sh.stock/12-tushare.spec.ts) | TuShare A 股（沪市） | `600519` | `TUSHARE_TOKEN` + `TUSHARE_E2E=1`(2000 积分) |
| [`dsh-invest-provider-infoway/venues/infoway.us/13-infoway.spec.ts`](./dsh-invest-provider-infoway/venues/infoway.us/13-infoway.spec.ts) | Infoway 美股 | `infoway.us:AAPL.US` | `INFOWAY_API_KEY` |

判据分三段，断在哪一段由截图和日志说明：

1. **目录进得来** —— 页面里 `fetch('/dsh-invest/data/<venue>/symbols')` 必须 200 且非空；
2. **那一行点得中** —— `.vela-sp-row[data-ticker="…"]` 出现并被点击；
3. **点完取得到数** —— 必须真的发出 `/data/<venue>/bars` 请求。

第 3 段刻意分三种结局：200 → 通过；有请求但非 200 → **skip** 并写明状态码（这个源在当前
网络下取不到数，与界面无关）；压根没请求 → **失败**（点中了却没切过去，是我们的 bug）。

截图落在 `artifacts/e2e/results-<executorSessionId>/providers-*/`：`01-open-*.png`（刚打开）、
`02-search-*.png`（输入检索词）、`03-hit-*.png`（结果行）、`04-chart-*.png`（K 线出来）。
公共实现是 [`support/provider-story.ts`](../support/provider-story.ts) 的 `runProviderStory`。

## 其余故事

| 文件 | 测什么 | 需要什么 |
|---|---|---|
| [`dsh-invest-provider-ccxt/venues/ccxt.gate/01-chart-source.spec.ts`](./dsh-invest-provider-ccxt/venues/ccxt.gate/01-chart-source.spec.ts) | 导入 `GATE:BTC/USDT` 图表并画出 K 线 | 公网（ccxt mock） |
| [`dsh-invest-provider-ccxt/ui/02-exchange-key.spec.ts`](./dsh-invest-provider-ccxt/ui/02-exchange-key.spec.ts) | 设置 → gate → probe → 账户卡 | ccxt mock |
| [`dsh-invest-provider-ccxt/ui/03-order-flow.spec.ts`](./dsh-invest-provider-ccxt/ui/03-order-flow.spec.ts) | Executor Session 里提交限价单 | ccxt mock |
| [`dsh-invest-provider-ccxt/ui/05-watchlist.spec.ts`](./dsh-invest-provider-ccxt/ui/05-watchlist.spec.ts) | 自选 gate 标的 → 新 tab 图表 | ccxt mock |
| [`dsh-invest-provider-ccxt/data/04-real-ccxt.spec.ts`](./dsh-invest-provider-ccxt/data/04-real-ccxt.spec.ts) | 真实 Gate/Coinbase/Hyperliquid 公网图表 | `DSH_E2E_REAL_CCXT=1` |
| [`dsh-invest-provider-fmp/venues/fmp/01-eod-chart.spec.ts`](./dsh-invest-provider-fmp/venues/fmp/01-eod-chart.spec.ts) | 导入 `FMP:AAPL` / `1D` → 真实 bars → 搜索与安装态 | `FMP_API_KEY` |
| [`dsh-invest-provider-fmp/ui/02-watchlist.spec.ts`](./dsh-invest-provider-fmp/ui/02-watchlist.spec.ts) | 自选加入 `fmp:AAPL` → 收盘价与涨跌幅 | `FMP_API_KEY` |
| [`dsh-invest-provider-longbridge/venues/longbridge/01-quote-chart.spec.ts`](./dsh-invest-provider-longbridge/venues/longbridge/01-quote-chart.spec.ts) | 港股/美股日线 → 真实 bars | 长桥凭据 |
| [`dsh-invest-provider-longbridge/ui/02-account.spec.ts`](./dsh-invest-provider-longbridge/ui/02-account.spec.ts) | 探针 → 账户卡 → 组合快照 | 长桥账户 scope |
| [`dsh-invest-provider-infoway/ui/14-infoway-plugin-page.spec.ts`](./dsh-invest-provider-infoway/ui/14-infoway-plugin-page.spec.ts) | Infoway 插件详情页的接入说明 | 无 |
| [`dsh-invest-provider-yahoo/data/15-yahoo.spec.ts`](./dsh-invest-provider-yahoo/data/15-yahoo.spec.ts) | 美股/港股/A 股三档周期直连 `router/history` | 公网 |
| [`dsh-invest-provider-polygon/data/16-polygon.spec.ts`](./dsh-invest-provider-polygon/data/16-polygon.spec.ts) | 美股 5m 取到多于一根 | `POLYGON_API_KEY` |
| [`dsh-invest-provider-twelvedata/data/17-twelvedata.spec.ts`](./dsh-invest-provider-twelvedata/data/17-twelvedata.spec.ts) | 美股 5m | `TWELVEDATA_API_KEY` |
| [`dsh-invest-provider-alpaca/data/18-alpaca.spec.ts`](./dsh-invest-provider-alpaca/data/18-alpaca.spec.ts) | 美股 5m | `APCA_API_KEY_ID` + `APCA_API_SECRET_KEY` |
| [`dsh-invest-provider-tiingo/data/19-tiingo.spec.ts`](./dsh-invest-provider-tiingo/data/19-tiingo.spec.ts) | 美股 5m | `TIINGO_API_KEY` |
| [`dsh-invest-provider-futu/data/20-futu.spec.ts`](./dsh-invest-provider-futu/data/20-futu.spec.ts) | 港股 5m | 本机 FutuOpenD + `FUTU_E2E=1` |
| [`dsh-invest-provider-finnhub/data/21-finnhub.spec.ts`](./dsh-invest-provider-finnhub/data/21-finnhub.spec.ts) | 目录、报价、简况、新闻与免费 dataset | `FINNHUB_API_KEY` |
| [`dsh-invest-provider-finnhub/data/22-finnhub-premium.spec.ts`](./dsh-invest-provider-finnhub/data/22-finnhub-premium.spec.ts) | K 线、财报、预期、ETF 持仓、公告搜索与电话会 | `FINNHUB_API_KEY` + `FINNHUB_PREMIUM=1` |

## 跑

```bash
# 所有整合包（ccxt/longbridge 由 main project 排除，单独跑）
DSH_E2E_PROJECTS=main DSH_E2E_PATH=e2e/integrations pnpm run e2e:run

# 只跑一个 provider
DSH_E2E_PATH=e2e/integrations/dsh-invest-provider-fmp pnpm run e2e:run

# 只跑一个故事
DSH_E2E_PATH=e2e/integrations/dsh-invest-provider-yahoo/data/15-yahoo.spec.ts pnpm run e2e:run
```

CI 里 `providers` 是矩阵的一个套件（`gh workflow run E2E -f suites=providers`）；
`ccxt` 与 `longbridge` 各自是独立套件，用 `--project` 收窄。

## 已知的「在这里跳过」

- `eastmoney` / `szse` 的目录端点偶尔直接 502（交易所/东财的公开端点对这台机器/这个网络不友好）；
- `sse` 的目录能取到，但 K 线取数是 404 —— 目前按「这个源在这里取不到数」跳过，**这条值得单独查**；
- `fmp` / `longbridge` / `infoway` / `tushare` / `polygon` / `twelvedata` / `alpaca` /
  `tiingo` / `finnhub` 没有对应凭据时自己 skip；
- `tushare` 还需要 `TUSHARE_E2E=1`：Token 存在不等于账户有接口权限（2000 积分）；
- `futu` 需要本机 FutuOpenD 与 `FUTU_E2E=1`；
- 真实 ccxt 的发现会构造 104 个交易所对象，页面 provider 注册比 mock 慢。
