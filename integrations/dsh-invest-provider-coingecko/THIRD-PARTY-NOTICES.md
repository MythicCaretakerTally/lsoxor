# 第三方声明 / Third-Party Notices

本包**不包含**任何第三方代码:

| 角色 | 有没有第三方代码进包 | 说明 |
|---|---|---|
| `lib/index.js` | **没有** | 自包含 ESM;`dsh-invest` 只有 `import type`,构建期被擦除 |
| `@deepseek-ai/schemastery` | **没有** | `Config` 的运行时依赖,构建时留成外部 import,由宿主解析 |
| 构建期 | 不适用 | `esbuild` 是 `devDependencies`,只在构建时跑 |

## 数据来源

数据来自 CoinGecko 的公开 HTTP API(`api.coingecko.com/api/v3`):
`search`(币种搜索)与 `coins/<id>`(币种资料、市场行情、链接)。

本包与 CoinGecko **没有**隶属或合作关系,也不代表 CoinGecko 认可本项目。

使用前请注意:

- 公共端点按 IP 限速,免费额度低;高频读取请使用 demo Key,并遵守 CoinGecko 的
  服务条款与速率限制;
- 上游没有对本包的 SLA 承诺,响应形状可能变化;本包对形状的假设由 `tests/` 钉住,
  上游一改就会在测试里先红;
- 不要把本包用于违反 CoinGecko 服务条款的再分发或高频抓取;
- CoinGecko 的 News 端点是 PRO 服务,本包**不使用也不抓取**它。

## 与核心的许可边界

核心 `dsh-invest` 是 MIT。本包也是 MIT。`dsh-invest` 只作为 `peerDependencies`
被引用,不随本包分发。


---

📡 Signals: [free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
