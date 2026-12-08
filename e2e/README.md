# e2e —— 真实 DSH 页面里的用户故事

一个文件夹 = 一个套件。套件里放的是 `scripts/e2e.mjs` 起一台隔离 DSH 之后，
Playwright 在**真页面**上点出来的轨迹；组件行为与产物接线由 `packages/*/tests`、
`verify` 负责，这里不重复。

## 目录分层

```
e2e/
├─ packages/                       packages/dsh-invest-* 与核心面
│  ├─ asset/ chart/ download/ home/ market/ me/ schedule/
│  ├─ stock-detail/ executor-session/ session-panel/ watchlist/
│  └─ core/{stream, mux, ui}/
├─ integrations/                   integrations/dsh-invest-provider-*
│  └─ dsh-invest-provider-<name>/
│     ├─ ui/                      插件页 / 设置 / 账户 / 下单 / 自选
│     ├─ data/                    直接打 router / data / datasets 的取数故事
│     └─ venues/<venue-id>/       「搜到 → 点中 → 画出 K 线」
├─ docs/                          文档配图
├─ journey/ onboarding/ performance/  跨包的路径、首跑与资源账单
├─ support/                       跨套件共用动作：导航/图表/自选/行情/首页/我的/详情/设置/provider 故事
├─ fixtures/                      mock 上游与脚本化模型
└─ README.md
```

`packages/core/ui/` 是核心插件详情页（通用/回放/代理分组、外部链接）与首页搜索面板的
价格/走势，它不在任何其它套件的目录下，所以单独登记成 `core-ui`。

## 套件

