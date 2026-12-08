# AGENTS.md — dsh-invest-executor-action-ui

executor 会话的只读展示层：`dsh-invest-executor-session-ui` 的对话/下单 tab 与 `dsh-invest` 的装配层直接消费它；它只把三个 API view 画出来，不做任何交易决定。

## 边界

- 依赖只有 `dsh-invest-executor-api` 的类型和 React peer。不要加 session、provider、bridge 或 `fetch` 依赖：这个包拿不到日志，也不该拿。
- 它拥有 `InboxView` / `ApprovalView` / `ReconcileView` 的呈现与文案；不拥有 view 的字段与状态取值（在 `dsh-invest-executor-api`）、审批计时与策略持久化（在消费方）、action 提交（在 bridge）、ticket（在 `dsh-invest-executor-ticket`）。
- 组件只通过 `onDecide` / `onPolicyChange` / `onSimulateTimeout` / `onOpenTarget` 向外写。新增订阅、timer、`fetch`、storage 之前先确认它属于消费方而不是这里。

## 不变量

- `ApprovalThread` 永远没有按钮；聊天里出现第二个决定入口会让同一张单出现两条决定路径。`ApprovalRequest` 的按钮在 `busy` 或 `view.outcome` 之后禁用或消失。这两条分别由 `tests/approval-thread.spec.tsx` 与 `tests/approval-request.spec.tsx` 钉住。
- `collapseThread` 的语义是「位置取首次出现，内容取最后一条」（`out[index] = item`）。别改成过滤旧条目或重新排序；`tests/thread.spec.tsx` 只断言审批数量与种类顺序，位置语义只由这段实现保证。
- 结果文案的优先级（`pending` / `claimed` 先于 `result`）只在 `ActionCard.resultLine` 里；status 与 result 同时存在时以 status 为准。测试只钉了 pending 与 rejected 两态。
- `ACTION_LABELS` 是跨包出口：`dsh-invest-executor-session-ui` 的 `ChatView` 直接以 `ACTION_LABELS[name] ?? '交易动作'` 取标题。删 key 或改中文会同时改掉对话气泡，且不会在本包测试里报错。
- `ensureActionUiStyles` 用 `WeakSet<Document>` 去重，第二次调用拿到的是空 disposer。持有 disposer 的是第一次调用方；不要改成模块级布尔值，否则「移除样式后还能重新注入」这条会静默失效。
- `ReconcileThread` 的 `STATUS` 是 `Record<ReconcileView['status'], string>`，api 增加状态会编译报错；`ApprovalThread` 的 `STATUS` 却是本地固定联合（`pending` / `approved` / `rejected` / `timeout`），api 增加 outcome 不会报错、运行时只会渲染 `undefined`。改 `ApprovalView['outcome']` 时必须同步这张表。
- `ApprovalRequest` 不读 `view.policy`：`effective = policy ?? 'auto-reject'`。线程气泡读的是 `view.policy`，两处可以不一致；接线时由消费方把同一个值同时喂给 prop 与 view，别指望组件自己对齐。
- 时间只由 `formatRemainingMs` 格式化，负数钳到 `00:00`。本包没有 timer：不要让 `ApprovalRequest` 自己 `setInterval`，否则它会和消费方的 `now()` / 剩余时间形成两个真源。
- `ACTION_UI_CSS` 的每个顶层选择器都必须以 `.dsh-invest-executor-action` 开头，`tests/thread.spec.tsx` 会逐条检查。主题变量只用 `--dsw-alias-*` 并带 fallback；写错名字会静默退到 fallback，不会构建失败。

## 改动判据

- 展示、密度、文案、样式属于本包；倒计时、策略持久化、决定写日志属于消费方（session-ui / bridge / api）。新增 view 字段先去 `dsh-invest-executor-api` 的 view 类型，再回来改渲染。
- 公共出口只从 `src/index.ts` 增加；包外不要 deep import `src/*`。测试里的 `../src/<file>` 是测试内约定，不是公共面。
- 增删 `ActionThreadItem` 的 kind 会同时影响 `collapseThread`、`ActionThread` 的分支和 session-ui 的组合处；先看消费方如何拼 items。
- 只跑本包测试（`pnpm --filter dsh-invest-executor-action-ui exec vitest run`），不要跑全量测试。

## 验证

```bash
pnpm --filter dsh-invest-executor-action-ui exec tsc --noEmit -p tsconfig.json
pnpm --filter dsh-invest-executor-action-ui exec tsc --noEmit -p tsconfig.tests.json
pnpm --filter dsh-invest-executor-action-ui exec vitest run
```

## 相关文档

- spec：`docs/invest/index.html` §05.3 / §05.3.1 / §05.7
- plan：`docs/superpowers/plans/2026-11-21-invest-executor-12-client-action-ui.md`
- 相邻包：`../dsh-invest-executor-session-ui`、`../dsh-invest-executor-ticket`、`../../api/dsh-invest-executor-api`、`../../dsh-invest`
- 本包文档：`README.md`（中文）、`README.en.md`


---

📡 Signals: [free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
