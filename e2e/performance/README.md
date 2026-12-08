# performance —— 投资界面的资源账单

这里是**可复现的测量**：启动、打开 tab、5000 行自选、滚动与
隐藏页面各花了多少 CPU、堆、DOM 与网络。数字由 CDP 在真实页面上采：

| 面 | 怎么量 |
|---|---|
| CPU | V8 采样剖面（间隔 500µs）。启动期的客户端产物是组合 bundle，各包的边界靠 `Page.getResourceContent` 从浏览器缓存取回已加载的源码、按 `__ModuleLoader__.load({ id: … })` 行号切开，再把每个函数归回包。`(idle)` / `(program)` / `(garbage collector)` 这类合成帧不计入 JS。 |
| 堆 / DOM | 每阶段末 `HeapProfiler.collectGarbage` 后取 `JSHeapUsedSize`、`Nodes`、`JSEventListeners`。 |
| 网络 | CDP `Network` 的 `encodedDataLength` 按阶段累计；包体积用 `Page.getResourceContent` 取回源码后按 loader 行号切片算解码后大小。 |
| 长任务 | 页面里 `PerformanceObserver('longtask')`，按开始时间归阶段。 |

阶段就是用户轨迹：

1. **启动** —— 导航 → 宿主外壳可见。客户端插件的 `apply` 都在 mount 之前跑完，所以
   这一段包含投资 tab 的 bundle 下载/解析/执行与席位注册。
2. **右侧栏** —— 点开右侧栏，等指南出现。这是宿主 chrome 的成本，单列做参照。
3. **打开 tab** —— 点「投资」→ `.dsh-invest-app` 可见（首帧）→ 800ms 内没有新请求
   （数据到齐；行情轮询会一直有新请求，所以最多等 8s）。

`invest-tab-budget.json` 是原始账单，同时写到本次的 `testInfo.outputPath()`；终端会打印
一张汇总表。故事只断言 tab 真的打开了，不对耗时设阈值 —— 这台机器/CI 的负载不同，
数字只用于对比同一次改动前后。

## 跑

```bash
DSH_E2E_PATH=e2e/performance pnpm run e2e:run
# 只看数据源元数据的两条读路径
DSH_E2E_PATH=e2e/performance/04-sources-read-budget.spec.ts pnpm run e2e:run
```

改了 `src/` 要先构建（`pnpm run e2e` 或 `pnpm run build:all`），否则测的是旧 `lib/`。

## 读数字时注意

- **不归因宿主机进程**：host 的 RSS/CPU 拿不到（沙箱里 `ps` 不可用），这里只量浏览器侧；
  `/dsh-invest/*` 的请求字节算在「网络」里。
- **堆是整页的**：`JSHeapUsedSize` 无法按包拆，只能给阶段差值。投资 tab 的代码在启动期
  就执行了，所以「启动 +33MB」不等于 tab 独占。
- **单次采样**：同一台机器重跑，墙钟会有 10%–30% 的抖动；关键看「投资 / 总 JS」与
  阶段差值的量级，不要拿单次毫秒数做微基准。
- 打开后的落点是**恢复的上次页面**（本次是 BTC/USDT 1h 图表），所以「打开 tab」的成本
  包含那张图和它的指标，不只是标签壳。

## 故事

| 故事 | 用户轨迹 | 关键断言 | 截图 |
|---|---|---|---|
| `01-invest-tab-budget.spec.ts` | 启动 → 拉开右侧栏 → 点「投资」→ 等数据到齐 | tab 正文根可见；账单 JSON 写出 | `invest-tab-open.png` |
| `02-watchlist-quotes-budget.spec.ts` | 5000 行自选 → 空增量帧 → 价格帧 → 连续滚动 → 切到图表再切回 | 报价订阅只覆盖可见窗口（按 100 行块对齐）、滚完不泄漏、隐藏即退订；账单 JSON 写出 | `watchlist-5k.png` |
| `03-hidden-page-push-budget.spec.ts` | 自选 5 只 Binance 标的 → 静置 → 切到图表 → 切回 | 可见期有 quotes 推帧、隐藏期 0 帧、恢复期恢复；`mux.sockets === 1` | `hidden-page-push.png` |
| `04-sources-read-budget.spec.ts` | 不打开 tab；在真实页面上下文里交替冷读 `/sources` 与 `/sources/:id`，再在 4G + CPU 4x 下重复 | 两条都 200；整表 > 1 行、单条恰 1 行且命中 `tencent`；整表文本 ≥ 10× 单条；账单 JSON 写出 | — |

## 共用采集面

`harness.ts` 收 CDP 会话、GC 后指标、网络账本、长任务与宿主 `/health` 读取；
`helpers.ts` 收行情 mux 替身（只接管 `quotes`）与自选种子。新故事只写阶段与判据，
不再复制采样代码。

`02` 用 mux 替身把「表格收到一帧之后做什么」隔离出来；`03` 走真实宿主与真实
mux，用 `/health.mux.pushedByKind.quotes` 的累计值判定隐藏页是否真的停推。
`04` 不碰 UI：只借页面上下文打两条只读路由，所以不受图表缓存与 WS 订阅干扰；
它回答的是「详情/详情 K 线为一个 venue 拉整表」与「只读一条」的差距。
