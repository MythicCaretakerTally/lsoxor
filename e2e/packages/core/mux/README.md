# mux —— 订阅平面的传输层故事

回答的是 `packages/*/tests` 回答不了的那一类问题：**在真的 DSH 页面里，这个页面到底开了几条 socket、发了哪些请求。**

| 故事 | 文件 | 判据 |
|---|---|---|
| US-MUX-1 一页一条 socket | [`01-one-socket.spec.ts`](./01-one-socket.spec.ts) | `/dsh-invest/mux` 恰好一条且真的在推帧；`/dsh-invest/ws`、`/dsh-invest/stream`、`/dsh-invest/detail/ws` 一条都没有；切页不重开 |
| US-MUX-2 报价走订阅 | [`02-quotes-subscription.spec.ts`](./02-quotes-subscription.spec.ts) | 自选有真实价格，且 60 秒窗口内 `GET /watchlist/quotes` 为 **0**（目录里的 ticker 是 `BTC/USDT`，裸 `BTCUSDT` 搜不到） |
| US-MUX-10 详情切标 | [`10-detail-grace.spec.ts`](./10-detail-grace.spec.ts) | 用标的 picker 不刷新切 A→B→A：socket 恒 1、`logical ≥ 1`、切回后帧继续（E7/W3）。
`replay` 帧在这条路径上**不出现**（面板切标时旧订阅仍活着，没有"迟到者"）；补发语义由 `broker.spec.ts` 单测把住 |
| US-MUX-9 行情页一条 socket | [`09-market-cards.spec.ts`](./09-market-cards.spec.ts) | 20 张卡：物理 socket 1 条、`logical ≥ 10`、`framesOut` 继续涨、无旧通道（W2） |
| US-MUX-8 图表 bars 推送 | [`08-live-diagnose.spec.ts`](./08-live-diagnose.spec.ts) | `bars` 订阅被 ack、`frame` 持续进来、周期归一为 `1h`、无 3s 轮询（T3） |
| US-MUX-7 执行会话断流 | [`07-journal-gap.spec.ts`](./07-journal-gap.spec.ts) | 目标：会话页断流 8s 后订阅回来、页面可用、只加载一次文档（E8）。**当前 `fixme`**：前置已打通到「启动会话」，卡在打开会话整页 |
| US-MUX-6 动作并轨 | [`06-action-fold.spec.ts`](./06-action-fold.spec.ts) | agent 的 `invest_action chart.screenshot`（浏览器执行类）在 mux 上产生 `req` 与 `res`；页内钩子计数恰好 1 条 mux（需 `DSH_E2E_SCRIPTED_MODEL=1`，否则 skip） |
| US-MUX-5 详情 | [`05-detail.spec.ts`](./05-detail.spec.ts) | 首屏走 HTTP、面板开着时 `mux.logical ≥ 1`、关掉归零（detail kind 真被消费） |
| US-MUX-4 断线恢复 | [`04-reconnect.spec.ts`](./04-reconnect.spec.ts) | 掐网 8s 画面保留；恢复后 `logical ≥ 1` 且 `framesOut` 继续涨（订阅被重放、推送接上）；只加载一次文档（E2） |
| US-MUX-3 mux 被拦 | [`03-degrade.spec.ts`](./03-degrade.spec.ts) | 图表照常画出、没有未捕获页面异常、mux socket 一条都没建成、**回退到 3s 轮询**（`/router/history` 增长） |

## 依赖

- 公网（`addSymbol` 要 Binance / 腾讯真行情）。
- `dsh` 0.2.2-rc.3+（`scripts/e2e.mjs` 会打印解析到的版本）。
- 干净的工作区：本套件自己 `resetWatchlist`。

## 注意

- socket 必须在 `goto` **之前**开始收集（`traceSockets`），否则只能数到 0 条，看起来像通过。
- **要看帧内容就在页面里挂钩子**（`06` 的做法）：Playwright 1.59 的 `framereceived` 载荷是跨 realm
  的对象，`String(payload)` 得到 `[object Object]`，按 JSON 匹配会永远为 0 —— 本项目为此白跑了五轮 E5。
- US-MUX-2 的 60 秒是规格里的窗口，不要为了快而缩短 —— 缩短会把「5 秒轮询」挡在窗口外。
