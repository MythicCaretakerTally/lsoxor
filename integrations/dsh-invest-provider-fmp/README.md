# dsh-invest-provider-fmp

把 **Financial Modeling Prep(FMP)** 的美股与外汇行情注册进核心 `dsh-invest` 的微内核。

装上它,核心就多出四样东西:

```text
图表:  FMP:AAPL          (设置页显示为「FMP 美股」)
图表:  FMP:EURUSD        (设置页显示为「FMP 外汇」)
自选:  fmp:AAPL
行情湖: fmp / stock / trade / 1d
标的详情: 简况 / 资讯          (美股;盘口不提供)
```

同时,图表的选择器多出一份**标的目录**:付费订阅读 FMP 的全量名录
(`stock-list` + `etf-list`),免费订阅自动降级到三个「活跃榜」
(`most-actives` / `biggest-gainers` / `biggest-losers`,各 50 条)。

另有一个外汇 venue `fmp.fx`:目录走 `stable/forex-list`(1551 个六位货币对),
K 线走同一套 `stable/historical-price-eod/full` 日线端点,周 / 月由日线聚合。
免费档的盘中端点回 402,所以本包对外只声明 `1d / 1w / 1M`。

卸掉它,图表里就没有 `FMP`,`fmp:AAPL` 只会得到一条明确的失败说明,湖里
也没有 `fmp/stock` 这一格 —— 不会留下一个永远空白的价。

## 安装

```bash
pnpm add dsh-invest-provider-fmp
```

然后把下面的 patch 插进 profile(包内 `cordis.patch.yml` 就是它,`dsh.bundle.patch`
已声明):

```yaml
- insert:
    - id: dsh-invest-provider-fmp
      name: dsh-invest-provider-fmp
```

本包只有 **host** 半:不带浏览器界面,不注册 tab,也不需要 React。

## API Key(本包与其它 provider 的唯一差别)

FMP 的每个端点都要 Key。manifest 声明了 `requiresApiKey: true`,所以宿主会按
**工作区**把交易所连接凭据放进 `history.fetch` 的 `q.credentials`;这是第一优先级:

| 方式 | 怎么配 | 适合 |
|---|---|---|
| 工作区凭据(最高) | `q.credentials['FMP_API_KEY']`(也认 `apiKey`);由宿主按 `requiresApiKey` 查交易所连接 | 正常用法 |
| 明文 `apiKey` | 插件配置里的 `apiKey`(`role('secret')`,设置页是密码框) | 没有凭据服务的部署、临时调试 |
| 凭据引用 `apiKeyEnv` | 插件配置里的 `apiKeyEnv`,**默认 `FMP_API_KEY`**;值由宿主 `ctx.credentials` 持有 | 正常用法 |
| 启动环境 | 启动 dsh 的进程里有同名环境变量 | CI / e2e / 容器(**只在上面都读不到时兜底**) |

> **凭据解析覆盖目录、K 线与湖驱动**：三处都走同一个 `auth.resolve()`（配置明文
> → `ctx.credentials` → 启动环境）。`catalog` 与湖驱动的核心契约没有
> `q.credentials` 参数，但 `ctx.credentials` 本身就是按工作区解析的接缝，
> 所以目录与湖同样读得到工作区 `.env` / 官方凭据域。

```bash
# 启动环境(与 e2e 用的同一条路径)
FMP_API_KEY=你的key dsh web
```

```yaml
# profile 的 cordis.patch.yml:改引用名(不写值)
- id: dsh-invest-provider-fmp
  config:
    apiKeyEnv: MY_FMP_KEY
```

三条纪律:

- **Key 不进 URL**:FMP 同时支持 `apikey` 头,所以本包把它放在**请求头**里 ——
  URL 会进代理日志、错误消息与「最近请求」这类诊断。
- **每次操作解析一次**:改引用名/换 Key 不需要重启插件;值只活在这一次调用里,
  不落字段、不打日志。
- **缺 Key 是一条可重试的说明**:图表/自选上会是
  `FMP 缺少 API Key:在插件设置里填 apiKey,或把 FMP_API_KEY 放进启动环境/凭据服务。`
  下一次请求就会成功。

## 能取到什么(2026-11-02 用**免费**订阅实测)

| 能力 | 免费订阅 | 付费订阅 | 本包的处理 |
|---|---|---|---|
| 日线 EOD(`historical-price-eod/full`) | ✅ | ✅ | `D` 周期的唯一来源 |
| 周 / 月线 | — | — | 由日线**聚合**(ISO 周 / 自然月) |
| 盘中(`historical-chart/1min…4hour`) | ❌ 402 | ✅ | 由配置 `intraday` 在**注册期**决定是否写进周期表;关着时核心在校验层就拒绝,不发请求 |
| 全量名录(`stock-list` / `etf-list`) | ❌ 402 | ✅ | 402 时自动降级到活跃榜 |
| 活跃榜(成交额/涨幅/跌幅各 50) | ✅ | ✅ | 免费订阅的目录来源 |
| 行情湖 `1d` 回填 | ✅ | ✅ | `fetchBars` 只承诺 `1d` |

