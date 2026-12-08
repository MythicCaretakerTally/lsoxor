# 第三方声明 / Third-Party Notices

本包**不包含**任何第三方代码：

| 角色 | 有没有第三方代码进包 | 说明 |
|---|---|---|
| `lib/index.js` | **没有** | 自包含 ESM；只用标准库的 `URL` 与字符串处理 |
| `dsh-invest` | **没有** | 只有 `import type`，构建期被擦除；运行期由宿主提供 |
| 构建期 | 不适用 | `esbuild` / `typescript` / `vitest` 都是 `devDependencies`，不进包 |

## 数据来源

数据来自 **Cboe Global Markets** 公开发布的指数历史文件：

`https://cdn-api.cboe.com/api/global/us_indices/daily_prices/{SYMBOL}_History.csv`

Cboe 是 VIX / VIX9D / VIX1D / VIX3M / VVIX / SKEW 等指数的管理人：这些指数由 Cboe
自己计算、自己发布，本包读取的是首发源。本包只读日期与 OHLC（VVIX / SKEW 只有收盘价），
折成 dsh-invest 的 K 线 / dataset 形状。

使用前请注意：

- 上游没有对本包的 SLA 承诺，端点或 CSV 表头可能变化；本包对形状的假设由 `tests/`
  钉住（fixture 取自 2026-11-28 的真实文件），上游一改就会在测试里先红；
- 这是**借用的公开端点**：本包声明 1 小时的轮询下限，请不要高频抓取或再分发整份历史；
- 指数日线是历史事实，不构成投资建议；
- `VIX`、`VVIX`、`SKEW`、`Cboe` 是 Cboe Global Markets 的商标；本包只引用这些名字来
  标识数据，与 Cboe **没有**隶属、代理或背书关系，也不代表其认可本项目。

## 与核心的许可边界

核心 `dsh-invest` 与本包都是 MIT。核心只作为 `peerDependencies` 引用，不随本包分发；
本包零运行期依赖。


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
