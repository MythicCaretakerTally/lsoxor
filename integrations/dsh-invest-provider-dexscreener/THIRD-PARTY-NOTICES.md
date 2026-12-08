# 第三方声明 / Third-Party Notices

本包**不包含**任何第三方代码：

| 角色 | 有没有第三方代码进包 | 说明 |
|---|---|---|
| `lib/index.js` | **没有** | 自包含 ESM；只用标准库的 `URL` / `URLSearchParams` 拼查询串 |
| `dsh-invest` | **没有** | 只有 `import type`，构建期被擦除；运行期由宿主提供 |
| 构建期 | 不适用 | `esbuild` / `typescript` / `vitest` 都是 `devDependencies`，不进包 |

## 数据来源

数据来自 DexScreener 的搜索接口：

`https://api.dexscreener.com/latest/dex/search?q=<关键词>`

本包只读取 chainId / dexId / 交易对地址、base 与 quote 的符号、`priceUsd`、
`priceChange.h24`、`volume.h24`、`liquidity.usd`、`fdv` 与 `url`，折成自己的载荷形状。

本包与 DexScreener **没有**隶属或合作关系，也不代表其认可本项目。

使用前请注意：

- **端点非官方**：没有文档承诺、没有 SLA、没有配额说明。上游可能改形状、限流或下线，
  本包对形状的假设由 `tests/` 钉住（fixture 是 2026-11-28 的真实响应片段）；
- 这是**借用的公开端点**：本包声明 30 秒的轮询下限，请不要高频抓取或再分发；
- 行情数据不构成投资建议。

## 与核心的许可边界

核心 `dsh-invest` 是 MIT。本包也是 MIT。`dsh-invest` 只作为 `peerDependencies`
被引用，不随本包分发。
