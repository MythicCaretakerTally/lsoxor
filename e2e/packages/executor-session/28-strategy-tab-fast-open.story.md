# US-STRATEGY-OPEN 策略 tab 秒开：列表先到，执行会话页随后

Status: ready-for-agent（P0 已完成；P1 见 §6）
Owner: 待认领
创建: 2026-11-23
最近核对: 2026-12-05（main `c71685a9`）
关联调研: [`docs/bugs/2026-11-23-strategy-tab-open-latency.md`](../../../docs/bugs/2026-11-23-strategy-tab-open-latency.md)
关联修复: [`docs/bugs/2026-12-02-live-session-open-latency.md`](../../../docs/bugs/2026-12-02-live-session-open-latency.md)

> 验收故事，不是可执行用例。本目录没有对应的 `*.spec.ts`，带时刻的断言目前只能
> 按 §5 手工测。

## 0. 一句话

用户点「策略」后，**200 ms 内**必须看到“确定的界面”（上一份列表或表格骨架），
**1 s 内**看到列表；当前会话绑定的 Executor Session 若应自动恢复，**1 s 内**看到它的
正文或骨架，**任何请求挂住都必须变成可重试的说明**（各自读时限，见 §3）。
2026-11-23 这条链最坏要 30 多秒，而且中间只有一行「正在读取」，用户判断不了是在加载还是坏了。

## 1. 角色与入口

| 角色 | 看到什么 | 期望 |
|---|---|---|
| 用户 | 右侧栏「投资」tab → 一级导航「策略」（`data-nav-id="strategy"`） | 点下去就“有反应” |
| 用户 | 上次停在某个策略 / 某个 Executor Session | 回来时路径恢复，但**先有内容再有恢复** |
| 界面 | `TradingWorkspacePage` → 列表 / 策略详情；`pages.open` → Executor Session 整页 | 每一层都有自己的首帧，不等下一层 |
| agent | `invest_action list_actions {auto_open_path:'strategy'}` | 面板打开不应依赖某一次慢请求 |

这个故事的边界：**打开路径**。下单、审批、账本正确性不在本故事里。

## 2. 基线（2026-11-23）与当前实现（2026-12-05）

| 场景 | 2026-11-23 基线 | 当前实现 |
|---|---|---|
| 右侧栏「投资」→「策略」列表 | 65 ms | 首帧画表格骨架（`dsh-invest-board-skeleton`），列表到后原位替换 |
| 点开真实会话（8.8k 事件 / 1359 轮） | 整页 342 ms，正文 402 ms | 压栈整页；正文先画 `ExecutorSessionLoading`，`view` 到后替换 |
| 恢复保存的 **JSONL** 会话视图 | **不打开**（7.5 s 内停在策略详情） | 已修：`restoreView` 的 session 目标按 JSONL 列表解析；列表未读完前保持整页 |
| 策略投影为空 | 最多重试 20 次 = **18.05 s** | 先落可交互空列表，后台在 2 s 预算内退避重试，到点停止 |
| Executor 页 `view` 请求挂住 | 骨架**无限转** | 读时限 30 s，超时落成带「重试」的错误页 |
| 10 s 卡在「正在读取交易状态…」 | `/trading/executors` 222 个执行器 × 7104 条湖序列的同步扫描 | 策略页不读执行器清单；清单路由只读一页、只建一次湖索引 |
| 桌面端 00:48 那一次 | 页面挂载后 **63.4 s** 无任何 `client.*` 事件 | 没有自动化覆盖，未再复现 |

当前链路的几处关键形状：

- **会话列表**由宿主推送 dataset `dsh-invest:executor-sessions`
  （`src/shared/invest/session.ts`），页面不再 5 s 轮询；没有 data 面时退回一次 HTTP
  `listExecutorSessions()`（`components/trading-workspace-page.tsx`）。
- **整页**走页面栈 `pages.open(EXECUTOR_SESSION_PAGE)`；标题先用 JSONL 行的 `title`
  （`pages/executor-session-page.tsx`）。
- **正文**先 GET `/executor-sessions/:id` 拿快照（读时限 30 s），之后从 `asOfSeq`
  接 mux 的 view / journal / equity 推送；创建与提交同为 30 s
  （`executor-session-api.ts`）。
- **恢复路径**是 `localStorage['dsh-invest:workspace-view:<workspace>\u0000<agentSessionId>']`
  （键里同时带工作区：执行会话只属于一个工作区，跨工作区恢复只会 404）；自动打开
  只有两个来源：回放这条路径、宿主的 `ViewRequest`。

