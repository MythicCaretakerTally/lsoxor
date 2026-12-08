# CCXT E2E 故事

真实 DSH 页面点击 + 截图。默认由 `scripts/e2e.mjs` 把
`DSH_INVEST_CCXT_MODULE` 指到 `e2e/fixtures/mock-ccxt.mjs`（104 个交易所的本地
mock），所以这些故事**不需要公网、不需要 API Key**。

| 故事 | 覆盖 | 产物（`artifacts/e2e/results-*/`） |
| --- | --- | --- |
| `venues/ccxt.gate/01-chart-source.spec.ts` | 导入 `GATE:BTC/USDT` 图表 → 真实 `/data/.../bars` 返回 mock K 线 | `ccxt-gate-chart.png` |
| `ui/02-exchange-key.spec.ts` | 设置 → 交易账户选 gate → probe → 四项能力/账户卡 | `ccxt-gate-probe.png`、`ccxt-gate-connected.png`、`ccxt-gate-accounts.png` |
| `ui/03-order-flow.spec.ts` | 建策略/Executor Session → 经 host 路由启动（Executor Session 页的「开始交易」只复制提示词）→ 手工限价单 | `ccxt-order-placed.png` |
| `data/04-real-ccxt.spec.ts` | 真实 ccxt + 真实公网 Gate / Coinbase / Hyperliquid 图表：**API 播种**后在页面点开（默认跳过） | 需要 `DSH_E2E_REAL_CCXT=1`；已通过（Coinbase/Hyperliquid 走 `HTTP_PROXY`） |
| `ui/05-watchlist.spec.ts` | API 播种 `gate:BTC/USDT` 自选 → 点行 → 新 tab → `GATE` 图表 | `ccxt-watchlist.png`、`ccxt-watchlist-chart.png` |

## 运行

```bash
# mock 路径（默认）
DSH_E2E_PATH=e2e/integrations/dsh-invest-provider-ccxt pnpm run e2e:run

# 真实 ccxt：不注入 mock，需要公网能到 gate
DSH_E2E_REAL_CCXT=1 DSH_E2E_PATH=e2e/integrations/dsh-invest-provider-ccxt/data/04-real-ccxt.spec.ts pnpm run e2e:run
```

## 已知

- `04` 已绕开 Vela 导入 worker：`POST /dsh-invest/charts` 播种文档 → reload → 点 tab。
  真实 Gate / Coinbase / Hyperliquid 的 `loadMarkets`/`fetchOHLCV` 经核心
  `fetchImplementation` 正常。
- 本机直连 Coinbase/Hyperliquid 超时；设置 `HTTP_PROXY` 后 e2e 会把它写进全局代理，
  两者即可达。没有代理的机器上这三条会失败，属于网络而不是代码。
- 真实 ccxt 的发现会构造 104 个交易所对象，页面 provider 注册比 mock 慢，真实故事需要
  等约 8 秒再操作图表。
