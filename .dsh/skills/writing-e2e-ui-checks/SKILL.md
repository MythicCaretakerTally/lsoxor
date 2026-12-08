---
name: writing-e2e-ui-checks
description: 'Use when you implemented or changed a UI surface in this repo (panel, dialog, tab, table, drawer) and must prove it in a real DSH page - writing a Playwright story that clicks through it, running that story against an isolated DSH, and opening the screenshots yourself. Triggers: e2e, Playwright, 截图, screenshot, 点击验证, 视觉回归, 真实浏览器, artifacts/e2e, 界面测试.'
---

# 给自己实现的界面补一条真实 e2e，并亲眼看截图

## 核心原则

一条故事 = **用户轨迹 + 可断言的文本 + 你自己打开看过的截图**。

- 断言回答「行为对不对」；截图回答「画出来对不对」。两者缺一不可。
- **没有用 `read_image` 打开过本次运行产出的 PNG，就不算验证过界面。**
- 跑通不等于画对：元素可见也可能是空的、被裁的、压在遮罩下面的。

## 0. 先认路（所有路径）

| 东西 | 路径 |
|---|---|
| Playwright 全局配置（testDir / 串行 / 超时 / 产物目录） | [`playwright.config.ts`](../../../playwright.config.ts) |
| 起隔离 DSH、注入带 token URL、调 Playwright | [`scripts/e2e.mjs`](../../../scripts/e2e.mjs) |
| **套件索引与规则（先读）** | [`e2e/README.md`](../../../e2e/README.md) |
| 交易故事 | [`e2e/packages/executor-session/`](../../../e2e/packages/executor-session/) |
| 自选故事 | [`e2e/packages/watchlist/`](../../../e2e/packages/watchlist/) |
| 跨套件共用点击动作 | [`e2e/support/`](../../../e2e/support/)（模块表见第 2 节） |
| 本套件独有的点击动作 | `e2e/<dir>/helpers.ts` |
| 本套件的故事清单（写故事时同步更新） | `e2e/<dir>/README.md` |
| 你实现的组件 | `packages/dsh-invest/src/client/components/`、`packages/dsh-invest-watchlist/src/client/components/` |
| 界面双语文案（选择器用） | 同包 `src/client/i18nZh.ts` / `i18nEn.ts` |
| DSH 真正加载的产物 | `packages/<pkg>/lib/`（**不是 `src/`**） |
| 本次运行的全部现场 | `artifacts/e2e/results-<DSH_E2E_RUN_ID>/` |
| 每个测试的目录（截图落这里） | `artifacts/e2e/results-<RUN_ID>/<测试目录>/` |
| 失败自动截图 | 上目录的 `test-failed-1.png` |
| 失败页面无障碍快照（找选择器的金矿） | 上目录的 `error-context.md` |
| 失败 trace | 上目录的 `trace.zip` |
| HTML 报告（给人看） | `artifacts/e2e/html/index.html` |
| CI 的 e2e | [`.github/workflows/e2e.yml`](../../../.github/workflows/e2e.yml) |
| 临时 DSH_HOME / 工作区 | `mkdtemp` 出来的 `/tmp/dsh-invest-e2e-home-*`（macOS 在 `/var/folders/...`）；`DSH_E2E_KEEP=1` 会打印确切路径 |

环境变量（都由 `scripts/e2e.mjs` 注入或读取）：

| 变量 | 用途 |
|---|---|
| `DSH_E2E_URL` | 带 token 的地址；`support/env.ts` 的 `appUrl()` 读它，**永不在 spec 里写死端口** |
| `DSH_E2E_WORKSPACE` | 临时工作区绝对路径；需要直接读 `watchlist.json` / `accounts.json` 时用 |
| `DSH_E2E_PATH` | 只跑某些文件/目录，逗号分隔 |
| `DSH_E2E_GREP` | 按 `test.describe`/标题过滤 |
| `DSH_E2E_RUN_ID` | 产物目录后缀（脚本自动设时间戳） |
| `DSH_E2E_KEEP=1` | 保留临时 HOME/工作区并打印路径 |
| `DSH_E2E_REUSE_CREDENTIALS=1` | 把本机模型凭据复制进临时 HOME（仅本次） |
| `DSH_E2E_REAL_MODEL=1` | 解锁需要真实模型的故事（如 US-12） |
| `DSH_E2E_DISABLE_DOTENV=1` | 不读仓库根 `.env`，用来验证「没有 Token」的隐藏/跳过分支 |
| `CI=true` | 失败重试 1 次 |

