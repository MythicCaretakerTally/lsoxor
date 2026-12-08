# 01 · 数据源检查清单（history / catalog / lake）

适用：新增或修改 `HistoryFacet`、`CatalogFacet`、`LakeFacet`，以及「图表只有 1 根 K 线 /
拉不到历史 / 价格不对 / 时间轴不对 / 搜不到标的」这类故障。

先读 `<skill_dir>/references/02-provide-data/venue-manifest.md`（manifest/caps）
与 `<skill_dir>/references/02-provide-data/bars.md`（数据路径）。这里只列**能被测试
钉住**的判据。

## 0 · 三条 P0 语义

### 0.1 空页是合法页

- [ ] **P0** 「上市前 / 长假 / 停牌」的窗口，上游返回 `[]` → `fetch` 返回
  `{ bars: [] }`，**不抛错**、不返回 `not-covered`、不把窗口放宽成「最新 N 根」。
- [ ] **P0** 空页不会被当成 `upstream-error`（路由 502）。

**为什么**：Vela 为凑够一屏会一页页向更早请求。上市前那一页返回空是**正常终止条件**。
把它当 502 会让 progressive load 整体失败，3 秒后的 `limit=2` 轮询只补回最新 1 根 ——
用户看到的就是「只有 1 根 K 线」。`/router/history` 空数组也是 200，`/router/query`
才把空页折成 `not-covered`。

**回归测试**：stub 一个合法包络 + 空 K 线数组 + 「代码存在」的信号，断言解析成 `[]`；
再 stub「代码不存在」的信号，断言仍然可读地失败。

### 0.2 每页是紧邻 `to` 之前的那一页

- [ ] **P0** 在 `[from, to]` 内解析、升序、按 `eventTime` 去重后，若超过 `limit`，
  取 **tail**（`slice(length - limit)`），不是 head。
- [ ] **P0** 第二页（`to = 第一页 oldest - 1`）的 oldest **严格更小**，且与第一页无重叠/空洞。
- [ ] **P0** 不忽略 `to` 去返回「最新 N 根」来冒充历史页；那会让翻页停在第 1 页。
- [ ] **P0** 客户端就是这么翻的：`cursor = oldest - 1`，空页或 `oldest` 不前进就停。
- [ ] **P1** Vela 的向后补历史请求会被客户端先夹到 5000 根再发出；别假设这次能拿到
  10001 根。

**回归测试**：两次 `fetch`（第一次无 `to`，第二次 `to = oldest - 1`），断言
`page2.oldest < page1.oldest`、两页时间集合不重叠，且合计覆盖两页。

### 0.3 日线时间戳是 UTC 零点（**所有市场**）

- [ ] **P0** 日线 `eventTime = Date.UTC(y, m-1, d)`（该交易日 `00:00 UTC`）。
- [ ] **P0** 不要因为「美股在纽约」就改成 `America/New_York` 零点。核心的日界、自选的
  「上一交易日」、湖的日线桶全部按 UTC 对齐；改成市场本地零点会让日界在另一个方向错一天。
- [ ] **P0** 分钟线是 bar 开盘时刻的 epoch ms，按交易所时区（含 DST）换算，不是宿主进程时区。
- [ ] **P0** 日期串用 `Date.UTC(y, m - 1, d)` 从组件构造，并做往返校验。不要依赖
  `new Date('2026-10-20')`「恰好」按 UTC 解析：date-only 是巧合，带时间/斜杠的字符串会按
  宿主进程时区解析（在 Asia/Shanghai 会早一天）。

**回归测试**：固定日线 fixture，断言 `eventTime === Date.parse('2026-10-20T00:00:00Z')`；
分钟 fixture 断言纽约 09:30 的夏令时/冬令时两个值；再加一条非 date-only 输入不会按宿主
时区漂移。

### 0.4 两个最小回归（直接复用）

