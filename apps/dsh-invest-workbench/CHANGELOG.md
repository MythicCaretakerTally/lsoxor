# 更新日志

## 1.0.0 - 2026-12-14

- **新增数据源**：`dsh-invest-provider-fortytwo` —— 42.space 事件结果代币的目录 / 价格 K 线 / 批量报价 / 简况，只读、免 Key，按原始 USDT 价格交付。
- **Viben 移出开箱装**：`dsh-invest-provider-viben` 改为只发 `next` 的独立包，不再随组合
  安装；首页关注 / 推荐两个 tab 需要单独装它才会出现。
- 插件详情页补上风险提示与免责声明，与仓库 README 的口径一致：真实数据与真实账户交易、
  AI 生成内容仅作参考、不构成投资建议。
- **5 个数据源改用共享解析器**：cnindex / worldbank / sws / pbc / jpx 不再在发布
  清单里声明 SheetJS 的 URL 依赖，改依赖新增的 `dsh-invest-shared`，pnpm 11 安装
  组合包不会再报 `ERR_PNPM_EXOTIC_SUBDEP`。

## 0.5.0 - 2026-12-08

- **新增组件**:`dsh-invest-telemetry` 进组合,云 trace 不再挂在 viben provider 上。
- 首页账号改由 `dsh-invest-ai` 提供;`dsh-invest-provider-viben` 只保留两个社交 tab 与
  「今天炒什么」卡。

本包的版本跟随它的组件:`dsh-invest-workbench` 的一次发版,至少意味着依赖范围里的某个
组件发了新版。条目只写"这次装上的组合与上次有什么不同",组件自己的变更写在各自的
`CHANGELOG.md` 里。

## 0.2.0 - 2026-11-16

- **补齐组件**:`dsh-invest-home`、`dsh-invest-watchlist`、`dsh-invest-asset` 与
  `dsh-invest-pine` 都进了组合,开箱装现在覆盖
  `packages/` 与 `integrations/` 里所有声明了 `dsh.bundle` 的包。唯一不在的是
  只有 `bin`、没有 patch 的 `dsh-invest-cli`(它已移到 `apps/`,随发布链单独发)。
  `scripts/verify.mjs` 的「磁盘上有、这里没有」判据随之从「名字前缀是 provider」改成
  「声明了 `dsh.bundle`」:纯工具包不会被误收,而新加的 provider / 组件包漏掉会红。
- **新增数据源**:`dsh-invest-provider-polymarket`(预测市场)、
  `dsh-invest-provider-ths`(同花顺人气热榜 dataset)、`dsh-invest-provider-sina`
  (新浪全球行情快照)、`dsh-invest-provider-cninfo`
  (巨潮资讯公告)、`dsh-invest-provider-coindesk` / `theblock` / `coingecko`
  (加密资讯与币种资料)与 `dsh-invest-provider-viben`(社区首页,默认连线上部署)。
- `dsh-invest-pine` 补 `locale/en.json` 与 `locale/zh.json`(组件开关的标题与说明),
  并在它的 `verify:pack` 里钉住这两份文件与 `exports["./locale/*.json"]`。
- 把「组件开关」写进 README:插件页「包含的组件」一行一个开关,关掉只写 profile 的
  `cordis.patch.yml`(不进本包);并更正"和单独安装混用"的说法 —— 挂载仍然安全,但同一个
  行 id 被两层 bundle 各 `insert` 一次时,该行的开关会被锁成只读。
- `scripts/verify.mjs` 增加组件展示元数据门禁:每个组件都要有 `locale/en.json` 与
  `locale/zh.json` 的 `meta.title`/`meta.description`,并 `exports` 了 `./locale/*.json`,
  否则开关标题会静默退回成裸包名。

## 0.1.0

首个版本:把内核 `dsh-invest` 与八个内置数据源装成一个开箱即用的组合 —— 腾讯、东财、
上交所、深交所、FMP、Binance、CCXT、长桥。

没有运行期代码:全部内容是 `cordis.patch.yml` 与 `dependencies`。


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