30 s 只是读兜底，不是首屏目标。首屏仍是 §3 的 200 ms / 1 s。

## 3. 必须成立的时序（验收口径）

| 时刻 | 必须发生 | 可接受的实现 |
|---|---|---|
| 点击后 ≤ 50 ms | 导航项 `aria-current=page`，正文不再是上一个页面 | 同步 setState |
| 点击后 ≤ 200 ms | **确定的可见内容**：上一份列表、或与最终布局同形的表格骨架 | 模块/localStorage 缓存；或 skeleton |
| 点击后 ≤ 800 ms（p95） | 策略列表/详情完整 | `/trading/state` + `dsh-invest:executor-sessions` 推送（首次可退回一次 HTTP） |
| 若需恢复会话：≤ 300 ms | Executor Session 整页壳（返回键、页签骨架） | 压栈即画 `ExecutorSessionLoading` |
| 若需恢复会话：≤ 1 s（p95） | 正文（`data-session-body`） | `view` 快照 + 第一页 |
| 任何请求失败/超时 | **可重试的失败说明**，重试入口跟着失败点走 | `/trading/state` 10 s、执行会话读 30 s；错误页带「重试」，不改页面其它状态、不刷新整页 |
| 任何时刻 | 不出现“一开一关”；骨架不会无限转 | — |

**硬门槛**：不允许用“把 timeout 调大”过关；也不允许为了快而少读交易事实
（列表数字、会话状态必须仍是真实值）。

执行会话的读时限在 2026-12-02 从 5 s 放宽到 30 s：读路径已经和实盘 attach 解耦
（见关联修复），5 s 会误杀正常恢复中的首读。这个值只做兜底。

## 4. 验收场景（Given / When / Then）

### A. 冷启动首次进入（state 未到）— 已实现

- Given 清空缓存 / 刚重启客户端，`state` 尚未返回
- When 点「策略」
- Then 200 ms 内看到表格骨架（加载文案在 `aria-label`），不是一行「正在读取」；
  800 ms 内列表出现；期间页面不抖动、不闪回上一个页面。

### B. 有上一份列表缓存 — 未实现

- Given 上次打开过策略页，缓存里有上一份 `state` 与 `jsonlSessions`
- When 点「策略」
- Then 首帧直接画缓存列表（带“正在刷新”的静默标记），后台刷新完成后原地替换；
  行数变化不能改变滚动位置。
- 现状：没有 `state` 缓存，首帧仍是骨架。该项与 §6 P1 的预取一起做。

### C. 自动恢复 JSONL Executor Session — 已实现

- Given `localStorage['dsh-invest:workspace-view:<workspace>\u0000<agentSessionId>']`
  （`workspace` 是当前工作区）是
  `{kind:'session', strategyId:'strat_…', executorSessionId:'es_…'}`，
  且 `es_…` 只存在于 JSONL 会话列表、不在 legacy `state.executorSessions`
- When 点「策略」
- Then 300 ms 内出现整页壳；1 s 内出现正文。
- 自动打开只有两个来源：回放 localStorage 的 last path（`restoreView`）、宿主的
  `ViewRequest`。**没有**“按 `link.sessionId` 找当前会话绑定的执行会话”的规则；
  若产品要的是字面意义的“绑定的那一条”，这条规则要单独定义（多条时选哪条？
  running 优先？）。
  **不允许**静默退回策略详情；**不允许**先压栈再退栈
  （`[data-executor-session-page]` 不能出现又消失）。

### D. 会话视图请求延迟（故障注入）— 已实现（30 s 读时限）

- Given Playwright 拦截 `GET /dsh-invest/executor-sessions/:id`，延迟超过 30 s
- When 点「策略」并自动恢复该会话
- Then 30 s 读时限到点后出现可重试错误（含「重试」按钮），骨架停止转；
  点重试且路由恢复正常后，5 s 内出现正文；页面其它区域不受影响。

### E. 策略投影为空（工作区/会话身份未就绪）— 已实现

- Given `GET /trading/state` 前 5 次返回空 `strategies.items`
- When 点「策略」
- Then 先落成可交互的空列表（「还没有策略。」+ 新建策略 / 引导入口 + 工具栏刷新），
  后台在 2 s 预算内退避重试，不会烧满 20 次（18.05 s）；预算到点后停止自动重试，
  用户点刷新（或身份/可见性触发重读）拿到真实数据时原地出现列表。

### F. 大会话（真实数据）— 待测

