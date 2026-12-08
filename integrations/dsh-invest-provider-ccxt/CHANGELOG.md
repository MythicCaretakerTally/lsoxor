# Changelog

## [Unreleased]

- **`ccxt` 改为运行期依赖**：从可选 peer（`peerDependenciesMeta.ccxt.optional`）挪到
  `dependencies`。此前从 registry 装 workbench / 本包时不会带 ccxt，curated 六个仍会注册、
  但取数报 `Cannot find package 'ccxt'`，长尾一条也发现不了；现在装包即带 ccxt（约 11 MB
  下载、72 MB 解压）。仍用变量说明符动态加载，`lib/` 里没有 ccxt。

- `ccxt` 4.5.90 → 4.5.96：`ccxt.exchanges` 105 所（新增 `bit2me` / `interactivebrokers`，移除 `bydfi`）；版本范围仍是 `^4.5.90`。

- 湖驱动与 `lake.caps.calendars` 显式提供 24×7 交易日历（UTC 全天开市）。

- **执行器票据按市场分派**：`CcxtTicket` 只认 `perp`/`spot`，而 ccxt 执行器的 kind 是市场键
  （`linear-usdt`）—— USDT 永续与币本位一直落进最小表单，既没有盘口也没有 TP/SL。现在读
  执行器自带的 `marketType`（不从 id 拆），`spot` / `linear-*` / `prediction` 走通用票据，并把
  市场键当盘口的市场身份传下去（`linear-usdt` 带得住合约条款）；`inverse-*`（委托量是「张」）
  与 `fx` 仍用最小表单，但也显示盘口；账户条显示 `USDT 永续 / 现货 / 预测 / 外汇`。
- **提供商配置按会话工作区读 `.env`**：`read`/`write` 接收宿主给的 `workspaceRoot`，
  不再用进程 cwd。

- **ticker 补开高低与昨收**：`watchTicker` 的 `open/high/low/previousClose` 原样带进
  `StreamTicker`；字段缺失仍不补 0。
- **breaking:venue id 全部加上 ccxt 命名空间**。本包注册的每个 venue 现在都是
  `ccxt.<上游交易所 id>`(`ccxt.coinbase` / `ccxt.okx` / `ccxt.polymarket` …),执行器 id
  随之变成 `live:<venue>:<market>`。上游 id 只留在 provider 内部(加载 ccxt、拼请求、
  凭据环境变量)。旧图表/自选里的 `COINBASE:…` 需要重选标的(插件尚未发布,不做迁移)。
  这样同一平台的两个产品(预测市场 vs 永续)与两个插件服务同一交易所时,身份不会
  取决于注册顺序。
- 新增 curated 源 `ccxt.polymarket`:Polymarket 永续(`linear-pusd`)。ccxt 里的
  `polymarket` 是永续站;预测市场由独立 provider 以 venue `polymarket` 注册。
  分隔符用 `.` 而不是 `:`:`VENUE:TICKER` 的冒号已经被符号本身用掉(永续 ticker 是
  `SP500/USD:PUSD`);核心的 venue id 规则因此允许 `.`。
- 诊断改走宿主 context 的 `ctx.logger`（缺席时 console 后备）；不再直接写 console。

## 0.3.0 - 2026-11-16

- **凭据与配置交给 provider**：curated 交易所与执行器改用 `ctx.invest.credentialStore`（官方凭据域 + `<EXCHANGE>[_TESTNET]_API_KEY/_API_SECRET` 兜底）。发现完成后**每个** ccxt 交易所都会注册 `ccxt-<exchange>` 配置，可在「设置 → 提供商配置」的选择器里找到（带搜索；已配置的排前面并默认折叠），把全局 API Key 写进官方凭据域，覆盖启动环境。

- 增加 `locale/en.json` 与 `locale/zh.json`:插件页「包含的组件」里这一行的开关标题与
  说明改成可读文案(缺元数据时 DSH 会回退成包名)。

- **标的详情盘口**：新增 `ccxt:depth` provider，用 ccxt unified
  `fetchOrderBook` 给 curated 与运行时发现的长尾交易所供五档；venue 即交易所 id，
  `accepts` 只认已发现交易所的 unified symbol。空盘口返回成功 + `note`，未发现的
  venue / 没有该 symbol 为 `not-covered`，429 为 `rate-limited`，其余上游错误为
  `upstream-error`，ccxt 不可用为 `unavailable`；不提供 `news` / `profile`。
  出站仍走宿主 `ports.fetchJson`，不新增网络依赖。e2e 用 mock ccxt 点出
  `s14-ccxt-depth`。
