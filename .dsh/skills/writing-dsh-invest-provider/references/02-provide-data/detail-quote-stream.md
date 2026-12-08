# 详情 / 批量报价 / 快照 / 推送

> 四个切面共用一份 manifest，契约互不相同；详情源常常**没有 venue 轴**
> （见 `<skill_dir>/references/02-provide-data/venue-manifest.md` §6）。
>
> **盘口不在这里**：它是 `stream` 的 `orderbook` 通道。`detail` 只有三个内容 section。
> 公开说明见 [快照与详情](https://docs.dsh-invest.com/provider-snapshot-detail) 与
> [实时流](https://docs.dsh-invest.com/provider-streams)。

## 1 · detail：三个 section

section 是**闭集**：`news` / `announcements` / `profile`。

```ts
detail: {
  caps: { sections: ['news', 'announcements', 'profile'] },
  priority: 100,                                    // 小的先；缺省 100
  accepts: ({ venue, symbol }: DetailTarget) => venue === 'acme', // 纯函数；抛错按 false
  news?(q: DetailQuery, ports) { … },
  announcements?(q, ports) { … },
  profile?(q, ports) { … },
  live?(section, q, ports, onResult) { … },
}
```

| 规则 | 细节 |
|---|---|
| **`sections` 与实现方法一一对应** | 声明了没实现、实现了没声明，**双向都拒** |
| `accepts` 是纯函数 | 核心 try/catch，抛错按 false；不许联网 |
| `accepts` 入参是 `DetailTarget{ venue, symbol }` | 字段名是 **`symbol`** |
| 方法与 `live` 的第二个参数是 `DetailQuery{ venue, ticker, locale, limit?, cursor?, credentials? }` | 字段名是 **`ticker`**；`limit`/`cursor` 只对 `news` 有意义 |
| 返回 `DetailResult<T>` | `{ ok:true, data, asOf, stale? }` 或 `{ ok:false, code, message, retryable? }`。**不抛**；抛了核心折成 `upstream-error` 并继续问下一个 |
| 同一 section 多个 provider | 按 `priority` 升序**回退**，首个成功胜出；`news`/`announcements` 还会先过场景仲裁器重排 |
| **只有 `profile` 合并** | 段落按 provider 顺序拼接、同 id 后者丢弃、标题取第一份、`warnings` 全留 |
| 一个 section 失败不拖垮别的 | 内部按 section 隔离；可选段失败用 `ProfileDocument.warnings`，整体仍 `ok:true` |

**两个对象别混**：facet 的 `accepts` 收 `{ venue, symbol }`，而投影出来的
`DetailProvider.accepts` 收 `{ venue, ticker }`。把 `symbol` 写到 `q` 上的结果是
「拿不到参数、又不报错」。

**返回类型**：

| 方法 | 返回 |
|---|---|
| `news` / `announcements` | `DetailResult<NewsFeed>` |
| `profile` | `DetailResult<ProfileDocument>` |
| `live` | `DetailLive`，只有 **`close()`** 和一个可选 `source` |

**`news` 与 `announcements` 是两个 section，不是同一件事的两种叫法。** 前者是媒体
报道，后者是监管/交易所公告。同一 section 的多个 provider 是**回退链**，不是合并；
想在一条流里聚合就在 provider 内部自己聚合。

**缓存 TTL 与推送节奏是两件事**：核心的 TTL 是 `news 60s` / `announcements 300s` /
`profile 600s`，失败不缓存；而 mux 的 `detail` kind 三个 section 都**5 分钟**轮询一次。
所以订阅面上看到的新鲜度由轮询决定，不是 TTL。

**`live` 的语义与清理**：`DetailLivePorts.connect` 一定存在（没有就回 `undefined`），
provider 抛错或返回 `undefined` 就试下一个，全都不成时面板回退 REST 轮询。
**生产里目前没有调用点**：mux 的 `detail` kind 只轮询 `read`，`detail.read` 动作也只走
`read`。写 `live` 之前先确认谁调；清理责任在拿到 handle 的人 —— `close()` 之后不许再
回调 `onResult`，这条是义务，代码不替你兜。

**没有数据给 `not-covered`，不要用 K 线编五档。** 「这家公司没有简况」不是错误：
`not-covered` 不算 provider 失败、也不会被记住。`NewsFeed` 的空 `items` 是合法结果。

端口 `DetailPorts`：`fetchJson`（唯一出站面，代理/并发/退避/计量都在宿主）、`now()`、
`warn()`、`connect?`（只有 `live` 用，别自己 import `ws`）、`credentials?`（与
`q.credentials` 同值 —— 但**默认装配不填**，见 `<skill_dir>/references/05-config-credentials.md` §3.5；
要 Key 自己 `credentials.resolve`）、`proxyUrl?`（给自己建 WS 的驱动，REST 不需要）。

**认领别人的 venue 是正常做法**：资讯源没有自己的行情，`accepts` 里比对的是「哪些
venue 的标的我能给资讯」（coindesk 认领各加密所）。认领表要跟着目标源的 venue id 走，
别假设裸代码：同一个交易所可能拆成 `tencent.sh` / `tencent.sz` 这类子 venue，ticker 带
前缀（`sh600519`）。

## 2 · quote：批量报价

```ts
quote: {
  caps: { markets: ['stock'], batch: 100 },   // batch = 上游单次真实上限
  async quote(targets, port) {
    // targets 已经按 venue 分组，每项有 { instrumentId, venue, ticker, market? }
    // 直接用 target.ticker；不要从 instrumentId 里剥前缀
    return { rows, asOf: Date.now(), ...(missing.length === 0 ? {} : { missing }) };
  },
}
```

| 规则 | 细节 |
|---|---|
| `instrumentId` 原样回填 | 用调用方给的那一个；核心按 `venue + market` 分组后**整组一次**传给 facet |
| **`missing` 是「这条没覆盖到」** | 不抛整批；核心把它们连同「整组失败的 id」交给 `ticker` 聚合兜底 |
| 整批失败才 reject | 抛出的那一组全部转 `ticker` 兜底；全都没有价时返回 `quote-failed` |
| `caps.batch` 说真话 | 正整数；**但核心不按它分片** —— 整组传给你，超了要自己分或自己拒 |
| 缓存 | 键是 `(workspace, venue, market)`，TTL = `max(5s, refreshSec)`。**5 秒地板在缓存里**，不在 `refreshSec` 值域 |
| 价格字段 | `price` 数字；`pct` 是百分数；`prevClose`/`chg` 可缺省（核心能反推时自己补）；`timestamp` 是**数据点时间** |

**谁消费它**：

```
自选页 → ctx.invest.quotes → mux `quotes` kind → QuoteService
HTTP 回退 GET /dsh-invest/watchlist/quotes → WatchlistService.getQuotes → 同一个 quoteReader
```

`quotes` kind 的 `refreshSec` 缺省 **5 秒**、钳到 **1..300**，并且**进身份**：同一批
ids + 同一节奏才共用一条上游，两个页面偏好不同就各一条，不会让「设置里的 5 秒」变成
谎话。批量上限在系统层是 500，由 kind 与 `WatchlistService.getQuotes` 各查一次。

**资产页不在这里**：它读一次 `/asset` 组合，从来没有批量报价轮询。

**注册期检查**：`quote()` 必须是函数、`caps.batch` 正整数、`caps.markets ⊆` 声明市场。
`describeVenue` **没有**单独的 quote 检查条目，只沾了第一条 `validateManifest` 与通用的
`caps.markets` 检查。

## 3 · snapshot：24h 行情

```ts
snapshot: {
  caps: { markets: ['spot'] },
  async read(port) {
    const { status, body } = await port.fetchJson('https://api.example.com/tickers24h');
    if (status !== 200) throw new Error(`HTTP ${status}`);
    return {
      asOf: Date.now(),
      tickers: [{ ticker: 'AAPL', price: 213.4, changePct: 1.5, quoteVolume: 3.2e9 }],
    };
  },
  classifyError(error) { /* 同 bars.md §6 */ },
}
```

- 一次请求拿**全市场**，不要按 symbol 逐个查。缓存是**进程内** Map，按 venue 一个条目、
  单飞、**TTL 60 秒**，不落盘。别把它和标的目录的 24h 磁盘期混了。
- `price` 是数字；**`changePct` 是 24 小时百分数**；`quoteVolume` 是计价货币成交额；
  `asOf` 是「拿到这份快照的时刻」。
- 失败只该让那一列/那个筛选失去数据，不该影响 K 线。

**它现在的真实用途只有两处**：`GET /data/:venue/tickers` 供给自选「加标的」候选表的
一列；以及 `GET /router/quote?instrument=` 单只报价（目前只有测试在调）。

**它不是自选批量报价的推荐面**：自选表的现价/涨跌幅走 `quote`（§2）。两个口径也不
一样 —— snapshot 是「24 小时涨跌」，自选列要的是「相对昨收」，由 `QuoteRow.prevClose`
表达。给自选加价，写 `quote`。

## 4 · stream：推送

```ts
stream: {
  caps: {
    channels: ['bars', 'ticker'],                // 12 个已知通道，见下表
    markets: ['spot'],
    channelMarkets: { markPrice: ['perp'] },     // 单通道的市场范围；缺省 = markets
    timeframes: ['1m', '5m'],                    // 只列**会推送**的周期
    unwatch: true,                               // 能不能真的发退订帧
    connKey: (spec) => `acme#${spec.channel}`,   // 非空；决定哪些 spec 共用一条物理连接
  },
  async connect(init) { return driver; },
}
```

**12 个通道**，前 8 公开、后 4 私有：

| 通道 | payload |
|---|---|
| `bars` | `Bar`，可带 `closed: true` |
| `ticker` | `StreamTicker`（`last/bid/ask/open/high/low/prevClose/changePct/volume/timestamp`） |
| `orderbook` | `DepthSnapshot`（完整一份，缺档数组短，不补 0） |
| `trades` | `StreamTrade` |
| `markPrice` | `StreamMarkPrice` |
| `fundingRate` | `StreamFundingRate` |
| `liquidations` | `StreamLiquidation`（全市场订阅时靠 `symbol` 区分） |
| `bidsAsks` | `StreamBidAsk`（比 ticker 更轻） |
| `balance` | `StreamBalance` |
| `orders` | `StreamOrder` |
| `positions` | `StreamPosition` |
| `myTrades` | `StreamMyTrade` |

- **`connKey` 会被抽样调用**：注册期对 `channels` × `caps.markets` 覆盖的每个市场各
  调一次（probe spec 是 `symbol:'PROBE'`、`timeframe:'1m'`），抛错或返回空串**当场
  拒注册**。
- 物理连接键 = `workspace + venue + connKey`。不能合并的源按 `channel + symbol` 分；
  私有流必须按 `credentialRef` 分。
- **`channelMarkets` 把拒绝提前到订阅入口**：Hub 订阅时查它。它**没有注册期校验**，
  写错只会在订阅时变成 `not-covered`。
- **`unwatch` 决定 Hub 会不会调 `driver.unsubscribe`**：注册期只校验类型；`false` 时
  Hub 账本照常减引用，但不去调那个口子，只能靠关连接退订。所以「实现了
  `unsubscribe` 却声明 `false`」等于白实现 —— 说真话。

**驱动契约**：

```ts
interface ConnectionDriver {
  readonly ready: Promise<void>;   // 连上且首批订阅被上游确认
  subscribe(spec: StreamSpec): void;      // 幂等，只在 topic 0→1 时调
  unsubscribe?(spec: StreamSpec): void;   // 可选；spec 引用归零时 Hub 调
  readonly frames: AsyncIterable<StreamFrame>;
  close(): Promise<void>;          // 幂等
}
```

`ConnectionInit` 里能拿到的只有：

```ts
interface ConnectionInit {
  readonly connKey: string;                        // (venue, connKey) 的后半段
  readonly venue?: string;                         // 原样带回，provider 不用读
  readonly specs: readonly StreamSpec[];           // 建连时一起上路的订阅
  readonly port: EgressPort;                       // 轮询式驱动用它
  readonly signal: AbortSignal;
  openSocket?(url: string, opts?: { workspace?: string }): Promise<ConnectionSocket> | ConnectionSocket;
  readonly proxyUrl?: string;                      // 自己建 WS 的驱动用
}

