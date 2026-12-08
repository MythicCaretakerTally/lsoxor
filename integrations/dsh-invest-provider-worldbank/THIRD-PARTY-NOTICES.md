# 第三方声明 / Third-Party Notices

- **xlsx (SheetJS Community Edition)** — Apache-2.0。只用来读 World Bank 的 OOXML
  `CMO-Historical-Data-Monthly.xlsx`；由运行期依赖 `dsh-invest-shared` 提供
  （其中编译进了 SheetJS 0.20.3），本包不打包解析器。上游文件是公开的商品价格月报；
  本包不重新分发该文件。

本包**不包含**任何第三方代码：

| 角色 | 有没有第三方代码进包 | 说明 |
|---|---|---|
| `lib/index.js` | **没有** | 自包含 ESM；SheetJS 由运行期依赖 `dsh-invest-shared` 提供 |
| `dsh-invest` | **没有** | 只有 `import type`，构建期被擦除；运行期由宿主提供 |
| 构建期 | 不适用 | `esbuild` / `typescript` / `vitest` / `xlsx` 都是 `devDependencies`，不进包 |

## 数据来源

数据来自 World Bank 的 Commodity Markets 月度价（Pink Sheet）：

- 页面：`https://www.worldbank.org/en/research/commodity-markets`
- 文件：`https://thedocs.worldbank.org/en/doc/<hash>-0050012026/related/CMO-Historical-Data-Monthly.xlsx`

**World Bank 是发布方**，价格汇编自市场报价（交易所结算价、拍卖价与评估机构报价等），
月度、名义美元；另有 2010=100 的指数页签。本包只读取 `Monthly Prices` 与
`Monthly Indices` 两个页签的月份与数值，折成自己的载荷形状。

本包与 World Bank Group **没有**隶属或合作关系，也不代表其认可本项目。

## 引用要求

上游数据以 **CC BY 4.0** 发布（[Data Access and Licensing](https://datacatalog.worldbank.org/public-licenses)）：
转载请**署名**并**说明改动**。使用这些数据时请带上：

> Source: World Bank Commodity Price Data (The Pink Sheet), World Bank.

## 上游的可用性

- 上游没有对本包的 SLA 承诺：文件地址里的 doc hash、页签名、表头行数都可能变化。
  本包对形状的假设由 `tests/` 钉住（fixture 是现场构造的小工作簿，形状照 2026-11 的真实
  文件），上游一改会在真实读取时先出现 `upstream-error`。
- 这是**借用的公开文件**：本包声明 6 小时的轮询下限（上游每月更新一次），请不要高频
  抓取或再分发原始文件。
- 商品价格是历史统计，不构成投资建议。

## 与核心的许可边界

核心 `dsh-invest` 是 MIT。本包也是 MIT。`dsh-invest` 只作为 `peerDependencies`
被引用，不随本包分发。


---

📡 daily picks: [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
