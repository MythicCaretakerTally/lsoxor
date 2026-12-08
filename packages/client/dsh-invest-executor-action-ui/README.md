# dsh-invest-executor-action-ui

[English](README.en.md) | 中文

executor 会话的只读展示层：把 API 投影出的 `InboxView` / `ApprovalView` / `ReconcileView` 画成动作卡、合并审批线程、审批决定面与对账线程。用它的是 [`dsh-invest-executor-session-ui`](../dsh-invest-executor-session-ui)（对话与下单两个 tab）和 [`dsh-invest`](../../dsh-invest) 的装配层（负责注入样式）。

## 职责

这个包拥有「一次动作长什么样」：`ActionCard` 渲染单条动作（actor、标题、目标、结果状态；原始动作名只在 `detailed` 密度的 `<details>` 里出现）；`ApprovalThread` 是对话侧唯一一条合并审批气泡；`ApprovalRequest` 是「下单」/「决定」侧的决策面（`variant` 支持 `inline` 与 composer 席位里的 `composer` 卡）；`ReconcileThread` 是对账线程；`ActionThread` 按输入顺序把三者拼起来，`collapseThread` 保证同一个 `actionId` 只有一条审批行。

它同时拥有这些展示的文案与样式：`ACTION_LABELS` / `describeAction` 把 action 名与 actor 翻成人话，`formatRemainingMs` 把剩余毫秒格式化成 `mm:ss`，`ACTION_UI_CSS` 与 `ensureActionUiStyles()` 提供以 `.dsh-invest-executor-action` 为根的样式，并按 `Document` 只注入一次。

它不拥有：数据获取与订阅、会话日志解析、action 的提交与执行、超时计时与策略持久化、ticket / order book、各包字典的注册（本包只按传入的 `t` 选文案）。组件只吃 view model、只抛回调；`onDecide`、`onPolicyChange`、`onSimulateTimeout`、`onOpenTarget` 是它全部的写出方向。所以它不读 session log，不 import 任何 provider，也不发 `fetch`。

## 在依赖图中的位置

| 方向 | 包 | 说明 |
|---|---|---|
| 上游 | [`dsh-invest-executor-api`](../../api/dsh-invest-executor-api) | 只 import 类型：`InboxView`、`ApprovalView`、`ReconcileView`；运行时不调用它 |
| 上游 | `react` / `react-dom`（peer） | JSX 与 React 类型；本包不打包 React 运行时 |
| 下游 | [`dsh-invest-executor-session-ui`](../dsh-invest-executor-session-ui) | `ChatView` 用 `ACTION_LABELS` + `ApprovalThread`；`SessionApprovalComposer` 用 `ApprovalRequest`（`variant="composer"`） |
| 下游 | [`dsh-invest`](../../dsh-invest) | 装配层在渲染执行会话前调 `ensureActionUiStyles()` 注入样式 |

`package.json` 只有一个 workspace 依赖（`dsh-invest-executor-api`），React 是 peer；包是 `private: true`，`main` / `types` 直接指向 `src/index.ts`，没有构建步骤。

## 公共出口

`src/index.ts` 依次 re-export `describe.ts`、`ActionCard.tsx`、`ApprovalThread.tsx`、`ApprovalRequest.tsx`、`ReconcileThread.tsx`、`ActionThread.tsx`、`styles.ts`。

**类型**：`ActionCardDensity`、`ActionCardProps`、`ApprovalPolicy`、`ApprovalQueuePosition`、`ApprovalRequestProps`、`ApprovalThreadProps`、`ReconcileThreadProps`、`ActionThreadItem`、`ActionThreadProps`、`ActionDescription`。

**组件**：`ActionCard`、`ApprovalThread`、`ApprovalRequest`、`ReconcileThread`、`ActionThread`。

**函数与常量**：`describeAction`、`formatRemainingMs`、`collapseThread`、`ensureActionUiStyles`、`ACTION_LABELS`、`ACTION_UI_CSS`。

关键签名（与源码一致）：

```ts
export type ActionCardDensity = 'detailed' | 'balanced' | 'compact';
export type ApprovalPolicy = 'auto-reject' | 'auto-accept' | 'agent';
export type ActionThreadItem =
  | { readonly kind: 'action'; readonly action: InboxView }
  | { readonly kind: 'approval'; readonly approval: ApprovalView }
  | { readonly kind: 'reconcile'; readonly reconcile: ReconcileView };

export interface ActionDescription {
  readonly title: string;
  readonly ownerLabel: string;
  readonly targetLabel: string;
  readonly actorLabel: string;
}

export function describeAction(action: InboxView): ActionDescription;
export function formatRemainingMs(ms: number): string;
export function collapseThread(items: readonly ActionThreadItem[]): readonly ActionThreadItem[];
export function ensureActionUiStyles(doc?: Document): () => void;
export const ACTION_LABELS: Readonly<Record<string, string>>;
export const ACTION_UI_CSS: string;
```

组件的 props 都是只读字段，回调按需传入；`ActionCard` 与 `ApprovalThread` 的 `density` 默认 `'balanced'`，`ApprovalRequest` 的 `policy` 默认 `'auto-reject'`。

## 使用