免费订阅的**代码覆盖是 FMP 自己划的**:同为大蓝筹,`AAPL`/`MSFT`/`NVDA` 能取,
`VOO`/`QQQ`/`BRK.B` 会回 402。本包不猜这份名单,也不硬编码任何「免费标的种子」——
402 会折成一句 `not-covered`(`FMP 免费订阅不覆盖它…`),用户换标的或升级订阅即可。

**日线按 ≤500 天分块读取**(`host/daily.ts`):FMP 的 EOD 响应越宽越慢 —— 实测
250 天约 1.1s、500 天约 2.4s,而 1000 天会飘到 9.6~13.5s,正好撞上核心出站面的
**10s 单请求超时**(表现是图表状态行一句 `上游请求超时`)。分块后一次 1000 根的
读取变成 2 次小请求(合计 3~4s),2000 根 4 次(约 5.5s)。代价是配额:一次读取
的请求数 = 窗口天数 / 500(封顶 24 块),湖驱动的 `limits.cost` 也按块计费。

> 免费订阅的配额是 **250 请求/天**。行情湖的驱动按 20 请求/分钟保守限速
> (`BarSource.limits`),但真正决定额度的是「订阅了多少只票」—— 一次 200 只的
> 全量回填会吃掉大半天配额。

## 标的写法

| 输入 | 归一化 | 说明 |
|---|---|---|
| `aapl` | `AAPL` | 大小写不敏感 |
| `BRK.B` / `BRK-B` | 原样大写 | 点号与连字符都是合法代码 |
| `000001.SZ` | 原样大写 | 国际代码允许数字开头 |
| `fmp:AAPL` | — | 带冒号的写法留给自选/路由,`accepts` 会拒绝它 |

形状不对的 ticker 在**请求前**折成 `not-covered`,不打上游。

## 标的详情(简况 / 资讯)

装上本包后,「标的详情」面板对 `FMP:<代码>` 会多出两个 tab 的数据。
provider 的 id 是 **`fmp:detail`**,`accepts` 只认 `fmp` venue 下形状合法的代码
(与图表的 `FMP` 规则同一份 `fmpSymbolOf`)。

| section | 端点 | 面板里看到什么 |
|---|---|---|
| `profile` | `stable/profile` | 公司概况(名称/代码/交易所/板块/行业/CEO/员工/国家/上市日/市值/官网/电话/地址)、公司简介(全段描述)、代码与识别(CIK/ISIN/CUSIP/币种) |
| `news` | `stable/news/stock` | 标题、来源(`publisher`)、时间、摘要、`http(s)` 外链;`cursor` 当页码透传 |

**不提供 `depth`(盘口)**:FMP 的 `quote` 只有一档 bid/ask,不是五档盘口。
把它画成「盘口」比空态更糟,所以美股标的的盘口 tab 显示空态 —— 这是预期。

Key 与其它面走同一条缝(见上一节):缺 Key 时两个 section 都返回
`unavailable`,消息指路凭据缝,不打上游;Key 只放在请求头,不进 URL、不进日志、
也不进返回消息。

| 上游 | 面板里的结果 |
|---|---|
| 200 + 空数组(这个代码 FMP 不认) | `not-covered` |
| 402(免费订阅不覆盖这个端点/标的) | `not-covered`,说明订阅 |
| 401(Key 无效) | `unavailable`,说明认证失败 |
| 429 | `rate-limited`,`retryable` |
| 5xx / 网络异常 | `upstream-error`,`retryable` |

两个已知缺口(不假装有):

- **新闻时间按 UTC 解释**。FMP 的 `publishedDate` 不带时区标记;本包按 UTC 折
  epoch(与它的其它时间戳一致)。如果上游实际给的是美东时间,相对时间会偏
  4–5 小时 —— 同一次响应内的先后顺序不受影响。面板只做相对时间显示。
- **市值是紧凑写法**(`3.90T USD` / `412.5B USD`),不是精确到元的数字;员工人数
  加千分位。上游给 `null` 的字段直接省略,不写成 0。

## 周期

周期表由**注册期**读到的 `intraday` 决定:

| `intraday` | `history.caps.timeframes` |
|---|---|
| `false`(默认) | `1d` / `1w` / `1M`(D 是 FMP 原生周期,周/月由日线聚合) |
| `true` | `1m` / `5m` / `15m` / `30m` / `1h` / `4h` + 日/周/月(分钟档走 `historical-chart/*`) |

**能力表与行为必须一致**:caps 声明了的周期一定取得到;caps 没声明的周期由核心在
校验层挡掉(`venue fmp 不支持周期 60`),不会先出现在菜单里、点下去才报错。

