# dsh-invest — 给改动者的约定

面向在本仓库里改代码的人(和 agent)。**这里只写别的文件没有承载的信息**:
代码能自证的不重复,历史能查的不重复。

不要开worktree或分支，请直接在本仓库 main 干活。可能有其他 agent 在同时干活，你提交自己的改动就行，不要丢弃别人的改动。
实现小功能后测试时，不允许跑全量测试，只允许跑自己的那部分测试。
任务完成后都要把自己的修改 commit 一下。

当用户说完全迁移时，不要考虑兼容性，不要有 v2 这类设计，一切到要迁移到新的代码上来，如果新的代码缺失对应的功能可能导致迁移失败，收集到足够的信息后使用 ask user question 一次性问多个问题，让用户决定。

## 这是什么

[Dsh(DeepSeek Harness)](https://github.com/deepseek-ai/deepseek-harness) 的**插件族**:

- **核心**([`packages/dsh-invest`](./packages/dsh-invest)):双半插件。
  - **host 半**(`src/index.ts`,导出 `"."`):在共享 `webServer` 上注册 `/dsh-invest/*`
    路由;导出 schemastery 的 `Config` schema。行情、图库、设置、自选、目录、湖、动作与
    执行会话都在这一层,读写都有。路由清单的真源是 `scripts/http-routes.mjs`,生成物是
    `src/generated/http-route-index.ts`,不要另抄一份。
  - **浏览器半**(`src/client/index.ts`,导出 `"./client"`):在官方右侧栏注册 `invest` tab;
    偏好 `pinToSidebar`(默认开)另在官方左栏注册**全局面板**——`sidebar.panellist`
    入口 + 配对的 `main` 整页(同一套工作台,两个席位)。
- **子插件**:`packages/dsh-invest-*`(应用面)与 `integrations/dsh-invest-provider-*`
  (数据源 / 交易所),建在核心的服务面(`ctx.invest`,host = 数据 / client = 工作空间)上,
  经 `ctx.invest.provideVenues(manifest)` 等注册面接入。清单见「仓库结构」。

Dsh(DeepSeek Harness) 宿主的源代码在 references/deepseek-harenss. 前端实现时注意看宿主的 ui  原语，常用的原语有 Menu （单击more、右键、移动端长按等出菜单的场景）、Modal （出弹窗的场景）等。

**生命周期与层级**:**发现 → 研究 → 交易**(三段;回测/模拟盘/实盘都是交易环节的
执行方式)。插件层级是**核心 + 平级插件**:回测在 `host/backtest`、交易执行在
`host/trading`,旧的「核心 → 回测引擎 → AI 交易引擎」三级已收进核心 —— 见
[`docs/architecture/11-layering.md`](docs/architecture/11-layering.md),**冲突时以它为准**。

`apply` 已接 `host/feed`、`host/lake`、`host/catalog`、`host/trading`、`host/detail`、
`host/watchlist`、`host/settings`、`host/storage`;provider 拿到的出站端口是
`src/shared/invest/manifest.ts` 的 `EgressPort`。新代码走 `host/invest` 与 `host/feed`。

另有一类**插件更新**请求:host 侧
`/dsh-invest/update-check` 问 `ctx.pluginManager` 要「提供首页的那个 bundle 有没有
新版本」,按**发布通道**挑版本(通道名就是 npm dist-tag:`latest` 只看正式 tag,
`next` 只看候选 tag),24h 内最多真查一次(缓存键含通道,手动检查 `?force=1` 绕过);浏览器半的
`updateBundle` 由首页按钮/设置→关于发起;关于页与插件详情页「通用」分区都可切通道(落盘后强制重查一次)。它仍不碰凭据、不执行外部命令、不写宿主 domain
(装包动作属于宿主的插件管理器)。

⚠️ **存储路线已改（2026-10，见 [15](docs/architecture/15-cache-and-architecture.md) [D-17](./docs/architecture/15-cache-and-architecture.md#d-17)）**：
原先"接进 `apply` 的 `storageDomain`"那条路**已裁定退役**，用户数据改存
**工作区文件夹 + 全局文件夹下的本地文件**（权威是文件，不引入 cache 层）。
但代码**尚未撤除**：`src/index.ts` 仍动态注入 `storageDomain`，`/health` 仍回报它的
三态；撤除是 D-17 的落地待办，别把它读成已完成（实现状态见
[15 开头](docs/architecture/15-cache-and-architecture.md)）。

## 仓库结构(M0 起)

```
package.json               workspace 根(private):脚本一律**转发**到各包;根 check:all
                           先跑 lint / duplication,再 build:all 与逐包 check:all,
                           末尾跑 check:skill / check:ui-primitives / release:order /
                           release:test
pnpm-workspace.yaml        workspace 成员声明(唯一事实源;根 package.json 里没有
                           `workspaces` 字段)+ pnpm 的供应链策略(allowBuilds,
                           以及 minimumReleaseAge 为什么不设豁免)
pnpm-lock.yaml             唯一的锁文件(npm 的 package-lock.json 已删)
docs/architecture/         架构文档 —— **动手前先读 08-engineering 与对应主题篇**
                           (`D-xx` / `U-xx` 是跨篇锚点:裁定与待裁项就落在各自主题篇里)
docs/home/                首页(发现页/卡片/布局)的设计规格 `arch.html` —— 卡片契约、
                           布局权威、降级路径与验收清单都在这里
docs/agents/              issue tracker / triage 标签 / 领域文档的约定
                           (`docs/` 全部只留在本机,不随仓库发布,`.gitignore` 已忽略)
AGENTS.md / COMPATIBILITY.md / CONTRIBUTING.md
                           仓库级文档,不进 npm 包
packages/dsh-invest/       ★ 核心包(微内核;npm 包名仍是 dsh-invest)
  ├─ src/ tests/ scripts/ locale/ docs/ cordis.patch.yml icon.svg
  ├─ tsconfig*.json vitest.config.ts package.json
  └─ README*.md CHANGELOG.md LICENSE THIRD-PARTY-NOTICES.md   ← 这些随包发布
packages/dsh-invest-pine/       引擎子插件(AGPL,独立版本节奏)
packages/dsh-invest-shared/     SheetJS xlsx 编译产物(普通库,不是插件;5 个用 xlsx
                                的 provider 的运行期依赖,避免各打一份)
packages/dsh-invest-indicator/  指标选择器与指标库(原生指标 / 官方源 / 第三方 Pine 源)
packages/dsh-invest-watchlist/  自选视图子插件
packages/dsh-invest-home/       首页子插件(头像/搜索/消息 + 可注入 tablist;卡片可声明 scene,
                                宿主解析出 resolved 后再订阅)
packages/dsh-invest-asset/      资产页子插件(账户/策略持仓、敞口与盈亏)
packages/dsh-invest-market/     行情页子插件(全球/指数/脉搏/分时/排行/热点/资讯;消费 dataset)
packages/dsh-invest-me/         「我的」收口页 —— 条目列表 + 二级页,边缘/支持/低频功能由插件注入
packages/dsh-invest-ai/         Token Plan(登录、模型清单、余额与充值;登录态模型进宿主选择器)
packages/dsh-invest-canvas/     投资逻辑画布(多画布、自由卡片、因果连线、按卡片订阅;只发 next)
packages/dsh-invest-executor-context/  执行会话的「交易动态 + 动作」页签(只注册页签,不改核心)
packages/dsh-invest-schedule/      自动化任务:宿主存储上的定时处理器(executor tick / 预警 / 复盘 / 事件),
                                  入口在「我的」,不新建对话
packages/dsh-invest-telemetry/     云 trace:订阅核心遥测事件送 OTLP,并提供 ctx.investTrace
                                  给 provider 包入站路由与出站 fetch
packages/core/                  executor 内核包组(executor / clock / loop;private,从 src/index.ts 直接导出)
packages/session/               executor 会话包组(format / persistence / persistence-jsonl / persistence-sqlite / session / projection / title)
packages/client/                executor 浏览器半包组(session-ui / action-ui / ticket / executor-ui / ui-primitives)
packages/api/                   executor host 读取面包组(bridge / api)
integrations/              ★ 应用插件:外部数据源 / 交易所接入,只依赖核心的服务面
  ├─ 每个 provider 一个包,目录名就是供应方(binance / ccxt / tencent-finance /
  │  eastmoney / lixinger / fmp / yahoo / polymarket …);完整清单看 `ls integrations/`
  │  与 docs/architecture/22-data-coverage-roadmap.md
  └─ 每个包经 `ctx.invest.provideVenues(manifest)` 接入;字段/签名/频道拼法留在包内
apps/                      ★ 应用:开箱即用的组合包、命令行与文档站
  ├─ dsh-invest-workbench/ 开箱装:内核 + 首页 + 行情 + 自选 + 资产 + 我的 + AI +
  │                        Pine + indicator + schedule + executor-context 与各内置 provider。
  │                        **没有运行期代码**,全部内容是 cordis.patch.yml 与 dependencies;
  │                        改法(行 ↔ 依赖双向一致、发布顺序)见该包 README
  ├─ dsh-invest-cli/       命令行(bin 只有 `dsh-invest`;对核心只有类型依赖):
  │                        连上运行中的宿主或自起一个,把动作注册表投影成命令。
  │                        `bin/` 是构建产物、不进版本库,发布时要先 build
  └─ docs/                 公开文档站(dsh-invest-docs,Blume + Astro)
e2e/                      Playwright 用例与截图产物:packages/ 与 integrations/ 按包分层,
                          docs/ journey/ onboarding/ perf/ 为跨包套件,见 e2e/README.md
scripts/                  根级脚本:e2e、release、skill 引用检查
references/                19 个参照项目的 symlink(只读)
```

**包管理器是 pnpm**(版本由根 `package.json` 的 `packageManager: pnpm@11.8.0` 钉住,
CI 的 `pnpm/action-setup` 从那里读)。与 npm workspaces 的两处实际差别:

- **根目录没有 `node_modules` 的 hoist**:pnpm 用 isolated linker,每个包只看得见
  自己声明过的依赖。所以在某个包里的 import,必须在**那个包的** package.json 里有
  对应声明 —— 哪怕根目录"恰好也有"。
- **依赖的安装脚本默认不执行**(供应链保护)。需要跑脚本的依赖要显式列进
  `pnpm-workspace.yaml` 的 `allowBuilds`(现在只有 esbuild 是 `true`,`bufferutil` 与
  `ccxt` 显式关)。

**微内核的判据**:核心里出现某个交易所的**协议知识**(字段名、签名、频道拼法)就是缺陷。
一个交易所的全部实现应该落在 `integrations/dsh-invest-provider-*` 里,通过
`ctx.invest.provideVenues(manifest)` 接入 —— catalog / history / lake / snapshot /
detail / execution 都是同一份 manifest 的切面;图表侧另走 `ctx.invest.charts`
(浏览器直连 provider + 周期表)与 `ctx.invest.chart` 的 16 个注册方法
(面板/动作/图标/画法/状态/标记/选择器/图表 Agent 动作……),插件**不必 value-import Vela 的注册面**
(pine 仍会打包 Vela 的模型类型用于 `stableSeriesId`,但从不调 `register*`),
见 `docs/architecture/06-plugin-contract.md` §6.5。
核心只认识契约与空表 —— `BUILTIN_PROVIDERS` / `VENUES` 都是空的。

两条**不要碰**的约束:

1. **npm 包名 `dsh-invest` 不变**。它同时是客户端模块加载器 id、host 路由前缀、
   profile 行 id、locale 命名空间——改它会让已装用户静默失效。搬目录不影响它。
2. **构建工具链留在各包**。核心、执行器包组与 provider 包各自持有 `scripts/` 与构建
   配置,根只做转发;抽公共构建工具要等确有第三个消费者时再立项。

## 新 provider 的准入（2026-11-28）

**新增 provider 只接官方公开接口**：上游必须是发布方自己的、公开可访问的接口 ——
有文档的 API，或**官网数据栏目直链、无鉴权、按日/按期发布的静态数据文件**。
不做网页抓取（解析 HTML 页面），也不用从网页/App 里反向出来的无文档接口。

- 判据只作用于**新增**包。`tencent` / `eastmoney` / `sina` / `ths` / `cninfo` 这类既有包建在
  无文档接口上，**原地保留、不追溯改造** —— 那是另一个量级的立项。
- 「官方」指发布方自己：上交所的行情来自上交所，中债的曲线来自中央结算公司。
  转口要按转口标注（东财转载别人的数据，不许写成首发源）。
- 官方但不免费的接口（中债 datagate、上证所信息网络、深证信、交易所会员接口）算合规，
  但要凭据面与合同 —— 先确认授权再开工。
- 逐源复核与判定口径（A/B/C 三档）见「CN 宏观 / 期货 / 杂项数据源盘点」§12
  （内部设计稿，不随公开仓库发布）。

**2026-12-05 修订**：判据从「只认静态数据文件」放宽到**发布方自己的官方渠道**——
官方数据文件、官网数据接口（含表单 POST 后端）、官方发布页（文章页里的结构化数据）
都算，前提是**发布方就是数据的主人**。

- 已按此口径准入：`gfex` / `sge`（官网数据接口）、`hkex`（每日统计文件）、`tdx`（官网盘后包）、
  `sws`（官方 xls 附件）、`chinabond` / `chinamoney` / `pbc` / `nbs`（官方发布页与数据文件）、
  沪深交易所的 ETF 份额与上证 e 互动（官网接口）。
- 仍然不做：第三方转载源（财联社、华尔街见闻快讯这类的自由抓取）、需要逆向签名的 App 接口、
  付费授权源（中债 datagate、上证所信息网络、深证信）—— 后者要走凭据与合同，先确认再开工。
- 这条修订解释了为什么 §12.5 的「宏观全部不做」被推翻：那段结论建立在「只能读静态数据文件」上。

## 布局(核心包内)

```
src/index.ts              host 半入口:路由注册 + apply
src/generated/http-route-index.ts  构建期生成的路由清单(404 与 ROUTE_INDEX；
                          真源是 scripts/http-routes.mjs，漏项构建失败)
src/config.ts             host 半的入口配置 schema(volatile 偏好 + 非 volatile 观测开关)
src/shared/prefs.ts       偏好的运行时单一真源(字段名/取值集合/默认值)
src/shared/settings.ts    数据源/代理设置的纯模型(normalizeSettings,永不抛错)
src/shared/stages.ts      投资全生命周期领域模型(双语,双半共享)
src/shared/nav.ts         一级导航偏好的纯模型(校验/合并,fail open 规则)
src/shared/locale.ts      语言 id、双语文案类型与解析
src/client/index.ts       浏览器半入口:注册 tab、左栏面板与语言/设置接线
src/client/constants.ts   命名空间常量(打断循环 import)
src/client/types.ts       宿主契约的结构重述(纯类型)
src/client/services.ts    宿主服务面的读取与形状再证 + 二次挂载守卫
src/client/viewkit.ts     视图工具包(t / text / locale)
src/client/settings.ts    偏好 store(同步、乐观回显、回滚)
src/client/locale-source.ts  语言面的可观察持有者(服务会晚到)
src/client/i18nZh.ts      中文界面字典(key 集合真源)
src/client/i18nEn.ts      英文界面字典(奇偶性由类型强制)
src/client/i18n.ts        字典合并(核心 + 三块执行会话 UI)与占位符插值
src/client/styles.ts      作用域化样式表(容器查询)
src/client/components/    界面组件
locale/*.json             插件展示元数据(插件管理页读它)
scripts/                  构建、产物验证、打包验证、开发脚本
tests/                    vitest:host(node)/ client(jsdom)两个项目

# ── M0–M2:数据基础架构与窗口管理器 ──────────────────────────────
src/shared/market/        契约层:标识模型 / 时间轴 / 读取结果 / 覆盖判定 / wire 类型
src/shared/registry.ts    通用注册表(同 id 抛错 / disposer 身份检查 / 通知逐 listener 隔离)
src/shared/errors.ts      describeError(此前被复制了四份)
src/shared/log.ts         logger 结构探测、console 后备、脱敏与 %s 格式化(双半共享)
src/shared/observability.ts  观测层配置模型 / 事件与快照类型(非 volatile 字段)
src/host/observability/   有界 JSONL sink、内存环、可选 OTLP、client.log 落盘
src/host/storage/         存储:声明与校验 / 门面三态 / 记录键编码 / 加载期往返自检
src/host/settings/        settings.json 存储(原子写) + 按工作区的运行时(设置/行情/更新)
src/host/update/          经 ctx.pluginManager 检查 bundle 更新(按发布通道挑版本、24h 缓存可 force),失败折成可读结果
src/host/charts/          图库:slug 规则 / charts/index.json / ChartsStore
src/host/cloud/           云端布局的**接口面**(v1 不实现,`/charts/explore` 回 503)
src/host/feed/proxy.ts    出站 HTTP 代理(CONNECT 隧道;只支持 http://)
src/host/feed/bars-cache.ts  行情落盘缓存:`$DSH_HOME/invest/cache/bars.sqlite` 行存,主键
                          `(symbol,source,tf,t)`、滚动上限 20k 根;上游失败时回退带
                          `stale`;NAV 的 mark 也从这里取

# ── M3 起:服务面与数据面 ────────────────────────────────────────
src/shared/invest/        manifest 契约(venue / dataset / scene 的 wire)与 EgressPort
src/host/invest/          ctx.invest 注册面:hub / router / datasets / scenes / 执行
src/host/feed/            行情热缓存、上游路由、实时订阅与落盘旁路
src/host/lake/            行情湖:下载意图 / 订阅 / 回填 / 覆盖
src/host/catalog/         标的目录(slot = venue × market,SQLite 代)
src/host/detail/          标的详情(manifest 的 detail 切面合并)
src/host/trading/         执行器、实时 K 线落盘、交易日志
src/host/actions/         agent 动作注册表与 invest_action 工具
src/host/mux/             唯一 WS 的订阅复用与推送
src/host/watchlist/       自选存储与报价缓存
src/host/schedule/        定时处理器(executor tick / 预警 / 复盘 / 事件)
src/host/onboarding/      引导与投资画像
src/host/quotes/          报价
src/host/sources/         数据源清单
src/host/channel/         页面动作通道
src/host/browser/         浏览器探测
src/client/chart/         主图、详情 K 线、权益曲线与 Vela 接缝
src/client/history/       行情历史的唯一存储:键/IndexedDB/内存镜像/LRU/provider 读穿透
src/client/invest/        插件宿主(scope / service / geometry / window-layer / nav 注册表与几何)
src/client/nav-storage.ts 导航偏好的 localStorage(键 dsh-invest:nav:v1;读/写/不可用三态)
src/client/charts-api.ts  图库 HTTP 客户端(与 chart-page 的按 slug 文档客户端分开)
src/shared/charts.ts      图库的双半共享类型(ChartSummary / ChartsList / ChartIndex)
src/client/frame-batch.ts 每帧批处理原语(拖动与缩放共用;调度器必须注入)
```

## 三条验证链的分工(别把断言放错层)

| 层 | 跑什么 | 回答的问题 |
|---|---|---|
| `pnpm run test` | vitest + jsdom,import `src/**` | **行为对不对**:钩子、服务到达时序、双语、偏好、错误边界 |
| `pnpm run verify` | `scripts/verify.mjs`,替身宿主跑 `lib/**` | **产物接对没有**:banner id、席位 key、`apply` 的清理、路由与访问门 |
| `pnpm run verify:plugin` | `scripts/verify-plugin.mjs`,`pnpm pack` | **用户装得上吗**:清单自洽、外部依赖已声明、包内容完整 |
| `pnpm run build` | esbuild + 五条预构建自检 | **会不会静默破相**:游离反引号、重复选择器、未覆盖类名、未定义的 JSX 标识符、不存在的主题令牌 |

`verify.mjs` **刻意不装 React 渲染器**(它的替身只提供 `createElement`/`Component`),
所以**不要**在那里断言渲染结果 —— 那些属于 `tests/client/`。

`tests/` 一律 import `src/**`,不 import `lib/**`:测试不需要先构建。

**测试断言的是行为,不是日志文本**:返回值、状态、注册表内容、渲染结果。
`console` 只用来静音预期噪声;**不要** `vi.spyOn(console, …)` 再断言调用次数或文案 ——
日志措辞会变,行为不会。要观察诊断就走代码已经注入的 `warn` 端口
(`createChannel({ warn })`、`createLakeScheduler({ warn })` 这类),那才是契约。

完全迁移时不允许对旧的实现进行断言和测试。

## 服务注入的判据

cordis 的静态 `inject` 只有「必需」一种语义:声明了就**必须等到位**,而等待会挡住
整条客户端启动链(表现是整个 Web UI 起不来)。所以判据是「这个服务是不是**外壳核心**、
在任何部署里都一定在」:

- **静态 `inject`**:只有 `slots`。这样 `ctx.slots` 是合法属性访问。
- **动态 `ctx.inject(deps, cb)`**:`sidebarRightTabs`、`locale`、`configForms`、
  `uiWorkspace`、`pluginNavigation`、`connection`、`conversation`、`sessions` 等。
  它们在回调里**再证一次形状**(`src/client/services.ts`),证不过就当没有这个能力。
  当前调用点以 `src/client/index.ts` 的 `ctx.inject` 为准。

⚠️ **两个同名但无关的 `inject`,别混**(2026-10 核实):
`package.json` 的 `dsh.client.inject` 是**包名依赖边**,而且**只是信息性的** ——
上游类型注释逐字写着 *"Informational package-name dependencies, **not Cordis service
injection**"*(`packages/util/package-manifest/src/types.ts:84`)。它只影响 factory 预取、
prune 保留与 HMR 摘要,匹配方式是 `graphRows.get(包名)` **精确查表**,匹配不到**静默跳过**
(上游测试名就叫 `absent optional inject rows`)。**服务注入只看源码的 `export const inject`。**
所以清单里加一个 `"slots"` 是纯噪音(它不是包名),不加也毫无影响 —— 反过来,
把 `slots` 从源码的 `inject` 里删掉会让整页**响亮地**起不来
(`cannot get property "slots" without inject` → boot 抛出并列出那一行),不是静默失效。

三种写法的取舍:静态 inject 太硬;`ctx.get()` 采样一次太早(服务晚到就永远不接,且不报错);
`ctx.inject([...], cb)` 正好。

**新增能力时先问:没有它界面还能用吗?** 能,就走动态注入 + 降级。

## 快捷键

**本仓库的插件一律不声明默认键位**(`defaults: {}`)。命令照常注册,它会出现在宿主的
「设置 → 快捷键」里,由用户自己绑。理由是宿主在默认值重叠时**直接抛错**:

- `ShortcutRegistry.register` 对每个 runtime × platform 遍历已有命令,默认值重叠就抛
  `Conflicting shortcut defaults: <新 id> and <已有 id> (<runtime>:<platform>)`。源码见
  DSH 0.2.2-rc.3 的 `shortcuts` registry(`registry.ts:95-100`);判据是修饰键集合完全相等 +
  同一 code(`configuration.ts:160-164`)。它不把冲突留到 catalog 上让用户改。
- 于是**先注册的赢,后注册的整条 entry 失败**。`ui-workspace` 是 required entry
  (它的 `session.archive` 占着 `KeyA+primary+shift`,见
  `packages/client/ui-workspace/src/client/shortcuts.ts:113`)。它一挂,`uiWorkspace`
  服务永不就位,sidebar 与 chat 两个 required entry 跟着 pending,整页 `web boot`
  失败 —— 2026-11-15 桌面端起不来就是这么来的。
- 炸的是**宿主**的 entry,不是我们的 `try/catch`:插件先注册、宿主后注册时,抛错发生在
  宿主那一侧。注册顺序也不由我们控制。

三点别踩:

- 冲突检查覆盖**全部** runtime × platform(`registry.ts:86-101`),只避开当前平台没有用。
- 网页端还要避开浏览器保留键:`primary+shift+W` 是 Chrome 的关窗口,页面 JS 拦不住,
  所以自选页那个默认值在浏览器里很可能永远不触发。
- ⚠️ 现存例外:`dsh-invest-watchlist` 仍声明 `KeyW+primary+shift`(目前不撞宿主键位)。
  按本条应移除,留待单独处理。

## 二次挂载守卫

client-plugin runner 会为**每一次**注册强制分配新的 shadowing priority,于是席位注册表
自带的「同 id 去重」在**跨两次挂载**时永远不触发 —— 每个席位会被画两遍。
`entrySeated`(`src/client/services.ts`)读**原始账本**(`slots.entries(name)`)来判断,
`options.id` 或 `options.key` 命中都算。它在**这些地方**调用:

1. `apply` 开头(挡住同页重复挂载);
2. `shell.overlay` 的注入回调**内部**(窗口层、详情覆盖层与 toast host,席位分别
   `dsh-invest.windows` / detail / toast);
3. `sidebarRightTabs` 的注入回调**内部**(挡住「apply 时账本还空、之后别的挂载先注册了」的竞态窗口);
4. 左栏全局面板的两席(`main` / `sidebar.panellist`),按席补缺 —— 偏好可以被在线关掉
   再打开,重挂时只该补缺的那一席;
5. 右键菜单与插件页各行(`link-menu.ts` / `plugin-page.tsx`),按 key 逐条补缺。

**tab 类型是另一条账本**,由 `tabTypeSeated` 探 `tabs.entries()`。它不能靠上面那条判据:
类型坐在宿主的 `SidebarRightTabRegistry.ids` 里,而正文席位 `sidebar.right.pane.tab` 是
keyed 会话席位 —— 声明塌掉时席位条目整批消失、类型却留在原处。只探席位会在那个窗口里
重复 `register`,宿主抛 `tab type id "dsh-invest" is already registered`,异常穿出延迟注入,
**整条客户端启动链断掉**(不只是少一个 tab)。注册处仍包一层 try/catch 兜旧宿主(没有
`entries()` 时探测只能放行)。

**失败开放**:探测失误只该导致重复注册,绝不该导致不注册。

## i18n

- 界面装饰词进 `src/client/i18nZh.ts` / `i18nEn.ts`。英文那份声明为
  `satisfies Record<DictKey, string>`,所以少翻一条、多留一条废弃 key 都是**编译错误**。
- **领域文案**(阶段表)不进字典:`src/shared/stages.ts` 的每段文案都是
  `{ zh, en }`,因为那份模型同时是 HTTP 契约(见下)。`LocalizedText` 两种语言都必填。
- 加语言时:两份字典都改 + `src/shared/locale.ts` 的 `SUPPORTED_LOCALES`,并更新
  `tests/client/i18n.spec.ts` 的占位符奇偶性(它按字典自动跑)。
- **不要**把占位符语法改掉:`src/client/i18n.ts` 的 `interpolate` 沿用 harness 的
  `{name}` 语法 —— 没有语言服务时走它,装了语言服务时走 `ctx.locale`,两条路径必须
  对同一份字典给出同一个结果(`tests/client/i18n.spec.ts` 钉住这条)。

- **执行会话三块 UI 有自己的字典**:`packages/client/dsh-invest-executor-{session-ui,ticket,action-ui}`
  各持 `src/i18nZh.ts` / `i18nEn.ts`(key 一律以 `executor.` 开头)。它们不是独立的 Cordis
  插件,没有自己的 locale 注入点,所以核心在 i18n 层把三份字典并进 `dsh-invest`
  命名空间(见 `src/client/i18n.ts` 的 `DICT_ZH` / `DICT_EN`),再把同一个 `t` 逐层下传。
  `translatorFor('zh'|'en')` 只用于测试与缺省降级;生产路径禁止绕过 `t` 直接取字典。
  `back` / `retry` 这类跨功能词走宿主的 `common` 命名空间(查找链会自动落到它);
  离线回退在 `i18nZh/En.ts` 的 `COMMON_*` 里留一份副本,不并进注册字典。
  `tests/build/executor-ui-i18n.spec.ts` 是静态门禁:三块展示包 + 执行会话页壳里
  出现中文字符串/JSX 文本即失败(字典、`trajectory-copy.ts` 与 `styles.ts` 除外)。
  `tests/build/client-i18n-keys.spec.ts` 守另一条:`t('…')` / `translate('…')` 的
  **字面量 key** 必须在四份 zh 字典之一里(动态 key 不在判据内),对应
  「改调用点忘了改字典」那类事故。
  provider 注册的卡片(`integrations/*/src/client/executor-ui.tsx`)不归核心字典所有,
  也不在门禁范围内:它们拿到可选的 `TicketUiProps.t`,自己决定中文/英文或自带文案表。

- **Vela 的界面语言不跟随 document**:它只认 chart/workspace 的 `locale` 选项与
  `setLocale()`。宿主的语言 id 在 `src/client/chart/vela-locale.ts` 里映射成
  BCP 47 标签(`zh` → `zh-Hans`),并注册 Vela 的 `@luxalgo/vela/locales/zh-Hans`;
  三个 Vela 入口(主图、详情 K 线、权益曲线)都接同一条语言面。交给 Vela chrome
  长期持有的文案(顶栏动作、侧栏标题、图例动作)必须用 `msg()`(见
  `VELA_MESSAGES`),中文译文取自 `i18nZh.ts` 的 `vela.*`;面板内部打开时求值的
  文案仍走 `copy()`,换语言后重新打开即新语言。

## 设置

- 字段名的运行时真源是 `src/shared/prefs.ts` 的 `PREF_FIELDS`。`src/config.ts` 的 schema
  字段**只能逐个写出来**(schemastery 要字面量字典),所以「与 `PREF_FIELDS` 一致」由
  `tests/host/config.spec.ts` 逐项比对来守。
- 客户端只按字段名写、Host 只按字段名校验;两边对不上就是「界面能点、点了没反应」。
- 每个字段都 `.volatile()`(在线改不重挂 entry)+ `.loose()`(过期值降级为默认,而不是
  让 entry 加载失败)。两个修饰符都走 `volatileField` 特征探测,所以同一份产物也能装在
  更老的 schemastery 上。
- ⚠️ **volatile 字段解析出来是 cosmokit 的 `Volatile` 引用,不是字符串**。读它的当前值
  必须 `get()`(见 `src/config.ts` 的 `currentValue`)。直接读会得到 `{}`,`loose()` 又会
  把它当成不认识的值降级成默认 —— 表现为「配置里写了 hide,界面还是 show」。
- 偏好卡片的枚举用宿主的 **`Menu` 下拉**(触发按钮 `Button`、箭头用宿主的 chevron
  图标),布尔用 **`Switch`**:宿主没有 listbox / select 原语,而原生 `<select>` 是
  系统样式的按钮、和卡片其余控件不是一套观感;`Menu` 的 `selectedId` 正好把当前
  取值标在菜单里。开关同理 —— HTML 没有语义正确的两态开关(`checkbox` 是勾选语义)。
  都不改变依赖面:primitives 早已在依赖里(窗口关闭图标、`Menu`、模态面
  `Modal`/`useModalLayer`、`Button`、`Switch`),兼容预检也早就在审查它
  (见 COMPATIBILITY.md §1)。


## 日志与遥测

- **核心的新代码不写 `console.*`**,走 `ctx.logger`(经 `src/shared/log.ts` 的结构探测;
  服务缺席时它自动退回 console)。`tests/build/logging.spec.ts` 守住这条,白名单只有
  `shared/log.ts`、`client/diagnostics.ts`、`client/components/error-boundary.tsx`、
  `client/executor-session-boundary.tsx`、`client/styles.ts` 五个应急出口。
- **名字就是命名空间**:核心 `dsh-invest` / `dsh-invest/<area>`,子插件与 Provider 用
  `dsh-invest-<package>`。host exporter 只收 `dsh-invest*` 前缀 —— 别的插件的日志不会
  被写进本插件的文件。
- **子插件不 value-import 核心的 logger**:直接调环境里的 `ctx.logger`,本地留一个
  console 后备闭包;事件才通过 `ctx.inject(['investTelemetry'])` 消费核心的服务。
- **不记秘密**:请求体、响应体、凭据值、`x-dsh-invest-token` 一律不进日志;键名
  `token/apiKey/authorization/secret/password/cookie` 与 `Bearer xxx`、URL query 由
  `redactValue` 抹掉。遥测属性只放低基数标量(`action/venue/ok/code/ms/bytes`),
  不放标的代码、账户 id、金额。
- **落在哪**:host 日志 `$DSH_HOME/invest/logs/host-<pid>.jsonl`,事件
  `telemetry-<pid>.jsonl`(各 8 MiB + 一份 `.1`);浏览器 `warn/error` 经
  `/dsh-invest/client-log` 落 `<workspace>/.dsh/invest/client.log`(5 MiB + `.1`)。
  都是可删诊断;`VITEST` 下 `apply` 不落盘。
- **读取**:`GET /dsh-invest/telemetry?limit=N`(loopback,默认 200、上限 500);
  `/health.observability` 只回答「开没开、写到哪」。
- **边界**:观测层记运行诊断;交易事实仍只写执行会话自己的日志
  (`session.log` / `events.jsonl` / `session.sqlite`)。不要把成交写进日志文件。
- 三个部署方开关 `logLevel` / `telemetry` / `otlpEndpoint` **刻意非 volatile**:
  不出现 Plugins 表单,只从 `cordis.yml` 配置。OTLP 默认关;没有 `ctx.otel` 时
  自动降级为本地。
- 用户开关 `experienceImprovement`(插件详情页「加入体验改善计划」,默认开)
  是另一条闸:关掉后事件流与外发(含 provider 云 trace)都停,本机日志照写。
  不要把这两个开关合并 —— 部署方需要能整体关掉,用户需要能单独退出。
  详见 [`docs/architecture/20-observability.md`](docs/architecture/20-observability.md)。
- 云 trace 的公开默认端点是 `telemetry.dsh-invest.com` 的无凭据 relay;ARMS 端点与
  请求头只走运行期环境变量或私有 `build:bake`。公开构建不读 `.env`、不烘焙 ARMS;
  `prepack` 会拒绝把含本机端点的产物打包。relay 由项目运营方维护，实现不随本仓库发布。

## 订阅与选源

**同义多源的槽位由应用声明 scene，客户端只订阅 scene id。** 候选 dataset id 只出现在
`provideSceneBinding` 里；客户端不得硬编码某个候选 id，也不得自己排来源顺序或写回退。
单源 dataset 仍可直订；后端已经包了选源的门面 dataset（`dsh-invest:detail-news` 等）
也按单源面处理。

scene 的选源发生在宿主读路径，每次读都可能换候选；帧上的 `source` 是这次实际供数的
dataset id，不是订阅身份。应用客户端直订 dataset 的白名单与判据在
`packages/dsh-invest/tests/build/application-dataset-ids.spec.ts`，新增直订要么是单源，
要么改用 scene。

## 数据态约定

**设置与行情都已经是活的请求**（见「这是什么」）。设置面按上表分：图表页是展示面
（读不到设置就 fail open 到文档里的标的），偏好对话框是编辑面（读不到就只说「正在
读取」并给重试）；行情失败由图表的状态行回答。持仓/交易记录接入时按同一套办。

一句话：**每一次读取都必须落到「数据」或「可重试的失败说明」，永远不落进永恒的转圈。**
具体分两种面，处理**刻意不同**：

| 面 | 未读到数据时 | 为什么 |
|---|---|---|
| **展示面**（`InvestPage`） | **fail open 到默认值**，把完整界面画出来 | 它是静态内容 + 一个偏好；为了一个尚未到达的偏好把整页压成空白，会让打开过程看起来像坏了。实现与用例：`tests/client/invest-page.spec.tsx` 的「数据态约定」 |
| **编辑面**（`makeSettingsCard`） | **不画值行**，只说「正在读取」 | 把默认值画成「当前设置」是在告诉用户一个尚未读到的答案，而用户会据此判断自己的配置有没有生效。实现与用例：`tests/client/apply.spec.tsx` 的 `Host 分段还没到时…` |

其余两条：

- **失败要可重试，且重试点跟着失败点走。** 渲染期异常由 `InvestErrorBoundary` 接住并
  给出重试（`tests/client/error-boundary.spec.tsx`）；一次**读取**失败自带它的重试入口，
  不要指望用户去刷新页面 —— 刷新会丢掉界面上的其它状态。
- **每个状态都要有可断言的文本**，不要只靠视觉（转圈 vs 空白在测试里长得一样）。
  新增状态时先加字典 key，再加用例。

`status: 'loading' | 'ready' | 'unavailable'` 这套取值是从宿主的 `configForms` 快照来的
（`src/client/settings.ts` 的 `sync` 只认这三种，其余归 `loading`）。**加新状态时要同时
决定上表里它属于哪一行** —— 漏掉这一决定的表现就是「界面上什么都不说」。

## 样式

- **每个顶层选择器都必须以一个 `.dsh-invest-*` 类开头**(扁平命名空间)。裸元素选择器或
  与宿主撞名的类会污染整个 DSH。`tests/client/styles.spec.ts` 与构建期的类名覆盖检查都盯着它。
- 主题令牌必须是宿主**声明过**的名字(构建期核对),并且都带 fallback。
- **响应式一律走容器查询**,不用视口 media query:面板宽度跟随侧栏折叠与拖拽,而视口
  宽度在这个过程中一动不动。`@container` 只能作用于**后代**,不能改容器自己。
- 尺寸 containment 的副作用:`container-type` 元素会成为其 `position: fixed` 后代的
  包含块。加全屏覆盖层时必须改为 portal 到 `document.body`。

## 注释

- 只写**代码与文档都表达不了**的东西:为什么这么选、放弃了什么、哪条约束不写下来就会被破坏。
- 不写「这个函数做什么」(签名已经说了)、不写改动历史(git 有)、不写测试已经钉住的事实。
- 中文,与现有文件一致。**注释里不能出现游离反引号**:`src/client/styles.ts` 的 CSS 在
  模板字符串里,一个反引号会让它提前结束。

## 引用外部项目的纪律（**因两次同类错误而立**）

十九个外部项目是我们的设计依据,它们在开发机上以 symlink 存在,不随公开仓库发布。
**但"依据"必须能被追溯**，否则它会变成一种看起来很权威的虚构。公开文档里引用上游时写项目名与
版本,`路径:行号` 只在本地可核。我连续犯过两次同一类错误，所以把它写成规矩：

| # | 错误 | 真相 |
|---|---|---|
| 1 | 我列了"某个量化项目值得采用的 9 项"，其中 **5 项在它的代码里根本不存在** | 我读的是它的 `log/` 与 `README` 的**愿景**，不是代码 |
| 2 | 我写"实盘必须**先写日志再发单**（nautilus 的做法）" | 本地复核（v2.0.0rc7）：**它并没有解决这条**。Cache 写入是 `tx.send` 入队（`redis/cache.rs:1237-1248`）；event store 是**有界** `sync_channel`（默认容量 10_000、停写阈值 250ms，`writer/mod.rs:211-213`、`:48-55`），`submit` 返回 `Ok` 只表示**已入队**。设计文档逐字 *"Capture is **asynchronous**, not an acceptance gate on dispatch."*（`event_sourcing.md:102`）⚠️ **而同一 crate 的代码注释反过来声称** *"durably submitted **before** a subscriber observes it"*（`capture/adapter.rs:21`）—— **自相矛盾，采信实现与设计文档**。它的答案是 fail-stop 而非屏障：*"Fail-stop does not interrupt the run… No runtime component polls the halt signal"* |

**四条规矩**：

1. **每一句"某个外部项目有 X"都必须能给出 `路径:行号` + 逐字原文。**
   写不出行号，就只能写"**它声称**有 X"，不能写"它有 X"。
2. **引用必须写明版本。** nautilus 的 v1/v2 差异已经推翻过我们两处结论
   （"Cache 是唯一真源"是旧口径；`Environment` 的位置也变了）。不写版本的引用**半年后就是错的**。
3. **证据优先级：代码 > 该版本的文档 > `README` / `log` / 愿景文档。**
   最后三者长得最像"设计依据"，而它们最常是**意图**而不是**实现**。
4. **区分"它声称做了"与"它做到了"。** 前者可以证明动机，后者才证明可行性 ——
   而我们要的永远是可行性。

**自检**：一段"可取"的结论如果拿不出行号，它就该被降格或删掉，而不是留在文档里
等着三个月后被当成事实引用。

## Agent skills

工程流程技能（`ask-matt` 及它路由到的那批，装在 `.agents/skills/`，该目录 gitignore，
来源记在 `.agents/.dsh-skills.json`）读这里的三份配置。**设计讨论的产出必须落盘** ——
访谈完不写下来，下一轮会话只能重问一遍。

### Issue tracker

本地 Markdown：spec 进 `docs/superpowers/specs/YYYY-MM-DD-<topic>-design.md`（该目录不随
公开仓库发布），ticket 进 `.scratch/<feature>/issues/`。见 `docs/agents/issue-tracker.md`。

### Triage labels

沿用默认五档（`needs-triage` / `needs-info` / `ready-for-agent` / `ready-for-human` /
`wontfix`），写在 ticket 顶部或 spec 头部的 `Status:` 行。见 `docs/agents/triage-labels.md`。

### Domain docs

没有 `GLOSSARY.md`：领域词与不可逆裁定的真源是 `docs/architecture/` 的编号篇与 `D-xx`。
见 `docs/agents/domain.md`。

## 双通道发布

通道名就是 npm dist-tag:**界面、配置、脚本、CLI 一律只说 `latest` / `next`**,
不要另起「正式版 / 预览版」这类要二次翻译的说法。

- `latest` 是正式通道(npm 默认安装目标);`next` 是候选通道。
- 每个包用清单里的 `dsh.releaseChannels` 声明自己发哪条(缺省两条都发);
  只发预发布的包(如 `dsh-invest-canvas`)写 `["next"]`。
- **依赖边是唯一的隔离边界**:一个包的发布通道必须是它全部依赖通道的子集。
  `order` 拦「latest 成员依赖仅 next 的包」;dist-tag 不是隔离边界 —— 版本范围会跨 tag
  解析,只打 `next` 的包照样会被 stable 包的范围装上。
- `order` / `pack` / `verify-installed` / `publish` 都带 `--channel latest|next`;
  打包目录按通道分开(`dist/npm/<channel>` + `channel.json`),两个集合不能混。
- `next` 是滚动线:版本必须高于 `latest`,已发布但不在 `next` 上的成员跳过;
  `latest` 严格:只收非预发布版本号,已发布版本不能借发布挂新 tag(换通道走 `promote`),
  且 HEAD 的 tag 必须是 `v<核心版本>`、在 `main` 上。
- 同一个版本只允许在**晋升那一刻**同时占两个 tag:
  `promote --from dist/npm/next [--only 包名]` 搬 tag 并删掉 `next`;依赖仍停在 `next`
  上时先晋升依赖(毕业顺序:`promote` 依赖,再 `promote` 使用者)。
- 客户端:关于页与插件详情页「通用」分区可选 `latest` / `next`,切换落盘后强制重查一次;
  `update-check` 的缓存键含通道,正式用户看不到只存在于 `next` 的版本号。

命令、目录与验收细节见 [CONTRIBUTING.md](CONTRIBUTING.md#-发布) 与发布通道设计
（内部设计稿，不随公开仓库发布）。

## push 到 github 前

以下不能在实现功能和 commit 时做（实现时只能测对应的实现，不允许跑全量检查），只能在 commit 后要 push 到 github 前做。

```bash
pnpm run check:all   # lint / duplication → build:all → 核心与各包 check:all → check:skill / check:ui-primitives / release:order / release:test
```

根 `check:all` 是推送前 / 发版用的那条链（`ci.yml` 只跑其中的构建、类型与行为部分；
源码卫生那两条由 `.github/workflows/lint.yml` 单独跑），覆盖根 `package.json` 里列出的
全部包;核心包的
`prepublishOnly` 仍只跑**核心自己**的 `check:all`。

`check:all` 末尾还有四道闸:`pnpm run check:skill`(skill 引用的文件都在)、
`pnpm run check:ui-primitives`、`pnpm run release:order` 与 `pnpm run release:test`
(后两个都在 `scripts/release/`)。`release:order` 按 **npm 安装时会解析的段**算出
「谁必须先上 registry」,顺带守住「包间依赖一律 `workspace:`」;`release:test` 用 node
自带的 test runner 钉住它的判据。

要真发版时走同一条链的另外三步(`pack` → `verify-installed` → `publish`),
三步都要带 `--channel`;规则见上面的「双通道发布」。
各步要什么、凭据放在哪,见 [CONTRIBUTING.md](CONTRIBUTING.md#-发布)。
顺序错了的症状是用户 `pnpm add` **直接失败**,而那个错报在 registry 那一侧,
和我们自己的代码没有关系。

单独迭代时:

```bash
# 从根跑单测要指名包:pnpm 的 isolated node_modules 让根目录**看不到** vitest,
# 直接 `npx vitest` 会去 registry 现装一个 —— 跑的不是这个仓库的测试。
pnpm --filter dsh-invest exec vitest run tests/client/apply.spec.tsx   # 单个测试文件
pnpm --filter dsh-invest exec vitest run -t "服务到达时序"                # 按用例名筛
```

改动过 `pnpm-lock.yaml` 时多一条:**判据是 CI 那次 `install`,本机绿不算数**。
pnpm 的 `minimumReleaseAge` 默认 24h,而 DSH 的 runtime shim 给每次 pnpm 加了
`--config.minimumReleaseAge=0`(CLI 优先级高过 `pnpm-workspace.yaml`,覆盖不掉):
本机解析取最新版、lockfile 校验也放行,只有干净的 CI runner 按默认策略判。
2026-10-15 的 CI 就是这样红的(`rollup@4.64.7` 发布 8 小时就进了 lockfile)。
**不要**靠给某个包加豁免绕开;要么等满 24h,要么在策略生效的环境里重解析
(详见 `pnpm-workspace.yaml` 顶部注释)。

## 开发闭环

```bash
pnpm dev:watch      # esbuild 监听两半;会说明「该重启 dsh」还是「刷新页面」
pnpm dev:web        # 重启 dsh web(先杀旧实例),打印带 token 的 URL
pnpm dev:register   # 把包目录 packages/dsh-invest 注册到 profile(默认 web,可用 DSH_PROFILE 覆盖)
```

**host 半改动必须重启 dsh**(Node 模块不参与页面刷新);浏览器半刷新页面即可。
`dev:watch` 每次重建后都会把这句话再说一遍 —— 因为这是唯一会触发重建的地方。

**用哪个 `dsh`**:`dev:web` / `dev:register` / `pnpm e2e` 默认走 PATH 上的 `dsh`;
`DSH_BIN=/path/to/dsh` 可指定桌面内置包或源码 checkout。三个脚本启动时都会打印
解析到的路径与版本——本地与 e2e 版本不一致时,先看这一行(0.2.2-rc.3 才有
`conversation.input`,0.2.0-rc.2 没有)。

⚠️ **仓库根的 `.env` 里不能有 `DSH_*`**:宿主把调用方目录的 `.env` 当环境层读,
见到 `DSH_` 前缀就直接抛错退出 —— `pnpm dev:web` 在仓库根起进程,于是整个起不来
(证据与例外清单见 [COMPATIBILITY.md §1](./COMPATIBILITY.md#u-11))。开发用的
`DSH_INVEST_TELEMETRY_*` 走 `export`,别写进 `.env`。

`desktop` profile 由 Electron 应用独占管理,命令行改不了:用应用内的「插件」页,
填 **`packages/dsh-invest` 的绝对路径**。

⚠️ **注册/安装的目标永远是包目录,不是仓库根。** 仓库根没有 `dsh` 元数据;宿主读到它
会 `declares no dsh.bundle in its package.json` 并**跳过整个 bundle** —— 路由不注册、
右侧栏不出现,表现和「没装」一样。旧版本按 `link:<仓库根>` 注册过的 profile 会一直
留着那条依赖,`dev:register` 现在会在出口回读依赖 spec 并把这种错指认出来。

## 临时文件

一次性文件放 `.tmp/`(已 gitignore,`dev:watch` 的 pid 也在那里),用完删掉。


---

📡 daily picks: [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
