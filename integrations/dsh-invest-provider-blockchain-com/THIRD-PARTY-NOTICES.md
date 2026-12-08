# 第三方声明 / Third-Party Notices

本包**不包含**任何第三方代码：

| 角色 | 有没有第三方代码进包 | 说明 |
|---|---|---|
| `lib/index.js` | **没有** | 自包含 ESM；只用标准库的 `URL` 拼查询串 |
| `dsh-invest` | **没有** | 只有 `import type`，构建期被擦除；运行期由宿主提供 |
| 构建期 | 不适用 | `esbuild` / `typescript` / `vitest` 都是 `devDependencies`，不进包 |

## 数据来源

数据来自 Blockchain.com 的公开链上接口：

- `https://api.blockchain.info/stats`
- `https://api.blockchain.info/charts/{chart}?timespan=<窗口>&format=json`

本包只读取其中的统计字段与图表点（`{x: epoch 秒, y: number}`），折成自己的载荷形状；
读数一律是上游原值，不做单位换算。

本包与 Blockchain.com **没有**隶属或合作关系，也不代表其认可本项目。

使用前请注意：

- 上游没有对本包的 SLA 承诺，端点或字段可能变化；本包对形状的假设由 `tests/`
  钉住（fixture 是 2026-11-28 的真实响应片段），上游一改就会在测试里先红；
- 这是**借用的公开端点**：本包声明 `stats` 5 分钟、`chart` 1 小时的轮询下限，
  请不要高频抓取或再分发；
- 链上数据是历史事实，不构成投资建议。

## 与核心的许可边界

核心 `dsh-invest` 是 MIT。本包也是 MIT。`dsh-invest` 只作为 `peerDependencies`
被引用，不随本包分发。


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
