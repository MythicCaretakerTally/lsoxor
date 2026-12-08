# dsh-invest-executor-action-ui

[中文](README.md) | English

The read-only presentation layer for executor sessions: it turns the `InboxView` / `ApprovalView` / `ReconcileView` projections from the API into action cards, a single merged approval thread, the approval decision surface, and a reconcile thread. It is used by [`dsh-invest-executor-session-ui`](../dsh-invest-executor-session-ui) (chat and trade tabs) and by the assembly layer in [`dsh-invest`](../../dsh-invest), which injects the stylesheet.

## Responsibility

This package owns what one action looks like. `ActionCard` renders a single action (actor, title, target, result state; the raw action name appears only at `detailed` density inside a `<details>`). `ApprovalThread` is the single merged approval bubble on the chat side. `ApprovalRequest` is the decision surface on the trade / decide side (its `variant` supports the inline card and the composer-seat `composer` card). `ReconcileThread` is the reconcile thread. `ActionThread` composes the three in input order, and `collapseThread` keeps exactly one approval row per `actionId`.

It also owns the copy and styling for those views: `ACTION_LABELS` / `describeAction` turn action names and actors into human language, `formatRemainingMs` formats remaining milliseconds as `mm:ss`, and `ACTION_UI_CSS` plus `ensureActionUiStyles()` provide selectors rooted at `.dsh-invest-executor-action`, injected once per `Document`.

It does not own: data fetching or subscriptions, session-log parsing, action submission or execution, timeout timing or policy persistence, tickets / order books, or registering package dictionaries (it only picks copy from the `t` it is given). Components take view models and only emit callbacks; `onDecide`, `onPolicyChange`, `onSimulateTimeout`, and `onOpenTarget` are the only outward write directions. So it never reads the session log, never imports a provider, and never issues a `fetch`.

## Place in the dependency graph

| Direction | Package | Notes |
|---|---|---|
| Upstream | [`dsh-invest-executor-api`](../../api/dsh-invest-executor-api) | Types only: `InboxView`, `ApprovalView`, `ReconcileView`; it is never called at runtime |
| Upstream | `react` / `react-dom` (peers) | JSX and React types; this package does not bundle the React runtime |
| Downstream | [`dsh-invest-executor-session-ui`](../dsh-invest-executor-session-ui) | `ChatView` uses `ACTION_LABELS` + `ApprovalThread`; `SessionApprovalComposer` uses `ApprovalRequest` (`variant="composer"`) |
| Downstream | [`dsh-invest`](../../dsh-invest) | The assembly layer calls `ensureActionUiStyles()` before rendering an executor session |

`package.json` has exactly one workspace dependency (`dsh-invest-executor-api`), with React as a peer. The package is `private: true`, and `main` / `types` point straight at `src/index.ts`; there is no build step.

## Public surface

`src/index.ts` re-exports `describe.ts`, `ActionCard.tsx`, `ApprovalThread.tsx`, `ApprovalRequest.tsx`, `ReconcileThread.tsx`, `ActionThread.tsx`, and `styles.ts` in that order.

**Types**: `ActionCardDensity`, `ActionCardProps`, `ApprovalPolicy`, `ApprovalQueuePosition`, `ApprovalRequestProps`, `ApprovalThreadProps`, `ReconcileThreadProps`, `ActionThreadItem`, `ActionThreadProps`, `ActionDescription`.

**Components**: `ActionCard`, `ApprovalThread`, `ApprovalRequest`, `ReconcileThread`, `ActionThread`.

**Functions and constants**: `describeAction`, `formatRemainingMs`, `collapseThread`, `ensureActionUiStyles`, `ACTION_LABELS`, `ACTION_UI_CSS`.

Key signatures (matching the source):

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

All component props are readonly fields and callbacks are optional. `ActionCard` and `ApprovalThread` default `density` to `'balanced'`; `ApprovalRequest` defaults `policy` to `'auto-reject'`.

## Usage

```tsx
import type { ApprovalView, InboxView, ReconcileView } from 'dsh-invest-executor-api';
import {
  ActionThread,
  ApprovalRequest,
  ensureActionUiStyles,
  type ActionThreadItem,
} from 'dsh-invest-executor-action-ui';

ensureActionUiStyles(); // once per Document; repeated calls are harmless

const items: ActionThreadItem[] = [
  { kind: 'action', action: inbox },       // InboxView
  { kind: 'approval', approval },          // ApprovalView; pass the same view while pending or decided
  { kind: 'reconcile', reconcile },        // ReconcileView
];

// ActionThread calls collapseThread internally: one approval row per actionId, last one wins
<ActionThread items={items} density="balanced" />;

// Keep the decision surface on the trade / decide tab. Both buttons are disabled or
// gone while busy, and after an outcome exists.
<ApprovalRequest
  view={approval}
  busy={submitting}
  onDecide={(outcome) => decide(approval.actionId, outcome)}
/>;
```

