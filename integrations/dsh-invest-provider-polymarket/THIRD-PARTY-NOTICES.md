# 第三方声明 / Third-Party Notices

本包**不包含**任何第三方代码:

| 角色 | 有没有第三方代码进包 | 说明 |
|---|---|---|
| `lib/index.js` | **没有** | 自包含 ESM;`dsh-invest` 只有 `import type`,构建期被擦除 |
| 构建期 | 不适用 | `esbuild` 是 `devDependencies`,只在构建时跑 |

## 数据来源

数据来自 Polymarket 的公开 HTTP API:

- `gamma-api.polymarket.com/markets` —— 市场元数据(问题、outcome、CLOB token id、
  成交量、24h 涨跌、结算时间、结算规则);
- `clob.polymarket.com/prices-history` —— 每个 outcome 的概率序列(`{t, p}` 点)。

本包与 Polymarket **没有**隶属或合作关系,也不代表 Polymarket 认可本项目。

使用前请注意:

- 这是**公开但无 SLA** 的接口:限流、形状变化、单页上限(100)与
  `prices-history` 的 15 天窗口都是上游行为,本包按实测行为实现,并由 `tests/`
  钉住;上游一改就会先在测试里红;
- 本包只读行情,**不**签名、**不**下单、**不**触达钱包或私钥;
- 不要把本包用于违反 Polymarket 服务条款的再分发或高频抓取。

## 与核心的许可边界

核心 `dsh-invest` 是 MIT。本包也是 MIT。`dsh-invest` 只作为 `peerDependencies`
被引用,不随本包分发。


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
