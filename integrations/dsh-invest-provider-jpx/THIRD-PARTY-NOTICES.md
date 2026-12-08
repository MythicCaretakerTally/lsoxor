# 第三方声明 / Third-Party Notices

本包**包含**的第三方代码由运行期依赖 **`dsh-invest-shared`** 提供，它把
**SheetJS Community Edition（`xlsx` 0.20.3，Apache License 2.0）** 编译进自己的
`lib/index.js`；本包不打包解析器，许可全文见该包的 `THIRD-PARTY-NOTICES.md`。

| 角色 | 有没有第三方代码进包 | 说明 |
|---|---|---|
| `lib/index.js` | **没有** | 自包含 ESM；SheetJS 由运行期依赖 `dsh-invest-shared` 提供 |
| `dsh-invest` | **没有** | 只有 `import type`，构建期被擦除；运行期由宿主提供 |
| 构建期 | 不适用 | `esbuild` / `typescript` / `vitest` / `xlsx` 都是 `devDependencies`，不进包 |

## 数据来源

数据来自 **日本取引所グループ（JPX）** 自己发布的公开渠道：

| 用途 | 端点 | 授权 |
|---|---|---|
| 上市名录 | `https://www.jpx.co.jp/markets/statistics-equities/misc/tvdivq0000001vg2-att/data_j.xlsx` | 公开下载，免 Key |
| 日线 | `https://api.jquants.com/v2/equities/bars/daily`（J-Quants） | 需注册；免费档延迟 12 周 |

J-Quants 是 JPX 的数据服务：行情由交易所自己发布，本包读取日期、四价与成交量，折成
dsh-invest 的目录 / K 线形状，**不做网页抓取**，也不保存或再分发整份数据集。

使用前请注意：

- 上游没有对本包的 SLA 承诺，文件列名或 API 形状可能变化；本包对形状的假设由 `tests/`
  钉住，上游一改就会在测试里先红；
- J-Quants 免费档每分钟 5 次请求，本包按 12.5 秒摊平；
- 行情数据是历史事实，不构成投资建议；
- 「JPX」「東京証券取引所」是 JPX 的商标；本包只引用这些名字来标识数据，与 JPX **没有**
  隶属、代理或背书关系，也不代表其认可本项目。

## 与核心的许可边界

核心 `dsh-invest` 与本包都是 MIT。核心只作为 `peerDependencies` 引用，不随本包分发。


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