| 套件（CI id） | 目录 | 回答什么 | 需要 |
|---|---|---|---|
| `watchlist` | [`packages/watchlist/`](./packages/watchlist/) | 自选表、分组、表格设置、A 股源 | 公网（腾讯） |
| `mux` | [`packages/core/mux/`](./packages/core/mux/) | 订阅平面：一页一条 `/dsh-invest/mux`、自选不再轮询报价 | 公网（Binance/腾讯） |
| `stream` | [`packages/core/stream/`](./packages/core/stream/) | 合并推送：宿主只挂一条上游连接 | 公网；起本地 CONNECT 代理 |
| `core-ui` | [`packages/core/ui/`](./packages/core/ui/) | 投资核心插件详情页的偏好分组、更新通道、外部链接；首页搜索行的价格与走势 | 公网（新浪 A 股） |
| `asset` | [`packages/asset/`](./packages/asset/) | 资产页：账户空态、策略组合、空持仓 | 无（自己建 paper Executor Session，不启动） |
| `market` | [`packages/market/`](./packages/market/) | 行情页：分区、真实指数/全球行情、窄栏 | 公网（腾讯/新浪；东财可选） |
| `charts` | [`packages/chart/`](./packages/chart/) | 图表 tab、布局、标的选择 | 公网 |
| `trading` | [`packages/executor-session/`](./packages/executor-session/) | 交易页、策略/Executor Session、下单与审批 | 公网；agent 那条用脚本化模型 |
| `session-panel` | [`packages/session-panel/`](./packages/session-panel/) | 会话面板分区按工作区内容显隐 | 脚本化模型 |
| `detail` | [`packages/stock-detail/`](./packages/stock-detail/) | 标的详情的资讯/简况/盘口/分时与状态 | 默认 `page.route` 注入；东财分时用本地替身；真实源 opt-in |
| `downloads` | [`packages/download/`](./packages/download/) | 执行器的数据下载全形状：1 年 / 全史 / 6 个月 / 多周期 / 多标的 | binance 公网 + ccxt mock；全矩阵用 `DSH_E2E_DOWNLOAD_MARKETS` 扩 |
| `home` | [`packages/home/`](./packages/home/) | 首页：发现页卡片网格/详情栈/自定义布局/搜索，以及 OAuth 登录 | 公网（东财/腾讯/新浪；Viben 走 mock） |
| `me` | [`packages/me/`](./packages/me/) | 「我的」收口页与二级页：页头统一、深色底色、390px 窄屏 | 无（只用本地页面与路由） |
| `schedule` | [`packages/schedule/`](./packages/schedule/) | 事件提醒：发车板 → 详情页（执行历史与命中）→ 编辑器；价格预警的穿线、outbox 消息页、toast 与暂停；深色与 390px | 无（事件提醒与价格预警由故事自己建） |
| `onboarding` | [`onboarding/`](./onboarding/) | 首次引导：首开弹窗、问卷、跳过与重开 | 无（只用本地引导状态） |
| `journey` | [`journey/`](./journey/) | 新用户路径：装包后入口、首跑、看盘、自选、建策略、纸面盘、复盘 | 公网（行情）+ 本地 mock Viben |
| `rsi` | [`rsi/`](./rsi/) | 递归自我改进闭环：Token Plan 登录 → 连接交易所 → 实盘会话 → Agent 联建/切模型/下单平仓 → 收益 → 续费 | 无（Token Plan 与 ccxt 都是本地替身） |
| `perf` | [`performance/`](./performance/) | 资源账单：启动 → 打开投资 tab、5000 行自选的空帧/滚动/隐藏、隐藏页行情停推 | 无（数字随机器负载抖动，只做对比） |
| `providers` | [`integrations/`](./integrations/) | 所有数据源/交易所：每个源一条「搜到 → 点中 → 画出 K 线」，外加 ui/data 故事 | 公网；部分源要凭据（没有时自己 skip） |
| `ccxt` | [`integrations/dsh-invest-provider-ccxt/`](./integrations/dsh-invest-provider-ccxt/) | CCXT 长尾所：图表、Key、下单、自选 | 默认 mock；真实公网 opt-in |
| `longbridge` | [`integrations/dsh-invest-provider-longbridge/`](./integrations/dsh-invest-provider-longbridge/) | 长桥行情与账户 | 长桥 token |
| `docs` | [`docs/`](./docs/) | 文档配图：每篇 md 一条，截图写进 `apps/docs/content/_screenshots/` | 公网 + Chrome |
| `domestic` | [`domestic/`](./domestic/) | **国内用户身份**：zh-CN / Asia/Shanghai，中文导航、红涨绿跌、A 股行情与自选 600519 | 公网（腾讯） |
| `mirror` | [`mirror/`](./mirror/) | **国内用户身份**：从 npmmirror 装已发布的 `dsh-invest-workbench`，打开投资面板并拿到 A 股报价 | 公网 + npmmirror + Chrome |
| `platform` | [`platform/`](./platform/) | **跨平台烟测**：各平台的投资面板与工作区路径，Windows 盘符工作区的执行会话落盘 | 无 |

FMP 的故事（EOD 图表与自选）已并进 `integrations/dsh-invest-provider-fmp/`，归 `providers`
套件；没有 `FMP_API_KEY` 时它们自己 skip，不再有独立的 `fmp` 套件。

整合包（`integrations/`）的索引、`ui/data/venues` 的落位规则和每个源的已知跳过，
见 [`integrations/README.md`](./integrations/README.md)。

CI 的套件清单只有一份，在 [`.github/workflows/e2e.yml`](../.github/workflows/e2e.yml)
的 `SUITES` 里；上表是索引，**两边不一致时以 CI 为准**。`plan` job 会扫描磁盘上的
所有 `*.spec.ts`，逐个核对它是否落在某个已登记的 `path` 下，漏登记会让它直接 `exit 1`。

CI 的 `e2e` job 是「套件 × 平台」矩阵：Linux（`ubuntu-latest`）跑完整套件，
macOS（`macos-latest`）与 Windows（`windows-latest`）跑 `platform` 套件和已经
登记为跨平台的套件（目前 `me`、`onboarding`）。完整套件大多是共享工作区的串行故事，
对宿主布局、滚动条和时序敏感；逐套件在 macOS / Windows 上稳定后，再把
[`.github/workflows/e2e.yml`](../.github/workflows/e2e.yml) 的 `SUITES` 里那条的
`platforms` 加上。手动触发时 `platforms` 可填 `all` 或 `linux,windows` 收窄；
本地 `pnpm run e2e` 只跑当前平台。

