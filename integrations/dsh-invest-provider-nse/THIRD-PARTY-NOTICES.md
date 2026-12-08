# 第三方声明 / Third-Party Notices

本包**不包含**任何第三方代码：

| 角色 | 有没有第三方代码进包 | 说明 |
|---|---|---|
| `lib/index.js` | **没有** | 自包含 ESM；只用标准库的 `URL`、`Date` 与字符串处理 |
| `dsh-invest` | **没有** | 只有 `import type`，构建期被擦除；运行期由宿主提供 |
| 构建期 | 不适用 | `esbuild` / `typescript` / `vitest` 都是 `devDependencies`，不进包 |

## 数据来源

数据全部来自 **印度国家证券交易所（National Stock Exchange of India, NSE）** 自己发布在归档主机上的公开文件：

| 用途 | 端点 |
|---|---|
| 上市股票名录 | `https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv` |
| 每日全市场收盘行情 | `https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_DDMMYYYY.csv` |

NSE 是这些数据的发布方：名录与每个交易日的全市场收盘文件由交易所自己发布，本包
读取代码、公司名、开/高/低/收、成交量与成交额，折成 dsh-invest 的目录 / K 线 / 快照
形状，**不做网页抓取**，也不保存或再分发整份数据集。

使用前请注意：

- 上游没有对本包的 SLA 承诺，文件路径或列名可能变化；本包对形状的假设由 `tests/`
  钉住（fixture 取自 2026-12-11 的真实文件），上游一改就会在测试里先红；
- 交易所没有公布配额，本包在两次上游读之间至少隔 200 毫秒，同一批文件最多同时打开
  4 个；请不要高频抓取或再分发整份数据；
- 行情数据是历史事实，不构成投资建议；
- 「NSE」「National Stock Exchange of India」是国家证券交易所的商标；本包只引用这些
  名字来标识数据，与 NSE **没有**隶属、代理或背书关系，也不代表其认可本项目。

## 与核心的许可边界

核心 `dsh-invest` 与本包都是 MIT。核心只作为 `peerDependencies` 引用，不随本包分发；
本包零运行期依赖。


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
