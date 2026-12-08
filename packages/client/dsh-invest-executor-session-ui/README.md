# dsh-invest-executor-session-ui

[English](README.en.md) | 中文

执行会话的右侧栏工作台：五个 tab（对话 / 轨迹 / 交易详情 / 订单历史 / 成交历史）、标题后的账户多选、三档对话模式，以及底部可折叠的「下单 / 持仓 / 挂单」dock 与执行器多选。它把 [`dsh-invest-executor-ticket`](../dsh-invest-executor-ticket/) 的按品种 ticket 装进底部 dock；待审批时由 composer 席位的 `SessionApprovalComposer` 接管 [`dsh-invest-executor-action-ui`](../dsh-invest-executor-action-ui/) 的审批卡，dock 不卸载、只隐藏。

## 职责

拥有三样东西：**UI 状态**（`src/state.ts` 的纯 reducer + 选择器，外加组件内的菜单开合、聊天分页条数、dock 筛选草稿）、**四段骨架**（title row / tablist / body / composer dock，见 `src/SessionShell.tsx`）、**投影**（把 `ExecutorSessionView` 变成对话行、轨迹行、四个 KPI、平铺的订单与成交行）。dock 里显示 ticket 还是提示语由 `buildDockViews` 决定；有没有待审批、该给哪一张卡由 `pendingApprovalOf` + `SessionApprovalComposer` 决定（审批不进入 dock 分支）。

不拥有：它不发请求（HTTP / SSE 在核心的 client 半），不读 `session.jsonl`，不画 ticket 与审批卡的内部（那两个是上面两个包的组件，本包只决定「此刻该挂哪一个」），不做风控与权限判定，也不持久化偏好——`SessionUiState` 在内存里，刷新即重建。界面文案在 `src/i18nZh.ts` / `i18nEn.ts`（key 以 `executor.` 开头），组件只接受 `t`。

## 在依赖图中的位置

| 方向 | 包 | 说明 |
|---|---|---|
| 上游 | [`dsh-invest-executor-api`](../../api/dsh-invest-executor-api/) | 只 import `type`：`ExecutorSessionView`、`OrderView`、`FillView`、`ApprovalView`、`ActionCall` 等 view 类型 |
| 上游 | [`dsh-invest-executor-ticket`](../dsh-invest-executor-ticket/) | `Ticket`、`createTicketModel`、`createTicketDraft`、`resolveTicketVariant`、`OrderBookLevel`——本包负责给它拼 capabilities 与盘口加载函数 |
| 上游 | [`dsh-invest-executor-action-ui`](../dsh-invest-executor-action-ui/) | `ApprovalRequest`（composer 席位里的审批卡，`variant="composer"`）、`ApprovalThread`（对话里的审批线程）、`ACTION_LABELS` |
| 上游 | `@deepseek-ai/dsh-client-ui-primitives` | 只用 `Menu`（账户筛选、执行器 picker、对话模式、记录筛选四个下拉） |
| 下游 | [`dsh-invest`](../../dsh-invest/)（核心 client 半） | `src/client/executor-session.tsx` 注入样式并挂 `SessionShell`；`src/client/executor-session-page.tsx` 轮询 view、持有 `SessionUiState` 并转发 action |

`src/` 里对 `dsh-invest-executor-api` 的引用全部是 `import type`；反过来本包**不** import 核心包（核心已依赖本包，会成环），也不 import 任何 provider。

## 公共出口

`src/index.ts` 是 19 个 `export *` 的 barrel，按用途分：

