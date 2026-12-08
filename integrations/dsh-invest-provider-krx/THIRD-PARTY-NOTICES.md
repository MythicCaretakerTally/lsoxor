# 第三方声明 / Third-Party Notices

本包**不包含**任何第三方代码：

| 角色 | 有没有第三方代码进包 | 说明 |
|---|---|---|
| `lib/index.js` | **没有** | 自包含 ESM；只用标准库的 `URL`、`TextDecoder`、`Date` 与字符串处理 |
| `dsh-invest` | **没有** | 只有 `import type`，构建期被擦除；运行期由宿主提供 |
| 构建期 | 不适用 | `esbuild` / `typescript` / `vitest` 都是 `devDependencies`，不进包 |

## 数据来源

数据来自**韩国交易所（Korea Exchange, KRX）**与**金融委员会**发布的公开渠道：

| 用途 | 端点 | 授权 |
|---|---|---|
| 上市名录 | `https://kind.krx.co.kr/corpgeneral/corpList.do?method=download&searchType=13` | 官网下载，免 Key |
| 日线 | `https://apis.data.go.kr/1160100/service/GetStockSecuritiesInfoService_V2/getStockPriceInfo_V2` | 公共数据门户，需服务密钥 |

KRX 的 Open API 于 2027-01-29 终止，2026-12-25 起不再发新密钥；官方公告指向公共数据门户，
本包据此把日线接到 data.go.kr 上。

使用前请注意：

- 上游没有对本包的 SLA 承诺，名录列名或接口形状可能变化；本包对形状的假设由 `tests/`
  钉住，上游一改就会在测试里先红；
- 名录按 EUC-KR 解码；日线按公共数据门户的 `numOfRows` 翻页，两次请求间隔 300 毫秒；
- 行情数据是历史事实，不构成投资建议；
- 「KRX」「한국거래소」是韩国交易所的商标；本包只引用这些名字来标识数据，与 KRX **没有**
  隶属、代理或背书关系，也不代表其认可本项目。

## 与核心的许可边界

核心 `dsh-invest` 与本包都是 MIT。核心只作为 `peerDependencies` 引用，不随本包分发。
