# 第三方声明 / Third-Party Notices

本包**不包含**任何第三方代码：

| 角色 | 有没有第三方代码进包 | 说明 |
|---|---|---|
| `lib/index.js` | **没有** | 自包含 ESM；只用标准库的 `URL` |
| `dsh-invest` | **没有** | 只有 `import type`，构建期被擦除；运行期由宿主提供 |
| 构建期 | 不适用 | `esbuild` / `typescript` / `vitest` 都是 `devDependencies`，不进包 |

## 数据来源

数据来自中国外汇交易中心（中国货币网）官网数据栏目公开发布的数据文件：

`https://www.chinamoney.com.cn/r/cms/www/chinamoney/data/currency/frr-chrt.csv`（FR 全市场回购定盘利率）
`https://www.chinamoney.com.cn/r/cms/www/chinamoney/data/currency/fdr-chrt.csv`（FDR 银银间回购定盘利率）

本包只读取日期与三个期限的定盘利率（FR001 / FR007 / FR014），折成自己的载荷形状；
不转载原始文件。

数据文件是官网栏目页 `https://www.chinamoney.com.cn/chinese/bkfrr/` 直接引用的静态资源，
无鉴权、按日更新。本包只做按日、按需、带缓存的读取（6 小时一次），不做批量回填。

本包与中国外汇交易中心**没有**隶属或合作关系，也不代表其认可本项目。


---

📡 Signals: [free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