前置：`dsh` 在 PATH、本机有 Chrome（配置用 `channel: 'chrome'`，不下载浏览器）、`pnpm install` 过。

### 本地 `.env`（Token / API Key）

`scripts/e2e.mjs` 启动时会读**仓库根**的 `.env`（已 gitignore），把键值放进这次 DSH 与 Playwright 的环境；**工作区 `.env` 的值优先于启动环境**，空值不覆盖已有值，`DSH_E2E_*` 控制变量不会被 `.env` 覆盖。日志只打印载入了多少个变量，不打印值。

- 把 `LIXINGER_TOKEN` / `TUSHARE_TOKEN` / `FMP_API_KEY` / `INFOWAY_API_KEY` 等放进 `.env`，`pnpm run e2e` 就能跑需要凭据的故事；故事用 `process.env.XXX` 自己决定跳过。
- 要验证「没配 Token 时入口隐藏」，加 `DSH_E2E_DISABLE_DOTENV=1`，并确保 shell 里也没有同名变量。
- `.env` 里不要写 `DSH_E2E_PATH` / `DSH_E2E_GREP` 这类控制变量（会被忽略）；测试断言里也永远不要出现 Token 值本身。

## 1. 在自己的实现里埋锚点

先看你的组件里已有什么，再决定选择器。用 grep 工具搜你的组件文件里的 `data-testid`（`packages/<pkg>/src/client/components/<file>.tsx`）。**新界面优先加 `data-testid`**，它不会随文案/语言变化。

```ts
// 本仓库组件多用 createElement；JSX 里就是 data-testid="my-dialog"
createElement('div', { className: 'dsh-invest-my-dialog', 'data-testid': 'my-dialog' }, ...)
```

约定：

- kebab-case，不带插件前缀：`table-settings`、`settings-close`、`my-dialog-submit`。
- testid 打在**容器**和**关键控件**上，不要每个节点都打；内部用 `getByRole` / `getByText` 走。
- 顺序/身份这类状态放 `data-*`（如 `data-column-id`、`data-group-id`），不要靠 `nth-child`。
- 派生 id 保持可预测：`settings-tab-${id}`、`settings-toggle-${key}`、`settings-pane-${tab}`。
  设置类面板的**分区容器**就是 `settings-pane-${tab}`，可见性/文本断言放在 pane 上；
  放在整个 dialog 上会被别的分区满足。
- 双语按钮用 `getByRole('button', { name: /更多|More/ })`；切语言断言用 `{ exact: true }`。
- 宿主外壳的锚点（已稳定）：`getByLabel(/打开右侧边栏|Open right sidebar/)`、`[data-sidebar-right-guide]`、`[data-dockkit-strip]`。
- portal 到 `body` 的弹窗/抽屉从 `page` 查，不要从面板查；tab 与工作台窗口可能同时存在两份，用 `.last()` 或 `surface(page)` 定域。
- **禁止**：`nth-child`、`css-xxxx` 这类生成类名、宿主内部结构、精确到某一刻的价格/数字。


## 2. 写故事文件

放哪：核心交易界面 → `e2e/packages/executor-session/`；自选 → `e2e/packages/watchlist/`。

### 共用动作在 `e2e/support/`

跨套件会复用的动作按模块放，不要在每个套件的 `helpers.ts` 里再复制一份：