- **状态机**：`ChatMode`、`SessionView`、`DockTab`、`SessionUiState`、`SessionUiAction`、`CreateSessionUiStateOptions`、`ExecutorPickerState`；函数 `createSessionUiState`、`reduceSessionUi`、`executorPickerState`、`visibleAccountIds`。
- **审批队列**：`SessionApprovalComposer`、`mostUrgentApproval`、`ApprovalDecisionError`、`SessionApprovalComposerProps`；`SessionShell` 用它们把待审批画在 composer 席位，一次一张、最紧急的先进、当前卡不被抢占。
- **文案格式化**：`kindLabel`、`executorName`、`executorLabel`、`modeLabel`、`orderStatusLabel`、`fillSourceLabel`、`clockSummary`，以及 `SESSION_STATUS_LABEL`、`MODE_LABEL`、`ORDER_STATUS_LABEL`、`FILL_SOURCE_LABEL`、`CLOCK_STATUS_LABEL` 常量表。函数形态的格式化对未知取值一律回退（如 `orderStatusLabel` 回 `'状态更新'`、`fillSourceLabel` 回 `'来源未知'`），不会抛错；表形态按 key 直接查。
- **骨架与控件**：`SessionShell`、`SessionHeader`、`AccountFilter`、`ViewTabs`、`ExecutorPicker`、`ComposerDock` 及各自的 `*Props`。
- **页签**：`SessionTabEntry`、`CORE_SESSION_TABS`、`PLUGIN_TAB_ORDER`、`buildSessionTabs`、`resolveActiveSessionView`、`useSessionTabs`；下游用 `dsh-invest-executor-ui` 的 `registerExecutorSessionTab` 注入（见下节）。
- **视图**：`ChatView`、`TrajectoryView`、`TradeView`、`RecordsView` 及 props；配套的纯函数 `buildChatRows`、`buildTrajectoryModel`、`filterTrajectoryModel`、`buildTrajectoryTimeline`、`filterOrders`、`filterFills` 与 `ChatRow`、`TrajectoryModel`、`TrajectoryFilter`、`RecordKind`、`RecordFilters`。
- **dock 组合**：`buildDockViews`、`pendingApprovalOf` 与 `DockViews`、`DockOrderKind`、`DockPromptReason`、`TicketSeed`（从持仓带进下单的草稿）。
- **样式**：`SESSION_UI_CSS` 与 `ensureSessionUiStyles`。

```ts
export function createSessionUiState(options: CreateSessionUiStateOptions): SessionUiState;
export function reduceSessionUi(state: SessionUiState, action: SessionUiAction): SessionUiState;
export function pendingApprovalOf(view: ExecutorSessionView, ui: SessionUiState): readonly ApprovalView[];
export function ensureSessionUiStyles(doc: Document = document): () => void;
```

## 使用

最小可用形态就是核心包的做法：调用方持有 `SessionUiState`，每个交互只发一个 action。

```tsx
import { useEffect, useState } from 'react';
import { SessionShell, createSessionUiState, ensureSessionUiStyles, reduceSessionUi } from 'dsh-invest-executor-session-ui';

const [ui, setUi] = useState(() => createSessionUiState({
  executorIds: view.executors.map((entry) => entry.executorId),
  accountIds: view.accounts.map((entry) => entry.accountId),
  pendingApprovalIds: view.approvals.filter((entry) => entry.outcome === undefined).map((entry) => entry.actionId),
}));
useEffect(() => ensureSessionUiStyles(), []);

return (
  <SessionShell
    view={view}
    ui={ui}
    onUi={(action) => setUi((current) => reduceSessionUi(current, action))}
    onDecideApproval={(actionId, outcome) => decide(actionId, outcome)}
    onSubmitTicket={(call) => submit(call)}
  />
);
```

`createSessionUiState` 要求至少一个执行器（空数组直接 `throw`），所以先拿到 view 再建状态。纯状态也能单独用，不必渲染：

```ts
let s = createSessionUiState({ executorIds: ['paper:binance:linear-usdt', 'live:binance:spot'] });
s = reduceSessionUi(s, { type: 'toggle-executor', id: 'paper:binance:linear-usdt' });
s.selectedExecutorIds; // ['paper:binance:linear-usdt'] —— 最后一项不能取消
s = reduceSessionUi(s, { type: 'clear-all-executors' });
s.selectedExecutorIds; // ['paper:binance:linear-usdt'] —— 回到声明的第一个，不是空
```

