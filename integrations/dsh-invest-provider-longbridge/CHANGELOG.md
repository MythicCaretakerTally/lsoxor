# Changelog

## [Unreleased]

- 新增静态目录切面 `catalog`：港股 / 美股换成 HKEX + Nasdaq Trader 全量名单（港股去前导零、美股带 `.US`），新加坡仍为 12 条种子。

- **提供商配置按会话工作区读 `.env`**：`read`/`write` 接收宿主给的 `workspaceRoot`，
  不再用进程 cwd。

- 接入官方 `longbridge` SDK 的 `QuoteContext`：`ticker` / `orderbook` / `trades`
  走 `setOnQuote/setOnDepth/setOnTrades` + `subscribe`；SDK 作为运行期依赖外置，
  由包管理器安装（原生 `.node` 不进 bundle）。
- 私有推送：SDK `TradeContext` 的 `TopicType.Private` 接 `orders` / `myTrades`；
  成交按 `executedQuantity` 增量发。`balance` / `positions` 没有推送，建连时发
  快照并 30s 刷新。
- 诊断改走宿主 context 的 `ctx.logger`（缺席时 console 后备）；不再直接写 console。

## 0.2.0 - 2026-11-16

- **凭据交给 provider**：执行器与适配器改用 `ctx.invest.credentialStore`，`LONGBRIDGE_APP_KEY/APP_SECRET/ACCESS_TOKEN` 只作默认值；核心不再保存 `credentials.json`。

- 增加 `locale/en.json` 与 `locale/zh.json`:插件页「包含的组件」里这一行的开关标题与
  说明改成可读文案(缺元数据时 DSH 会回退成包名)。

- 新增标的详情 provider `longbridge:stock`(港股/美股/新加坡)。
  - `depth`:官方 `/quote/depth` 五档(按位置序,不补 0)+ `/quote/quotes` 快照;
    时区按市场后缀,涨跌由最新价与昨收算;两个请求并行、互不拖累。
  - `news`:`/v1/content/{symbol}/news` 的标题/摘要/发布时间/外链(只留 http(s))。
  - `profile`:`/v1/quote/comp-overview` 的公司概况与发行上市两段;上游没有行业字段,
    因此不造「行业」一行。
  - 缺凭据 → `unavailable` 并指路环境变量;429 → `rate-limited`;不认识的标的 →
    `not-covered`;都不抛。
- 按市场后缀声明交易时钟（HK / US / SG）与 2026 年各市场休市日；声明 `requiresApiKey`。


## 0.1.0

- 首个版本:把长桥(Longbridge)接进 dsh-invest 的微内核。
  - 行情:`longbridge` 港股/美股 K 线 venue(HTTP history-candlesticks)。
  - 交易:`longbridge` 执行器(下单/查单/撤单/账户快照/挂单/对账/探测),
    实盘与模拟盘(`testnet` 档)共用一套 REST。
  - 交易所适配器:`longbridge`(Key → 账户卡)。
  - 浏览器半:登记 `LONGBRIDGE` 的图表周期表。
- 当时零运行期依赖:HMAC-SHA256 签名走 `node:crypto`（0.3 起行情推送改用 SDK）。
