# K 线：history / catalog / lake

这是「图表只有一根 K 线」「往左拖没历史」「日期差一天」这一族问题的**唯一**参考。
检查清单是 `<skill_dir>/references/10-checklists/01-data-source.md`，字段与
路由见 [目录与 K 线](https://docs.dsh-invest.com/provider-catalog-history)。

## 1 · 一次读经过谁

```
Vela / 自选 / 盯盘
 → GET /dsh-invest/router/history?instrument=VENUE:TICKER&timeframe=1d&from&to&limit
     （legacy /data/:venue/bars?ticker=&timeframe=D&… 也走 Router 的同一个门面）
 → Router.history
     ① 解析候选：所有 accepts 这个 ticker、且 caps 覆盖「该市场 + 该周期」的 venue
     ② bars-selection 选源（只决定先问谁）
 → shared-feed（湖热读 / 内存窗口 / live 尾巴 / 临时失败负缓存）
 → HostFeed（LRU + 单飞 + 落盘只读回退）
 → 投影出来的 venue.bars → 你的 manifest history.fetch(q, port)
 → EgressPort（代理、超时、退避、计量）→ 上游
```

**图表 / 自选 / 盯盘都走这条**，所以你不需要为它们各开一个面。
**回测不来调你**：它只读工作区的 `.csv` / `.jsonl`。

**同一个 market 有多个 venue 时，选谁不只看目录顺序。** 候选是「accepts 这个 ticker
且 caps 覆盖该市场 + 周期」的全部 venue，按 `bars:history:<market>` 这个平面单独打分；
缺省 `sceneSelection: 'auto'`。

| 行为 | 规则 |
|---|---|
| 记样本 | **只有真打了上游**才记；`cancelled`/`not-covered`/`bad-args` 连样本都不记 |
| 打分 | `reliability × speed × freshness`；最近一次样本带 `stale` 时 freshness 记 0.5 |
| 换源 | 只有 `rate-limited`/`upstream-error` 才试下一个；最多 2 个候选、5 s 预算、剩余不足 300 ms 就停 |
| 接管 | 第二个候选成功 → 换现任（粘滞）并记 `scene.failover` |

`'declared'` 是部署保险丝：这个模式**根本不把仲裁器交给 Router**，所以只看目录第一个
候选、不回退、不记样本。因此别在切面里自己再选一次市场/venue：market 在调用你之前
已经选定，你内部多打的上游尝试只会记在你这个 venue 头上。

**湖可能直接把这次读答掉，你的 `fetch` 根本不会被调用。** 常规时段、窗口末端已收盘、
湖映射命中且 `supportsSeries` 不为 false 时，shared-feed 先读湖；盘上连续到窗口末端
就一根上游都不打。湖读失败只 warn 并回退上游，只有 `LakeRangeError` 原样抛出、由 Router
折成 `bad-args`。没命中湖的读还会 `touch` 一次，把这条序列排进回填。

**其余层在你之前/之后兜着，所以别再自己做**：

| 层 | 行为 |
|---|---|
| shared-feed 内存窗口 | 5 s 内同窗口复用 |
| live 尾巴 | `limit ≤ 3` 且推送比 REST 新时用推送那一根 |
| 临时失败负缓存 | `upstream-error`/`rate-limited` 5 s 内重抛原错误 |
| HostFeed LRU | 形成中的那根只新鲜 1 s；已收盘窗口永不重拉 |
| 落盘回退 | 只在 `upstream-error`/`rate-limited` 时读旧数据并标 `stale`；读路径不写盘 |
| 出站退避 | 拨号前就拦；按 host+pathname，2 s 起翻倍、上限 60 s，只罚 429/5xx/超时 |

## 2 · 核心已经替你做了（别重做）

| 事 | 规则 |
|---|---|
| `limit` 夹取 | `min(5000, venue.maxLimit, max(1, floor(limit)))` |
| 缺省 `limit` | `min(300, maxLimit)` |
| 没有 `to` | `to = 当前 bar 的开盘 + barMs - 1`（**含正在形成的 bar**） |
| 没有 `from` | `from = to - limit * barMs` |
| `from > to` | 已经 `bad-args`，轮不到你 |
| `limit` 非法 | Router 先拒非整数 / `<1`（`bad-args`） |
| `pageSize` | 只投影成 `Venue.maxLimit` 用来夹 `limit`；核心**不会**替你多页翻上游 |
| 排序/去重 | 你返回后核心再按 `eventTime` 升序去重（保留**最后**一条） |

**它没替你做的**：裁剪到你请求的窗口、按 `to` 取那一页、按 `pageSize` 多页翻取。
上游结果只过 `normalizeBars`，没有窗口裁剪 —— 所以窗口外的 bar 会原样出去，**自己裁**。

## 3 · 一页的契约（P0）

| 字段 | 含义 |
|---|---|
| `series` | `SeriesKey`：venue / family / contract / symbol / timeframe / adjust / kind。`timeframe` 是**契约周期**：接受 N+单位（`1h` / `1y`）与 Vela 写法（`60` / `Y`），核心在入口归一为 N+单位；`1m` 与 `1M` 大小写敏感；由 provider 的 caps 声明支持集合 |
| `from` / `to` | epoch **毫秒**、闭区间；没给时核心已按周期算好（§2） |
| `limit` | 夹紧后的**本次请求根数**，不是总历史 |
| `session` | `'regular' \| 'extended'`；Router 总是显式传（缺省 regular），核心不按它过滤 bar |
| `credentials` | **默认不填**（`@deprecated`）。要 Key 就在 facet 里 `ctx.invest.credentials.resolve(ref)`；这里只有嵌入方会传 |

`series.adjust` 是投影挑的默认值（有 `none` 用 `none`，否则第一档），不是逐请求可选。

一页怎么做：

1. 用 `limit` 向上游要（`pageSize` 是你声明的真实单页上限，核心已经按它夹过）。
2. 解析 → 升序 → 按 `eventTime` 去重（保留**最后**出现的那条）。
3. 裁到 `eventTime >= from && <= to`。
4. 如果还多于 `limit`，**留尾部**：`slice(length - limit)` —— 离 `to` 最近的那一页。

第 4 条是渐进加载的全部秘密：图表先拿最新一页，然后问 `to = 最旧一根 - 1`，一页页往回
（`cursor = oldest - 1`；空页或 `oldest` 不前进就停）。**返回窗口头部**会留一个洞；
**无视 `to` 再返回最新 N 根**会让下一页什么都没加，图表停在一页上 —— 这就是「往左拖没历史」。

客户端还会把 Vela 的向后补历史请求夹到 5000 根再发出 —— 不夹会 400，症状同样是
「往左拖什么都不来」，所以别指望上游或路由替你接住超大 `limit`。

## 4 · 空页是合法页（P0）

上游对「上市前 / 假期 / 这段没有交易日」返回 `[]` 是**成功**：`return { bars: [] }`，
路由答 200，客户端干净地停下。

- **不要**抛错、**不要**返回 `not-covered`、**不要**「历史窗口没数据就改成给最新 N 根」。
- 只有当你**有可靠信号**时才能把空变错误：404、报价行为空、元数据探测说没有这只标的。
- 分不清时，空图好过一个 502 —— 502 会杀掉回填。

⚠️ `/router/query` 是另一个面：它把空页折成 `not-covered`（404）。
`/router/history` 才是 200。

## 5 · 时间戳（P0）

| 周期 | 规则 | 为什么 |
|---|---|---|
| `Bar.eventTime` | epoch **毫秒**，bar 的**开盘**时刻 | 所有区间比较都按它 |
| 日线 | 交易日 `00:00 UTC` —— **所有**市场，包括美股 | 核心的日界与自选对齐都是 UTC，湖的收盘判定也假定这个口径 |
| 分钟 | 交易所本地 bar 开盘 → epoch ms，**带真实 DST 规则** | 不要在宿主进程时区里 `Date.parse` 一个裸本地串 |
| 周/月 | 周期起点 `00:00 UTC`（周一 / 1 日），并且跨请求稳定 | **没有核心强制**；日志/测试要钉住 |

日线**不要**改用市场本地零点：那会让图表在另一个方向差一天，并且毁掉「上一个交易日」的
判断。构造日期用分量 + 往返校验（`Date.UTC(y, m-1, d)`），别依赖 `new Date('2026-10-20')`
的解析口味，更别用 slash 串（`2026/10/20` 是本地时间）。

⚠️ `Bar.eventTime` 的类型是品牌类型 `EpochMs`，而核心**没有从入口导出**构造器
`epochMs()`。所以本地转换一次：`Math.floor(t) as unknown as Bar['eventTime']`
（模板的 `barTime()` 就是这么写的）。顺手在这里拒绝 `NaN`/`Infinity` —— 它们会静默污染
后面所有区间比较。

`NaN` / 空字段要抛；**`0` 是真实价格/成交量**，不能当「缺失」。
缺的 `volume` 就留 `undefined`，不要补 0。

## 6 · 错误映射

manifest 的 `fetch` 是 SDK 风格：HTTP 状态**到不了核心**，核心 catch 你抛的错，再调你的
`classifyError`。但核心自己抛的 `FeedError` 会**原样保留码**—— 出站退避抛的就是
`rate-limited`，别再包一层把它洗成 `upstream-error`。

| 情况 | 你怎么做 |
|---|---|
| 429 / 限流 | 抛 + `classifyError → 'rate-limited'` |
| 404 / 上游说不认识这个标的 | 抛 + `→ 'not-covered'` |
| 5xx / 超时 / 网络 / 解析失败 | 抛 + `→ 'upstream-error'`（或省略，缺省就是它） |
| 200 但窗口内没 bar | **不要抛**：`{ bars: [] }` |
| 200 但业务码说错 | 抛（分类按语义） |

`classifyError` 只能返回 `'rate-limited' | 'not-covered' | 'upstream-error' | undefined`，
`undefined` 按 `upstream-error`；**永远别让 429 变成通用 502**。

## 7 · 时段与时钟

- `q.session` 缺省 `regular`；**核心只校验取值，不按 session 过滤 bar**。
  上游把盘前盘后混在一起时，用与 `clock` 相同的边界自己过滤。
  湖整条跳过 extended（只存常规时段）。
- 只有真的存在盘前/盘后 bar 才声明 `clock.extended` —— 没验证过的阴影比没有更糟。
- 假期两套口径见 `<skill_dir>/references/02-provide-data/venue-manifest.md` §3 末。
- `clock` 还驱动日历、时段底纹、开市状态。时钟错了，实时图会显得「卡住」。

## 8 · 没有 stream 时

图表每 3 s 调一次 `getBars({limit: 2})`（只在页面可见时），窗口是「以当前 bar 结束的
2 根」。上游有形成中的 bar 就返回它；周末返回 `[]`。
**只返回已收盘的 bar 会让最后一根看起来冻住。**

## 9 · 不要自己缓存 bar

内存 LRU、单飞、落盘回退、湖热读、live 注册表都在宿主。读路径**只读不写**冷段：
`bars.sqlite` 由盯盘/交易的 live recorder 写。读不中湖时会 `touch` 订阅回填，所以别关掉
湖，也别自己写湖。

自己再缓存一份会忽略 `asOf` / `from-to-limit` / `stale` 标记，症状是「图上的数据和别处
不一致」。**token 缓存可以**（按 token 而不是按 bar）。

## 10 · catalog

- **`caps.markets`**：缺省 = manifest 声明的全部市场；写了必须 ⊆ 声明市场。
- **`caps.names`**：目录行带**展示名**（`description` 不只是 ticker）时才声明。
  有湖的源默认先读湖的标的目录（与 K 线同源、本地、便宜）；湖行可能只有代码，所以声明了
  `names` 的源在「湖里一行名字都没有」时会改走你的 `catalog.list`。
  **湖里填了名字就不用声明 `names`**：`names` 只在湖没名字时才起作用。
- **`SymbolRow`**：`{ ticker, description?, type?, mintick? }`。
  `type` 用粗粒度词（`stock`/`etf`/`index`/`crypto`），不要塞上游私有枚举。
- **`list(market, port)`** 按每个覆盖市场各调一次；legacy `/symbols` 合并各市场、
  同 ticker 保留**先声明**的那一行。
- **`symbols` 语法二选一**：`readonly string[]`（枚举）或 `{ matches(symbol) }`（纯谓词）。
  `accepts` 只由它推导，**不读 catalog**；抛错按 `false`。
- **能枚举 vs 只能手写 `VENUE:TICKER`**：只有声明了 `catalog` 切面才进 `/symbols` 与选标的
  列表。只有 `history` + `matches` 的源仍然能按 `VENUE:TICKER` 画图，但用户搜不到 ——
  这是设计，不是 bug。反过来，目录里的 ticker 必须被该市场的 `symbols` 语法接受，否则
  画图会 `not-covered`。
- 翻页纪律：**必须翻完**；推进用**原始行数**，不是过滤后的有效行数；中途瞬时失败时
  「已拿到的 + 一条 warning」收尾。
- `ticker` 逐字一致：目录、`accepts`、向上游请求用同一个字符串；路由只 `trim()`，
  不替你 uppercase。
- 目录失败不能拖垮 K 线：手写 `VENUE:TICKER` 仍然可用；`/symbols` 失败只让搜索缺失。
- `mintick` 影响价格轴精度；`/symbols` 剥掉它，`/symbol` 保留。
- 宿主给目录 1 h 内存缓存 + 一份落盘副本（24 h 内算新鲜、过期后台刷新）。

## 11 · lake（历史回填 / 读通）

`lake.create(port)` 返回一个 `VenueDriver` 或它们的数组。**`VenueDriver` 没有公开导出**：
`dsh-invest` 只导出 `BarSource`/`BarPage`/`BarRequest`/`MarketCalendar`/`VenueErrorKind`。
所以结构重述一份同形接口：

```ts
{ id, implementation?, marketTypes, kinds,
  bars: { id, implementation?, marketTypes, kinds,
          calendar?, emptyIsVerified?,
          limits: { weightPerMinute, cost(request) },
          listInstruments(), fetchBars(request), classifyError(error) },
  funding?: { ... } }
```

`fetchBars` 的 `request` 是 `{ venue, marketType, symbol, kind, tf, from, to, limit }`：
`tf` 是**湖周期**，和契约周期同一套写法（接受 `1h` / `60` 等，归一为 N+单位）；`classifyError` 返回
`{ kind: 'rate-limit' | 'transient' | 'fatal', retryAfterMs? }`。

`LakeCaps` 全字段：`markets`（**必填**）、`kinds`（必填、非空）、
`weightPerMinute`（必填、正数）、`calendars?`、`backfillOnly?`、`backfillOnlyMarkets?`。

七条容易踩的：

1. **限速以驱动的为准**：`caps.weightPerMinute` 只校验/投影；令牌桶读
   `driver.bars.limits.weightPerMinute`。写 caps 不会限速。
2. **日历也是驱动的才算数**：`caps.calendars` 的 key 必须是已声明市场，它不进调度；
   湖归一化市场读的是 `driver.bars.calendar`。**只写 caps、不给驱动日历 = 把市场当 24x7。**
   `MarketCalendar.holidays` 要显式列周末（与 feed 的 `clock` 相反）。
3. **`map` / `maps` 是热读的唯一身份**（二者只能选一个）：`map` 单市场，`maps` 按市场
   各一份；投影成 `Venue.lake` 后 shared-feed 用它把一次读翻成湖序列键。`ticker` 把行情面
   ticker 映成湖里的 symbol（缺省原样）。**注册期只查「非空字符串 / 非空对象」**，
   `venue`/`marketType` 与 `create()` 实际返回的驱动对不上不会被拒；表现是「湖里有数据、
   热读永远不命中」。**两个都不给 = 只回填、不供热读**。多市场 `maps` 用**每个市场自己的
   `symbols` 语法**挑映射，不是看请求里的 market —— 所以各市场的符号语法必须互斥。
4. **V7（湖 ⊆ history）**：`lake.caps.markets` 的每个市场都要有可读的 history，否则注册期
   `capability-conflict`；只采集不读的源用 `backfillOnly: true`（整块）或
   `backfillOnlyMarkets`（按市场）豁免。
5. **`nextFrom` 在 bars 路径上没人读**：调度器自己规划窗口；严格前进只存在于 funding 的
   翻页循环。别把它当 bars 的分页游标。
6. **`fetchBars` 返回的是湖的分页** `{ records, nextFrom }`，与插件的 `BarPage`（`{ bars }`）
   不是同一个类型：从 `dsh-invest` 导出的湖那个叫 `BarPage`，插件那个叫 `InvestBarPage`。
7. **写湖是旁路**：调度器切窗口、按 `cost` 扣桶、失败退避，你不要在 provider 里再排一遍。
   稀疏市场（预测市场）某天没成交是事实：声明 `emptyIsVerified: true` 才会把空窗口记成
   verified-empty 并允许完成。

湖的读面会拒绝过大的查询（`last` / 候选文件 / 耗时 / 行数超限）；`LakeRangeError` 由 Router
折成 `bad-args`，不重试。


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
