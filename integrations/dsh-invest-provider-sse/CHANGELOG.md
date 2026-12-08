# Changelog

## [Unreleased]

- **新增 `sse:dragon-tiger`**：上交所「每日交易信息」（沪市龙虎榜），交易所一手口径。
  按上榜原因分小节，每行带指标列名与值、成交量、成交金额（万元）与买卖前五营业部；
  「连续三个交易日」小节多出异常期间。上游是纯文本行（`fileContents`），按行状态机解析；
  营业部分块头与表头都含「证券代码 / 证券简称」，必须**先认分块头**，否则席位永远挂不上
  （用例用 2026-12-03 的真实响应钉住了这条）。非交易日 `isTradeDate=false` → `not-covered`。

- **新增 `sse:margin-trading`**：上交所官方融资融券明细（按交易日全市场）。`date` 缺省
  往回找 5 天、`ticker` 过滤、`limit` 1–100；全市场按融资余额降序截断。服务端把单页压到
  2000 行，按 `pageHelp.total` 翻页并核对总数；`rqylje` 不披露时 `shortBalance` 为 `null`
  而不是 0；非交易日 `total = 0` 折 `not-covered`。东财 WAF 被封时这是独立的一手降级路径。

- **湖日历补齐 1990–2023 的沪深休市日（由指数日线反推），周末从 1990 生成到 2030**：全历史回填不会再在
  1990 年代以来的国庆/春节窗口上对每个标的取一次空页；湖驱动与 `lake.caps.calendars`
  都显式提供这份日历。

## 0.2.0 - 2026-11-16

- 增加 `locale/en.json` 与 `locale/zh.json`:插件页「包含的组件」里这一行的开关标题与
  说明改成可读文案(缺元数据时 DSH 会回退成包名)。

- 声明 A 股交易时钟（`Asia/Shanghai`，09:30–11:30 / 13:00–15:00）；并声明 2026 年沪深交易所休市日。


## 0.1.0

- 首个版本：注册 venue `sse`（上交所场内 ETF）。
- 目录：`commonQuery.do` 的「ETF 基金列表」分页（一页 100 条，串行读完），
  `type: etf`，只收沪市 ETF 代码段。
- K 线：`yunhq` 的 `dayk` 日线，`D / W / M`；周/月由日线按 ISO 周与自然月聚合。
- 带 Referer 请求（目录端点的硬门槛）；形状不对的 ticker 在请求前折成
  `not-covered`，不打上游。


---

📡 daily picks: [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
