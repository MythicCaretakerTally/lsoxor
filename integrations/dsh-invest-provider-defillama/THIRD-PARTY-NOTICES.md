# 第三方声明 / Third-Party Notices

本包**不包含**任何第三方代码：

| 角色 | 有没有第三方代码进包 | 说明 |
|---|---|---|
| `lib/index.js` | **没有** | 自包含 ESM；只用标准库的 `URL` / `encodeURIComponent` |
| `dsh-invest` | **没有** | 只有 `import type`，构建期被擦除；运行期由宿主提供 |
| 构建期 | 不适用 | `esbuild` / `typescript` / `vitest` 都是 `devDependencies`，不进包 |

## 数据来源

数据来自 DeFiLlama 的公开 API：

- `https://api.llama.fi/v2/chains`
- `https://api.llama.fi/v2/historicalChainTvl/{chain}`
- `https://stablecoins.llama.fi/stablecoins?includePrices=true`

本包只读取链名、TVL、链 id、代币符号，以及稳定币的名称、符号、锚定类型、流通量与前一日
流通量，折成自己的载荷形状。数值与日期不做二次换算（只把 epoch 秒折成 UTC 日期）。

本包与 DeFiLlama **没有**隶属或合作关系，也不代表其认可本项目。

使用前请注意：

- 上游没有对本包的 SLA 承诺，端点的字段名与结构可能变化；本包对形状的假设由 `tests/`
  钉住（fixture 是 2026-11-28 的真实响应片段），上游一改就会在测试里先红；
- 这是**借用的公开端点**：三个 dataset 都声明 5 分钟的轮询下限，请不要高频抓取或再分发；
- 引用 DeFiLlama 数据时请遵守其站点上的署名与使用条款（本仓库未代为确认商用条款）；
- 数据是历史事实与聚合统计，不构成投资建议。

## 与核心的许可边界

核心 `dsh-invest` 是 MIT。本包也是 MIT。`dsh-invest` 只作为 `peerDependencies`
被引用，不随本包分发。
