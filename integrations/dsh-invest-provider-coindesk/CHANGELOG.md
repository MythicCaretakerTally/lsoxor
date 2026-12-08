# Changelog

## [Unreleased]

- 诊断改走宿主 context 的 `ctx.logger`（缺席时 console 后备）；不再直接写 console。

## 0.1.0 - 2026-11-16

- 增加 `locale/en.json` 与 `locale/zh.json`:插件页「包含的组件」里这一行的开关标题与
  说明改成可读文案(缺元数据时 DSH 会回退成包名)。

- 首个版本:新增详情 provider **`coindesk:news`**
  (`priority 40`),只提供 `news`。
- 数据来自 CoinDesk 公开 RSS(`/arc/outboundfeeds/rss`,免 Key、无配置):
  标题(CDATA)、链接、`pubDate`、描述(去 HTML、截 200 字)、`guid`。
- 标的支持 `BTCUSDT` / `BTC/USDT` / `BINANCE:BTCUSDT` 三种写法;标题按 base
  代码或常用别名(`BTC` / `Bitcoin` / `XBT` …)不区分大小写匹配。
- 命中 0 条返回 `not-covered`,让核心继续回退到 Binance 公告 / The Block;
  404 / 429 / 5xx 分别折成 `not-covered` / `rate-limited` / `upstream-error`,
  永不抛错。`limit` 夹在 1–50;`cursor` 忽略,没有 `nextCursor`。
- 不实现 `profile` / `depth`:加密没有公司 F10,CoinDesk 也没有盘口。