```ts
// T1：空页是空页，不是 502
const empty = async () => ({ status: 200, body: { data: [] } });
await expect(facet.fetch(q({ limit: 100 }), { fetchJson: empty }))
  .resolves.toEqual({ bars: [] });

// T2：两页 tiling —— 第二页紧邻 to，且不与第一页重叠
const p1 = await facet.fetch(q({ limit: 4 }), port);
const p2 = await facet.fetch(q({ to: p1.bars[0].eventTime - 1, limit: 4 }), port);
expect(p2.bars.at(-1)!.eventTime).toBeLessThan(p1.bars[0]!.eventTime);
expect(new Set([...p1.bars, ...p2.bars].map((b) => b.eventTime)).size).toBe(8);
```

这两条仍不能替代真实页面：必须解析响应并断言 `bars.length > 1`。

## 1 · 身份、周期、能力

- [ ] **P0** `caps.timeframes` 接受契约 N+单位（`1h` / `1y`）与 Vela 写法（`60` / `D`），按真实能力声明；核心没有固定允许清单。
  注册时统一成 N+单位；验证期会拒没有 Vela 映射的周期。
- [ ] **P0** 只声明**真的能兑现**的周期；声明 `1w/1M` 却返回日线是撒谎。周/月可以由日线
  聚合，但要在 `fetch` 里真的做。
- [ ] **P0** `pageSize` = 上游**单次真实上限**（如 200/320/1000），不是路由的 5000。
  它是**唯一**会影响 `limit` 的东西；核心不会替你多页翻上游。
- [ ] **P0** `adjust` 只声明能兑现的复权方式；旧投影优先 `none`，没有 `none` 才用第一档。
  只有前复权就只写 `['qfq']`，不要写 `['none']`。
- [ ] **P1** `notCoveredStatus` 只在 `request/parse` 路径生效；manifest `fetch` 路径要在
  `classifyError` 里自己映射 404/未知标的。
- [ ] **P1** `markets` 可以省略（= 全部声明市场）；写了就必须是声明市场的子集。
- [ ] **P1** `accepts` 是纯函数：不联网、不读文件、不抛错（抛错按 `false` 处理）；它由
  `symbols` 语法推导，不读 catalog。

## 2 · 请求窗口

- [ ] **P0** 用 host 给的 `from`/`to`（epoch ms，闭区间），不要自己用 `Date.now()` 重开窗；
  自己重开会绕过缓存键与分页。
- [ ] **P0** `from > to` 不会发生在你这里（核心已拦），但 URL 构造仍要能处理任意合法区间，
  不要假设 `from` 一定早于上市日。
- [ ] **P0** `limit` 已经夹过：`min(5000, pageSize, max(1, floor(limit)))`，缺省
  `min(300, pageSize)`。你拿到的是**夹紧后的值**，不要按自己的上限重算。
- [ ] **P0** `limit` 是**每次请求**的根数，不是总历史；不要把它当「要拉多少年」。
- [ ] **P0** 上游按「日期范围 + count」返回时，count 可能从 `from` 往后数，也可能从 `to`
  往前数；**先探测真实语义**，再决定是否要额外翻页。
- [ ] **P1** 上游只支持「最新 N 根」时：要么只承诺最新一段并明确声明，要么用日期范围端点；
  不要把 latest N 用 `from/to` 过滤成空（盘前/周末会整段空）。
- [ ] **P1** 对 `limit` 很小的请求（图表轮询 `limit=2`）也能返回**最近** 2 根。

## 3 · 解析、列序、单位

- [ ] **P0** 用 fixture 钉住**列序**。上游不一定是 OHLC：腾讯日线是
  `[date, open, close, high, low, volume]`；FMP 盘中是 `[date, open, low, high, close, volume]`。
  按 OHLC 读会把高低点对调、把收盘读成成交量 —— 图能画出来，数字全错。
