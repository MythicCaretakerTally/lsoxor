# dsh-invest-executor-session-ui

[中文](README.md) | English

The right-side workbench for an executor session: five tabs (chat / trajectory / trade details / order history / fill history), an account multi-select next to the title, three chat modes, and a collapsible bottom dock holding order / positions / orders plus the executor multi-select. It mounts the per-product ticket from [`dsh-invest-executor-ticket`](../dsh-invest-executor-ticket/) in the bottom dock; while an approval is pending, a composer-seat `SessionApprovalComposer` takes over the [`dsh-invest-executor-action-ui`](../dsh-invest-executor-action-ui/) card and the dock stays mounted but hidden.

## Responsibility

It owns three things: **UI state** (`src/state.ts`, a pure reducer plus selectors, together with menu-open flags, the chat page size and dock filter drafts that stay local to components), the **four-part skeleton** (title row / tablist / body / composer dock in `src/SessionShell.tsx`), and **projection** (turning `ExecutorSessionView` into chat rows, trajectory rows, four KPIs, and flat order and fill rows). It decides whether the dock shows a ticket or a prompt in `buildDockViews` (`src/views.tsx`); whether there is a pending approval and which card gets the composer seat is `pendingApprovalOf` + `SessionApprovalComposer` (approval is not a dock branch).

It does not call the API (HTTP and SSE live in the core client half), does not read `session.jsonl`, does not draw the ticket or the approval card internals (those are components from the two packages above; this package only picks which one to mount and when), does not judge risk or permissions, and does not persist preferences — `SessionUiState` is in-memory and rebuilt on reload. All UI copy goes through `t`; the dictionaries live in `src/i18nZh.ts` / `src/i18nEn.ts` (keys start with `executor.`).

## Place in the dependency graph

| Direction | Package | Notes |
|---|---|---|
| Upstream | [`dsh-invest-executor-api`](../../api/dsh-invest-executor-api/) | `import type` only: `ExecutorSessionView`, `OrderView`, `FillView`, `ApprovalView`, `ActionCall` and friends |
| Upstream | [`dsh-invest-executor-ticket`](../dsh-invest-executor-ticket/) | `Ticket`, `createTicketModel`, `createTicketDraft`, `resolveTicketVariant`, `OrderBookLevel` — this package supplies capabilities and the book loader |
| Upstream | [`dsh-invest-executor-action-ui`](../dsh-invest-executor-action-ui/) | `ApprovalRequest` (composer-seat card, `variant="composer"`), `ApprovalThread` (chat thread), `ACTION_LABELS` |
| Upstream | `@deepseek-ai/dsh-client-ui-primitives` | Only `Menu` — the account filter, executor picker, chat mode menu and record filters |
| Downstream | [`dsh-invest`](../../dsh-invest/) (core client half) | `src/client/executor-session.tsx` injects the styles and renders `SessionShell`; `src/client/executor-session-page.tsx` polls the view, holds `SessionUiState` and forwards actions |

Every reference to `dsh-invest-executor-api` in `src/` is a type import. This package never imports the core package (the core already depends on it, so that would be a cycle) and never imports a provider.

## Public surface

`src/index.ts` is a barrel of 19 `export *` lines. By purpose:

- **State machine**: `ChatMode`, `SessionView`, `DockTab`, `SessionUiState`, `SessionUiAction`, `CreateSessionUiStateOptions`, `ExecutorPickerState`; functions `createSessionUiState`, `reduceSessionUi`, `executorPickerState`, `visibleAccountIds`.
- **Approval queue**: `SessionApprovalComposer`, `mostUrgentApproval`, `ApprovalDecisionError`, `SessionApprovalComposerProps`; `SessionShell` uses them to draw the pending approval in the composer seat — one card at a time, most urgent first, the visible card never preempted.
- **Label formatting**: `kindLabel`, `executorName`, `executorLabel`, `modeLabel`, `orderStatusLabel`, `fillSourceLabel`, `clockSummary`, plus the `SESSION_STATUS_LABEL`, `MODE_LABEL`, `ORDER_STATUS_LABEL`, `FILL_SOURCE_LABEL` and `CLOCK_STATUS_LABEL` tables. The function-shaped formatters always fall back on unknown values (for example `orderStatusLabel` returns `'状态更新'` and `fillSourceLabel` returns `'来源未知'`) and never throw; the tables are plain key lookups.
- **Skeleton and controls**: `SessionShell`, `SessionHeader`, `AccountFilter`, `ViewTabs`, `ExecutorPicker`, `ComposerDock`, each with its `*Props`.
- **Session tabs**: `SessionTabEntry`, `CORE_SESSION_TABS`, `PLUGIN_TAB_ORDER`, `buildSessionTabs`, `resolveActiveSessionView`, `useSessionTabs`; downstream plugins register through `registerExecutorSessionTab` from `dsh-invest-executor-ui` (next section).
- **Views**: `ChatView`, `TrajectoryView`, `TradeView`, `RecordsView` and their props, plus the pure helpers `buildChatRows`, `buildTrajectoryModel`, `filterTrajectoryModel`, `buildTrajectoryTimeline`, `filterOrders`, `filterFills` and the types `ChatRow`, `TrajectoryModel`, `TrajectoryFilter`, `RecordKind`, `RecordFilters`.
- **Dock composition**: `buildDockViews`, `pendingApprovalOf`, `DockViews`, `DockOrderKind`, `DockPromptReason`.
- **Styles**: `SESSION_UI_CSS` and `ensureSessionUiStyles`.