- Given 一个 8.8k 事件 / 1359 轮的 Executor Session
- When 打开它的整页
- Then 首屏正文 ≤ 1 s；首屏 chat row 数是有界的一页；首帧后 100 ms 内可滚动、可切
  tab；`longtask ≥ 100 ms` 在打开窗口内 ≤ 1 次且 ≤ 200 ms。
- 2026-11-23 的真实数据实测是整页 342 ms / 正文 402 ms、DOM 2739 元素、`longtask` 0；
  没有 spec 覆盖，改动后按 §5 复测。

### G. 执行器清单不再堵策略页（10 s 卡顿的根因）— 已实现

- Given 宿主注册了很多执行器（本机 222 个）且行情湖有很多序列（本机 7104 条）
- When 打开策略页
- Then `/trading/executors` **不出现在**首轮请求里；`/trading/state` 单独 ≤ 300 ms
- When 打开「模拟交易」管理页
- Then `/trading/executors` 只触发一次，且服务端只读一次湖序列（≤ 300 ms p95）；
  页面不再出现「正在读取交易状态…」被这条请求堵住的情况。

### H. 执行器清单分页（cursor / hasNext / 自动加载 / 空闲预取）— 已实现

- Given 宿主注册 200+ 个执行器（本机 222 个）
- When 打开「模拟交易」管理页
- Then 首屏只发一页（`limit=40`），响应带 `hasNext` / `nextCursor`；
  空闲时预取下一页；滚到底（哨兵进入视口）自动追加，不出现重复行；
  到底后「加载更多」消失
- 页大小/过滤条件变化时从第一页重来，旧请求结果丢弃
- 回测/实时启动弹窗里的 paper 执行器选择同样只取 20 条，聚焦/「加载更多」再追加

**完整读取 `/trading/executors` 的地方**（本次只把「浏览全部」的管理页分页）：

| 调用点 | 用途 | 现状 |
|---|---|---|
| `components/trading-workspace-page.tsx` → `SimulatorPage` | 模拟交易管理页的完整执行器表 | **分页**（cursor + hasNext + 自动加载 + 预取） |
| `chart/order-panel.ts` | 按图表标的/账户匹配执行器 | 全量（需要完整匹配集；后续可传 `venue/marketType` 过滤） |
| `chart/executor-ticket.tsx` | 同上 | 全量（同上） |
| `components/session-launcher.tsx` | 回测/实时启动弹窗选 paper 执行器 | **分页**（`mode=paper`，20/页；聚焦预取页 + 「加载更多」） |
| `components/exchange-connections.tsx` | 交易所连接与派生账户 | 全量（连接与账户） |
| `components/strategy-manage.tsx` | 旧平铺工作区建账户 | 全量 |
| host 动作 `executor.list` | agent 发现执行器/凭据字段 | 全量（agent 需要完整清单） |

## 5. 测量方法（写 spec 时照这个来）

1. 在点击前注入（`page.evaluate`）：
   - `PerformanceObserver({entryTypes:['longtask']})`；
   - capture 阶段 click 打点 `performance.now()`；
   - `MutationObserver` 记录 `[data-executor-session-page]` / `[data-session-body]` /
     `.dsh-invest-trade-root` 首次出现的时刻；
   - `window.fetch` 包装，记录 `/dsh-invest/` 请求的 start/end/status（**不记录 body**）。
2. 点击后断言上表的时刻；同时记录 `resource` 里这些请求的 `duration`。
3. 数据用 `seedJsonlSession` + `appendJsonlSessionEvents`（`e2e/support/trading.ts`）造一个
   ≥ 5000 事件 / ≥ 300 轮的真实会话，或复用
   `e2e/packages/executor-session/23-chat-history.spec.ts` 的造数方式。
4. 故障注入用 `page.route('**/dsh-invest/executor-sessions/*', …)` 延迟/abort；
   延迟要超过 30 s 读时限才测得到错误出口；不 mock 数据，只控制时序。
5. 报告输出：`artifacts/e2e/<run>/strategy-open-timing.json`，含 build hash、
   p50/p95、每个请求的 duration、首帧截图。
6. 建议的 spec：`e2e/packages/executor-session/28-strategy-tab-fast-open.spec.ts`
   （与本文同号）。**目前还没有这个 spec**；补的时候先加 `test.fixme` 或只记录不硬断言，
   等 §6 的 P1 收口后再打开硬门，否则 CI 会被环境抖动打红。

## 6. 修复清单（按故事验收）

**P0（不做完，故事不算过）**

- [x] 策略页挂载时不再读 `/trading/executors`；只在模拟交易管理页打开时读一页
      （`trading-workspace-page.tsx` 的 `useExecutorPager({ enabled: simulatorOpen })`）。
