# 第三方声明 / Third-Party Notices

本包**不包含**任何第三方代码，也没有运行期 npm 依赖：

| 角色 | 有没有第三方代码进包 | 说明 |
|---|---|---|
| `lib/index.js` | **没有** | 自包含 ESM；`dsh-invest` 只有 `import type`，构建期被擦除 |
| 构建期 | 不适用 | `esbuild` 是 `devDependencies`，只在构建时跑 |

## 数据来源

数据来自东方财富的公开端点：`push2his.eastmoney.com` 的 `kline/get`（K 线）与
`push2.eastmoney.com` 的 `clist/get`（场内 ETF 目录）。本包与东方财富没有隶属或
合作关系，也不代表东方财富认可本项目。

这些端点属于**借用的公开接口**：

- 没有 SLA，不保证可用性、实时性或响应形状的稳定性；
- 使用前请自行确认服务条款与当地法律；不要把本包用于商业再分发或高频抓取；
- 上游返回 `429` 时核心会折成 `rate-limited`，本包不自带限速器。

## 与核心的许可边界

核心 `dsh-invest` 是 MIT。本包也是 MIT。`dsh-invest` 只作为 `peerDependencies`
被引用，不随本包分发。


---

📡 daily picks: [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
