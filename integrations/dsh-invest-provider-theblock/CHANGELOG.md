# Changelog

## [Unreleased]

- 诊断改走宿主 context 的 `ctx.logger`（缺席时 console 后备）；不再直接写 console。

## 0.1.0 - 2026-11-16

- 增加 `locale/en.json` 与 `locale/zh.json`:插件页「包含的组件」里这一行的开关标题与
  说明改成可读文案(缺元数据时 DSH 会回退成包名)。

- 新增标的详情 provider `theblock:news`：读取 The Block 的全站
  加密资讯 RSS（`https://www.theblock.co/rss.xml`），按标题匹配 base 资产
  （代码或全名别名），`limit` 收进 1–50，`cursor` 忽略、无 `nextCursor`。
  `NewsItem.source='The Block'`，`kind='news'`，外链只留 `http(s)`。
- 只在加密 venue 的加密交易对上生效（`BTCUSDT` / `BTC/USDT` /
  `BINANCE:BTCUSDT` 归一化到 `BTCUSDT`；拒绝 6 位 A 股、`700.HK`、`AAPL`）。
- 没有匹配项 → `not-covered`，让核心回退到下一个资讯 provider；404/410 →
  `not-covered`，429 → `rate-limited`，5xx/网络 → `upstream-error`，全部可重试且
  不抛。
- 零依赖解析 RSS 2.0：CDATA、命名/数字实体、HTML 去标签、摘要 200 字。
- 不需要 API Key，没有配置项，没有浏览器半。
