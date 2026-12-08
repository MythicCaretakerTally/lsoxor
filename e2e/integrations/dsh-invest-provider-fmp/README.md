# FMP E2E 故事

真实 DSH 页面点击 + 截图。与其它 provider 故事不同,这两条需要**真实的
Financial Modeling Prep API Key**(免费档即可):`scripts/e2e.mjs` 把
`FMP_API_KEY` 从启动环境传给 `dsh web`,宿主里的插件再按
`apiKeyEnv`(默认就是 `FMP_API_KEY`)解析。Key **不写进** profile、设置文件或
仓库。

| 故事 | 覆盖 | 产物(`artifacts/e2e/results-*/`) |
| --- | --- | --- |
| `venues/fmp/01-eod-chart.spec.ts` | 导入 `FMP:AAPL` / `1D` → 真实 `/data/fmp/bars` 200 → 画布画出 K 线 → 从真实 `/data/fmp/symbols` 取一个代码在搜索框里搜到 → 设置里看见插件源 | `fmp-eod-chart.png`、`fmp-symbol-search.png`、`fmp-installed.png` |
| `ui/02-watchlist.spec.ts` | 自选手动加入 `fmp:AAPL` → 真实收盘价与涨跌幅 → 刷新后仍在 | `fmp-watchlist.png`、`fmp-watchlist-reload.png` |
| `venues/fmp/07-fmp.spec.ts` | provider 通用故事：搜到 → 点中 → 画出 K 线 | 与 `support/provider-story.ts` 的命名一致 |

## 运行

```bash
FMP_API_KEY=你的key DSH_E2E_PATH=e2e/integrations/dsh-invest-provider-fmp pnpm run e2e:run
```

## 已知

- 免费订阅**没有盘中端点**:自选的最新价是最近一根日线收盘,状态行是
  Stale/过期 那一类 —— 这是正确结果。图表故事因此用 `1D` 周期。
- 免费订阅的代码覆盖由 FMP 划定(同为蓝筹,`AAPL` 能取、`VOO`/`QQQ` 回 402)。
  图表故事只用 `AAPL`,不依赖「哪些代码免费」这份名单;目录搜索那一段也**不写死**
  ticker,而是从宿主真的返回的 symbols 里取第一个。
- 日线读取按 ≤500 天分块(见包 README):图表默认要 1000 根,不分块会撞核心 10s
  的单请求超时。
- 图表的新建默认周期是 `60` 分钟,而 FMP 的免费订阅没有盘中端点(付费订阅也要
  先打开配置里的 `intraday`)。从自选点过去时先看到一句「盘中 K 线未启用」的说明,
  在图表头切到 `1D` 即可 —— 故事用导入的 `1D` 文档绕开这一步。
