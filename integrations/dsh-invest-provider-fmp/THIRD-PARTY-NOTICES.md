# 第三方声明 / Third-Party Notices

本包**不包含**任何第三方代码:

| 角色 | 有没有第三方代码进包 | 说明 |
|---|---|---|
| `lib/index.js` | **没有** | 自包含 ESM;`dsh-invest` 只有 `import type`,构建期被擦除 |
| `@deepseek-ai/schemastery` | **没有** | `Config` 的运行时依赖,构建时留成外部 import,由宿主解析 |
| 构建期 | 不适用 | `esbuild` 是 `devDependencies`,只在构建时跑 |

## 数据来源

数据来自 Financial Modeling Prep 的公开 HTTP API(`financialmodelingprep.com/stable`):
`historical-price-eod/full`(日线)、`historical-chart/*`(盘中)、`stock-list` /
`etf-list` / `most-actives` / `biggest-gainers` / `biggest-losers`(标的目录)。

本包与 Financial Modeling Prep **没有**隶属或合作关系,也不代表 FMP 认可本项目。

使用前请注意:

- 这是**需要 API Key** 的商业数据服务:免费档有配额(实测 250 请求/天)与代码覆盖
  限制,付费档的能力以 FMP 的订阅页为准;
- 上游没有对本包的 SLA 承诺,响应形状可能变化;本包对形状的假设由 `tests/` 钉住,
  上游一改就会在测试里先红;
- 不要把本包用于违反 FMP 服务条款的再分发或高频抓取。

## 与核心的许可边界

核心 `dsh-invest` 是 MIT。本包也是 MIT。`dsh-invest` 只作为 `peerDependencies`
被引用,不随本包分发。


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