- [ ] **P0** 数字只接受有限数或**非空数字字符串**；`''`、`'-'`、`null`、布尔、缺列 →
  抛可读错误，**不补 0**。`0` 是真实价格/成交量。
- [ ] **P0** 缺 `volume` 时保持 `undefined`，不要写 `0`。
- [ ] **P0** 聚合出来的 K 线不能是**零振幅**：上游采样粒度必须**细于**你的周期。按
  「粒度 = 周期」取值时一个桶只有一个点，每根都是 `O=H=L=C`，Vela 不画零振幅蜡烛 ——
  图例有 OHLC、价格轴也对，画面却是空的。测试钉住 `fidelity * 60_000 < barMs`。
  概率/指数这类**阶梯**序列即使粒度更细也会有平静桶，那是真实数据；在 README 里说明。
- [ ] **P0** 明确 `volume`（base 量）与 `amount`（quote 额）的口径；手/股、base/quote
  的换算写清并测试。
- [ ] **P0** 升序、按 `eventTime` 去重（同刻留**最后**一条）。在 **slice 之前**去重，否则
  重复行会让这一页少几根。
- [ ] **P1** `ticker` 做 URL 编码；`&`、`#`、`/`、空格会截断查询串。
- [ ] **P1** 不把盘口等字段塞进 `Bar` 的未声明字段；`Bar` 只认
  `eventTime/open/high/low/close/volume?/amount?/openInterest?`。

## 4 · 空数据、错误、限速

- [ ] **P0** `200 + []` = 空页（§0.1）。
- [ ] **P0** 上游 429 → `classifyError` 返回 `'rate-limited'`；不要吞成空数组或 502。
- [ ] **P0** 上游 404/明确「未知标的」 → `'not-covered'`；5xx/超时/网络/解析错误 →
  `'upstream-error'`（或 `undefined` 让它默认）。
- [ ] **P0** `classifyError` 只返回
  `'rate-limited' | 'not-covered' | 'upstream-error' | undefined`。
- [ ] **P0** 核心自己抛的 `FeedError`（出站退避、超时）**不会再走你的 `classifyError`**，
  码原样保留 —— 别包一层把它洗成 `upstream-error`。
- [ ] **P1** 上游 200 但 `code !== 0` / 业务错误：抛带原因的 `Error`，不要当成空页。
- [ ] **P1** 不要把「暂时取不到」缓存成永久失败；宿主已经有失败负缓存与退避，你的 provider
  不要自己再缓存失败。

## 5 · 时钟、时段、会话

- [ ] **P0** `clock.timezone` 正确；`sessions` 用交易所本地时刻（A 股两段 09:30–11:30 /
  13:00–15:00；美股 09:30–16:00）。
- [ ] **P0** `holidays` 是**额外**休市日；feed 口径默认周末休市。湖的 `MarketCalendar`
  相反：**周末要显式列进 holidays**，而且它必须挂在 `driver.bars.calendar` 上才会被调度器
  读到。两套口径不要混用。
- [ ] **P1** 只有上游真的有盘前/盘后数据时才声明 `clock.extended`。
- [ ] **P1** `q.session === 'extended'` 要么真的过滤/请求扩展时段，要么明确忽略并保持一致；
  核心只校验取值、不按 session 过滤 bar，湖也整条跳过 extended。
- [ ] **P1** 分钟 bar 的时间戳落在 session 内；日线 `00:00 UTC` 不要拿去和 09:30–16:00 的
  session 轴比较。

## 6 · 标的目录

- [ ] **P0** 分页拉全（A 股约 5500 行），去重；只拉第一页是最常见的「搜不到」。推进用
  **原始行数**、不是过滤后的有效行数；中途瞬时失败时「已拿到的 + 一条 warning」收尾。
- [ ] **P0** `caps.markets` 省略 = 全部声明市场；写了必须 ⊆ 声明市场。
- [ ] **P0** 目录行是 `SymbolRow { ticker, description?, type?, mintick? }`，不是 Vela 的
  `SymbolDescriptor`。
