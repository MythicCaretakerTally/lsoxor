# 第三方声明 / Third-Party Notices

本包**不包含**任何第三方代码：

| 角色 | 有没有第三方代码进包 | 说明 |
|---|---|---|
| `lib/index.js` | **没有** | 自包含 ESM；只用标准库的 `URL`、`URLSearchParams` 与字符串处理 |
| `dsh-invest` | **没有** | 只有 `import type`，构建期被擦除；运行期由宿主提供 |
| 构建期 | 不适用 | `esbuild` / `typescript` / `vitest` 都是 `devDependencies`，不进包 |

## 数据来源

数据来自 **42.space** 的公开只读 REST API（文档标注 Alpha）：

```text
https://rest.ft.42.space/api/v1/markets
https://rest.ft.42.space/api/v1/markets/{market_address}
https://rest.ft.42.space/api/v1/market-data/ohlc
https://rest.ft.42.space/api/v1/market-data/prices
```

这些端点 2026-12-14 实测免认证可读（用 curl 取过 markets 与 ohlc）。本包只读目录、
价格 K 线、当前价格与市场记录，折成 dsh-invest 的 K 线 / 报价 / 简况形状；
**不实现下单**，也不读、不存任何凭据。

使用前请注意：

- 上游 API 仍是 Alpha，端点或字段形状可能变化；本包对形状的假设由 `tests/` 钉住，
  上游一改会在测试里先红；
- 这是公开读端点：目录一次读 3 页，报价按市场一次最多 50 个 token。请不要高频抓取
  或再分发整份历史；
- 42.space 的结果代币价格不是固定 1 美元合约的概率；本包按原始价格交付，展示单位由
  核心按报价币种呈现。
