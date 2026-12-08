# dsh-invest-executor-bridge

[中文](README.md) | English

Bridge: the only external adapter between agent tools / human UI and a `ComposeExecutor`. It wraps the compose's three calls as `listActions()` / `submit()` / `inbox()` and collapses every failure into a stable `BridgeResult`.

## Responsibility

It owns three things:

1. **`listActions()`** — copies `compose.actions()`, the aggregate catalog (`ownActions()` plus every executor's `actions()`) into a frozen snapshot, in the order the compose reports; two `order.place` variants on different executors/instruments are preserved as-is — no dedupe, no flattening, no additions.
2. **`submit(call)`** — validates the transport shape (target present, target kind known, both ids of an executor target non-empty), then hands the **same** `ActionCall` object reference to `compose.submit`; a success returns `{ ok: true, actionId, status: 'queued' }`, a failure returns `{ ok: false, code, message }`, and no exception escapes.
3. **`inbox()`** — copies `compose.inbox()`, already the aggregate read (compose inbox first, then executor inboxes in header order), into a frozen snapshot; `owner` / `target` / `status` / `admission` pass through untouched.

It does not own: an action registry (there is no second action list), routing (which inbox receives a call is the compose's decision by target), claim / pump / execution, log writes, projections, provider protocols, or account selection. It never reads an executor's inbox, and it imports no provider, session, loop, projection, or API package.

On failure it answers exactly two things: a code and fixed text. `foreign-target` / `unknown-action` / `bad-admission` / `closed` map through from the compose code; everything else — including a compose-thrown `missing-target`, `duplicate`, `bad-owner`, `invalid-composition`, and any value that is not a compose-shaped error — becomes `rejected` / `submit failed`. `submit()` always resolves; it never rejects.

## Place in the dependency graph

| Direction | Package | Notes |
|---|---|---|
| Upstream | [`dsh-invest-executor`](../../core/dsh-invest-executor) | `import type` only: `ComposeExecutor`, `ActionCall`, `ActionListing`, `ActionTarget`, `InboxItem` |
| Downstream | [`dsh-invest-executor-api`](../dsh-invest-executor-api) | `import type` only: `ExecutorBridge`, `BridgeResult`, for the `submit` return value and the view model |
| Downstream | [`packages/dsh-invest`](../../dsh-invest) | the host trading wiring builds one Bridge per session (`createExecutorBridge(compose)`); when no compose exists it uses a local empty bridge and does not go through this package |

`package.json` declares exactly one workspace dependency, `dsh-invest-executor`. This is not a Cordis plugin, it is not published, and it has no build output: `main` / `types` / `exports` all point straight at `./src/index.ts`.

## Public surface

`src/index.ts` is just `export * from './bridge.ts';`, so the surface is the four names below.

```ts
export type BridgeErrorCode = 'missing-target' | 'foreign-target' | 'unknown-action' | 'bad-admission' | 'rejected' | 'closed';

export type BridgeResult =
  | { readonly ok: true; readonly actionId: string; readonly status: 'queued' }
  | { readonly ok: false; readonly code: BridgeErrorCode; readonly message: string };

export interface ExecutorBridge {
  listActions(): readonly ActionListing[];
  submit(call: ActionCall): Promise<BridgeResult>;
  inbox(): readonly InboxItem[];
}

export function createExecutorBridge(compose: ComposeExecutor): ExecutorBridge;
```

`BridgeErrorCode` and its fixed text (returned as-is on a failed `submit`, never the compose exception's text):

| code | message |
|---|---|
| `missing-target` | `target is required` |
| `foreign-target` | `target is not routed by this compose` |
| `unknown-action` | `action is not exposed by this compose` |
| `bad-admission` | `admission is not accepted` |
| `rejected` | `submit failed` |
| `closed` | `compose is closed` |

## Usage

```ts
import { createExecutorBridge } from 'dsh-invest-executor-bridge';

// The compose is assembled by dsh-invest-executor, one per executor session.
const bridge = createExecutorBridge(compose);

const actions = bridge.listActions();
// Both variants of the same action are present, each targeting its own executor/account:
// executor:order.place:paper:binance:linear-usdt:a1
// executor:order.place:paper:binance:spot:a2

const result = await bridge.submit({
  actionId: 'a1',
  name: 'order.place',
  actor: 'human',
  admission: 'next-step',
  target: { kind: 'executor', executorId: 'paper:binance:linear-usdt', accountId: 'a1' },
  args: {},
});
// { ok: true, actionId: 'a1', status: 'queued' }

const queued = bridge.inbox();
// [{ actionId: 'a1', name: 'order.place', owner: 'executor', target: { kind: 'executor', ... },
//    status: 'pending', ... }]
```

Rejected calls return before `compose.submit`, so the compose records no submission:

```ts
await bridge.submit({ ...call, target: { kind: 'host' } as never });
// { ok: false, code: 'foreign-target', message: 'target is not routed by this compose' }

await bridge.submit({ ...call, target: undefined as never });
// { ok: false, code: 'missing-target', message: 'target is required' }
```

A success means "queued"; execution is advanced by the compose/executor claim and `pumpOne`.

## Invariants

- **The target comes before everything.** Absent / `null` / an executor target with an empty `executorId` or `accountId` → `missing-target`; a kind other than `compose` or `executor` → `foreign-target`. Both return before `compose.submit`. The bridge never picks the first executor.
- **`submit` reads only `call.target`.** `name` / `args` / `admission` / `rationale` belong to the compose's validation; adding an action allowlist or argument validation here would create a second schema.
- **The `call` object is passed through unchanged.** No argument rewrite, no added target, no clone; the tests pin this with reference equality (the object at `compose.submits[0]` is the very `action` passed in).
- **The `status` in a success result is the literal `'queued'`.** It is not a passthrough of the `compose.submit` return value (the compose only ever returns `{ actionId, status: 'queued' }` anyway); this package takes `actionId` only.
- **Error mapping is structural, by string `code`** (`typeof value === 'object' && 'code' in value && typeof code === 'string'`), never `instanceof`: error objects crossing a package boundary do not share a class identity. `duplicate` / `bad-owner` / `invalid-composition` and a compose-thrown `missing-target` all map to `rejected`; the exception `message` never reaches the result.
- **`listActions()` and `inbox()` allocate a new array on every call and freeze the array, every item, and every `target`.** They are snapshots, not live views; do not cache and reuse them across calls.
- **`inbox()` order is exactly `compose.inbox()` order** (the compose inbox first, then the executor inboxes in the compose header order; this package does not reorder). No sorting, no dedupe, no owner filtering, no merging of projection rows.
- **Only `compose.actions()` / `compose.submit()` / `compose.inbox()` are called.** Any use of `compose.executors()`, `executorOf()`, or an executor method would add a second read path.

## Known limitations and deferred work

- A `submit` only proves "queued"; it does not await the result. Receipts and terminal states must be read from projections or a later `inbox()`, and this package does not track them.
- Existence checking stops at "ids non-empty"; it does not verify that `(executorId, accountId)` really belongs to this compose — that is `compose.submit`'s `foreign-target`.
- Returned values are frozen, so callers cannot mutate them; they are also not written back to the compose, so seeing fresh state means calling `listActions()` / `inbox()` again.
- No paging or incremental reads: `inbox()` reads the whole aggregate each time, and the caller decides how often.

## Development

```bash
pnpm --filter dsh-invest-executor-bridge exec tsc --noEmit -p tsconfig.json
pnpm --filter dsh-invest-executor-bridge exec tsc --noEmit -p tsconfig.tests.json
pnpm --filter dsh-invest-executor-bridge exec vitest run
```

The tests live in this package's `tests/` and import `src/**` directly (no build required); `tests/helpers/fake-compose.ts` is a `ComposeExecutor` double with a compose inbox, per-executor inboxes, and a configurable `submit` failure.

Related docs: spec [§03.5.4 ComposeExecutor](../../../docs/invest/index.html#model-compose), [§07 Action and plugins](../../../docs/invest/index.html#actions), [§11.2 I9](../../../docs/invest/index.html#objects), [§13.1 package directory](../../../docs/invest/index.html#packages); this package's plan is [`2026-11-21-invest-executor-09-api-bridge.md`](../../../docs/superpowers/plans/2026-11-21-invest-executor-09-api-bridge.md); sibling packages [`dsh-invest-executor`](../../core/dsh-invest-executor) and [`dsh-invest-executor-api`](../dsh-invest-executor-api).