The output of `describeAction` is ready to use as an action row title; `formatRemainingMs(300_000)` returns `'05:00'`, and both zero and negative values are clamped to `'00:00'`.

## Invariants

- **One thread per approval**. `collapseThread` merges by `actionId`: the row keeps the position of its first occurrence while its content is replaced by the last occurrence. A pending approval and its result must render as the same row; deciding must not add a second decision bubble.
- **Order display belongs to the executor**: `ApprovalRequest` / `ApprovalThread` accept an `orderCard` slot; when present they no longer draw the `order` string/fields themselves, and only fall back to it when absent.
- **Exactly one decision surface**. `ApprovalThread` renders no buttons at any density; `ApprovalRequest` alone owns reject / approve-this-time (disabled or removed while `busy` or once `view.outcome` exists). Adding a second decision entry point in chat would give the audit trail two decision paths.
- **Action cards never leak raw event names**. `balanced` / `compact` never show `action.name`; only `detailed` puts it inside a `<details>`. The result line prioritizes `pending` → 待处理, `claimed` → 处理中, then `result` accepted/rejected/unknown, and finally settled.
- **Reconcile never rewrites history**. `resolved` / `failed` keep the original diff table; an empty `diff` renders 无差异; only `source === 'external'` is labelled 外部成交.
- **Missing optional fields are omitted**. When `ApprovalView.order` / `notional` / `reason` are absent or empty, the corresponding row is not rendered and no amount is fabricated.
- **Styles stay in their own namespace**. Every selector starts with `.dsh-invest-executor-action`; `ensureActionUiStyles()` appends at most one `<style data-dsh-invest-executor="action-ui">` per `Document`, and the returned disposer removes it.
- **The presentation layer has no side effects**. Apart from stylesheet injection it does not touch the DOM, make requests, import `node:*`, or hold timers and subscriptions.

## Known limitations and deferred work

- **Copy lives in `src/i18nZh.ts` / `src/i18nEn.ts`** (keys start with `executor.`). Components accept an optional `t?: Translate` and fall back to Chinese. `actionLabel` knows 7 action names; anything else falls back to 交易动作 / Trade action.
- **The countdown ticks locally between snapshots**: `ApprovalRequest` anchors on the latest `view.remainingMs` and decrements every second (a new view snapshot re-anchors it), so the number moves even between polls. It only displays the value and never triggers a timeout; `onSimulateTimeout` merely hands the "simulate timeout" click back to the caller, and the caller owns the real timeout.
- **The composer variant's radius follows DSH ApprovalPanel**: `--act-radius-xl` resolves to `--dsw-radius-xl` (20px), not the 28px input-card panel radius.
- **`policy` is controlled display state**: `ApprovalRequest` reads only the `policy` prop (default `'auto-reject'`) and ignores `view.policy`; it does not persist the policy, and when `onPolicyChange` is absent the three policy buttons are disabled rather than pretending to be switchable.
- **`ActionThread` does not paginate or virtualize**; it renders exactly the items it is given. `ReconcileThread` has no `density` and ignores the chat mode.

## Development

```bash
pnpm --filter dsh-invest-executor-action-ui exec tsc --noEmit -p tsconfig.json
pnpm --filter dsh-invest-executor-action-ui exec tsc --noEmit -p tsconfig.tests.json
pnpm --filter dsh-invest-executor-action-ui exec vitest run
```

Tests run under jsdom: `tests/**` either mounts components with React DOM or uses `renderToStaticMarkup` to assert copy, `data-*` hooks, disabled buttons, and style selectors. Tests never import `lib/**`.

- Spec: [`docs/invest/index.html`](../../../docs/invest/index.html) §05.3 / §05.3.1 / §05.7
- Plan: [`2026-11-21-invest-executor-12-client-action-ui.md`](../../../docs/superpowers/plans/2026-11-21-invest-executor-12-client-action-ui.md)
- Neighbors: [session-ui](../dsh-invest-executor-session-ui), [ticket](../dsh-invest-executor-ticket), [api](../../api/dsh-invest-executor-api)


---

📡 daily picks: [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
