# 第三方声明 / Third-Party Notices

本包**不包含**任何第三方代码：

| 角色 | 有没有第三方代码进包 | 说明 |
|---|---|---|
| `lib/index.js` | **没有** | 自包含 ESM；只用标准库的 `URL` / `URLSearchParams` 拼查询串 |
| `dsh-invest` | **没有** | 只有 `import type`，构建期被擦除；运行期由宿主提供 |
| 构建期 | 不适用 | `esbuild` / `typescript` / `vitest` 都是 `devDependencies`，不进包 |

## 数据来源

数据来自国际清算银行（BIS）的公开统计接口：

`https://stats.bis.org/api/v1/data/{flow}/{key}/all?format=csv`

BIS 的统计数据库是公开数据。本包只读取 `TIME_PERIOD` / `OBS_VALUE` 与区分序列的维度列，
折成自己的载荷形状。

本包与 BIS **没有**隶属或合作关系，也不代表其认可本项目。

使用前请注意：

- 上游没有对本包的 SLA 承诺，flow 名或维度取值可能变化；本包对形状的假设由 `tests/`
  钉住（fixture 是 2026-11-28 的真实响应片段），上游一改就会在测试里先红；
- 这是**借用的公开端点**：本包声明日频 1 小时、月/季频 6 小时的轮询下限，请不要高频
  抓取或再分发；
- 引用 BIS 数据时请遵循其署名要求；
- 统计序列是历史事实，不构成投资建议。

## 与核心的许可边界

核心 `dsh-invest` 是 MIT。本包也是 MIT。`dsh-invest` 只作为 `peerDependencies`
被引用，不随本包分发。