```ts
export function createSessionUiState(options: CreateSessionUiStateOptions): SessionUiState;
export function reduceSessionUi(state: SessionUiState, action: SessionUiAction): SessionUiState;
export function pendingApprovalOf(view: ExecutorSessionView, ui: SessionUiState): readonly ApprovalView[];
export function ensureSessionUiStyles(doc: Document = document): () => void;
```

## Usage

The minimal form is what the core package does: the caller owns `SessionUiState` and every interaction dispatches exactly one action.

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

`createSessionUiState` requires at least one executor (an empty array throws), so build the state after the view arrives. The reducer is usable on its own without rendering:

```ts
let s = createSessionUiState({ executorIds: ['paper:binance:linear-usdt', 'live:binance:spot'] });
s = reduceSessionUi(s, { type: 'toggle-executor', id: 'paper:binance:linear-usdt' });
s.selectedExecutorIds; // ['paper:binance:linear-usdt'] — the last one cannot be unchecked
s = reduceSessionUi(s, { type: 'clear-all-executors' });
s.selectedExecutorIds; // ['paper:binance:linear-usdt'] — back to the declared first, never empty
```

## Injecting a session tab

The five built-in tabs stay in the tablist; plugin tabs are collected in the More menu at the end instead of crowding the horizontal strip. The registration
surface lives in [`dsh-invest-executor-ui`](../dsh-invest-executor-ui/) — the same
process-wide table provider client halves already use for tickets and cards — and this
package only subscribes to it:

```ts
import { registerExecutorSessionTab } from 'dsh-invest-executor-ui';

ctx.effect(() => registerExecutorSessionTab({
  id: 'binance:depth',       // <plugin>:<local>; built-in ids have no colon and cannot collide
  label: 'Order book',
  order: 25,                 // ascending; built-ins are 0/10/20/30/40, default 100 (after them)
  component: DepthTab,       // read-only props: { view, selectedAccountIds }
}), 'binance:executor-session-tab');
```

The tab body receives a read-only projection (`ExecutorSessionView` plus the selected
accounts); it never submits and never polls — submission stays in the composer dock.
`SessionShell` subscribes to the registry, so a provider that loads after the page still
appears; after disposal the tab disappears, and an active id pointing at a disposed tab
falls back to Chat.


## Trajectory tab

`TrajectoryView` is a diagnostic surface. It keeps `seq`, the raw event type and every field, while folding `turn/start..turn/end` into turn groups. `clock/tick` and `clock/coalesced` stay pending until the next `turn/start`, which adopts them; events outside a turn become "Session start" / "Between turns" groups. The boundary events themselves only feed the group header (time, span, trigger, end reason) and do not take a row.

The header keeps totals, errors/warnings, span and collapse-all. The toolbar combines AND search, event-family chips and an issues-only toggle. The activity overview draws one segment per visible event and jumps to its row. A row previews only the high-signal facts; expanding it reveals every field and the raw JSON. Empty turns stay as collapsed headers (heartbeats do not flood the list), and an empty `activity` falls back to the request inbox with an explicit note rather than a blank pane. All copy comes from this package's `i18nZh` / `i18nEn` through the caller-supplied `t`, with `fallbackTranslate` as the default.

## Invariants

