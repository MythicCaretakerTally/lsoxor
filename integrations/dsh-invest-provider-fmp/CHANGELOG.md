# Changelog

## [Unreleased]

- 新增 `fmp.fx` 外汇 venue：`stable/forex-list` 的 1551 个货币对，日 / 周 / 月 K 线（EOD + 本地聚合）；免费档的盘中端点回 402，因此不声明分钟周期。

- 湖切面显式提供美股交易日历（`lake.caps.calendars` 现在必填）。

- 诊断改走宿主 context 的 `ctx.logger`（缺席时 console 后备）；不再直接写 console。

## 0.2.0 - 2026-11-16

- 增加 `locale/en.json` 与 `locale/zh.json`:插件页「包含的组件」里这一行的开关标题与
  说明改成可读文案(缺元数据时 DSH 会回退成包名)。

- 新增标的详情 provider `fmp:stock`:美股「简况」走
  `stable/profile`(公司概况 / 公司简介 / 代码与识别),「资讯」走
  `stable/news/stock`(`cursor` 当页码透传)。**不提供盘口**:FMP 的 quote 只有
  一档 bid/ask,不拿它冒充五档。缺 Key → `unavailable`(指路凭据缝),402/404 →
  `not-covered`,429 → `rate-limited`,5xx/网络 → `upstream-error`;Key 只在请求头。
- 声明美股常规交易时钟（`America/New_York`，09:30–16:00；不猜盘前盘后；声明 2026 年 NYSE 休市日与 `requiresApiKey`）。


## 0.1.0

- 首个版本:注册 venue `fmp` 与 `fmp/stock` 日线驱动。
- 日线走 `stable/historical-price-eod/full`(UTC 日界),窗口按 ≤500 天**分块**读取:
  FMP 的大窗口响应(1000 天实测 9.6~13.5s)会撞上核心 10s 的单请求超时,分块后
  一次 1000 根的读取约 3~4s。湖驱动的 `limits.cost` 按块计费。周/月由日线按 ISO 周与
  自然月聚合;`quoteVolume = vwap × volume`(自选的成交额列)。
- 盘中走 `stable/historical-chart/*`(1/5/15/30 分钟与 1/4 小时),时间按
  `America/New_York` 解释(含美国夏令时规则)。周期表恒声明全集:注册表的
  `timeframes` 投影在注册时冻结,按 volatile 配置少声明会让「打开开关 + 刷新」
  看不到新周期。是否真的取数由请求时读 `intraday` 决定 —— 关着时**本地拒绝**,
  不烧免费配额,并给出「打开 intraday / 切到 1D」的可读说明。
- 标的目录两级读取:付费订阅的全量名录(`stock-list` + `etf-list`)优先,402 时
  自动降级到三个免费活跃榜;401 不降级(Key 无效时降级只会把同一个错误演三遍)。
- API Key 三级来源:配置明文 `apiKey`(逃生口)→ `ctx.credentials.resolve(apiKeyEnv)`
  → 启动环境;默认引用名 `FMP_API_KEY`。Key 只放在请求头,不进 URL、不进日志;
  缺 Key 折成一条可重试的失败说明。
- 湖驱动只承诺 `1d`,按「美股收盘最坏情况」21:00 UTC 之后才入库,避免把还在
  形成的日线写进历史。
- 形状不对的 ticker 在请求前折成 `not-covered`;402 就地解释成「换标的 / 换周期 /
  升级订阅」三种动作之一。


---

📡 daily picks: [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
