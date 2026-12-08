# 第三方声明 / Third-Party Notices

本包**不包含**任何第三方代码：

| 角色 | 有没有第三方代码进包 | 说明 |
|---|---|---|
| `lib/index.js` | **没有** | 自包含 ESM；只用标准库的 `URL` 拼 NY Fed 的查询串，H.15 的查询串手拼 |
| `dsh-invest` | **没有** | 只有 `import type`，构建期被擦除；运行期由宿主提供 |
| 构建期 | 不适用 | `esbuild` / `typescript` / `vitest` 都是 `devDependencies`，不进包 |

## 数据来源

数据来自美国联邦储备系统的公开数据，两个端点：

- 美联储理事会 H.15（Selected Interest Rates）：
  `https://www.federalreserve.gov/datadownload/Output.aspx?rel=H15&series=bf17364827e38702b42a58cf8eaa3f78&…`
- 纽约联储市场利率 API（SOFR / EFFR）：
  `https://markets.newyorkfed.org/api/rates/{secured,unsecured}/{sofr,effr}/search.json`

两者都是美国政府机构的公开数据。本包只读取观测日与百分数利率（H.15 还读第 1 行的系列
描述，用来定位期限那一列），折成自己的载荷形状。

本包与美联储（Federal Reserve Board）、纽约联储（Federal Reserve Bank of New York）
**没有**隶属或合作关系，也不代表其认可本项目。

使用前请注意：

- 上游没有对本包的 SLA 承诺，CSV 的元数据行、表头或 API 的字段名可能变化；本包对形状的
  假设由 `tests/` 钉住（fixture 是 2026-11-28 的真实响应片段），上游一改就会在测试里先红；
- 这是**借用的公开端点**：本包声明 1 小时的轮询下限，请不要高频抓取或再分发；
- 利率数据是历史事实，不构成投资建议。

## 与核心的许可边界

核心 `dsh-invest` 是 MIT。本包也是 MIT。`dsh-invest` 只作为 `peerDependencies`
被引用，不随本包分发。


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
