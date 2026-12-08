# Changelog

## Unreleased

- `infoway.crypto` 补上 `dynamicScreen: true`：它有完整的目录，但没这个标记时
  图表页会把它当成「不该预取的长尾加密源」，标的搜索里永远看不到它。

## 0.3.0

- 新增**插件设置页**(浏览器半):「设置 → 插件 → Infoway」的详情页直接可改
  - API Key(密码框,写官方凭据域,与「投资 → 设置 → 数据源」同一后端),
  - 凭据引用名(`apiKeyEnv`,默认 `INFOWAY_API_KEY`),
  - 请求间隔(毫秒,默认 120;免费档 1100 可完全避开 429),
  - 目录缓存(分钟,默认 360;0 表示每次打开都重拉)。
  所有设置每次请求重新读,在线改下一次生效。host 半新增 `Config` schema;
  API Key 刻意不进 profile 明文。
- 客户端产物 `lib/client.js`(宿主的 CJS factory)、`dsh.client.platform = web`、
  `exports["./client"]`;React / `@deepseek-ai/*` 由宿主解析,不打进产物。
- 构建自检覆盖双入口;`verify-pack` 与单测覆盖设置页链路。

## 0.4.1

- `infoway.cn` 的模拟盘改走核心的现金账户引擎（`dsh-invest-executor-paper`）：
  100 股一手、T+1 可卖、涨跌停（主板 10%/创业板科创板 20%/北交所 30%）、
  佣金最低 5 元、卖出印花税与过户费；支持限价挂单、撤单与按新 bar 推进成交。
  其余市场的模拟盘行为不变。

## 0.2.1

- 补上「设置 → 插件 → Infoway」的**插件详情页**:`locale/*.json` 的 `meta.detail`
  指向新增的 `docs/DETAIL.md` / `docs/DETAIL.zh.md`(九个市场、Key 配在哪、免费档
  限制与三个外链),两份文档进 `files`。
- 打包验证与单测同时守住这条链(locale 路径、文档非空且带外链、tarball 里含文档)。

## 0.2.0

- 新增执行面:每个 venue 一个**本地模拟盘**(`paper:<venue>:<market>`)。
  - 按本包的最近一根日线撮合:市价按收盘价;限价要最后一根日线的振幅穿过才成交,
    否则拒绝 `paper-limit-not-crossed`;不挂单、`cancel` 恒为 `false`。
  - 现金账户、只做多;股票整股、加密 `1e-6` 步长;股票/外汇不计手续费,加密 10 bps。
  - 记账币跟随 venue;账本按 Executor Session 存取,`restoreState` 对坏状态抛错。
  - `infoway.crypto` 的永续市场不注册执行器(没有保证金/资金费/强平模型)。
  - 无凭据、无 adapter:Infoway 没有下单 API,这里不假装有。

## 0.1.0

- 首个版本:九个 Infoway venue(`infoway.us` / `.hk` / `.cn` / `.jp` / `.in` / `.kr` /
  `.tw` / `.crypto` / `.fx`),每个都是 catalog + history + detail(盘口)。
  - `catalog`:按市场拉上游产品列表(`/common/basic/symbols?type=…`),带名字与指数标记,
    6 小时内存缓存;加密的一份列表按现货 / USDT 永续 / USDC 永续切三份。
  - `history`:`POST /{business}/v2/batch_kline`,单页 500 根;十档周期(外汇没有周/月);
    日/周/月按市场时区换算成 UTC 日界。
  - `detail`:`batch_depth`,买卖各最多五档。
- 限速:九个 venue 共用一条串行队列;基线 120 ms,429 时抬到至少 1 秒并重试 3 次。
- 配置卡片:一个 secret 字段,引用名 `INFOWAY_API_KEY`;读写走官方凭据域,空值写入表示不改。
- 错误面:HTTP 200 + `ret` 的业务失败(`508/513/514` 等)折成 `not-covered` 并带上游
  `msg`;缺 Key 时给一条可操作的说明。