- [ ] **P0** 有湖的源默认**先读湖的标的目录**；湖只存代码，所以名字要么在
  `listInstruments()` 的 `InstrumentFile.name` 里填，要么声明 `catalog.caps.names: true`
  让核心回退到你的 `catalog.list`。湖里已经有名字时 `names` 可省。
- [ ] **P0** 目录的 `ticker` 与 `bars`/`accepts` 是**同一套写法**；不要把 `sh600519`
  放进目录却在 `accepts` 里只认 `600519`。
- [ ] **P0** ticker 是**用户会敲的那个字符串**（股票裸 6 位 `600519`），上游身份只在发请求
  时折出来。
- [ ] **P0** 只有声明了 `catalog` 切面才进 `/symbols` 与选标的列表。只有 `history` +
  `symbols.matches` 的源仍能按 `VENUE:TICKER` 画图，但用户搜不到 —— 这是设计。反过来，
  目录里的 ticker 必须被该市场的 `symbols` 语法接受，否则画图会 `not-covered`。
- [ ] **P0** 目录失败不能拖垮 bars：手写 `VENUE:TICKER` 仍然可用；`/symbols` 失败只让搜索
  缺失。
- [ ] **P1** `description`/`type`/`mintick` 有就填；`mintick` 影响价格轴小数位。
- [ ] **P1** 目录行的 `type` 用粗粒度词（`stock`/`etf`/`index`/`crypto`），不要塞上游私有
  枚举。

## 7 · 行情湖（只有声明 `lake` 时）

- [ ] **P0** `LakeCaps` 六个字段按契约写全：`markets`（必填）、`kinds`（必填非空）、
  `weightPerMinute`（必填正数）、`calendars?`、`backfillOnly?`、`backfillOnlyMarkets?`。
  `markets` 用**契约 marketKey**（`stock` / `linear-usdt` / `inverse-btc`），不是上游词。
- [ ] **P0** 真限速写在 `driver.bars.limits.weightPerMinute`（令牌桶读它）。manifest 的
  `lake.caps.weightPerMinute` **只是校验/投影、不接进调度**。
- [ ] **P0** 湖日历必须给 `driver.bars.calendar`，不是（只）写 `caps.calendars`。
- [ ] **P0** `create(port)` 返回 `VenueDriver | readonly VenueDriver[]`。
  **`VenueDriver` 没有公开导出**，所以结构重述。
- [ ] **P0** `fetchBars(request)` 的 `request.tf` 是**湖周期**，和契约周期同一套写法（接受 `1h` / `60` 等，归一为 N+单位）；
  只返回**已收线**的 bar，时间戳、单位、复权口径与 `history` **完全一致**。
- [ ] **P0** **热读身份**：`map`（单市场）与 `maps`（多市场）二选一，`venue`/`marketType`
  必须与 `create()` 实际返回的驱动一致；注册期只查非空，写错不会被拒，表现是「湖里有数据、
  热读永远不命中」。两个都不给 = 只回填、不供热读。
- [ ] **P0** 只采集不读的源设 `backfillOnly: true`（或多市场用 `backfillOnlyMarkets`）；
  否则 V7 会因为「湖里的市场没有 history」拒绝注册。
- [ ] **P1** `fetchBars` 返回的 `nextFrom` 在 **bars** 路径上没人读；它只在 funding 的翻页
  循环里被用来推进。别把它当 bars 的分页游标。
- [ ] **P1** 稀疏市场某天没有成交是事实：声明 `emptyIsVerified: true` 才会把空窗口记成
  verified-empty 并允许完成。普通 K 线市场别开。
- [ ] **P1** 写湖是旁路：读路径不写盘，调度器在后台切窗口、按 `cost` 扣桶、失败退避。

## 8 · 测试与证据