| 模块 | 放什么 | 常用导出 |
|---|---|---|
| `support/env.ts` | 地址、隔离目录、唯一后缀 | `appUrl`、`dshHome`、`workspaceDir`、`unique` |
| `support/gates.ts` | 宿主启动门与投资首启遮蔽 | `dismissHostGates`、`passModalGates`、`clickThroughGates`、`dismissStartupGates`、`dismissOnboarding` |
| `support/onboarding.ts` | 引导状态、入口与本地兜底键 | `onboardingPage`、`forgetOnboarding`、`seedOnboardingDismissed`、`suppressOnboarding` |
| `support/trading.ts` | 投资面板/图表/交易页导航、设置里的交易账户、执行会话 | `openChart`、`openTrading`、`enterTrading`、`ensureRailNav`、`openExchangeTab`、`createStrategy`、`createExecutorSession`、`startExecutorSession` |
| `support/chart.ts` | 图表标签条与布局菜单 | `openChartTabs`、`tabs`、`openMenu`、`openAllLayouts`、`isBarsUrl` |
| `support/watchlist.ts` | 自选页 | `openWatchlist`、`surface`、`resetWatchlist`、`addSymbol`、`seedWatchlist`、`openSettings`、`restorePreferences` |
| `support/market.ts` | 行情页 | `openMarket`、`openMarketTab`、`waitForRows` |
| `support/home.ts` | 首页 | `openHome`、`openDiscover`、`openRanking`、`RANKING` |
| `support/me.ts` | 「我的」收口页 | `openMe`、`openMeEntry` |
| `support/detail.ts` | 标的详情 | `openDetail`、`seedTencentSymbol`、`envelope`、`mockDetail` |
| `support/shot.ts` | 截图并 attach 到报告 | `shot` |
| `support/provider-story.ts` | 每个 provider 一条「搜到 → 点中 → 画出 K 线」 | `runProviderStory`、`ProviderStory` |
| `support/touch.ts` | 触摸手势 | `touchDrag`、`selectAcross` |
| `support/vela-panels.ts` | Vela 面板 | `openVelaPanel`、`closeVelaPanel` |

只在单个套件里用的动作留在该套件的 `helpers.ts`（如 `asset/mockPortfolios`、`download/` 的湖动作、
`journey/` 的向导动作）。加新 support 模块前先看现有模块能不能放下。

**新插件** → 新建 `e2e/packages/<pkg-short>/`（数据源则建
`e2e/integrations/dsh-invest-provider-<slug>/`），同时在 [`scripts/e2e.mjs`](../../../scripts/e2e.mjs) 里
`dsh plugin --profile web add ...` 那一组加上包目录（`CORE_DIR`/`PLUGIN_DIR` 目前是单个常量，
多插件时改成数组），否则页面里根本没有你的插件。

命名：目录名与文件名都用 kebab-case，`NN-<kebab-slug>.spec.ts`，先看目录里已用掉的编号；`test.describe('US-<N> <中文标题>')`，测试标题写用户做了什么。跨套件会复用的动作加进 `e2e/support/` 的对应模块；只在这个套件用的动作放 `helpers.ts`。**断言留在 spec 里**。

编号只要求**唯一**，不要求连续：历史缺号不必补。也不要为了「整齐」重排既有故事 ——
执行顺序按文件名字典序，重排会改故事之间的先后；真要重排就一次改到底，并先确认
新旧字典序完全一致（2026-11 重排 `e2e/packages/executor-session` 时就是这么保住顺序的）。

**一个含 `*.spec.ts` 的目录 = 一个套件 = CI 矩阵里的一个 job**（`fixtures/` 与只有
设计笔记的目录不算）。新增目录必须同时登记
[`e2e/README.md`](../../../e2e/README.md) 和 [`.github/workflows/e2e.yml`](../../../.github/workflows/e2e.yml)
的 `SUITES`（`plan` job 扫描所有 spec，逐个核对它是否落在某个已登记 `path` 下）。
只写 spec 不登记，`plan` 会直接 `exit 1`，整个 E2E workflow 在第一步就红。

入口轨迹先查 support：导航用 `openChart` / `openTrading` / `ensureRailNav`（`e2e/support/trading.ts`），
标签条用 `openChartTabs`（`e2e/support/chart.ts`），自选用 `openWatchlist`（`e2e/support/watchlist.ts`）。
新面板如果挂在这些入口下，把「怎么走到入口」补进对应 support 模块，再从故事里调用；只在一个
套件里用的动作放该套件的 `helpers.ts`。改 support 里的函数签名要全仓搜调用方 —— 它们没有
TypeScript 项目覆盖，断了只会跑挂，不会在 `check` 里报错。

