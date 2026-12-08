# dsh-invest-executor

[中文](README.md) | English

The composition root of one executor session: `ComposeExecutor` gathers the Executors supplied by
several providers into a single session, aggregates their `actions()`, routes each submission to the
addressed owner's inbox by `target`, and keeps every execution on the one path through
`pumpOne(authorize)`. Its consumers are the assembly layer (the core plugin's wiring, the loop, the
Bridge/API); a provider only implements the `Executor` contract or imports
`dsh-invest-executor/contract`.

## Responsibility

This package owns three things: the **contract**, the **per-owner inboxes**, and the **composition**.

- **Contract**: `Executor` (a per-account worker: `actions()`, `inbox()`, `claim()`, `submit()`,
  `pumpOne(authorize?)`, `close()`, plus a read-only `health`), the
  `ActionDescriptor` / `ActionCall` / `ActionListing` / `ExecutorReceipt` / `AuthorizeDecision`
  types, and the variant key `executorActionKey`.
- **Inboxes**: one executor inbox per Executor and one compose inbox. `createExecutorWorker` wraps a
  single `execute` callback into a real `Executor`; `nextInboxItem` is the one pick policy shared by
  the worker and the loop (claimed first, then immediate, then next-step/inject; a pending
  `next-turn` item is never picked).
- **Composition**: `createComposeExecutor` merges `ownActions()` with every `executor.actions()`
  without flattening variants, owns the single aggregate read `compose.inbox()`, routes by target,
  records results (exactly one `action/result` per `actionId`), and owns the one event outlet
  `append`. `ExecutorRegistry` manages factories and instances keyed by `(pluginId, kind)`.

It does not own: turn/step and the clock
([`dsh-invest-executor-loop`](../dsh-invest-executor-loop),
[`dsh-invest-executor-clock`](../dsh-invest-executor-clock)), the session log and persistence
([`dsh-invest-executor-session`](../../session/dsh-invest-executor-session) and
`session-persistence*`), the projection fold
([`dsh-invest-executor-session-projection`](../../session/dsh-invest-executor-session-projection)),
risk and approval policy (injected by the caller through `authorize`), or venue protocol and paper
matching (in the providers). There is no LLM, no strategy decision, no timer, and no provider import
here.

## Place in the dependency graph

| Direction | Package | Why |
|---|---|---|
| Upstream | [`dsh-invest-executor-session-format`](../../session/dsh-invest-executor-session-format) | `ActionTarget` (`compose`, or `executor` + `accountId`) and `ExecutorEvent`; `PendingExecutorEvent` = `Omit<ExecutorEvent, 'seq' \| 'time'>` |
| Upstream | [`dsh-invest-executor-session-projection`](../../session/dsh-invest-executor-session-projection) | The `InboxItem` base type; this package's `InboxItem` adds `owner` |
| Downstream | [`dsh-invest-executor-loop`](../dsh-invest-executor-loop) | Claims the compose inbox inside a clock tick, calls `pumpOne(authorize)` for executor-owned items, numbers steps with `nextInboxItem` |
| Downstream | [`dsh-invest-executor-bridge`](../../api/dsh-invest-executor-bridge), [`dsh-invest-executor-api`](../../api/dsh-invest-executor-api) | The Bridge reads `actions()` / `inbox()` and calls `submit()`; the API projects the view model outward |
| Downstream | [`packages/dsh-invest`](../../dsh-invest) | Assembly: builds workers and the Compose, and injects the same serialized writer as `append` |
| Side edge | provider packages | May import `dsh-invest-executor/contract` only (the repo test `packages/dsh-invest/tests/build/executor-wiring.spec.ts` enforces this); never the Compose runtime |

`package.json` declares exactly two workspace dependencies: session-format and session-projection. No
provider dependency, no persistence dependency. The package is `private: true`, its `main` / `types`
point straight at `src/index.ts`, and there is no build step.

## Public surface

`src/index.ts` re-exports `contract.ts`, `action-set.ts`, `executor-inbox.ts`, `compose.ts`,
`registry.ts` and `subscriptions.ts` in that order. `package.json` also maps the `./contract`
subpath to `src/contract.ts` for providers.

**Types and value sets**: `ExecutorMode`, `ActionActor`, `Admission`, `ClaimableAdmission`,
`ActionOwner`, `RiskClass`, `ActionTarget` (re-exported from session-format).

**Contract objects**: `ExecutorAccount`, `ActionDescriptor`, `ActionCall`, `ActionListing`,
`ApprovalStamp`, `ApprovalRequest`, `InboxItem`, `AuthorizeDecision`, `PumpAuthorize`,
`ExecutorReceipt`, `Executor`, `ExecutorFactory`, `ExecutorSummary`, `PendingExecutorEvent`,
`ComposeErrorCode`.