- 声明加密标的图标模板 `{base}`。


## 0.2.0

- **真实 ccxt 与 E2E**:devDependency 钉 `ccxt@4.5.90`(104 所),新增 104 所真实构造
  矩阵;E2E 用 `DSH_INVEST_CCXT_MODULE` 注入 mock,Playwright 真实点击+截图覆盖
  ccxt 图表、交易所 Key、账户卡与下单。
- **真实公网烟测**:新增 `scripts/network-smoke.mjs`，对 104 所逐个 `loadMarkets` +
  `fetchOHLCV`，产出 `artifacts/ccxt-network/report.json`（本机 19 ok / 71 fail /
  14 skip；失败绝大多数是出网超时/403，不是代码异常）。
- **真实 ccxt 出站修复（关键）**:之前把 `fetch` 覆盖成两参函数，而 ccxt 的
  `fetch` 是四参方法；所有真实请求都把 `'GET'` 当成 init 展开。现在改用 ccxt 的
  `fetchImplementation`（两参 WHATWG）注入核心出站面。真实 Gate 已能取 6670 个市场
  与 K 线，真实公网图表 e2e 通过。
- **真实公网图表扩展到 Coinbase / Hyperliquid**:本机直连超时,但 E2E 通过
  `HTTP_PROXY` 写进全局代理设置后可取数;三个交易所的图表 e2e 全部通过。
- **E2E 扩展**:新增 CCXT 自选故事（gate:BTC/USDT → GATE 图表）、真实 Gate 图表
  （API 播种，绕过 Vela 导入 worker）、挂单撤销/对账/资金费率断言；`e2e:lake` 加入
  ccxt gate 驱动，验证回填真的落盘。
- **`from=0` 健壮性**:图表首屏可能请求 `from=0`；Gate 会把它当成「一万根以前」
  拒绝。venue 现在对 `from<=0` 不传 `since`，按 limit 取最近 N 根。
- **执行器工厂注册修正**:执行器工厂必须用 `registerFactory`;之前误用
  `register` 让 `/executors` 只有 id、没有 modes,交易账户页看不到 ccxt 提供商。

- **覆盖 ccxt 的全部交易所**:curated 五个(Coinbase / Hyperliquid / OKX / Bybit /
  Kraken)之外,其余 99 个在 `import('ccxt')` 成功后由 `discoverExchangeIds()` 运行时
  发现并注册成长尾源。**不做静态排除**:`binance` 与原生插件撞 id 时由注册表逐条
  拒绝(运行时让位),`binanceusdm` / `coinbaseexchange` 等全部保留。
- **长尾源是尽力而为**:`market: 'any'` 按 ccxt 市场表过滤标的,`type` 由每个市场
  自己决定;不参与动态选股,避免一次筛股打 100 个端点。
- **注册逐条隔离**:一条源撞车只让那一条缺席,不会废掉同批其它源。
- 长尾只走宿主路由;浏览器直连 provider 仍只有 Coinbase / Hyperliquid。
- **M4 交易执行器**:每个交易所 × 市场一个工厂(`ccxt:<id>:spot` / `:perp`),
  覆盖 place / orderStatus / openOrders / cancel / snapshot / funding / reconcile /
  probe;限价未成交返回挂单、成交返回流水;perp 先设杠杆;testnet 走沙箱。
- **M3 交易所 Key**:每个交易所一个通用 `ExchangeAdapter`；凭据字段来自
  `requiredCredentials`，probe 用 `loadMarkets`/`fetchBalance` 判行情与账户，
  cards 派生 spot/perp 账户卡与数据源卡，testnet 由 `has.sandbox` 决定。
- **M2 行情湖**:每个 `has.fetchOHLCV` 的交易所注册一条 `BarSource`(spot/perp),
  名录来自 ccxt markets、K 线走 `fetchOHLCV`、权重来自 `rateLimit`、错误三分类;
  湖符号用 percent-encoding 保证路径安全。
- **M1 能力对齐**:发现阶段读 ccxt 的 `has` / `timeframes` / `requiredCredentials`;
  周期表按交易所映射,`has.fetchOHLCV=false` 的源周期表为空;错误按
  `rate-limited` / `not-covered` / `upstream-error` 三分类;启用 ccxt 限速;
  标的表在 `precisionMode` 可判定时带 `mintick`。

## 0.1.0

- 首个版本:curated 五个源(Coinbase / Hyperliquid / OKX / Bybit / Kraken)的公开 K 线、
  Hyperliquid WS 推送与浏览器直连 provider;ccxt 动态加载、零运行期依赖。
