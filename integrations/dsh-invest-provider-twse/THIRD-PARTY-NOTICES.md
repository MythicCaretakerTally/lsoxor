# 第三方声明 / Third-Party Notices

本包**不包含**任何第三方代码：

| 角色 | 有没有第三方代码进包 | 说明 |
|---|---|---|
| `lib/index.js` | **没有** | 自包含 ESM；只用标准库的 `URL`、`Date` 与字符串处理 |
| `dsh-invest` | **没有** | 只有 `import type`，构建期被擦除；运行期由宿主提供 |
| 构建期 | 不适用 | `esbuild` / `typescript` / `vitest` 都是 `devDependencies`，不进包 |

## 数据来源

数据全部来自 **台湾证券交易所（Taiwan Stock Exchange Corporation, TWSE）** 自己发布的公开渠道：

| 用途 | 端点 |
|---|---|
| 上市公司名录 | `https://openapi.twse.com.tw/v1/opendata/t187ap03_L` |
| 个股日成交资讯 | `https://www.twse.com.tw/rwd/zh/afterTrading/STOCK_DAY` |
| 每日收盘行情 | `https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL` |

TWSE 是台湾证券市场的运营方：名录与收盘行情由交易所自己发布，日成交资讯由交易所自己
提供查询后端。本包读取日期、四价（开/高/低/收）与成交量，折成 dsh-invest 的目录 /
K 线 / 快照形状，**不做网页抓取**，也不保存或再分发整份数据集。

使用前请注意：

- 上游没有对本包的 SLA 承诺，端点或字段名可能变化；本包对形状的假设由 `tests/`
  钉住（fixture 取自 2026-12-13 的真实响应），上游一改就会在测试里先红；
- 交易所没有公布配额，本包按 300 ms 的间隔摊平上游读，请不要高频抓取或再分发整份数据；
- 行情数据是历史事实，不构成投资建议；
- 「臺灣證券交易所」「TWSE」是台湾证券交易所的商标；本包只引用这些名字来标识数据，
  与 TWSE **没有**隶属、代理或背书关系，也不代表其认可本项目。

## 与核心的许可边界

核心 `dsh-invest` 与本包都是 MIT。核心只作为 `peerDependencies` 引用，不随本包分发；
本包零运行期依赖。


---

📡 daily picks: [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