**Errors**: `ComposeError` (its `code` values are listed by `ComposeErrorCode`), `ActionSetError` /
`ActionSetErrorCode`, `ExecutorRegistryError`.

**Key and catalog merge**: `executorActionKey`, `assertActionCallTarget`, `mergeActionSets`,
`ExecutorActionSource`.

**Executor inbox and worker**: `createExecutorInbox`, `ExecutorInbox`, `InboxOwner`, `ownerOf`,
`restoreInboxItems`, `nextInboxItem`, `createExecutorWorker`, `ExecutorWorkerOptions`.

**Compose**: `createComposeExecutor`, `ComposeExecutor`, `ComposeExecutorOptions`, `OwnAction`,
`OwnActionResult`, `actionCallOf`.

**Subscriptions**: `SubscriptionPort`, `createSubscriptionActions`.

**Registry**: `ExecutorRegistry`, `ExecutorProviderRegistration`.

Key signatures (identical to the source):

```ts
export function executorActionKey(listing: Pick<ActionListing, 'owner' | 'name' | 'target'>): string;
export function nextInboxItem(items: readonly InboxItem[]): InboxItem | undefined;
export function createExecutorWorker(options: ExecutorWorkerOptions): Executor;
export function createComposeExecutor(options: ComposeExecutorOptions): ComposeExecutor;
export function createSubscriptionActions(port: SubscriptionPort): OwnAction[];

// The only two write methods on Executor
submit(call: ActionCall): Promise<ExecutorReceipt>;                    // queue only, status:'queued'
pumpOne(authorize?: PumpAuthorize): Promise<ExecutorReceipt | undefined>; // the only execution path
```

## Usage

```ts
import {
  createComposeExecutor,
  createExecutorWorker,
  type ExecutorAccount,
  type PendingExecutorEvent,
} from 'dsh-invest-executor';

const account: ExecutorAccount = {
  accountId: 'a1', mode: 'paper', venue: 'binance', accountRef: 'vault:binance-paper-01',
};

// The Compose and every Executor must share one serialized session writer
const events: PendingExecutorEvent[] = [];
const append = async (event: PendingExecutorEvent): Promise<void> => { events.push(event); };

const executor = createExecutorWorker({
  executorId: 'paper:binance:linear-usdt',
  pluginId: 'binance',
  kind: 'perp',
  account,
  actions: () => [{ name: 'order.place', owner: 'executor', inputSchema: {}, riskClass: 'write' }],
  execute: async () => ({ requestId: 'r1', status: 'accepted', data: { filledQty: 0.02 } }),
  append,
});

const compose = createComposeExecutor({
  ownActions: [{
    descriptor: { name: 'compose.pause', owner: 'compose', inputSchema: {}, riskClass: 'write' },
    execute: async () => ({ status: 'accepted', data: { paused: true } }),
  }],
  executors: [executor],
  append,
});

// 1. Queue only: the venue has not been called, and the executor inbox holds one pending item
await compose.submit({
  actionId: 'a1', name: 'order.place', actor: 'human', admission: 'next-step',
  target: { kind: 'executor', executorId: 'paper:binance:linear-usdt', accountId: 'a1' },
  args: { symbol: 'BTCUSDT', side: 'buy', qty: '0.02' },
});
// → { actionId: 'a1', status: 'queued' }

// 2. The only execution path; deny and ask never touch the venue
const receipt = await executor.pumpOne(() => ({ outcome: 'allow' }));
// → { requestId: 'req-paper:binance:linear-usdt-a1', actionId: 'a1', status: 'accepted', data: {…} }

// 3. Exactly one result per actionId
await compose.recordResult('a1', receipt!);
```

## Invariants

- **One inbox per owner.** `compose.inbox()` is the single aggregate read: the compose inbox first,
  then each executor inbox in `options.executors` order. Reading an executor inbox behind Compose's
  back is a bypass.
- **`compose.claim()` claims only compose-inbox items** and never returns an executor-owned item;
  executor items are consumed by their own executor's `claim()` / `pumpOne()`.
- **`submit` only queues.** On the executor side it returns
  `{ requestId: 'queued:<actionId>', actionId, status: 'queued' }`; on the compose side
  `{ actionId, status: 'queued' }`. Neither executes.
- **`pumpOne` is the only execution path**: claim one item (claimed first, then immediate, then
  next-step/inject) → call `authorize` → enter `execute` only on `allow`. `deny` settles a
  `rejected` receipt (`data.code = 'authorize-denied'`); `ask` returns `status: 'pending'` with
  `data.code = 'awaiting-approval'`, leaves the item claimed, and writes no `venue/*` event.
- **Omitting `authorize` means allow** (`{ outcome: 'allow' }` by default). The risk gate lives
  above; there is no default denial here.
