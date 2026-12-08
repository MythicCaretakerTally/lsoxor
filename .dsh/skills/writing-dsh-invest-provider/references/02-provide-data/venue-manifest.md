# venue manifest：一个身份 + 零到八个切面

切面的数据路径各自成篇：行情 `<skill_dir>/references/02-provide-data/bars.md`、详情/报价/快照/流
`<skill_dir>/references/02-provide-data/detail-quote-stream.md`、执行 `<skill_dir>/references/02-provide-data/execution.md`、
湖在 `<skill_dir>/references/02-provide-data/bars.md` 末节。**scene 与 dataset 不是切面**：它们是另两张注册表
（`<skill_dir>/references/02-provide-data/datasets.md` / `<skill_dir>/references/02-provide-data/scenes.md`，注册面在
`<skill_dir>/references/00-map.md` §2）。

字段的公开清单与必填性以 [VenueManifest 字段](https://docs.dsh-invest.com/provider-manifest-fields)
为准；这页讲**怎么填才不撒谎**。

## 1 · 最小形状

```ts
import type { VenueManifest } from 'dsh-invest';
import { marketKey } from 'dsh-invest/identity';   // 值导入，合法

export const acme: VenueManifest = {
  id: 'acme',
  display: { zh: 'Acme 行情', en: 'Acme quotes' },
  assetClass: 'equity',
  marketType: 'stock',
  markets: [{
    family: 'stock',
    display: { zh: '美股', en: 'US equities' },
    symbols: { matches: (s) => /^[A-Z]{1,5}$/.test(s) },
    clock: { timezone: 'America/New_York', sessions: [{ open: '09:30', close: '16:00' }] },
  }],
  facets: {
    history: {
      caps: { timeframes: ['1d'], pageSize: 5000, adjust: ['none'] },
      async fetch(q, port) { /* 见 bars.md */ return { bars: [] }; },
    },
  },
};
```

## 2 · 顶层字段

| 字段 | 必填 | 作用 |
|---|---|---|
| `id` | ✅ | `/^[a-z][a-z0-9_.-]{0,31}$/`（`venueId` 只 trim，绝不改大小写；`' sse '` 与 `'sse'` 是同一个身份）；图表可见时只用 `[a-z0-9_.]` |
| `display` | ✅ | 双语，两条都非空 |
| `description` | | 双语（`describeVenue` 也查） |
| `icon` / `links` | | **manifest 顶层字段**，投影到 `/sources` 的**源行**；icon 会 sanitize（8 KB、几何标签白名单），失败开放 |
| `assetClass` | | `crypto\|equity\|etf\|fund\|index\|bond\|convertible\|future\|option\|fx\|macro\|prediction`；**缺省会被客户端当 crypto**，于是不进图表选择器（除非 `dynamicScreen`）；且还要有 `catalog` 切面才进得去 |
| `marketType` | | `spot\|perp\|future\|option\|stock\|fx`；发现阶段的**粗声明**（进 `/sources` 的 venue 行）。市场身份由 `markets`/`marketKey` 推导，**它不参与** |
| `order` | | 排序权重，进 `/sources` 的源行 |
| `dynamicScreen` | | 允许「动态选股」入口；也是加密源进图表选择器的**唯一**放行条件 |
| `defaultInstrument` | | 打开图表时的默认标的（`VENUE:TICKER`） |
| `aliases` | | 旧 id 的兼容别名；**也参与选择器的 provider 段匹配**，不只是迁移用 |
| `defaultMarket` | | 多市场时 `VENUE:TICKER` 落到哪个市场；缺省 = 「唯一匹配，多个则报错」 |
| `markets` | ✅ | 允许为空（**仅** detail-only 源） |
| `facets` | ✅ | 至少一个 |
| `requiresApiKey` | | 只影响两件事：Vela 的「需要 Key」提示、同 ticker 换源时把要 Key 的源排最后。**它不是凭据注入承诺** —— `q.credentials` 默认不填（`@deprecated`），要 Key 在 facet 里自己 `credentials.resolve`（见 `<skill_dir>/references/05-config-credentials.md` §3.5） |
| `plugin` | | 提供它的 npm 包名（`dsh-invest-provider-acme`），非空才算；插件页的行页与 `/provider-status` 按它把 venue/dataset/config 归到包；**不带就没有归属**（不报错，但状态表与「被几张图使用」看不到这个源） |

## 3 · markets[]

| 字段 | 说明 |
|---|---|
| `family` | `MARKET_FAMILIES` 的成员：`spot`/`margin`/`perp`/`future`/`option`/`stock`/`etf`/`fund`/`fx`/`prediction`。**没有 `linear`/`inverse`** —— 那是 `contract.margin` |
| `contract` | **只有** `perp`/`future`/`option` 允许带；其余家族带上就错 |
| `display` | 双语（注册期**不查**这条，`describeVenue` 才查：市场 display 双语） |
| `symbols` | 显式数组，或 `{ matches(s) }` 纯谓词。**注册期不采样**（全篇只采样 `connKey`）；它在每次路由判定时被调用，所以仍必须是纯函数、不得联网 |
| `clock` | `{ timezone, sessions[], extended?, holidays? }`；缺省 = 连续市场；`sessions` 必须是数组，否则注册期拒 |
| `tick` | `{ price, amount }` 两个**有限正数**；作目录行 `mintick` 的兜底 |
| `clocks` | 按 ticker 后缀分派的时钟（长桥 `.HK`/`.US`/`.SG`），投影成 `Venue.clockOf`；每个后缀的时钟形状注册期都查 |

市场键由 `marketKey(family, contract)` 生成（`dsh-invest/identity`），**不要自己拼**：
`stock`、`linear-usdt`、`future-linear-usdt-20261231`、`option-linear-usdt-20261231-100000-C`。重复会被拒。

**两条时钟口径别混**：

- feed 的时钟**默认周末休市**，`holidays` 只列额外休市日；
- 湖的 `MarketCalendar` **要求周末也显式列进 `holidays`**。

## 4 · 八个切面

| 切面 | 点亮什么 | caps | P0 |
|---|---|---|---|
| `catalog` | 选择器可搜、`/data/:venue/symbols`、`/router/catalog` | `markets?`、`names?` | `names: true` 表示目录行带展示名；有湖的源会先读湖，湖里只有代码时才回头问你 |
| `history` | 图表 K 线、回测 | `timeframes`、`pageSize`、`adjust`、`markets?`、`notCoveredStatus?` | `pageSize` 是**上游单页真实上限**；投影的默认复权是「**含 `none` 就用 `none`，否则用第一档**」 |
| `snapshot` | 24h 涨跌与成交额（`/data/:venue/tickers`） | `markets?` | 一次拿全市场；宿主缓存 60 s |
| `quote` | 自选/报价面（批量报价，替代逐只打点） | `markets?`、`batch?`、`fields?` | 入参是**报价目标**（`ticker` 已给出，不要从 `instrumentId` 里剥）；返回行的 `instrumentId` 必须原样回填；未覆盖的 id 放 `missing`、**不要抛整批**。整批失败或没配上的 id 由宿主回落 ticker 聚合；`batch` 是上游单次真实上限，但**核心不按它分片**（整组一次传），超了要自己分或自己拒 |
| `stream` | 推送代替 3 s 轮询 | `channels`、`unwatch`、`connKey()`、`markets?`、`timeframes?`、`channelMarkets?` | `connKey` 会被**抽样调用**，抛错/空串当场拒注册；`channelMarkets` 把「这个通道不支持这个市场」提前成 `not-covered` |
| `detail` | 详情页三个 section（`news`/`announcements`/`profile`） | `sections` | `sections` 与实现方法**一一对应**，双向都查；`priority` 在**切面上**，不在 caps。盘口不走这里 —— 那个 tab 读 `orderbook` |
| `lake` | 历史回填、读通 | `markets`、`kinds`、`weightPerMinute`、`calendars?`、`backfillOnly?`、`backfillOnlyMarkets?` | V7：能回填的市场必须能读，除非显式 `backfillOnly` / `backfillOnlyMarkets` |
| `execution` | 账户、下单、持仓 | `modes`、`markets`、`methods`（+ 切面上的 `credential`/`adapter`/`perMarket`/`modesFor`/`instrumentIdOf`） | `adapter` **必填**，唯一豁免是投影出的执行器**全是 paper**，见 `<skill_dir>/references/02-provide-data/execution.md` |

caps 的通用规则：

- **`caps.markets` 省略 = 全部声明市场**，写了就必须是子集。
- **caps 是注册期数据**：不能闭包设置、不能看探测结果。多市场里模式不同用
  `execution.modesFor(market)`，不要改 `caps.modes`。
- **caps 必须是纯数据**：这条由一致性套件 `describeVenue` 查，**不由注册期校验查**；
  函数混进 caps 不会被 `provideVenue` 拒绝。
- **别声明「以后可能用」的切面**：未实现的 caps 是撒谎，界面会照着画入口。
- 通道是 **12 个的闭集**（8 公开 + 4 私有）；私有通道
  （`balance`/`orders`/`positions`/`myTrades`）的订阅必须带 `credentialRef`，
  否则 Hub 直接 `bad-args`。

## 5 · 注册期会拒什么

`validateManifest` 在提交前跑，失败的 `InvestError.code` 只有五个：
`invalid-manifest` / `duplicate-venue` / `capability-conflict` /
`unsupported-feature` / `registration-disposed`。

| 组 | 拒绝条件（码） |
|---|---|
| 身份 | 坏 `id`、`plugin` 给了空串、`display` 非双语/空 → `invalid-manifest`；**同 id 已注册** → `duplicate-venue` |
| markets | 有市场轴切面却零市场；`marketKey` 生成失败或重复；`clock`/`clocks` 形态不对、`sessions` 不是数组；`tick` 不是两个有限正数 → `invalid-manifest`；`defaultMarket` 未声明 → `capability-conflict`。**不查** `markets[].display`、**不采样** `symbols.matches` |
| facets | 不认识的名字 → `unsupported-feature`；一个都没有 → `invalid-manifest` |
| caps.markets | 不在声明市场里 → `capability-conflict`，七个带市场轴的切面各查一遍 |
| history | `timeframes` 空 / 任一周期既不是 N+单位也不是 Vela 写法（如 `1q`）/ `adjust` 空 → `capability-conflict`；`pageSize` 不是正整数 → `invalid-manifest` |
| detail | `sections` 空或含未知值、`accepts` 不是函数 → `invalid-manifest`；声明了没实现、实现了没声明 → `capability-conflict` |
| quote | 缺 `quote()`、`batch` 不是正整数 → `invalid-manifest` |
| lake | `kinds` 空、`calendars` 的 key 不在 `caps.markets` 里、`map` 与 `maps` 同时给、`maps` 空对象 / 含未声明市场、V7 → `capability-conflict`；`weightPerMinute` 非正、缺 `create`、`map` 字段空或 `ticker` 非函数、`map`/`maps` 的条目不是对象 → `invalid-manifest`。**`caps.markets` 为空不拒** |
| stream | `channels` 空、`connKey` 对任一 **caps 覆盖的** channel × market 抛错或空串、`timeframes` 含无法归一为契约周期的写法 → `capability-conflict`；`channels` 含未知值、`unwatch` 非布尔 → `invalid-manifest` |
| execution | `caps.markets` 空、市场 > 1 却 `perMarket !== true`、`modes`/`methods` 空、V6 → `capability-conflict`；缺 `adapter`（paper-only 除外）、`credential` 非数组、`perMarket` 缺 `createIn` 否则缺 `create`、`executorId` 非函数 → `invalid-manifest` |

**它不检查你 `fetch` 的语义**，也不检查 `catalog.list` / `history.fetch` / `snapshot.read` /
`stream.connect` 是不是函数 —— 那靠 `<skill_dir>/references/08-testing.md` 的一致性套件与单测。
`describeVenue()` 把上面这些纯数据规则包成了 **12 条**可跑的检查
（第一条就叫「注册期校验（V1–V7）」），新包先接它。

## 6 · 无行情的详情源（`markets: []`）

RSS / 公告 / 币种资料这类源**不要造一个假 venue**：把 `markets` 设成空数组，`facets` 里只放
`detail`。放行条件是**两条同时成立**：有 `detail` 切面，且
`catalog`/`history`/`snapshot`/`stream`/`quote`/`lake`/`execution` 一个都没声明。
detail 的 caps **没有市场轴**。

```ts
export const coindesk: VenueManifest = {
  id: 'coindesk',
  display: { zh: 'CoinDesk 资讯', en: 'CoinDesk news' },
  markets: [],
  facets: {
    detail: {
      caps: { sections: ['news'] },
      // 入参是 DetailTarget{ venue, symbol }；注意查询对象 DetailQuery 用的是 ticker。
      accepts: ({ venue, symbol }) => CRYPTO_VENUES.has(venue) && symbol !== '',
      async news(q, ports) { /* 见 05 */ },
    },
  },
};
```

`accepts` 的入参是 `DetailTarget{ venue, symbol }`——
**字段名是 `symbol`**，不是 `ticker`。真实的资讯源通常认领**别人的 venue**（coindesk 认领
各加密所），所以 `accepts` 里比对的是 `venue` 而不是自己的 id。
section 只有三个：`news`/`announcements`/`profile`。

## 7 · 一市场一 venue，还是多市场？

多市场**能**写在一份 manifest 里（`Venue.markets` + `caps.markets`），
但只在 ticker 能唯一确定市场时好用：

- 每个 market 的 `symbols.matches` 最好互斥；若有重叠，**必须**给 `defaultMarket`，
  否则 `bars` 会 `bad-args`；
- 不同市场模式不同时，用 `execution.modesFor(market)` 而不是拆包；
- **不同的上游 origin** 是拆包的硬理由（主站与测试网是两个身份）；
- 交易所/交易场所本身是身份的一轴时也可以拆，但判据不是「origin 不同才拆」，而是
  **拆开之后有没有买到确定的东西**：同一个上游接口按板块参数分家的，拆成多个 venue
  能让上游代码变成确定值；共享全部参数的，拆了只是多几份重复。


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
