# dsh-invest-workbench

**大烧货投资** · `DSH Invest Workbench`

**开箱装**:一次装好投资内核、自选、Pine 指标引擎与全部内置数据源。

```
dsh-invest                 内核(路由 / 数据服务面 / 窗口管理器 / 图表 / 工作台)
├─ dsh-invest-home                        首页(头像/搜索/消息 + 可注入 tablist)
├─ dsh-invest-ai                          Token Plan(首页账号 + 模型/余额/充值)
├─ dsh-invest-me                          「我的」收口页(插件注入条目 + 二级页)
├─ dsh-invest-schedule                    自动化任务(宿主存储上的定时处理器)
├─ dsh-invest-telemetry                   云 trace(核心事件 + provider 链路送到 OTLP)
├─ dsh-invest-market                      行情页(全球/指数/脉搏/分时/排行/热点/资讯)
├─ dsh-invest-watchlist                   自选主表(右栏 tab + 工作台窗口)
├─ dsh-invest-asset                       资产页(账户/策略组合的持仓、敞口与盈亏)
├─ dsh-invest-pine                        Pine 指标引擎(PineTS / Vela,AGPL-3.0-only)
├─ dsh-invest-provider-tencent-finance   A 股与指数 K 线
├─ dsh-invest-provider-eastmoney         场内 ETF(目录 + 前复权 K 线)
├─ dsh-invest-provider-sse               上交所 ETF(目录 + 日线)
├─ dsh-invest-provider-szse              深交所 ETF(目录 + 日线)
├─ dsh-invest-provider-fmp               美股 EOD(需 FMP_API_KEY)
├─ dsh-invest-provider-binance           加密现货/永续 + 执行器 + 行情湖
├─ dsh-invest-provider-ccxt              CCXT 全交易所
├─ dsh-invest-provider-polymarket        Polymarket 预测市场(只读)
├─ dsh-invest-provider-kalshi            Kalshi 预测市场(只读,免 Key)
├─ dsh-invest-provider-fortytwo          42.space 事件结果代币(只读,USDT 价格)
├─ dsh-invest-provider-federal-reserve   美联储利率(H.15 / SOFR / EFFR,dataset)
├─ dsh-invest-provider-ecb               欧洲央行(收益率曲线 / 关键利率 / HICP,dataset)
├─ dsh-invest-provider-bis               国际清算银行(政策利率 / 信贷缺口 / 房价 / REER,dataset)
├─ dsh-invest-provider-cboe              Cboe 指数日线(VIX 等,venue)与最新截面(dataset)
├─ dsh-invest-provider-defillama         DeFiLlama(链 TVL / 稳定币,dataset)
├─ dsh-invest-provider-dexscreener       DexScreener(DEX 交易对,dataset)
├─ dsh-invest-provider-alternative-me    加密恐慌贪婪指数(dataset)
├─ dsh-invest-provider-blockchain-com    Blockchain.com BTC 链上统计(dataset)
├─ dsh-invest-provider-forex-factory     Forex Factory 财经日历(dataset)
├─ dsh-invest-provider-openfigi          OpenFIGI 标识映射(dataset)
├─ dsh-invest-provider-sec               SEC EDGAR 美股公告 + XBRL 单指标(detail + dataset)
├─ dsh-invest-provider-worldbank         World Bank 商品月度价(dataset)
├─ dsh-invest-provider-cftc              CFTC 期货持仓报告(dataset)
├─ dsh-invest-provider-ths               同花顺人气热榜(发现页 dataset)
├─ dsh-invest-provider-sina              新浪全球行情快照 + 指数成分回退 + 期权链(dataset) + 期货/贵金属 K 线(venue)
├─ dsh-invest-provider-cnindex           中证/国证官方指数成分与估值(dataset)
├─ dsh-invest-provider-lixinger          理杏仁指数/个股/基金(cn·hk·us)多面 dataset:估值/成分/K 线、财务/分红/股本/质押/公告、净值(需 Token)
├─ dsh-invest-provider-tushare          TuShare 沪深京三份 venue:目录 + 日/周/月 K 线(前/后复权) + 估值/财务/资金面 dataset(需 Token)
├─ dsh-invest-provider-infoway          Infoway 全球九市场:美股/港股/A 股/日股/印股/韩股/台股/加密/外汇(目录 + K 线 + 盘口,需 API Key)
├─ dsh-invest-provider-cninfo            巨潮资讯公告(详情面板)
├─ dsh-invest-provider-coindesk          CoinDesk 通用加密资讯
├─ dsh-invest-provider-theblock          The Block 加密资讯
├─ dsh-invest-provider-coingecko         CoinGecko 币种资料
└─ dsh-invest-provider-longbridge        长桥(行情 + 交易执行器)
```

装它**等价于**把上面列出的这些包逐个装上 —— 不是另写一套实现,也不是把它们编译进一个文件。
每个源仍然是它自己那个包:可以单独安装、单独卸载、单独发版。

只发 `next` 的独立插件(`dsh-invest-canvas`、`dsh-invest-provider-viben`)不在这个组合里,
需要单独安装。

Pine 是 AGPL-3.0-only,与 MIT 的其余包**分开分发**;装 workbench 等于把它一并带进 profile。
不想要它的用户应当改成单装,而不是装 workbench 后再关掉(开关只卸载条目,包仍在依赖里)。

## 安装

插件页搜 `dsh-invest-workbench`,或:

```bash
dsh plugin --profile web add dsh-invest-workbench
```

> 刚发布的版本可能解析不到:pnpm 11 默认 `minimumReleaseAge` 是 24 小时,`pnpm add` 会
> 落到上一个旧版本。要立刻试新版本,在 profile 的 `pnpm-workspace.yaml` 里写
> `minimumReleaseAge: 0`,或把 `dsh-invest*` 加进 `minimumReleaseAgeExclude`。

