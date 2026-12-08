# 第三方声明 / Third-Party Notices

本包**不包含**任何第三方代码：

| 角色 | 有没有第三方代码进包 | 说明 |
|---|---|---|
| `lib/index.js` | **没有** | 自包含 ESM；只用标准库的 `URL` / `URLSearchParams` 拼查询串、自己的引号感知 CSV 拆分 |
| `dsh-invest` | **没有** | 只有 `import type`，构建期被擦除；运行期由宿主提供 |
| 构建期 | 不适用 | `esbuild` / `typescript` / `vitest` 都是 `devDependencies`，不进包 |

## 数据来源

数据来自欧洲央行（European Central Bank）的公开统计端点：

`https://data-api.ecb.europa.eu/service/data/{flow}/{key}?format=csvdata`

本包只读取 `TIME_PERIOD`（时间）与 `OBS_VALUE`（百分数）两列，以及 series key 本身
（当 `reading.id` 用）。SDMX 的其余维表列与描述性字段一概不进载荷。

本包与欧洲央行（ECB）**没有**隶属或合作关系，也不代表其认可本项目。

使用前请注意：

- 上游没有对本包的 SLA 承诺，series key 或列名可能变化；本包对形状的假设由 `tests/`
  钉住（fixture 是 2026-11-28 的真实响应片段），上游一改就会在测试里先红；
- 这是**借用的公开端点**：本包把日频声明成 1 小时、月频 6 小时一读，请不要高频抓取
  或再分发；
- 收益率曲线与 HICP 是统计口径的历史数据，关键利率是阶梯值；都不构成投资建议。

## 与核心的许可边界

核心 `dsh-invest` 是 MIT。本包也是 MIT。`dsh-invest` 只作为 `peerDependencies`
被引用，不随本包分发。


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