自动交易的设计笔记不在 e2e 里：它在 [`docs/trading/README.md`](../docs/trading/README.md)。

## 用户身份

`e2e/support/personas.ts` 定义「这次跑的是谁」。现在只有 `DOMESTIC`（国内用户）：

| 维度 | 国内用户 | 钉在哪 |
|---|---|---|
| 界面语言 | `zh-CN` | 故事里 `test.use(DOMESTIC.browser)`；一级导航必须是中文 |
| 时区 | `Asia/Shanghai` | 同一份 `test.use`；A 股/分时的本地时间按北京时间算 |
| 装包来源 | `https://registry.npmmirror.com` | `DSH_E2E_INSTALL=mirror`（见 `mirror/`） |

身份的两条护栏：

1. **发布前**：`node scripts/release.mjs verify-mirror` 把 tarball 解成 workspace 成员，
   用 pnpm 从 npmmirror 装一遍并再跑 `--frozen-lockfile`（用户更新时 pnpm 会按
   `minimumReleaseAge` 校验整份锁文件）。版本在镜像上缺失会在这里红。
2. **发布后**：`mirror` 套件每天装一次 npmmirror 上已发布的 workbench 并打开页面，
   证明「镜像用户装得上、打得开」；产品面的中文/红涨绿跌/A 股由 `domestic` 套件每天跑。

## 规则

- **新增套件**：建目录，写 `NN-*.spec.ts` + `README.md`，把目录登记进 CI 的 `SUITES`。
  套件自己的点击动作放 `helpers.ts`；跨套件会复用的动作放 `e2e/support/`（见下表）。
  缺登记会让 CI 红或者让它静默不跑。
- **新增 provider 故事**：先看 [`integrations/README.md`](./integrations/README.md) 的
  落位规则 —— `venues/<venue-id>/`（搜到→点中→画 K 线）、`data/`（直接打路由）、
  `ui/`（插件页/设置/账户/下单/自选）。目录名就是 provider 的 npm 包名
  `dsh-invest-provider-<name>`。
- **嵌套套件**：套件目录嵌在另一个已登记套件的 `path` 下时（`ccxt`、`longbridge`
  都在 `integrations/` 底下），除了登记 `SUITES`，还要在
  [`playwright.config.ts`](../playwright.config.ts) 给它一个 project，并让 CI 那条套件用
  `DSH_E2E_PROJECTS` 只跑这个 project —— 否则外层套件的路径会把子套件一起带上。
- **命名**：`NN-kebab-slug.spec.ts`；编号只要求**唯一**，不要求连续（历史缺号不用补）。
  测试标题用 `test.describe('US-<N> <中文标题>')`，读故事时应能直接看到用户做了什么。
- **串行**：`workers: 1`，所有故事共用同一份 profile 与工作区。每条故事自己建数据
  （`unique()` 后缀），不要依赖执行顺序。
- **顺序**：`ccxt` 是独立的 Playwright project 且**最后**跑 —— 它会留下交易所连接、账户
  与策略；`longbridge` 也是独立 project，排在它前面。其它套件都在 `main` project 里，
  所以 `providers` 套件在 CI 里用 `--project main` 排除两个子套件。
- **共享入口轨迹**：跨套件动作统一放 [`support/`](./support/)，import 直接指向具体模块
  （导航 → `support/trading.ts`，图表标签 → `support/chart.ts`，自选 → `support/watchlist.ts`，
  provider 故事 → `support/provider-story.ts`，完整表见技能文档）。套件 `helpers.ts` 只留
  这个套件独有的动作。改 support 里的函数签名要全仓搜一遍调用方。