## 页签注入

内建五页与下游插件页签都在同一个 tablist 里，按 `order` 排序；tablist 横向滚动。注册面在
[`dsh-invest-executor-ui`](../dsh-invest-executor-ui/)（provider 的 client 半本来就用
那张表注入 ticket/卡片），本包只订阅它：

```ts
import { registerExecutorSessionTab } from 'dsh-invest-executor-ui';

ctx.effect(() => registerExecutorSessionTab({
  id: 'binance:depth',       // <plugin>:<local>；内建 id 没有冒号，不会撞
  label: '盘口深度',
  order: 25,                 // 升序；内建 0/10/20/30/40，缺省 100（排在内建之后）
  component: DepthTab,       // 只读入参：{ view, selectedAccountIds }
}), 'binance:executor-session-tab');
```

往内置「交易详情」里加卡时，不要新开页签；注册一个扩展区块即可，它跟账本共用
`.session-pane` 滚动容器：

```ts
import { registerExecutorTradeSection } from 'dsh-invest-executor-ui';

ctx.effect(() => registerExecutorTradeSection({
  id: 'binance:trade-extra',
  order: 15,
  component: TradeExtra,
}), 'binance:executor-trade-section');
```

正文组件只拿只读投影（`ExecutorSessionView` 与账户筛选选中项），不提交、不轮询；
提交仍在 composer dock。`SessionShell` 订阅注册表，所以 provider 晚于页面加载也会
出现；撤销后菜单里的页签消失，活动 id 若停在被撤销的页签上，正文回退「对话」。


## 轨迹 tab

`TrajectoryView` 是诊断面，不是对话的另一种排版：它保留 `seq`、原始事件类型和完整字段，同时按 `turn/start..turn/end` 折成轮次组。`clock/tick` / `clock/coalesced` 先攥在手里，遇到 `turn/start` 归入这一轮；轮外事件成为「会话开始 / 轮间事件」组。`turn/start` / `turn/end` 本身只成为分组头（时间、时长、触发、结束原因），不再占一行。

顶部保留总量、异常/提醒、时间跨度与全折叠；工具栏是 AND 搜索 + 事件族 chip + 只看异常，活动概览每个事件一段、点击跳到对应行；行摘要只放高信号事实，展开后才给全部字段和原始 JSON。空轮默认折叠但保留分组头（heartbeat 不刷屏）；`activity` 为空时退回请求收件箱并明确标注，不画一个空白面板。所有文案走本包的 `i18nZh` / `i18nEn`，由调用方下传的 `t` 读值，缺省用 `fallbackTranslate`。

## 不变量