```ts
/** 用户故事：<一句话轨迹>。 */
import { expect, test } from '@playwright/test';
import { openWatchlist, resetWatchlist, surface } from '../../support/watchlist.ts';

test.describe('US-13 表格设置里的新面板', () => {
  test.beforeEach(async ({ page }) => {
    await openWatchlist(page);
    await resetWatchlist(page); // 故事共用同一工作区，先回空态
  });

  test('打开面板、切 tab、看到真实内容', async ({ page }, testInfo) => {
    const panel = surface(page);
    await panel.getByTestId('table-settings-button').last().click(); // 可能同时有 tab 与窗口两份
    const dialog = page.getByTestId('table-settings');
    await expect(dialog).toBeVisible();

    await dialog.getByTestId('settings-tab-columns').click();
    await expect(dialog).toContainText(/换手|Turnover/);

    // 断言全部通过后再截图；名字用 ASCII，避免路径拼装问题
    await page.screenshot({ path: testInfo.outputPath('us13-settings.png'), fullPage: true });
  });
});
```

节奏与状态：

- 只证明面板本身时用 `locator.screenshot({ path: testInfo.outputPath(...) })`；要证明页面整体时用 `page.screenshot({ ..., fullPage: true })`。
- 用 `expect(...).toBeVisible/ToContainText/ToHaveCount` 等状态，别用固定 sleep；只有动画/菜单收起这类没有可观察态时才用短 `waitForTimeout`。
- 受控 checkbox 点完后不会立刻翻转：`click()` + 等状态，不要 `check()`。
- 长故事 `test.setTimeout(180_000)`；默认 90s / 断言 15s。
- 每个故事自己建数据（`unique()` 后缀），不要依赖执行顺序。
- 真实行情只断言形状/顺序/计数（`/[\d,]+\.[\d]{2}/`），不绑定某一刻的价格。
- 窄屏/深色/语言：`page.setViewportSize(...)`、点主题/语言按钮后再截；结束时用
  `restorePreferences(page)`（`e2e/support/watchlist.ts` 里有）恢复，别把状态留给下一个故事。

## 3. 跑起来

**默认走隔离运行**（临时 DSH_HOME + 临时工作区，不碰你的 profile）：

```bash
# 改了 src：先构建，再跑单条故事（脚本会建干净的 DSH）
DSH_E2E_PATH=e2e/packages/watchlist/13-my-panel.spec.ts pnpm run e2e

# 已经构建过，只重跑，不构建
DSH_E2E_PATH=e2e/packages/watchlist/13-my-panel.spec.ts pnpm run e2e:run

# 按标题过滤 / 多文件 / 保留现场
DSH_E2E_GREP='US-13' pnpm run e2e:run
DSH_E2E_PATH=e2e/packages/watchlist,e2e/packages/executor-session pnpm run e2e:run
DSH_E2E_KEEP=1 pnpm run e2e:run
```

- `pnpm run e2e` 会先 `build:all`（三个包全建），`e2e:run` **不会**；改了 `src/` 却只跑
  `e2e:run`，测的是旧 `lib/`。第一次构建后用 `e2e:run` 迭代；输出里的
  `Already up to date` / profile 提示是正常噪音。
- 用 `pnpm exec playwright ...`，不要 `npx playwright`（pnpm 隔离安装，npx 可能现装另一个版本）。
- **不要并发跑两条 e2e**：DSH 单进程单工作区，`workers: 1`。
- **`ccxt` 最后跑**：它是 `playwright.config.ts` 里独立的 project（`testIgnore`/`testMatch`），
  因为故事会留下交易所连接、账户与策略；新套件默认进 `main` project，别把会改共享状态
  的故事放进 `main` 的靠前位置。
