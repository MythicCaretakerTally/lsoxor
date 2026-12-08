# Changelog

## [Unreleased]

- 诊断改走宿主 context 的 `ctx.logger`（缺席时 console 后备）；不再直接写 console。

## 0.1.0 - 2026-11-16

- 增加 `locale/en.json` 与 `locale/zh.json`:插件页「包含的组件」里这一行的开关标题与
  说明改成可读文案(缺元数据时 DSH 会回退成包名)。

- 新增标的详情 provider `coingecko:profile`:给加密标的的
  「简况」tab 提供币种概况(名称 / 代码 / 市值排名 / 创世日期 / 分类)、币种简介
  (`description.en`,去 HTML 的纯文本)、市场行情(最新价 USD / 24h涨跌 / 市值 /
  24h成交额 / 流通量 / 总量)与相关链接(官网 / 区块链浏览器,只留 http(s))。
- **只做 profile**:CoinGecko 的 News 端点是 PRO,公开 API 不返回新闻,本包不抓
  页面也不伪造;盘口不属于币种资料,由加密交易所 provider 负责。
- 交易对归一:支持 `BTCUSDT` / `BTC/USDT` / `BINANCE:BTCUSDT`,去掉
  `USDT` / `USDC` / `FDUSD` / `BTC` / `ETH` / `EUR` 等报价后缀与 `1000` / `1M`
  合约乘数;拒绝 A 股六位代码、`AAPL`、`700.HK`。
- 取数两跳:`/api/v3/search?query=<base>` → `/api/v3/coins/<id>`;搜索与资料
  各缓存 10 分钟,失败不写缓存。
- API Key **可选**:不配走公共端点;配了作为 `x-cg-demo-api-key` 请求头发送。
  值只从配置明文 / 凭据域 / 启动环境取,不进 URL、不进日志。
- 失败分类:404/空结果 → `not-covered`,401/403 → `unavailable`,429 →
  `rate-limited`,5xx/网络 → `upstream-error`;一次都不抛。


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
