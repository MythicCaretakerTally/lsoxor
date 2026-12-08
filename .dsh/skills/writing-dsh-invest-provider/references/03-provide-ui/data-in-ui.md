# 界面里怎么拿数据

界面侧**没有**一个万能的行情服务。数据入口只有五个，每个的边界都很硬。选错的典型
症状是「面板里有值但永远是旧的」「切回页面要等十几秒」「源换了界面不跟」。

## 1 · 五个入口

| 入口 | 在哪拿 | 能给 | 不能给 |
|---|---|---|---|
| `DetailContext.market` | 详情页插槽的 `ctx.market` | `bars` / `symbols` / `symbolInfo` / `capabilities` / `subscribe` / `book?` | 批量报价；详情端的 `symbols`/`symbolInfo` 是空实现 |
| `ChartApi.market` | 图表 14 接缝的回调参数 | 同上，**没有 `book`** | 盘口 |
| `invest.quotes` | `ctx.inject(['invest'])` 后闭包 | 一批标的的现价（`subscribe` / `subscribeRows?`） | 历史 K 线 |
| `invest.data` | 同上 | dataset 与 scene 的**推送** | 一次性读、分页读 |
| 自己的 host 路由 | host 半注册前缀 + 客户端同源 `fetch` | 你自己取的任何数据 | 共享 token / 通用取数层 |

**不存在 `ctx.market`**：dsh-invest 没有这个 cordis 服务。`market` 在这里是路由前缀、
页面名与 WS 名，不是注入面。

## 2 · `MarketApi`

```ts
bars({ venue, ticker, timeframe, limit?, from?, to?, session? }): Promise<Bar[]>
symbols(venue): Promise<SymbolRow[]>
symbolInfo(venue, ticker): Promise<SymbolInfo | undefined>
capabilities(venue, ticker?): Promise<{ enumerate; stream; symbolInfo }>
subscribe({ venue, ticker, timeframe, session? }, onBar): () => void
book?(query, onBook, onError?): (() => void) | undefined
```

两个实现**不一样**，别假设等价：

| | 图表端 | 详情端 |
|---|---|---|
| `bars` | 宿主 `HostProvider` | 详情页的 K 线加载器 |
| `symbols` / `symbolInfo` / `capabilities` | 正常 | `[]` / `undefined` / 固定 `{enumerate:false,stream:true,symbolInfo:false}` |
| `book` | **没有** | 有，但只在 mux 端口存在时可用 |

详情端拿到的 `ctx.market` **永远存在**（没有注入时是空实现 `EMPTY_MARKET`），所以
「方法在」不等于「能用」：要盘口就先判 `book` 是否存在。

## 3 · `invest.data`（dataset / scene 推送）

```ts
subscribe(datasetOrScene, params, onData, onError?, onStatus?): () => void
refresh(datasetOrScene, params?): void
peek(datasetOrScene, params?): DatasetEvent | undefined
status(): StreamStatus
```

- **只有推送，没有 `read`。** 这是刻意的：一旦暴露一次性读取，卡片就会在「等推送」与
  「自己拉一次」之间分叉，前端轮询会以第二种形态长回来，随之而来的是第二套缓存与重试。
- `params` 缺省 / `null` / `{}` 是**同一份身份**；键序不同也算同一份。
- `onStatus` 注册时立即回调一次；退订幂等。
- 帧字段：`data` / `asOf` / `stale?`（上游这次没刷新成功，这是 last-good）/
  `source?` / `degraded?`（后两者只有 scene 路径有）。
- **scene id 与 dataset id 用同一个方法**：Hub 先判场景，再回落 dataset
  （`<skill_dir>/references/02-provide-data/scenes.md` §5）。
- 账本缺席（宿主重载）时：`onStatus('down')` + 一条**可重试**的 `onError`，退订是空函数 ——
  不要把这当成「源坏了」。

## 4 · `invest.quotes`

```ts
subscribe(ids, { refreshSec? }, onQuotes, onError?, onStatus?): (() => void) | undefined
subscribeRows?(need, handlers): (() => void) | undefined
```