- **不要在 DSH Web 会话里随手 `pnpm dev:web`**：它会杀掉所有 `dsh web`，包括你正在对话的这个页面。
- 快循环（已知 URL 时）：`DSH_E2E_URL='http://127.0.0.1:<port>/?token=...' DSH_E2E_RUN_ID=$(date +%s) pnpm exec playwright test --config playwright.config.ts e2e/packages/watchlist/13-my-panel.spec.ts`。URL 必须带 token；不设 `DSH_E2E_RUN_ID` 时产物落在固定的 `artifacts/e2e/results`，容易看到上一次的旧图。
- 需要真实模型的故事：`DSH_E2E_REAL_MODEL=1 DSH_E2E_REUSE_CREDENTIALS=1 ...`，普通运行会 skip。

## 4. 找到本次的图，然后亲眼看

```bash
# 按“这次写的截图名”跨所有运行找，只留最近 30 分钟写出的（-mmin 在 macOS/Linux 都有）
find artifacts/e2e -name 'us13-settings.png' -mmin -30

# 需要看时间/大小挑一个时
find artifacts/e2e -name 'us13-settings.png' -mmin -30 -exec ls -l {} +
```

**不要用 `ls -td artifacts/e2e/results-* | head -1` 认本次运行**：并发/中断的运行会留下只有
`.playwright-artifacts-*` 的空目录，mtime 比你的结果还新，`head -1` 就指到它。
`scripts/e2e.mjs` 也不打印 `DSH_E2E_RUN_ID`（只打印 URL 与 workspace），
所以「本次」只能靠**截图文件名 + 写入时间**确认。

真实目录长这样（所以必须 find，不能拼）：

```text
artifacts/e2e/results-1792497178919/watchlist-01-open-and-brow-c21cf-情-从空白到两只行情：价格、涨跌幅、走势、概览都是真的/us1-market.png
```

拿到**绝对路径**后调用 `read_image`（不是 `read`；`read` 只读文本），路径含中文/空格要加引号。
绝对路径 = `pwd`（仓库根）+ `artifacts/e2e/...`：

```text
read_image("/Users/<you>/<repo>/artifacts/e2e/results-1792.../watchlist-13-my-panel-US-13 .../us13-settings.png")
```

看图时逐条核对：

1. 新界面真的出现了，不是空壳/加载态/错误态。
2. 没有被侧栏宽度裁掉，关键列/按钮在视口内（必要时 `toBeInViewport()`）。
3. 没有和宿主 UI 重叠、没有被遮罩盖住、没有被 `position: fixed` 错位。
4. 空态/错误态文案可读（如果这条故事覆盖它）。
5. 深浅色、窄屏按故事要求切换后仍然可读。
6. tab 与工作台窗口两份时，截的是你要证明的那一份。
7. 截图时机在断言之后（状态已稳定），滚动位置是你要展示的那一段。

要把截图交给用户看时，用 `present` 把 PNG 作为文件卡片给出，并在回复里写清它是哪次运行、哪条故事。`read_image` 只给你自己看，`present` 是给人打开。

失败时：

1. 看同目录的 `test-failed-1.png`。
2. 读同目录的 `error-context.md`——里面的 **Page snapshot** 是当时页面的可访问树，用来改选择器最快。
3. 改选择器/等待后重跑；给人看报告用 `pnpm exec playwright show-report artifacts/e2e/html`，trace 用 `pnpm exec playwright show-trace <.../trace.zip>`。

**旧图陷阱**：`artifacts/e2e/foo.png` 这类固定路径的图不会因为这次失败而消失。用固定路径时先比对 mtime 与本次运行时间，否则你是在给上一次的运行背书。新故事一律用 `testInfo.outputPath()`。

## 5. 固化

- 在 `e2e/<dir>/README.md` 的表格里加一行：故事、用户轨迹、关键断言 + 截图名。
  临时写来验证一次的故事删掉即可，不必进 README/CI；要留下的回归故事才做这一步。
- 新目录要进 CI：在 [`.github/workflows/e2e.yml`](../../../.github/workflows/e2e.yml) 的 `SUITES`
  里登记 `path`。`plan` job 会拿磁盘目录对账，漏登记直接 `exit 1`。push/PR 默认只跑
  `watchlist`，其余套件在手动 `suites=all` 或显式列 id 时才跑。