/** 核心已经应用代理/UA/握手超时；你只管收发字符串帧。 */
interface ConnectionSocket {
  onOpen(h: () => void): void;
  onMessage(h: (data: string) => void): void;
  onClose(h: () => void): void;
  onError(h: (error: unknown) => void): void;
  send(data: string): void;
  close(): void;
}
```

帧只有两种：

```ts
type StreamFrame =
  | { kind: 'frame'; key: string; payload: unknown; closed?: boolean }
  | { kind: 'status'; state: 'live' | 'retrying' };
```

- **provider 只描述「怎么连」**：重连、宽限、引用计数、扇出、账本都在 Hub。
  `frames` 结束或抛错 = 这条连接没了，Hub 在 slot 级退避（1s 起、30s 封顶）；
  `ready` 前失败不进退避 —— 生产把 `ready` 上限设成 **15 秒**，超时按**这次订阅**
  失败返回并关掉半开连接。
- 1→0 之后有 **30 秒宽限**才真关。
- **轮询式 provider 也走同一通道**：在 `connect()` 里用 `init.port.fetchJson` 定时读，
  退订就停表。`init.port` 由装配侧按工作区现取，不是那个「不提供 HTTP」的占位。
- **没有 stream 也能用**：图表自己回退 3 秒轮询，不需要为了「看起来实时」假装有推送。

**私有流**：`credentialRef` 是**不透明连接 id**（或 `testnet:<id>`），不是密钥，并且进
topic 键。

- Hub 先挡空引用：私有通道 `credentialRef` 为空 → `bad-args`。
- mux 的私有 kind 在 planner 里校验归属，**fail closed**：没有授权回调就 `forbidden`，
  回调抛错按拒绝；生产实现要求「工作区非空 + 账户登记里真有这个连接 id」。
- provider 只按 `credentialRef` 从**自己的**凭据商店读；不要自己再判一次归属，也不要
  把它写进日志。

## 5 · 浏览器只有一条 mux socket

浏览器半不按 provider 建连：数据面统一走 **`/dsh-invest/mux`** 这一条 WS。

| 组 | kind | 后端 |
|---|---|---|
| 行情 8 | `bars` `orderbook` `ticker` `trades` `markPrice` `fundingRate` `liquidations` `bidsAsks` | `InvestHub` |
| 私有 4 | `balance` `orders` `positions` `myTrades` | `InvestHub` |
| 数据/详情 2 | `dataset` `detail` | `DatasetHub` / `DetailService.read` |
| 执行 2 | `exec-view` `exec-journal` | `ExecutorSessionApi` |
| 自选 1 | `quotes` | `QuoteService.read`（§2） |

共 **17 个**，闭集在核心；kind 注册表**只在核心构造** —— provider 不能加 kind，它的
扩展点是 dataset。

进程内同一身份只开一份上游：broker 按 identity 共享、最后一个引用离开后 30 秒宽限、
30 秒内回来命中 `last`。所以「两个页面订阅同一标的」在 Hub 里也只看到一条连接 ——
前提是你的 `connKey` 没有按页面/请求 id 分家。

> 唯一的直连口子：图表 provider 注册面还留着 `create()`（浏览器直连的 Vela provider），
> 见 [图表接缝](https://docs.dsh-invest.com/chart-provider)。**现在没有 provider 用它**，
> 规矩是「前端不取数」。要加一个直连实现，先想清楚代理、限速、凭据和计量怎么办。

## 6 · 四块分工速查

| 问题 | 面 |
|---|---|
| 用户点开某只标的的详情面板（资讯/公告/简况） | `detail` |
| 自选表的现价与涨跌幅（一批） | `quote` |
| 图表要实时跳动的最后一根 / 详情头的报价 / 五档盘口 | `stream`（`bars` / `ticker` / `orderbook`；没有推送就轮询） |
| 加标的候选表里一列「24h 涨跌」 | `snapshot` |
| 一股「全市场热度榜」 | **dataset**，不是 snapshot（`<skill_dir>/references/02-provide-data/datasets.md`） |
| 一条只在某只标的上出现的资讯 | `detail`（`accepts` 到那个 venue/symbol） |

## 7 · 自检

- `describeVenue()` 会查 `sections` 与实现的一一对应、`connKey` 抽样、`caps.markets`
  子集。**它没有 quote 专属条目**，也没有校验 `channelMarkets`。
- 单测里**不要打网**：给 `DetailPorts` / `EgressPort` 传固定响应的 `fetchJson`
  （配方见 `<skill_dir>/references/08-testing.md` §3）。
- `live` 的清理：写一个「`close()` 后不再回调」的用例 —— 这是唯一会静默泄漏的地方。
- `quote` 的回归：一次批量只有**一次** `fetchJson`；`missing` 里的 id 能吃到 ticker 兜底。


---

📡 Signals: [free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