- **`subscribe` 返回 `undefined` = 这个部署没有订阅能力**（没有 mux 端口 / 没有 socket
  载体），不是空订阅。这时自己回退到 `GET /dsh-invest/watchlist/quotes` 防抖轮询。
- `refreshSec` 是**下限**，宿主默认 5s；同一批 ids + 同一节奏的多订阅者共用一次上游。
- `subscribeRows?` 按「可见行 × 可见列字段」订阅，能力名是 `quoteFields`。旧核心没有这个
  方法，用 `typeof` 探测后退回 `subscribe`。
- 帧与 HTTP 的 `{ quotes }` 同形，订阅与轮询可以共用同一份渲染。
- 资产页**不消费**这一面，它读自己的组合接口并保留轮询。

## 5 · 自己的 host 路由

没有统一的 base path / token / fetch 封装。约定是（Viben 是完整先例）：

1. 前缀常量放 `shared`，客户端与 host 共用：`/dsh-invest-<plugin>`。
2. host 半动态注入 `webServer`，缺席只 warn；前缀路由**必须答满**，不认领的路径回 404，
   否则连接挂住。
3. 本机门自己判（只允许 loopback），不要返回凭据。
4. 客户端用**同源相对路径**、`credentials: 'same-origin'`、`AbortSignal.timeout`，结果用
   判别联合 `{ ok: true, … } | { ok: false, code, status }`（不要抛）。

`x-dsh-invest-token` 只用于核心的 CLI `/actions` 面，**不是**插件路由的通用约定。

## 6 · 页面级五态与重试

页面级订阅折出来的状态（market 的 `useDataset` 是完整先例）：

```ts
type DatasetState<T> =
  | { status: 'loading'; retry }
  | { status: 'ready'; value: T; asOf: number; stale: boolean; cached: boolean; retry }
  | { status: 'empty'; retry }
  | { status: 'unconfigured'; retry }        // 凭据没配：不是永久终态
  | { status: 'error'; code; message; retry };
```

七条纪律（首页卡片与行情页共用同一套）：

1. **只订阅一次**：退订句柄在卸载时调用；`retry` 换一个 nonce **重新订阅**，不要在旧句柄上
   反复 `refresh`（down 之后刷新不一定能复活）。
2. **先吃快照**：先看 store 里这一帧，再看缓存里的上一帧 —— 重开页面第一次渲染就该有
   数据，不能先闪骨架。缓存帧标 `cached + stale`，第一帧推送到了就覆盖。
3. **没有帧要说出来**：10–12s 没收到第一帧就转 `error` 并给 `retry`；**订阅不拆**，
   下一帧到达时自己恢复。
4. **旧数据不抹掉**：已经有数据时断线/失败只把画面标旧（`stale`），不要换成错误卡。
   **不许把旧的说成新的**：要么显示「更新于 …」，要么标灰。
5. **不可见就退订**：`active` / `visible` 为假时立刻释放；可见时按「节奏 + 作用域 + ids」重订。
6. **不自己轮询、不读 HTTP 取数**（有推送面时）：唯一的 HTTP 是缓存快照的读写。
7. **`unconfigured` 要能自己恢复**：隔一会儿重订阅（market 是 5s），用户补完 Key 后无需刷新。

## 7 · 三条禁令

1. **不要自己 `fetch('/dsh-invest/data/:venue/bars')`**：那是核心浏览器半的门面，带会话头
   与内部校验，没有给插件的稳定契约。要 bars 就在详情/图表接缝里用 `MarketApi`，
   或在 host 半自己取数。
2. **不要为「一次读取」再造一层**：`invest.data` 刻意没有 `read`。
3. **不要自己缓存行情**：`stale` / `asOf` / `cached` 的语义比缓存本身重要；自己缓存 bar
   会丢窗口与新鲜度（`<skill_dir>/references/02-provide-data/bars.md` §9）。

## 8 · 验证

- 单测里注入**替身 data / quotes**，断言：首帧到达前是 `loading`、超时后是 `error` 且有
  `retry`、断线时旧值仍在且标 `stale`、`active=false` 后订阅被释放。
- 真实页面：断言**真实数字**（不是骨架）、断开上游后旧值仍在且标注更新于何时
  （步骤见 `<skill_dir>/references/08-testing.md` §4）。


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