```tsx
import type { ApprovalView, InboxView, ReconcileView } from 'dsh-invest-executor-api';
import {
  ActionThread,
  ApprovalRequest,
  ensureActionUiStyles,
  type ActionThreadItem,
} from 'dsh-invest-executor-action-ui';

ensureActionUiStyles(); // 每个 Document 只注入一次，重复调用无害

const items: ActionThreadItem[] = [
  { kind: 'action', action: inbox },       // InboxView
  { kind: 'approval', approval },          // ApprovalView，pending 或已决都传同一个 view
  { kind: 'reconcile', reconcile },        // ReconcileView
];

// ActionThread 内部会调 collapseThread：同一 actionId 的审批只画一条，最后一条覆盖内容
<ActionThread items={items} density="balanced" />;

// 决策面单独放在「下单」/「决定」tab；busy 或已有 outcome 时两个按钮都禁用/消失
<ApprovalRequest
  view={approval}
  busy={submitting}
  onDecide={(outcome) => decide(approval.actionId, outcome)}
/>;
```

`describeAction` 的输出可以直接用来做动作行标题；`formatRemainingMs(300_000)` 返回 `'05:00'`，负数与 0 都钳成 `'00:00'`。

## 不变量

- **一个审批只有一条线程**。`collapseThread` 按 `actionId` 合并：位置保留在首次出现处，内容被最后一条覆盖。待审批与它的结果必须渲染成同一条，决定后不能多出一个 decision 气泡。
- **订单展示交给 executor**：`ApprovalRequest` / `ApprovalThread` 接受 `orderCard` slot；传入时不再自绘 `order` 字符串/字段，未传入才回退旧字符串。
- **决定面只有一个**。`ApprovalThread` 在任何密度下都不渲染按钮；`ApprovalRequest` 独占拒绝/批准本次（`busy` 或 `view.outcome` 已存在时禁用或移除）。在聊天线程里加第二个决定入口会让同一张单出现两条决定路径。
- **动作卡不泄漏原始事件名**。`balanced` / `compact` 不出现 `action.name`；只有 `detailed` 把它放进 `<details>`。结果文案优先级是 `pending` → 待处理、`claimed` → 处理中、`result` 的 accepted/rejected/unknown，最后才是已结算。
- **对账不重写历史**。`resolved` / `failed` 仍保留原来的 diff 表；`diff` 为空时显示「无差异」；只有 `source === 'external'` 才标「外部成交」。
- **可选字段缺失就省略**。`ApprovalView.order` / `notional` / `reason` 为空或未定义时不渲染对应行，也不补默认金额。
- **样式必须落在自己的命名空间**。每个选择器都以 `.dsh-invest-executor-action` 开头；`ensureActionUiStyles()` 对同一个 `Document` 只追加一个 `<style data-dsh-invest-executor="action-ui">`，返回的 disposer 会移除它。
- **展示层无副作用**。除样式注入外不写 DOM、不发请求、不 import `node:*`，也不持有计时器或订阅。

## 已知限制与后续

- **文案在 `src/i18nZh.ts` / `i18nEn.ts`**（key 以 `executor.` 开头）。组件接受 `t?: Translate`，缺省用中文；`actionLabel` 只认识 7 个动作名，未知动作统一显示「交易动作」/「Trade action」。
- **倒计时在快照之间本地走秒**：`ApprovalRequest` 以最近一次 `view.remainingMs` 为锚，每秒本地递减（视图快照一到就重新锚定），所以两次轮询之间也能看到倒计时变化。它只负责显示，不触发超时；`onSimulateTimeout` 只是把「模拟超时」的点击交回调用方，超时由上层决定。
- **composer 变体的圆角对齐 DSH ApprovalPanel**：`--act-radius-xl` 取 `--dsw-radius-xl`（20px），不是输入卡的 28px；输入卡用 `--dsw-radius-panel`。
- **`policy` 是受控展示**：`ApprovalRequest` 只认 `policy` prop（默认 `'auto-reject'`），不读 `view.policy`；组件不持久化策略，`onPolicyChange` 缺失时三个策略按钮禁用而不是假装可切换。
- **`ActionThread` 不分页、不虚拟化**，传入多少条就渲染多少条；`ReconcileThread` 没有 `density`，不受对话模式影响。

## 开发

```bash
pnpm --filter dsh-invest-executor-action-ui exec tsc --noEmit -p tsconfig.json
pnpm --filter dsh-invest-executor-action-ui exec tsc --noEmit -p tsconfig.tests.json
pnpm --filter dsh-invest-executor-action-ui exec vitest run
```

测试是 jsdom 环境：`tests/**` 用 React DOM 挂载或用 `renderToStaticMarkup` 断言文案、`data-*` 钩子、按钮禁用态与样式选择器，不 import `lib/**`。

- spec：[`docs/invest/index.html`](../../../docs/invest/index.html) §05.3 / §05.3.1 / §05.7
- plan：[`2026-11-21-invest-executor-12-client-action-ui.md`](../../../docs/superpowers/plans/2026-11-21-invest-executor-12-client-action-ui.md)
- 相邻包：[session-ui](../dsh-invest-executor-session-ui)、[ticket](../dsh-invest-executor-ticket)、[api](../../api/dsh-invest-executor-api)