- 截图只进 `artifacts/`（已 gitignore）：不要提交大图，也不要写 `e2e/<dir>/screenshots/`
  —— 它同样在 gitignore 里，而且固定路径会在每次运行后改写工作区、让旧图看起来像这次的证据。
  `shot()`（`e2e/support/shot.ts`）必须是 `testInfo.outputPath()` 的薄包装。把本次截图的路径贴进报告。
- 纯逻辑/边界情况仍归 `tests/` 的 vitest；e2e 只留「用户在真实页面上走一遍」的故事。

## 常见错误

| 做法 | 后果 / 正确做法 |
|---|---|
| 跑完只看终端绿 | 界面可能空白/错位。必须打开本次 PNG。 |
| `page.screenshot({ path: 'foo.png' })` | 落在 cwd，且下次失败还留着旧图。用 `testInfo.outputPath()`。 |
| 往 `e2e/<dir>/screenshots/` 写图 | 每次运行都改写工作区，旧图还会被当成这次证据。用 `testInfo.outputPath()` / 套件 `shot()`。 |
| 新目录只写 spec、不登记 CI | `plan` job 扫描所有 spec，核对是否落在已登记 `path` 下，直接 `exit 1`；同时补 `e2e/README.md` 的索引。 |
| 跨套件动作又复制一份到套件 `helpers.ts` | 两套选择器会漂移。共用动作进 `e2e/support/`，套件 helpers 只留本地动作。 |
| 写死 `127.0.0.1:43120` 或 token | 每次启动都变。用 helpers 的 `appUrl()` / `DSH_E2E_URL`。 |
| 只跑 `e2e:run` 就说改好了 | DSH 加载 `lib/`；先 `pnpm run e2e` 或 `pnpm run build:all`。 |
| 改完 `src/` 没重启 host 半 | host 改动必须重启 `dsh`；浏览器半才刷新页面。 |
| 用文案精确匹配双语界面 | 语言可能被上一个故事改过；用 `/中文|English/`，切语言处用 `exact: true`。 |
| 用 `tbody tr` 第 N 行 | 排序/虚拟化会变；用 `data-row-index` / 内容过滤 / 稳定 testid。 |
| 干净 profile 首进投资不关 Welcome | 遮罩会吃掉导航点击；`openChart` 默认会抑制引导，故事中途 reload 后再调 `dismissStartupGates`（`e2e/support/gates.ts`）。**测引导本身**才用 `openChart(page, { suppressOnboarding: false })` + `dismissHostGates`。 |
| 截图放在断言之前 | 拍到 loading/半截状态；先断言，再截图。 |
| 新插件只写 spec | `scripts/e2e.mjs` 没注册它，页面里根本没有入口。 |
| 两个 e2e 并行 | 共用 profile/工作区，互相清状态。串行跑。 |

## 完成前自检

- [ ] 故事有用户轨迹，断言是**文本/角色/计数**，不是「元素存在」。
- [ ] 选择器来自 `data-testid` 或稳定 role，不是生成类名/`nth-child`。
- [ ] 用隔离运行跑过（或说明了为何用已知 URL 的快循环）。
- [ ] 打开了**本次** `results-<RUN_ID>` 下的 PNG，并逐条核对了上面的 7 项。
- [ ] 失败现场（`error-context.md`）看过；没有把旧图当证据。
- [ ] `e2e/<dir>/README.md` 故事表已更新；新目录已在 `e2e/README.md` 与 CI 的 `SUITES` 登记。
- [ ] 跨套件动作放进了 `e2e/support/` 对应模块，套件 `helpers.ts` 没有复制一份。
- [ ] 截图全部走 `testInfo.outputPath()` / `shot()`，没有写进 `e2e/**/screenshots/`。
- [ ] 没有留下临时 spec、硬编码 URL、被改脏的 `settings.json`/`watchlist.json`。
- [ ] 需要 Token 的故事用本地 `.env` 跑过；验证隐藏分支时用 `DSH_E2E_DISABLE_DOTENV=1`，没有把 Token 值写进截图/断言/日志。