- `createSessionUiState({ executorIds: [] })` 允许空集合（返回空的 `executorIds` / `selectedExecutorIds`），界面据此画空态；执行器列表晚到时不要伪造一个 id。
- 执行器选择恒 ≥ 1：`toggle-executor` 在只剩一项时是 no-op，`clear-all-executors` 保留声明的第一个执行器。`selectionCleared` 只关掉「半选」的视觉状态，不改变选择集合。
- 账户筛选只影响对话、交易详情 KPI、订单历史、成交历史，以及 dock 里的「挂单」列表；它从不读写 `selectedExecutorIds`，也不过滤「持仓」账本（后者只看执行器选择）。反过来，**审批从不按账户或执行器过滤**——`pendingApprovalOf` 只看 `outcome === undefined` 和 `decidedApprovalIds`，被筛掉的账户上的 live 审批仍然会出现。
- dock 的分支只有 `ticket → prompt → hidden`；审批不属于 dock。`pendingApprovalOf` 非空时 `SessionShell` 在 composer 席位挂 `SessionApprovalComposer`，普通 `ComposerDock` 留在 `data-composer-dock[hidden]` 里（`display:none`，不是卸载），ticket 草稿/盘口/dock 页签/折叠态都保留。
- ticket 只在「恰好一个执行器被选中」且该执行器有 `available` 的 `order.place` 动作时挂载；`createTicketModel` 抛错则降级成 prompt，不会把异常抛给调用方。
- `order-submitted` 让 dock 折叠；`approval-pending` / `approval-decided` 只改 pending/decided 集合，**不改 `collapsed`**；审批由别的窗口或超时结算、view 里一次性消失时也不补 `close`。已决定的审批不会被 `approval-pending` 重新点亮。
- 审批卡的拟下单订单信息由 `executorOrderCard` 解析 provider 的 `OrderCard`（`ApprovalView.orderView`）；订单历史和聊天的 `ApprovalThread` 共用这一入口，没注册时回退通用行/字符串。
- composer 是 stage 底部的绝对定位覆盖层，不是把 chat 截短的 flex 兄弟。`SessionShell` 把 seat 的实测高度写成 `--ex-composer-height`；view pane 的底部留白与「回到底部」按钮读它，chat 的滚动条因此贯穿到 footer 上方。
- 审批决定/策略失败只在卡片里显示 `操作失败：…`（`approvalError` 按 `actionId` 匹配，卡片保持打开、按钮可重试），绝不写页面级 `error`；卡片聚焦时 Enter 批准、Esc 拒绝，summary/按钮/输入框、repeat 与 IME 不触发，也不注册宿主快捷键。
- `select-tab`（dock 页签）和 `select-view`（顶部视图页签）在折叠状态下都会展开 dock；展开时 dock 高度过渡、内容从 -12px 滑入（视差），`prefers-reduced-motion` 下退化为瞬切。
- tablist 与右侧暂停/停止共用 26px 行高，文字同一条 5px 内基线；页签间距 20px，窄容器收到 14/10px。内建与插件页签同排，trailing More 只保留「浏览更多插件」「创建你的插件」两项，不再承载页签。
- **持仓账本**按选中的执行器分组：账户条（venue 色块、名称 + 账户 id、品种 · 模式 · 币种、权益与持仓市值）→ 四格汇总（总市值 / 未实现盈亏 / 敞口 / 持仓占比 + 比例条）→ 每个仓位一张卡（标的 + 多空/持有、数量、平仓与保护单、均价/标记/市值/盈亏/占仓）。现货/港股/A 股显示「持有」，只有永续分多空。
- 标的行的搜索由调用方注入：`SessionShellProps.pickSymbol(venue, current, kind)` 一路传到票据；核心页用 `openSymbolPicker({ venue, current, kind })` 打开按 market 作用域的 symbol search，返回 ticker。未注入时票据保留原生 select。
- **平仓/保护单只在该执行器有可用的 `order.place` 时出现**。点「平仓」会 `select-executor`（只留这一个）、切到下单 tab，并带一份只减仓市价草稿；「保护单」带限价 + 止盈止损面板，价格取标记价。草稿由 `SessionShell` 的 `ticketSeed` 持有，提交后清空；nonce 变化会重挂表单。
- 状态层（reducer 与选择器）全是纯函数，`SessionUiState` 只读。本包唯一的副作用在 `styles.ts`：`ensureSessionUiStyles` 每个 `Document` 只注入一次 `<style data-dsh-invest-executor="session-ui">` 与第二个 motion `<style>`，返回的 disposer 会移除两者并解除注入标记（之后可再次注入）。
- 所有顶层选择器以 `.dsh-invest-executor-session*` 开头；`.dsh-invest-executor-session` 是 `container-type: inline-size` 容器，响应式只允许 `@container`，`@media` 只用于 `prefers-reduced-motion`。
- 组件内的 `useState` 只放视觉态（菜单开合、`ChatView` 的 `visibleCount`、`RecordsView` 的分页窗口、`SessionShell` 的订单/成交筛选草稿与 `ticketSeed`）；跨组件或需要回放的 UI 状态必须进 reducer。
- 底部 composer（`.dsh-invest-executor-session-dock`）只用 1px 边框、圆角与背景，**不画外阴影**；原来的 `--ex-shadow` 已删除。
- `ChatView` 有两套数据源：`chatHistory` 存在时只渲染页面级 history store 已加载的窗口（不再本地切 8 条），历史控制五态为 `more / loading / processing / error / start`；缺省时保留旧的本地分页，供未迁移的局部 surface 使用。
- 页面级 history store 跨 ChatView 卸载存活；切模式/账户/视图页签不丢窗口。历史请求只允许一页在飞，请求前抓 `[data-chat-anchor-key]` 的语义锚点，消费后恢复 scrollTop；向上滚动距顶两个视口高度、停留 500ms 才预取。
- 一轮以 `turn/end` 收口后自动折叠；整轮控制展开后只显示分类组头（不直接铺过程行），组头再用 grid-rows 过渡展开。审批/用户/错误/high 行永远在折叠外。关闭整轮会清掉该轮组头的手动展开态。
- **记录页从新到旧**。`RecordsView` 首屏就自动放一页（`RECORD_PAGE_SIZE`，默认 20），距底 `RECORD_PREFETCH_PX`（240px）内预加载下一页，内容撑不满一屏时自动补页，滚到底继续逐页追加到「已加载全部」。切 tab / 账户 / 任一过滤器都回到第一页顶部。过滤器候选取自**账户作用域内的全部记录**，不是当前页；没有 `time` 的行在选了日期时被排除。

