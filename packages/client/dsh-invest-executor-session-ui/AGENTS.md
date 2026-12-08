# AGENTS.md — dsh-invest-executor-session-ui

执行会话右侧栏工作台的展示层。核心包 `packages/dsh-invest` 的 client 半是它唯一的消费者：那边轮询 `ExecutorSessionView`、持有状态、提交动作，这里只画。

## 边界

- 只能依赖：`dsh-invest-executor-api`（**仅类型**）、`dsh-invest-executor-ui`（契约与注册表）、`dsh-invest-executor-ticket`、`dsh-invest-executor-action-ui`、`@deepseek-ai/dsh-client-ui-primitives` 的 `Menu`、React peer。不要 import 核心包 `dsh-invest`（核心已依赖本包，会成环）、不要 import 任何 provider、不要 import api 包里的 HTTP/SSE 客户端、不要读 session 文件或落任何存储。
- `ExecutorSessionView` 是外部事实，本包只读不造；跨组件的 UI 状态只住 `src/state.ts` 的纯 reducer。组件里的 `useState` 只允许视觉态：菜单开合、`ChatView.visibleCount` / `RecordsView` 的分页窗口、`SessionShell` 的订单/成交筛选草稿与 `ticketSeed`。
- 这里不写日志、不发请求、不抛业务错误给调用方：ticket 造不出来就降级成 prompt（`src/views.tsx` 的 `buildDockViews`）。
- ticket / 持仓卡 / 挂单卡先按 `dsh-invest-executor-ui` 的 `resolveExecutorUi(pluginId, kind)` 解析 provider 注册的组件；没有注册时回退 `Ticket` / `positionCard` / 通用订单行。插件的唯一出口是 intent（ticket 的 `submit({actionName,args})`、持仓的 close/protect、挂单的 cancel），`ActionCall` 的 actionId/actor/target 与提交仍由本包 `views.tsx` 构造。插件卡片必须保留通用卡片的 `data-*` 钩子。成交历史没有 provider 切面：`RecordsView` 直接用 `dsh-invest-executor-ui` 的 `FillCardFrame` 画共享成交回单，只有执行器/账户缺席时才回退通用紧凑行。

## 不变量

