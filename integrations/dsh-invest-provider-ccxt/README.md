# dsh-invest-provider-ccxt

DSH 应用插件:用 [CCXT](https://github.com/ccxt/ccxt) 把多个加密交易所的公开 K 线
注册进 [`dsh-invest`](../../packages/dsh-invest) 的微内核。

它是微内核拆分后的**第二个**应用插件 —— 证明核心的接缝不只服务纯 REST 源:
CCXT 是有状态客户端(自己维护 markets、分页、节流),所以本包把每个交易所注册成
一份 manifest 的 `catalog` / `history` / `stream` / `lake` / `execution` / `detail`
切面,出站面仍由核心的 `EgressPort` 提供(代理/超时/上限一处生效)。

## 默认源

| venue | 上游交易所 | 市场 | 说明 |
| --- | --- | --- | --- |
| `ccxt.coinbase` | `coinbase` | 现货 | Coinbase USD 公开 K 线(原核心自带,现由 ccxt 提供) |
| `ccxt.hyperliquid` | `hyperliquid` | 永续 | Hyperliquid 永续公开 K 线 + WS 推送(原核心自带) |
| `ccxt.polymarket` | `polymarket` | 永续 | Polymarket 永续(`api.perpetuals.polymarket.com`)。**ccxt 里的 `polymarket` 是永续站**;预测市场由独立 provider 注册为 venue `polymarket` |
| `ccxt.okx` | `okx` | 现货 | OKX 公开 K 线 |
| `ccxt.bybit` | `bybit` | 现货 | Bybit 公开 K 线 |
| `ccxt.kraken` | `kraken` | 现货 | Kraken 公开 K 线 |

**venue id 一律是 `ccxt.<上游交易所 id>`**,分隔符是 `.`(不是 `:`):`VENUE:TICKER`
里的冒号已经被符号本身用掉(永续 ticker 是 `SP500/USD:PUSD`)。ccxt 是聚合器,它镜像的是上游的 id 空间;
venue id 是本插件的公共身份(图表标的的 provider 段、湖目录、执行器 id、自选条目),
必须由接入方拥有 —— 否则同一平台的两个产品(预测市场 vs 永续)与两个插件服务同一
交易所时,「谁注册成功」会变成加载顺序的函数。上游 id 只在 provider 内部用于加载
ccxt、拼请求与凭据环境变量(`COINBASE_API_KEY` 这类名字**不**带前缀)。

加一个交易所 = 在 `src/shared/descriptor.ts` 多一条记录;核心不用动。

### 覆盖范围:ccxt 的全部交易所

`ccxt.exchanges`(4.5.96 是 105 个)在插件启动后**运行时发现**:curated 六个先同步
注册,其余 98 个在动态 `import('ccxt')` 成功后逐个注册为长尾源(`market: 'any'`,
标的表按 ccxt 的市场类型过滤,`type` 由每个市场自己决定)。它们的 venue id 同样是
`ccxt.<上游 id>`;执行器 id 是 `live:<venue>:<market>`(如 `live:ccxt.coinbase:spot`),
与图表标的的 provider 段同一个身份。

- **跳过原生插件已覆盖的 id**:`binance` / `binanceusdm` / `binancecoinm` 不再由 ccxt
  注册(原生 `dsh-invest-provider-binance` 覆盖同一批市场)。这是**确定性的跳过**,
  不是「谁先注册谁赢」:否则插件加载顺序会决定原生 Binance 还是 ccxt 那一条缺席。
  其余交易所照常进入注册尝试。`binanceus` 是另一家交易所,保留。
- **失败隔离**:每条源在自己的 `ctx.effect(() => ctx.invest.provideVenue(manifest))` 里注册;
  一条撞车/校验失败只让那一条缺席(失败的那条不留下半条注册),不会把同批其它源一起废掉。
- **能力来自 ccxt 元数据**:发现阶段会实例化每个交易所、读 `has` / `timeframes` /
  `requiredCredentials`(不联网)。长尾源的周期表是 ccxt 认的档位;`has.fetchOHLCV`
  为 false 的交易所仍然注册,但周期表是空的 —— 取数会被明确判成 not-covered。
- **错误三分类**:ccxt 的限速/未知标的/不支持的能力(`NotSupported`)折成
  `rate-limited` / `not-covered`,其余 `upstream-error`;核心不再一律当成上游故障。
- **限速**:ccxt 构造时 `enableRateLimit: true`,按交易所自己的 rateLimit 节流。
- **标的精度**:`precisionMode` + `precision.price` 能安全换算时给 `mintick`。
- **行情湖**:每个 `has.fetchOHLCV` 的交易所注册一条 `BarSource`,服务它真实存在的
  marketType(`spot` / `linear-usdt` / `inverse-usd` …):`listInstruments` 按每条
  ccxt market 自己的 `linear`/`inverse`/`settle` 折成 `InstrumentFile`,`fetchBars` 走
  `fetchOHLCV`,权重来自 ccxt 的 `rateLimit`,错误折成 `rate-limit` / `transient` /
  `fatal`。湖里的符号是 `encodeURIComponent(unified symbol)`(路径安全,请求时解回)。
- **交易所 Key 适配器**:每个交易所注册一个 `ExchangeAdapter`。凭据字段来自 ccxt
  `requiredCredentials`(`apiKey` / `secret` / `password` / `uid` / `token`);`probe`
  用 `loadMarkets` 判行情、用 `fetchBalance` 判账户;`cards` 把可用能力折成 spot/perp
  账户卡与数据源卡;`venue` 把派生源变成 ccxt venue。`has.sandbox` 为真时才有 testnet。
- **交易执行器**:每个交易所 × 真实 marketType × 模式注册
  `live:ccxt:<id>:<marketType>` / `testnet:ccxt:<id>:<marketType>` 工厂;没有
  `has.sandbox` 的交易所只有 live。`place` 走 `createOrder`(限价未成交返回挂单,
  成交返回流水;衍生品先 `setLeverage`),
  `orderStatus` 走 `fetchOrder`,`openOrders`/`cancel` 走 `fetchOpenOrders`/`cancelOrder`,
  `snapshot` 现货走 `fetchBalance`+`fetchTicker`、永续走 `fetchPositions`,
  `funding` 走 `fetchFundingRate`,`reconcile`/`probe` 走 `fetchBalance`。
  与 adapter 的 `executorIds` 用同一个拼法,账户卡指得到执行器。
- **长尾是尽力而为**:curated 六个有请求/解析测试,其余只保证「能注册、取数失败时
  给可读错误」。需要 API Key 的交易所会报凭据缺失,这是预期结果。
- **E2E(真实 DSH 页面点击+截图)**:`e2e/integrations/dsh-invest-provider-ccxt/` 的 mock 故事覆盖 ccxt 图表、
  交易所 Key 探针/卡片、账户与下单;`scripts/network-smoke.mjs` 对全部
  OHLCV-capable 交易所跑真实公网可达性报告。
- **功能缺口是下一阶段的目标**:交易执行器、交易所 Key 适配器、行情湖驱动、全量
  WS 推送、按交易所的能力元数据尚未做到与 Binance 接入等价 —— 见
  `docs/market/12-ccxt-parity.md`。
- **不做动态选股**:长尾源的 `dynamicScreen` 为 false,只有 curated 的现货源参与
  动态分组,避免一次筛股打 100 个端点。

`coinbase` / `hyperliquid` 只在 `ctx.invest.charts` 登记**周期表**,不注册浏览器直连
provider:数据一律走宿主的 `/data/:venue/*`(前端不取数、不直连交易所)。

## 标的详情（盘口）

本包通过每个 manifest 的 `detail` 切面注册一份 **`<venue>:detail`** provider
（`gate:detail`、`okx:detail` …），给「标的详情」的 `盘口` tab 供长尾加密交易所的五档：

- **只提供 `depth`**：调用 ccxt unified `fetchOrderBook` 取五档。加密没有统一的
  公司 F10 / 公告形状，所以 `news` / `profile` 不实现 —— 面板显示空态，不伪造资料。
- **认得谁**：图表 venue 就是 venue id(`ccxt.<上游 id>`)；curated 六个在 `apply` 时同步可用，
  其余长尾交易所要等运行时发现完成。还没发现的 venue 保持 `not-covered`，不猜。
- **符号**：长尾交易所的 ticker 本来就是 ccxt unified symbol（`BTC/USDT`）；
  Coinbase / Hyperliquid 的旧写法（`BTC-USD` / `BTC`）会先映射成 unified symbol。
- **出站**：仍走宿主 `ports.fetchJson`（`fetchImplOf` 换成 ccxt 的
  `fetchImplementation`），不新增任何网络依赖。
- **时间**：`DepthSnapshot.timezone` 固定 `UTC`；`asOf` 用交易所返回的盘口
  `timestamp`，缺失时退回取数时间，不编时间。
- **空/失败**：空盘口是**成功**结果 + `note`（面板画空梯子）；交易所没有该 symbol
  → `not-covered`；429 → `rate-limited`；其它上游错误 → `upstream-error`；ccxt
  装不上 → `unavailable`。零/负档位直接丢弃，**绝不补 0**。
- **让位专家源**：`priority: 200`，同一市场有原生 provider（如 Binance）时先选原生源。

单元测试注入假 ccxt 客户端，钉住 accepts / 映射 / 空盘口 / 429 / 5xx；e2e 用
`e2e/fixtures/mock-ccxt.mjs` 在真实 DSH 页面点出 `盘口` tab（截图 `s14-ccxt-depth.png`，
由 `e2e/packages/stock-detail` 的故事写进 `artifacts/e2e/results-<executorSessionId>/`，不进仓库）。

## 安装与 ccxt

```bash
pnpm add dsh-invest-provider-ccxt
```

`ccxt` 是**运行时依赖**(`dependencies`),装本包时一并装上(约 11 MB 下载、72 MB 解压)。
本包不静态 import 它:说明符是变量,ccxt 因此不被打进 `lib/`,E2E 也能用
`DSH_INVEST_CCXT_MODULE` 换成 mock 模块。

## 边界

- **ccxt 不烘焙进产物**:它写在 `dependencies`,但不静态 import,`lib/` 里没有它。
- **凭据由 provider 自己读写**:公开 K 线不需要 Key;适配器的 `probe`/`cards` 与执行器通过宿主注入的凭据面读写，默认实现把记录写进 DSH 官方凭据域，并读 `<EXCHANGE>[_TESTNET]_API_KEY` / `_API_SECRET` 作为默认值。本包不落盘、不日志凭据；curated 交易所还会在「设置 → 提供商配置」里注册一张全局 API Key 卡片（写入官方凭据域，覆盖环境变量）。
- **宿主半 + 浏览器半**:宿主注册 manifest;浏览器半只通过 `ctx.invest.charts` 登记周期表,不直连交易所、不打包 Vela 的 provider。

## 开发

```bash
pnpm --filter dsh-invest-provider-ccxt test
pnpm --filter dsh-invest-provider-ccxt check:all
```

测试注入一个假的 ccxt 客户端,不装 ccxt、不碰网络。

## License

MIT