本地开发时把 `install_bundle` 的 `target` 指向**本目录**(`apps/dsh-invest-workbench`),
不是仓库根。

## 组件开关:一个组件一个 switch

插件页打开 workbench 的卡片,详情里有「包含的组件」——**这份 patch 的每一行就是一行一个
开关**(每个组件一行,超过十行还会多出「筛选组件」框)。开关的标题读的是**该行那个包自己**的
`locale/*.json` 的 `meta.title`,所以每个组件都带了中英文名,不会退化成裸包名。

关掉一行 = 这个 provider 不挂载、不 import,核心的注册表里就没有这个源。DSH 把开关写成
**profile 里的一条覆盖**,不写进本包:

```yaml
# ~/.dsh/profiles/<profile>/cordis.patch.yml
- id: dsh-invest-provider-fmp
  disabled: true
```

由此有三个后果:

- **升级 workbench 不会丢开关**:写的是 profile,不是这个包;
- **关掉 ≠ 卸载**:包还在 `dependencies` 里,pnpm 照样装。想少装,得卸载 workbench 或改成单装;
- **卸载 workbench 后要顺手删掉这些覆盖行**,否则启动时会有「entry not found」告警。

内核那一行(`dsh-invest`)也在列表里。关掉它,各 provider 的动态注入等不到 `ctx.invest`,
会停在「等待依赖」,什么也不注册 —— 等于把整个投资面关掉,而不是逐个报错。

## 和"已经单独装了某个组件"的关系

**别混装。** 挂载层面是安全的:Loader 的 entry tree 按 `id` 建表,同 id 后写赢,两层写的是
同一个包名,不会双挂。但**组件开关会失效**:DSH 要求一行能被 profile patch 唯一定位;
同一个 id 被两层 bundle 各 `insert` 一次时,组合里就有两条同 id 的条目,插件页把这一行的
开关锁成只读,悬停提示是「当前 profile 的 patch 无法唯一定位这一项」(依据:
`plugin-manager` 的 `listPlugins` 在 `candidates.length > 1` 时返回 `unaddressable`,
而 `vendor/include` 的 `applyPatches` 对 `insert` 只 `push`、不去重)。

所以:

- 想要**一个详情页、每个组件一个开关** → profile 里只选 workbench;
- 已经单装了某个组件 → 那个卡片里各自有一个开关,不要为了开关再装 workbench。

## 为什么这里没有 `src/`

DSH 的 bundle 形态允许一个包**只由清单和 patch 组成**:

- `dsh.bundle.patch` 指向 `cordis.patch.yml`,里面每条 `insert` 行的 `name` 是**另一个包名**;
- 那些包写在 `dependencies` 里 —— 装 bundle 时一并装上;
- profile 解析会把**被选中 bundle 的依赖闭包**交给 Loader(不是只看 `node_modules` 顶层),
  所以这些行名在 pnpm 的 isolated linker 下也解析得到;
- 插件页把这份 patch 的每一行显示成该 bundle 的组件(每行一个开关,见上)。

DSH 0.2.2-rc.3 的 `bundle/web-app`(依赖上百个包、零行胶水)
与 `packages/experimental/plugin-market-bundle`(依赖两个包)。**一个插件包含多个组件**
在 DSH 里就是这么表达的,不需要打包成一个 JS 文件 —— 真那么做反而会丢两样东西:
每个组件自己的 `dsh.client` 半,以及"单独卸载一个源"的能力。

## 改这个包时的四条约束

1. **这里不放任何实现。** provider 永远在 `integrations/dsh-invest-provider-*`,内核 / 自选 / Pine 永远在
   `packages/*`;这里只声明依赖与行。
   这个包一旦出现 `src/`,组件就不再能单独发布,而"加一个源 = 加一个包"那条约定也就作废了。
2. **增删一行必须同步 `dependencies`,反之亦然。** 两处不一致的现象是静默的:
   少一行 = 装了但没有这个市场;少一条依赖 = 行名解析不到,该行不挂载,同样不报错。
   `scripts/verify.mjs` 拿两边的集合做双向比对,并把「磁盘上有、这里没有」的插件包(声明了
   `dsh.bundle` 的那些,而不是只看名字前缀)判成失败。
3. **发布顺序:先组件,后 workbench。** `workspace:^` 在 `pnpm publish` 时会被改写成
   `^0.1.0` 这样的真实范围;如果 registry 上还没有对应版本的 provider,用户装 workbench
   会直接装不上。顺序不用记 —— 根目录的 `pnpm run release:order` 从安装边算出来,
   workbench 必然排在其余全部组件之后(它同时跑在 `check:all` 里)。组件各自独立发版,
   workbench 的 `workspace:^` 会改写成它们当时的真实版本。
4. **每个组件要带自己的 `locale/en.json` 与 `locale/zh.json`。** 组件开关的标题读的
   是行自己那个包的元数据,workbench 的 locale 顶不上;缺了不报错,只是开关标题退回成
   裸包名。`scripts/verify.mjs` 会逐个组件检查这两份文件与 `exports["./locale/*.json"]`。

## 验证

```bash
pnpm --filter dsh-invest-workbench run verify     # 清单 / 行 ↔ 依赖 / 打包内容 / 展示元数据
```

这个包没有 `tests/`,也没有 E2E:它没有行为可测,能错的只有清单。端到端验收是
装进一个 profile 后看合成结果 —— 每一行都在、且没有重复:

```bash
dsh --profile web --dump-config | grep -E '^\s*- id: dsh-invest'
```

## License

MIT。