- [ ] **P0** 单测覆盖：列序、时区（日线 UTC / 分钟 DST）、空页、分页 tail、`limit` 夹紧、
  错误分类、目录分页/去重。
- [ ] **P0** 真实页面：搜到 → 点中 → `/router/history` 返回**非空且 bars.length > 1**；
  不能只断言 200。最好再选一只**短历史的新股**确认不是 1 根。
- [ ] **P0** 再断言**时间跨度**：`newest - oldest >= (bars.length - 1) * barMs`。
  只数根数会放过「同一根重复 N 次」「时间戳全一样」。
- [ ] **P1** 非交易时段打开不显示「Data source unavailable」（或明确说明只显示最近一段）。
- [ ] **P1** 失败有可重试的文本；状态行不永远转圈。
- [ ] **P1** `pnpm run check:all` 和真实页面都跑过，不是只看单测。

## 9 · 常见错误速查

| # | 症状 | 常见原因 | 修法 |
|---|---|---|---|
| 1 | **图表只有 1 根 K 线**；502 | 空窗口返回空数组被当错误 | 空页返回 `[]`；测「上市前 → 200 + 0 根」 |
| 2 | 图只有一页，往左拖永远没数据 | 忽略 `to`、返回窗口头部 | 按 `to` 向前翻；`slice(-limit)`；测两页 oldest 递减 |
| 3 | 图上日期差一天 | 日线用了市场本地零点 | 一律 `00:00 UTC`；测 `Date.UTC` |
| 4 | 分钟图时间平移 8 小时 | 用宿主进程时区解析 naive 时间 | 按交易所时区 + DST 换算 |
| 5 | OHLC 全错 | 按 OHLC 列序读了 OCHL/OCLH 的上游 | fixture 钉列序 |
| 6 | 价格为 0 的假 K 线 | 缺列/空串被 `Number()` 成 0 | 抛错，不补 0 |
| 7 | 成交量差 100 倍 | 手 vs 股、base vs quote 混用 | 明确单位；`volume` 与 `amount` 分开 |
| 8 | 回溯拉不到、页与页重复 | 忽略 `from/to`；`pageSize` 写 5000 | 用窗口 + tail；`pageSize` 用真实上限 |
| 9 | 搜不到大部分标的 | 目录只拉第一页 / ticker 不一致 | 分页拉全、去重；用同一套 ticker |
| 10 | 不存在的代码变成 502 | 没映射 404 | `classifyError → not-covered` |
| 11 | 429 变成 502 | 没有 `classifyError` | 映射 `rate-limited` |
| 12 | 注册期就失败 | caps 写了无法归一的周期（如 `1q`）/ `pageSize` 非正整数 | 用 N+单位或 Vela 写法 |
| 13 | 装了但图表里没这个源 | id 里带 `-`；`assetClass` 缺失被当 crypto | 图表可见的 id 只用 `[a-z0-9.]`；写 `assetClass:'equity'` |
| 14 | 湖与图重复/缺口 | 湖和 history 口径不一致 | 同一套口径；测对齐 |
| 15 | 日志/错误里出现 key | 把请求 URL 原样抛进错误 | 脱敏 |
| 16 | 选标的只有代码没有名字 | 湖没填 `name`，也没声明 `names` | 填 `InstrumentFile.name`，或声明 `names` |
| 17 | 湖里有数据，每次读还打上游 | `lake.map`/`maps` 与驱动对不上 | 对齐驱动 id/marketTypes |
| 18 | 声明了湖日历，市场却被当 24x7 | 日历只写到 `caps.calendars` | 日历挂到驱动上；周末进 `holidays` |

> 第 1 条是 2026-11-14 腾讯 `tencent:688836` 日线的真实事故：空数组 + `qt` 空 = 代码不存在；
> `qt` 非空 = 该区间无交易日。这是「空页语义」的一个实现示例，不限腾讯。