⚠️ **`intraday` 是注册期数据**。配置字段本身仍是 volatile(在线改不重挂插件),但
manifest 不会跟着变:打开开关后,周期菜单要**重新加载插件**才会出现分钟档。这是
刻意的取舍 —— 旧版为了「在线打开开关就出现」而恒声明全集,代价是免费用户的菜单里
有一档点了只得到 not-covered;现在换成「菜单永远是真的,换档要重载」,注册日志与
这里都写明这件事。

免费订阅的配额是 **250 请求/天**。`intraday: false` 时分钟周期根本不在 caps 里,
核心在调用 provider 之前就拒绝,一个字节都不会发到 FMP —— 所以关着的部署不会因为
自选轮询而烧配额。`intraday: true` 但订阅不够时,`historical-chart/*` 会回 402,
本包把它折成一句「FMP 盘中 K 线需要付费订阅」。

⚠️ 图表的**新建默认周期是 `60`**(核心的默认文档),所以 `intraday: false` 时第一
次点开 FMP 标的会得到一句「venue fmp 不支持周期 60」—— 在图表头部把周期切到 **1D**
即可。这不是缺省配置的 bug:核心不会替用户改周期,而 FMP 的日线(它免费档唯一交付
的东西)本来就该由用户明确选择。

盘中响应的 `date` **不带时区**。本包按 **America/New_York** 解释(证据:FMP 文档
的示例里,4 小时周期第一根是 `09:30:00`、30 分钟周期有 `13:00:00` —— 若按 UTC 读,
两者都会落在开盘前)。夏令时按美国规则换算(3 月第二个周日 / 11 月第一个周日),
不依赖 ICU。

## 契约

实现上仍是三个面（取数 / 湖 / 详情），注册时是**一份 manifest 的三个切面**
（`history` / `lake` / `detail`），各自失败开放：

```ts
// 行情 / 目录
interface Venue {
  id: 'fmp'; provider: 'fmp';
  timeframes: ['D', 'W', 'M'] | ['1','5','15','30','60','240','D','W','M']; // getter
  maxLimit: 5000;
  accepts(ticker): boolean;
  bars(query, ports): Promise<FeedBar[]>;    // 日线 / 聚合 / 盘中
  symbols(ports): Promise<VenueSymbol[]>;    // 全量名录 → 活跃榜
  classifyError(error): 'rate-limited' | 'not-covered' | 'upstream-error' | undefined;
}

// 行情湖(历史)
interface BarSource {
  id: 'fmp'; marketTypes: ['stock']; kinds: ['trade'];
  listInstruments(): Promise<InstrumentFile[]>;
  fetchBars(request): Promise<BarPage>;      // 只承诺 1d
}

// 标的详情
interface DetailProvider {
  id: 'fmp:detail';
  accepts({ venue, ticker }): boolean;
  profile(query, ports): Promise<DetailResult<ProfileDocument>>;
  news(query, ports): Promise<DetailResult<NewsFeed>>;
  // 没有 depth
}
```

插件只向 `ctx.invest.provideVenues` 注册一份 manifest:

```ts
ctx.effect(
  () => ctx.invest.provideVenues(fmpManifests({ auth, intraday })),
  'fmp:venues',
);
```

`catalog` / `history` / `lake` / `detail` 都是这份 manifest 的切面 —— 没有第二张
注册表。注册包在 `ctx.effect` 里，卸载与失败回滚都由它管。

`dsh-invest` 只在 `peerDependencies`——**绝不**进 `dependencies`,否则 profile 里会装出
第二份核心(两份注册表、两套状态)。`@deepseek-ai/schemastery` 是 `Config` 的运行时
依赖,同样走 peer(由宿主解析),构建时留成外部 import。

## 失败怎么读

| 现象 | 含义 | 用户动作 |
|---|---|---|
| `FMP 缺少 API Key…` | 三级来源都没有值 | 填 `apiKey` / `apiKeyEnv`,或设环境变量 |
| `FMP 认证失败(HTTP 401):API Key 无效。` | Key 拼错/被吊销 | 换 Key |
| `…FMP 免费订阅不覆盖它(HTTP 402)…` | 这个标的或名单要付费 | 换标的 / 升级订阅 |
| `FMP 盘中 K 线需要付费订阅(HTTP 402)…` | 打了盘中周期 | 切到 1D/1W/1M,或升级订阅 |
| `FMP 限速(HTTP 429)…` | 撞到配额/分钟限速 | 等一会;湖驱动会退避 |

## 开发

```bash
pnpm --filter dsh-invest-provider-fmp run check:all   # build → typecheck → check → verify:pack → test
```

真实端点的快速自检(会消耗配额):

```bash
FMP_API_KEY=… node -e "
import('./lib/index.js').then((m) => console.log(Object.keys(m)));
"
```

## 许可

MIT。数据来自 Financial Modeling Prep 的公开 API,使用前请自行确认其服务条款与
配额;本包与 FMP 没有隶属或合作关系。详见 `THIRD-PARTY-NOTICES.md`。
