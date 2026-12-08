# 第三方声明 / Third-Party Notices

本包**不包含**任何第三方代码：

| 角色 | 有没有第三方代码进包 | 说明 |
|---|---|---|
| `lib/index.js` | **没有** | 自包含 ESM；只用标准库的 `URL`、`URLSearchParams` 与字符串处理 |
| `dsh-invest` | **没有** | 只有 `import type`，构建期被擦除；运行期由宿主提供 |
| 构建期 | 不适用 | `esbuild` / `typescript` / `vitest` 都是 `devDependencies`，不进包 |

## 数据来源

数据来自 **Kalshi** 的公开行情 API：

```text
https://api.elections.kalshi.com/trade-api/v2/markets
https://api.elections.kalshi.com/trade-api/v2/markets/{ticker}
https://api.elections.kalshi.com/trade-api/v2/series/{series}/markets/{ticker}/candlesticks
```

这些端点 2026-11-28 实测免认证可读（`GET /exchange/status` 也是 200）。本包只读目录、
60 分钟概率 K 线与单市场记录，折成 dsh-invest 的 K 线 / 报价 / 简况形状；
**不实现下单**，也不读、不存任何凭据（`KALSHI-ACCESS-*` 一个都不碰）。

使用前请注意：

- 上游没有对本包的 SLA 承诺，端点或字段形状可能变化；本包对形状的假设由 `tests/`
  钉住（fixture 取自 2026-11-28 的真实响应），上游一改就会在测试里先红；
- 这是**借用的公开端点**：目录一次读 3 页、报价一次最多 10 个并发。请不要高频抓取
  或再分发整份历史；
- Kalshi 的行情是概率（0–1 的美元价），不是投资建议；
- `Kalshi` 是 Kalshi 的商标；本包只引用这个名字来标识数据，与 Kalshi **没有**隶属、
  代理或背书关系，也不代表其认可本项目。

## 与核心的许可边界

核心 `dsh-invest` 与本包都是 MIT。核心只作为 `peerDependencies` 引用，不随本包分发；
本包零运行期依赖。


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