- `createSessionUiState({ executorIds: [] })` accepts an empty set (returning empty `executorIds` / `selectedExecutorIds`) so the view can draw an empty state; do not invent an id before the executor list exists.
- The executor selection always keeps at least one entry: `toggle-executor` is a no-op when it would remove the last one, and `clear-all-executors` keeps the first declared executor. `selectionCleared` only switches off the indeterminate visual; it never changes the selection set.
- The account filter only affects chat, trade-detail KPIs, order history, fill history and the dock's orders list. It never reads or writes `selectedExecutorIds`, and it does not filter the positions ledger (which follows the executor selection only). Conversely, **approvals are never filtered by account or executor** — `pendingApprovalOf` looks only at `outcome === undefined` and `decidedApprovalIds`, so a live approval on a filtered-out account still shows.
- The dock has only `ticket → prompt → hidden`; approval is not a dock branch. When `pendingApprovalOf` is non-empty, `SessionShell` mounts `SessionApprovalComposer` in the composer seat and leaves the normal `ComposerDock` in `data-composer-dock[hidden]` (`display:none`, not unmounted), preserving the ticket draft, order book, dock tab and collapse state.
- A ticket mounts only when exactly one executor is selected and that executor has an `available` `order.place` action. If `createTicketModel` throws, the dock degrades to a prompt; the error never escapes to the caller.
- `order-submitted` collapses the dock; `approval-pending` / `approval-decided` only update the pending/decided sets and **never change `collapsed`**. A decided approval cannot be re-opened by `approval-pending`; an approval settled elsewhere and disappearing from a refreshed view no longer dispatches `close`.
- The approval card's proposed order is drawn by the executor's `OrderCard` through `executorOrderCard` (`ApprovalView.orderView`); order history and the chat `ApprovalThread` use the same seat, falling back to the generic row/string only when no provider card is registered.
- The composer is an absolutely positioned overlay at the bottom of the stage, not a flex sibling that shortens chat. `SessionShell` publishes the seat's measured height as `--ex-composer-height`; the view pane's bottom padding and the back-to-bottom button read it, so the chat scrollbar runs all the way to the footer.
- A failed decision or policy update stays inside the card as `操作失败：…` (`approvalError` scoped by `actionId`; the card stays open and retryable) and never becomes a page-level `error`. While the card is focused, Enter approves and Escape rejects; the summary, buttons, inputs, key repeat and IME are excluded, and no host-global shortcut is registered.
- `select-tab` (dock tabs) and `select-view` (top view tabs) both expand a collapsed dock; expansion animates the body height and slides the content in from -12px (parallax), reduced to an instant swap under `prefers-reduced-motion`.
- The tablist and the pause/stop buttons share a 26px row and the same 5px text inset; tabs are 20px apart, tightening to 14/10px in narrow containers. The plugin More trigger follows the last built-in tab and scrolls with the tablist; its 288px menu uses the host `MenuItemButton` rows, checks the active view, and always ends with Browse more plugins / Create your plugin.
- The state layer (reducer and selectors) is pure and `SessionUiState` is read-only. The package's only side effect lives in `styles.ts`: `ensureSessionUiStyles` injects one `<style data-dsh-invest-executor="session-ui">` plus a second motion `<style>` per `Document`, and the returned disposer removes both and clears the injected marker so a later mount can inject again.
- Every top-level selector starts with `.dsh-invest-executor-session*`. `.dsh-invest-executor-session` is the `container-type: inline-size` container, so responsiveness uses `@container` only; `@media` appears solely for `prefers-reduced-motion`.
- Component `useState` holds visual state only (menu open flags, `ChatView`'s `visibleCount`, the order/fill filter drafts in `SessionShell`). Any UI state that crosses components or must survive a replay belongs in the reducer.

## Known limitations and deferred work

- `SessionShellProps.now` is declared but read by nothing.
- `RecordFilters.side` is declared but no filter function reads it, and neither `OrderView` nor `FillView` carries a direction field. The real filter keys are `status` for orders, `liquidity` for fills, and `symbol`, `executor`, `date` for both.
- The equity curve in trade details is a placeholder block (`data-equity-placeholder`); no line is drawn.
- Whenever `selectedAccountIds` is non-empty — the default is all accounts — the trade-detail KPIs add the per-account `equity` / `unrealizedPnl` strings as plain numbers with no FX conversion, so HKD and USDT are summed together; only an empty list falls back to the aggregated `portfolio` from the view.
- `package.json` declares `clsx`, but `src/` never imports it.
- All UI copy (labels, prompts, status words) comes from `t()`; `labels.ts` and the views keep no Chinese constants. Core merges the session-ui / ticket / action-ui dictionaries into the `dsh-invest` namespace.

## Development

```bash
pnpm --filter dsh-invest-executor-session-ui exec tsc --noEmit -p tsconfig.json
pnpm --filter dsh-invest-executor-session-ui exec tsc --noEmit -p tsconfig.tests.json
pnpm --filter dsh-invest-executor-session-ui exec vitest run
```

- Contract source: `docs/invest/index.html` §05 (05.0–05.7); the visual mock is `docs/invest/ui.html`.
- Implementation plan: [2026-11-21-invest-executor-13-client-session-ui.md](../../../docs/superpowers/plans/2026-11-21-invest-executor-13-client-session-ui.md).
- Neighbours: [executor-ticket](../dsh-invest-executor-ticket/), [executor-action-ui](../dsh-invest-executor-action-ui/), [executor-api](../../api/dsh-invest-executor-api/), and the core consumer [dsh-invest](../../dsh-invest/).