## 已知限制与后续

- `SessionShellProps.now` 声明了但没有任何组件读取。
- 持仓账本里没有「可用 / 保证金 / 强平 / 杠杆」：`PositionView` 与 `AccountView` 不投影这些字段，所以界面不画它们，也不拿权益减市值去猜。
- 过滤候选值依赖 view 字段：`OrderView` / `FillView` 的 `instrument` / `side` 由投影带出，旧日志或没有 intent 的单可能两者都缺——这时菜单里只剩「全部」，不会编造一个方向。`time` 由 API 从事件日志补，缺席的行只能被「全部」看到。
- 交易详情里的「组合权益曲线」是占位块（`data-equity-placeholder`），不画曲线。
- 只要 `selectedAccountIds` 非空（默认就是全部账户），交易详情的 KPI 就把各账户的 `equity` / `unrealizedPnl` 字符串当数字直接求和，不做汇率折算——HKD 会和 USDT 加在一起；只有它为空时才用 view 里 `portfolio` 的聚合值。
- `package.json` 声明了 `clsx`，`src/` 从未 import 它。
- 界面文案（标签、提示语、状态词）只从 `t()` 取；`labels.ts` 与各视图不再有中文常量。核心把 session-ui / ticket / action-ui 三份字典并进 `dsh-invest` 命名空间。

## 开发

```bash
pnpm --filter dsh-invest-executor-session-ui exec tsc --noEmit -p tsconfig.json
pnpm --filter dsh-invest-executor-session-ui exec tsc --noEmit -p tsconfig.tests.json
pnpm --filter dsh-invest-executor-session-ui exec vitest run
```

- 契约来源：`docs/invest/index.html` §05（05.0–05.7），视觉 mock 是 `docs/invest/ui.html`。
- 实现计划：[2026-11-21-invest-executor-13-client-session-ui.md](../../../docs/superpowers/plans/2026-11-21-invest-executor-13-client-session-ui.md)。
- 相邻包：[executor-ticket](../dsh-invest-executor-ticket/)、[executor-action-ui](../dsh-invest-executor-action-ui/)、[executor-api](../../api/dsh-invest-executor-api/)、核心消费方 [dsh-invest](../../dsh-invest/)。