- **A pending `next-turn` item is never pumped**; only `claim('next-turn')` at turn start marks it
  claimed and executable. `claim('next-step')` also claims `inject` (same rule on both the compose
  and executor sides).
- **Variant key is `owner:name:target`**; a compose target renders as an empty string, so the key
  looks like `compose:compose.pause:`. The same `order.place` on two executors is two distinct
  `actionId`s and is never flattened.
- **A wrong owner is a hard failure**: an executor descriptor with `owner: 'compose'`, or an own
  action that is not `owner: 'compose'`, makes `createComposeExecutor` throw `bad-owner` — nothing
  is rewritten silently. An empty composition, a duplicate `executorId` or a duplicate `accountId`
  throws `invalid-composition`.
- **Subscriptions are compose-owned actions**: `createSubscriptionActions(port)` provides
  `subscribe` / `unsubscribe`, which accept only `actor: 'agent'` with a non-empty
  `agentSessionId`; otherwise they return `status: 'rejected'` with `data.code` equal to
  `bad-actor` / `missing-agent-session` / `bad-args`. When `port.close()` returns `false` (the
  subscription is not this agent's, or no longer exists) they throw
  `ComposeError('unknown-subscription')`; `runOwn` records a rejected result and keeps that code
  in `data.code`.
- **Exactly one `action/result` per `actionId`.** A second `recordResult` throws `unknown-action`; a
  `queued` / `pending` receipt throws `bad-admission`.
- **All events go through one `append` sink.** This package writes no files and imports no
  persistence; the worker's `venue/call`, `venue/result`, `venue/error` and the Compose's
  `action/call`, `action/result` all use the same writer.
- **Restore consumes projection pending rows only**: `restoreInboxItems` filters by target, drops
  `status: 'settled'` rows, sorts by the projection `seq`, then renumbers `seq` to `1..n` per owner.
  The inbox itself is not persisted and has no sidecar.
- **`close()` is idempotent**: repeated calls on the Compose and the registry return the same
  promise, while the worker's `close()` only flips `closed`; through the Compose each executor is
  closed exactly once. Afterwards `submit` / `claim` / `runOwn` / `recordResult` / `append` throw
  `closed`, while `actions()` / `inbox()` / `executors()` stay readable.
- **The read methods return snapshots**, a fresh array per call. `compose.actions()` /
  `compose.inbox()` freeze the array, the items and the `target`; `executor.inbox()` freezes only the
  items (the array itself is a plain array).
- **Every error message starts with its code** (`code: detail`), so `toThrow('bad-owner')` is a valid
  assertion; when an `ActionSetError` is wrapped into a `ComposeError` the prefix appears twice, so
  assert on `code` only.

## Known limitations and deferred work

- **No fan-out.** One `submit` reaches one owner's inbox; composite actions such as "close
  everything" must be expanded by the caller into N children with explicit targets.
- **No cancellation.** A queued item can only be consumed by `pumpOne` or abandoned by `close` —
  `Executor` has no `cancel`, and a claimed item never returns to pending (an `ask` item stays
  claimed).
- **`recordResult` is bookkeeping-only**: it checks that the actionId is known, the receipt is not
  queued/pending, and that no result was recorded yet. It does not check that the receipt's
  name/target match the action; that belongs to the router.
- **`ExecutorRegistry.create(..., restore)` passes restore through unchanged** to the factory; it
  does not split it by target. Callers split with
  `restoreInboxItems(rows, ownerOf(target))`.
- **`runOwn(call)` requires the `actionId` to already be in the compose inbox** (`submit`, then
  `claim`, then `runOwn`); otherwise it throws `unknown-action`. An own action's throw never
  escapes: it returns `status: 'rejected'` and writes one `action/result`; a `ComposeError` keeps
  its `code` in `data.code` (with `data.error`), while any other error leaves only `data.error`.

## Development

```bash
pnpm --filter dsh-invest-executor exec tsc --noEmit -p tsconfig.json
pnpm --filter dsh-invest-executor exec tsc --noEmit -p tsconfig.tests.json
pnpm --filter dsh-invest-executor exec vitest run
```

Tests run in a node environment (`vitest.config.ts` has no jsdom) and assert inbox state, receipts,
registry content, event sequences and frozen-ness — not log text.

- Spec: [`docs/invest/index.html`](../../../docs/invest/index.html) §03.5 / §07 / §11
- Plan: [`2026-11-21-invest-executor-07-core-executor.md`](../../../docs/superpowers/plans/2026-11-21-invest-executor-07-core-executor.md)
- Neighbours: [clock](../dsh-invest-executor-clock), [loop](../dsh-invest-executor-loop),
  [session-format](../../session/dsh-invest-executor-session-format),
  [session-projection](../../session/dsh-invest-executor-session-projection),
  [bridge](../../api/dsh-invest-executor-bridge), [api](../../api/dsh-invest-executor-api)


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