- **公共启动门与引导状态**：干净 `DSH_HOME` 首屏那几层遮蔽只有一份实现 ——
  `support/gates.ts`（宿主登录 / API key / 预览 + 投资首启引导）与
  `support/onboarding.ts`（引导整页/弹窗、`onboarding.json`、浏览器兜底键）。
  直接 import support，新故事别再复制 `Get started`、`onboarding-page` 这一套选择器。`openChart` 默认在导航前抑制引导；**测引导本身**的套件传
  `openChart(page, { suppressOnboarding: false })`，并且只用 `dismissHostGates`
  关宿主门（用完整版会关掉被测对象）。
  会被宿主门挡住的按钮（例如 Plugins 页的插件卡）用 `clickThroughGates`，别自己复制重试循环。
- **公共 fixture**：`fixtures/mock-*.mjs`、`fixtures/scripted-model.mjs` 由
  `scripts/e2e.mjs` 注入，别在 spec 里自己起。
- **截图**：一律走 `testInfo.outputPath()`（或 `support/shot.ts` 的 `shot()`），落在
  `artifacts/e2e/results-<RUN_ID>/`；`e2e/*/screenshots/` 已 gitignore，**截图不进仓库**。
  固定路径会在每次运行后改写工作区，旧图还会被当成这次运行的证据。
- **隔离**：`scripts/e2e.mjs` 用临时 `DSH_HOME` + 临时工作区；不碰开发机 profile。
  host 半改动必须重启 dsh，浏览器半刷新页面即可。

## 跑

前置：`dsh` 在 PATH、本机有 Chrome（配置用 `channel: 'chrome'`）、`pnpm install` 过、
能访问公网。

```bash
pnpm run e2e                                            # build:all + 隔离 DSH + 全部套件
DSH_E2E_PATH=e2e/packages/watchlist pnpm run e2e        # 只跑一个套件
DSH_E2E_PATH=e2e/packages/watchlist/01-open-and-browse.spec.ts pnpm run e2e
DSH_E2E_GREP='US-13' pnpm run e2e:run                   # 已构建过，只重跑
DSH_E2E_KEEP=1 pnpm run e2e:run                         # 保留临时 HOME/工作区
```

`e2e:run` 不会构建：改过 `src/` 却只跑它，测的是旧 `lib/`。

行情缓存跨次复用：临时 HOME 的 `invest/cache`（目录、数据集、K 线）与 `invest/lake`
接到 `.tmp/e2e-cache`，下一次运行直接命中；设置、自选、日志与凭据仍留在临时 HOME。
`DSH_E2E_NO_CACHE=1` 跑冷启动，`DSH_E2E_CACHE_DIR=...` 换目录（CI 用工作区里的
`.e2e-cache` 交给 actions/cache）。两个 e2e 抢同一个目录时，后到的自动冷启动。

## 装一遍（不属于套件矩阵）

矩阵里的套件用 `dsh plugin add <包目录>` 装插件，Node 会从仓库往上走、吃到仓库的
devDependencies —— 某个包**没声明**的运行期依赖照样解析得到，缺声明的回归测不出来。
`packed-install` job（`pnpm run e2e:packed-install`）把当前提交的每个可发布包打成
tarball、装进一个空消费者，再自检：声明的 `dependencies` 都解析得到、宿主半都
`import` 得动、ccxt 的动态加载真能发现长尾。链接目录的套件测不到这三条。

写故事、找截图、失败取证的完整流程见仓库技能
[`.dsh/skills/writing-e2e-ui-checks/SKILL.md`](../.dsh/skills/writing-e2e-ui-checks/SKILL.md)。

## 历史名字

`stock-detail/` 原名带下划线（`stock_detail`）。`docs/superpowers/` 下的历史计划/规格仍用旧名，命令里的路径需要按上表
替换；已提交过的旧截图在 git 历史里，工作区不再保留。`download-historical-data/` 已随旧下载页一起删除，
历史数据相关故事改在 `e2e/packages/download/` 与 `e2e/packages/executor-session/12-simulator.spec.ts`、
`13-data-ledger.spec.ts`。`providers/` 在 2026-12 拆成
`e2e/integrations/dsh-invest-provider-*/`；`charts/`、`downloads/` 同期改名为
`packages/chart/`、`packages/download/`。`trading/`、`perf/` 再改名为
`packages/executor-session/`、`performance/`。
