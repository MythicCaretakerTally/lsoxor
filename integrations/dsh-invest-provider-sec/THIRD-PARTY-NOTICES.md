# 第三方声明 / Third-Party Notices

本包**不包含**任何第三方代码：

| 角色 | 有没有第三方代码进包 | 说明 |
|---|---|---|
| `lib/index.js` | **没有** | 自包含 ESM；JSON 解析用标准库 `JSON.parse` / `fetch`，没有引入 HTTP/JSON 库 |
| `dsh-invest` | **没有** | 只有 `import type`，构建期被擦除；运行期由宿主提供 |
| 构建期 | 不适用 | `esbuild` / `typescript` / `vitest` 都是 `devDependencies`，不进包 |

## 数据来源

数据来自美国证券交易委员会（SEC）的 EDGAR 公开端点：

- `https://www.sec.gov/files/company_tickers.json`（ticker → CIK 映射表）
- `https://data.sec.gov/submissions/CIK{cik10}.json`（公司申报索引）
- `https://data.sec.gov/api/xbrl/companyconcept/CIK{cik10}/{taxonomy}/{concept}.json`
  （单个 XBRL 概念）
- `https://www.sec.gov/Archives/edgar/data/…`（申报原文，只给链接）

本包只读取申报标题、表单类型、申报日、原文路径，以及 XBRL 的 `end` / `val` 数值。
**不下载申报正文、不解析 XBRL 文档、不请求 `companyfacts` 全量。**

SEC 的公平访问策略要求 UA 里带联系方式，所以所有请求都带
`dsh-invest-provider-sec/0.1 (support@dsh-invest.com)`。请按每秒不超过 10 次请求
使用，不要高频抓取或再分发。

本包与美国证券交易委员会（SEC）**没有**隶属或合作关系，也不代表其认可本项目。

使用前请注意：

- 上游没有对本包的 SLA 承诺，响应形状可能变化；本包对形状的假设由 `tests/` 钉住，
  上游一改就会在测试里先红；
- ticker → CIK 映射表在进程内缓存 24h；它不是本包的资产，只是上游清单的副本；
- XBRL 数值没有做会计准则口径的重采样，季报/年报混排原样给出。

## 与核心的许可边界

核心 `dsh-invest` 是 MIT。本包也是 MIT。`dsh-invest` 只作为 `peerDependencies`
被引用，不随本包分发。


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