- `executorIds` 不能为空，`createSessionUiState` 会抛 `executorIds must not be empty`；先把 view 拿到再建状态。
- 执行器选择恒 ≥ 1：`toggle-executor` 在只剩一项时 no-op，`clear-all-executors` 收回第一个声明的执行器，`selectionCleared` 只影响 picker 的 indeterminate 视觉、不改选择集合。改这三条要同时看 `tests/state.spec.ts` 与 `ExecutorPicker` 的 `disabled={checked && selected.length === 1}`。
- 账户筛选与执行器选择互不相干：账户筛选不碰 `selectedExecutorIds`；审批永远不按账户/执行器过滤（`pendingApprovalOf` 只看 `outcome === undefined` 和 `decidedApprovalIds`）。把审批塞进账户筛选的表现是 live 审批静默消失。
- dock 分支只有 `ticket → prompt → hidden`：审批**不是** `DockOrderKind`，也不进 dock 页签。待审批由 composer 席位的 `SessionApprovalComposer` 接管（`SessionShell.tsx`）：卡片画在 dock 上方，普通 `ComposerDock` 保持挂载但带 `hidden`（`display:none`），所以 ticket 草稿、盘口、dock 页签与折叠态都不丢；顶部页签与底部统计行仍可用。
- `order-submitted` 让 dock 折叠；`approval-pending` / `approval-decided` 只改 pending/decided 集合，**不改 `collapsed`**；审批由别的窗口或超时结算、view 里一次性消失时也不再补 `close`。已决定的审批不能被 `approval-pending` 重新点亮。
- 审批卡里的拟下单订单信息走 `executorOrderCard`（由 provider 的 `OrderCard` 渲染；订单历史与聊天审批线程同一入口，没注册时回退字符串/通用行）；不要在 composer 里另写一套订单字段。
- 顶部页签切换只改 `activeView`，**不得**重置 `collapsed` 或 `dockTab`：composer 的折叠态与内部页签归用户所有（`select-view` 只 `{ ...state, activeView }`；`tests/state.spec.ts`、`tests/client/executor-session-page.spec.tsx`、`e2e/packages/executor-session/20-executor-trajectory.spec.ts` 钉住）。
- 回到底部 pill 是 chat-shell 的绝对定位覆盖层（不是滚动内容里的 sticky），右对齐、带向下 icon，`bottom = --ex-composer-height + 6px`；dock 的折叠按钮是纯 icon（无 border/background）。
- composer 是 stage 的绝对定位覆盖层，不再作为 flex 兄弟挤占视图高度：`SessionShell` 用 ResizeObserver 把 seat 高度写成 `--ex-composer-height`（seat 只给 `bottom/left/right`、靠内容撑高；给它 `top` 或 `height` 会让实测值变成 stage 高度），`.session-body` 是 flex column、view pane 是 border-box flex 子项，pane 底部留白 = 这个变量 + `--ex-pane-bottom-gap`（12px 共享呼吸位），`data-chat-new-events` 按钮只读变量；四个视图与插件页都不许再自己加底部内边距，否则同一个间隙会被算两遍（轨迹页的内滚就是这样盖到 composer 下面的）。这样 chat 的滚动条贯穿 stage 直到 footer，而不是停在 composer 顶部；改回兄弟布局会重新截断滚动条。
- 审批卡失败只走卡片里的 `approvalError`（按 `actionId` 匹配），不要写页面级 `error`；Enter/Esc 只在卡片内部生效（summary/按钮/输入框、repeat、IME 除外），不注册宿主快捷键。
- 标的搜索是调用方注入的接缝：`SessionShellProps.pickSymbol(venue, current, kind)` 只透传到票据；本包不打开弹窗、不读 catalog、不 import 核心。票据在 `onPickSymbol` 缺席时必须保留原生 select。
- 持仓卡的「平仓 / 保护单」只在有可用 `order.place` 时渲染；点击走 `select-executor`（只留该执行器）+ `select-tab order` + `ticketSeed`。种子只允许来自真实持仓，平仓是只减仓市价单，保护单是标记价限价 + 打开 TP/SL；提交或再次操作都要让 nonce 变。不要在持仓卡里直接发单。
- 账户条只显示 view 里真实有的字段：权益、持仓市值。可用/保证金/强平/杠杆没有投影，不要用权益减市值猜。
- 记录页的顺序与窗口是契约：新到旧、首屏一页、距底 240px 预加载、撑不满一屏自动补页、滚到底逐页追加到「已加载全部」；切账户/过滤器回到第一页顶部。过滤器候选值取账户作用域内的全部记录，不是当前页。
- 底部 composer 不画 `box-shadow`（用户明确要求）：`.dsh-invest-executor-session-dock` 只保留边框、圆角与背景；圆角用 `--ex-radius-panel`（DSH `--dsw-radius-panel`，28px），`.session-body::after` 的底部渐变压暗已删除。
- 样式只往 `SESSION_UI_CSS` 里加。顶层选择器必须以 `.dsh-invest-executor-session` 开头；`.dsh-invest-executor-session` 是 `container-type: inline-size` 容器，响应式只能用 `@container`，`@media` 只允许 `prefers-reduced-motion`。`tests/responsive.spec.tsx` 扫 CSS：前缀、两个 `@container`（1000 / 560）、`max-height: 0`、不得出现 `@media (max-width`。
- `ensureSessionUiStyles` 每个 `Document` 只注入一次；返回的 disposer 会移除两个 `<style>` 并解除注入标记（重新挂载可再注入）。下游在模块级只调一次，不要在渲染期反复调。
- 界面文案在 `src/i18nZh.ts` / `i18nEn.ts`（key 以 `executor.` 开头），组件只接受 `t?: Translate`；
  缺省用本包中文文案，生产路径由核心传入并合并 session-ui / ticket / action-ui 三份字典。
  加文案时两份字典一起改；不要在任何组件里直接写中文——`tests/build/executor-ui-i18n.spec.ts`
  会扫这一层并让带汉字的字面量直接失败。

## 改动判据

- 只改展示、投影、过滤、格式化 → 本包。
- 改 view 字段（`ExecutorSessionView` / `OrderView` / `FillView` / `ApprovalView`）→ `packages/api/dsh-invest-executor-api`；改 ticket 字段、盘口、TP/SL → `packages/client/dsh-invest-executor-ticket`；改审批卡/审批线程 → `packages/client/dsh-invest-executor-action-ui`；改轮询、SSE、提交动作 → `packages/dsh-invest/src/client/executor-session*.tsx`（核心 client 半）。
- 公共出口只从 `src/index.ts` 增加（现在是 19 个 `export *`）；外部只认包名，不要 deep import `src/*`。
- 加依赖前确认它真被 import：`clsx` 就是一条没被用到的声明，别复制。
- 已知没人读的接口：`SessionShellProps.now`。改到它时要么接线、要么删掉，不要在新代码里继续传。
- 页签注入面在 `dsh-invest-executor-ui` 的 `registerExecutorSessionTab`；本包不自己建注册表，内建五页也不经过它（没有 `component` 的就是内建页）。活动 id 可能指向一个已被撤销的插件页签，正文必须先回退「对话」再决定画什么。

## 验证

```bash
pnpm --filter dsh-invest-executor-session-ui exec tsc --noEmit -p tsconfig.json
pnpm --filter dsh-invest-executor-session-ui exec tsc --noEmit -p tsconfig.tests.json
pnpm --filter dsh-invest-executor-session-ui exec vitest run
```

## 相关文档

- spec：`docs/invest/index.html` §05（05.0–05.7）；视觉 mock `docs/invest/ui.html`。
- plan：`docs/superpowers/plans/2026-11-21-invest-executor-13-client-session-ui.md`。
- 相邻包：`packages/client/dsh-invest-executor-ticket`、`packages/client/dsh-invest-executor-action-ui`、`packages/api/dsh-invest-executor-api`；消费方 `packages/dsh-invest`。


---

📡 daily picks: [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