- [x] `/trading/executors` 只对本页执行器建一次湖序列索引，不再每个执行器各扫一遍
      （`host/trading/routes.ts`；回归见 `tests/host/trading/routes.spec.ts`）。
- [x] Executor Session 的读加时限：view/history/equity 30 s，创建/提交 30 s；
      超时落到带「重试」的错误页（`executor-session-api.ts`、`executor-session-page.tsx`）。
      2026-12-02 从 5 s 放宽到 30 s，读路径与实盘 attach 解耦。
- [x] `restoreView` 的 session 目标用 `jsonlSessions` 解析；列表到达前不把保存的
      JSONL 路径判成不存在（`trading-workspace-page.tsx`）。
- [x] 压栈 effect 不再“state 未到先压、到了又退”：JSONL 目标在列表里就保持整页；
      确认 legacy 与 JSONL 都没有时才退。
- [x] 首帧有兜底：表格骨架（复用 `dsh-invest-board-skeleton`），加载文案进 `aria-label`。

**P1（同一次迭代内做完）**

- [x] 空投影重试：先落可交互空列表，重试收敛到 2 s 总预算（不再烧 18.05 s）。
- [x] 执行器清单 cursor 分页：`limit/cursor/mode/venue/marketType/q` + `hasNext/nextCursor`；
      管理页首屏一页、哨兵自动加载、空闲预取下一页。
- [x] 回测/实时启动弹窗的 paper 执行器选择也走分页：首屏 20 条，
      聚焦 select 时并入预取页，未加载的执行器用「加载更多」追加。
- [ ] `/sources` 拆轻：首屏只要 id→label 的轻量表，向导打开时再拉全量（或按需分片）。
      现状：`trading-workspace-page.tsx` 仍在挂载时 `fetch('/dsh-invest/sources')`；
      宿主有 ETag 与 `cache-control: private, max-age=60`，重复进入通常 304，
      首次仍是整份（2026-11-23 实测 530 KB）。
- [ ] 列表行 hover / 首屏到达后空闲时预取最近会话的 `view`。现状：没有预取代码。
- [ ] 策略列表首屏缓存：模块级留上一份 `state`，回来先画缓存再后台刷新（对应 §4 B）。
- [ ] 会话页首帧用列表 summary 画壳（标题、状态、账户条），不等 `view`。
      已做：页面栈标题用 JSONL 行的 `title`（`pages/executor-session-page.tsx`）；
      未做：正文标题、状态、账户条仍等 `view`。

**P2（下一轮）**

- [ ] `/executor-sessions/:id` 只下发尾页 turns；view 里的全量 `activity` 不再复制。
      现状：`windowViewOf` 覆盖 `activity` 时仍 `structuredClone` 整份视图，`turns` 全量。
- [ ] host 命中 `lastSeq` 缓存时不再 `structuredClone` 整份 view
      （`packages/api/dsh-invest-executor-api/src/api.ts`）。
- [x] 打开窗口内的 5 s / 10 s 轮询已删除：列表与视图改由 mux 推送（`aee819fd`）；
      250 ms 身份检查仍在，按可见性停表（`caed81f4`），不随首帧暂停。

## 7. 不在本故事范围

- 交易正确性、下单链路、审批语义；
- 旧 v1 运行详情的视觉重做；
- 左侧栏 `main` 全局面板的整页（页面栈只属于右侧栏 tab，这是 D-18 的现有约定）。

## 8. 证据与相关

- 调研（链路、测量、H1-H5）：[`docs/bugs/2026-11-23-strategy-tab-open-latency.md`](../../../docs/bugs/2026-11-23-strategy-tab-open-latency.md)
- 实盘首开与读路径解耦：[`docs/bugs/2026-12-02-live-session-open-latency.md`](../../../docs/bugs/2026-12-02-live-session-open-latency.md)
- 页面：`packages/dsh-invest/src/client/components/trading-workspace-page.tsx`
- 执行会话正文：`packages/dsh-invest/src/client/executor-session-page.tsx`
- 执行会话整页：`packages/dsh-invest/src/client/pages/executor-session-page.tsx`
- wire：`packages/api/dsh-invest-executor-api/src/routes.ts`、`api.ts`
- 页面栈：`packages/dsh-invest/src/client/pages/page-stack-view.tsx`
- e2e 种子：`e2e/support/trading.ts`
- 桌面日志：`.dsh/invest/client.log`（2026-11-23 00:48:10.836 → 00:49:14.261 的 63.4 s 空窗）


---

📡 Signals: [free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
