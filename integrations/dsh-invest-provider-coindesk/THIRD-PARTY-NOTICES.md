# 第三方声明 / Third-Party Notices

本包**不包含**任何第三方代码:

| 角色 | 有没有第三方代码进包 | 说明 |
|---|---|---|
| `lib/index.js` | **没有** | 自包含 ESM;`dsh-invest` 只有 `import type`,构建期被擦除 |
| 构建期 | 不适用 | `esbuild` 是 `devDependencies`,只在构建时跑 |

## 数据来源

数据来自 CoinDesk 的公开 RSS:
`https://www.coindesk.com/arc/outboundfeeds/rss`(标题、链接、发布时间、摘要)。

本包与 CoinDesk **没有**隶属或合作关系,也不代表 CoinDesk 认可本项目。

使用前请注意:

- RSS 是**通用加密市场新闻**,不是交易所公告,也不是按标的的新闻 API;
- 上游没有对本包的 SLA 承诺,响应形状/条数/可用性可能变化;本包对形状的假设由
  `tests/` 钉住,上游一改就会在测试里先红;
- 不要把本包用于违反 CoinDesk 服务条款的再分发或高频抓取。

## 与核心的许可边界

核心 `dsh-invest` 是 MIT。本包也是 MIT。`dsh-invest` 只作为 `peerDependencies`
被引用,不随本包分发。


---

📡 daily picks: [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
