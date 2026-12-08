# dsh-invest-executor-api

[中文](README.md) | English

The read surface of an executor session: it folds a session's header and event log into an
`ExecutorSessionView` (`executors` / `accounts` / `actions` / `inbox` / `portfolio` …), then projects
that into the three host routes under `/dsh-invest/executor-sessions/*` plus a `seq`-ordered SSE delta
stream; submission goes through the Bridge only. The host wiring
([`packages/dsh-invest`](../../dsh-invest)) and its browser half consume this view model only; neither
reads `session.jsonl`.

## Responsibility

It owns three things.

**1. Wire types and a pure builder** (`src/view.ts`). The fields of `ExecutorSessionView` are defined
once here: `executors` / `accounts` / `actions` / `inbox` / `orders` / `fills` / `positions` /
`portfolio` / `approvals` / `reconcile` / `clock` / `activity` / `link` / `turns` / `history`, plus
`executorSessionId` / `asOfSeq` / `status` / `title`. `createExecutorSessionView` is pure: it takes the
header, an already-folded projection, the Bridge action catalog and a `now`, and returns that
structure. It only normalizes
shape — numbers become decimal strings, projections are read whether they are `Record<id, T>` or
arrays, missing values get defaults — and makes no aggregation decisions: no FX conversion, no account
merging, no invented schedule for a missing clock. An action whose `target` names an executor absent
from the header throws `foreign-action-target` instead of degrading silently.

**2. The read surface** (`src/api.ts`). `snapshot()` and `history()` take the header and all events from
an `ExecutorSessionSource`, fold the projection with `projectExecutorSession`, fold title and status
with `foldTitle` / `foldStatus`, take the action catalog from `bridge.listActions()`, and hand the
result to the builder. Projections always see the full log; `activity` is only the latest page
(`selectHistoryPage`), accompanied by `history` window metadata. `submit()` is a thin delegate to
`bridge.submit()`; `journal()` opens the conversation stream. `eventStream()` first emits one tail-page
baseline `view/replace` (`seq` = last log entry, `activity` = the tail window), then emits only the
`PATCH_SECTIONS[event group]` sections plus `asOfSeq` / `activity` / `history` for events appended
after that baseline; with `live` it polls every `pollMs`.

**3. The HTTP shape** (`src/routes.ts`). The single matcher for the three paths, body validation and
the SSE frame format. It translates a request into API calls; it does not duplicate business logic and
it offers no second submission path.

It does not own: log writes and recovery (`session-persistence*`), the projection fold
(`session-projection`), the title reducer (`session-title`), the event schema (`session-format`), the
action catalog and submission validation (`executor` and `bridge`), execution / risk / approval /
reconcile, provider protocols, account selection, or rendering. It does not import `dsh-invest` (the
core plugin), `integrations/*`, React or `node:*`; `tests/contract.spec.ts` pins that per file across
`src/**/*.ts`.

On failure it speaks only through the five codes of `ExecutorApiError`: `not-found` / `missing-target` /
`bad-body` / `foreign-action-target` / `bad-from-seq`. The route layer maps `not-found` to 404 and
everything else to 400, shaped as `{ ok: false, status, code, message }`; errors that are not
`ExecutorApiError` propagate and are turned into a 500 by the host
(`packages/dsh-invest/src/host/trading/executor-api-host.ts` does exactly that today).

## Place in the dependency graph

| Direction | Package | Notes |
|---|---|---|
| Upstream | [`dsh-invest-executor`](../../core/dsh-invest-executor) | `import type` only: `ActionCall`, `ActionListing`, `ActionTarget`, `ExecutorMode` |
| Upstream | [`dsh-invest-executor-session-format`](../../session/dsh-invest-executor-session-format) | `ExecutorSessionHeader`, `ExecutorEvent`, `ExecutorEventType` types, plus the runtime `groupOf` |
| Upstream | [`dsh-invest-executor-session-projection`](../../session/dsh-invest-executor-session-projection) | the runtime `projectExecutorSession`; the `ExecutorSessionSnapshot` type |
| Upstream | [`dsh-invest-executor-session-title`](../../session/dsh-invest-executor-session-title) | the runtime `latestTitle` |
| Upstream | [`dsh-invest-executor-bridge`](../dsh-invest-executor-bridge) | `import type` only: `ExecutorBridge`, `BridgeResult` |
| Downstream | [`packages/dsh-invest`](../../dsh-invest) | host mounts `createExecutorSessionApi` + `createExecutorSessionRoutes` under `/dsh-invest/executor-sessions/*`; the client half only `import type`s `ExecutorSessionView` / `ActionCall` |

`src/view.ts` has type imports only; runtime imports appear solely in `api.ts` / `source.ts` /
`snapshot-map.ts` (projection, title, `groupOf`).

`package.json` also declares `dsh-invest-executor-session`, but nothing in this package imports it: the
session handle contract is restated locally in `src/source.ts` as `ExecutorSessionSource` /
`ExecutorSessionRecord`, which need only a header and an async iterable of events.

This package is not a Cordis plugin, is not published and has no build output: `private: true`,
with `main` / `types` / `exports` all pointing at `./src/index.ts`.

## Public surface

`src/index.ts` is seven `export *` lines and merges the exports of the seven modules below. There are
exactly 18 **runtime values**, and `tests/contract.spec.ts` pins that list via `Object.keys(api)`:

| Name | Purpose |
|---|---|
| `createExecutorSessionView` | pure builder: header + projection + action catalog → `ExecutorSessionView` |
| `createExecutorSessionApi` | assembles `snapshot` / `history` / `submit` / `eventStream` / `journal` |
| `createExecutorSessionRoutes` | dispatches a request into an API call and returns an `ExecutorRouteReply` |
| `registerExecutorSessionRoutes` | registers the same three paths on a `get` / `post` / `stream` registrar and returns one combined disposer |
| `toSseFrames` | encodes an `ExecutorViewEvent` stream as `id: <seq>\ndata: <json>\n\n` frames |
| `toProjectedSession` | projection snapshot → wire-normalized `ProjectedSession` (numbers to strings, `Record`s to arrays; optional `eventTimes` turns `asOfSeq` into order/fill times) |
| `readList` | reads either `Record<id, T>` or array projection shapes as one array |
| `decimalString` | number or undefined → decimal string, `''` for a non-finite value |
| `foldStatus` | event sequence → `ExecutorSessionStatus` (`stopped` is terminal) |
| `foldTitle` | event sequence → latest `title/title` text (`''` when there is none) |
| `pendingInboxOf` | filters the view's inbox to `status === 'pending'` |
| `PATCH_SECTIONS` | event group → the view sections that group's delta replaces |
| `EXECUTOR_SESSION_ROUTES` | string constants for the three paths (with an `:id` placeholder) |
| `ExecutorApiError` | typed error carrying a `code` (`instanceof`-checkable) |
| `selectHistoryPage` | selects a Turn-aligned history window from the full log (`beforeSeq` / `throughSeq` / event and Turn budgets) |
| `HISTORY_MIN_EVENTS` | default minimum events in a history page (50) |
| `HISTORY_MIN_TURNS` | default minimum complete Turns in a history page (2) |
| `HISTORY_MAX_EVENTS` | hard event cap when one Turn is oversized (500) |

**Type exports** fall into five groups: view layer (`ExecutorSessionView`, `ExecutorView`,
`AccountView`, `ActionView`, `InboxView`, `OrderView`, `FillView`, `PositionView`, `PortfolioView`,
`PortfolioSlice`, `ApprovalView`, `ReconcileView`, `ClockView`, `ClockScheduleKind`,
`ActivityEventView`, `ActionCapabilities`, `ActionListingWithCapabilities`, `ExecutorSessionStatus`,
`ActionActor`, `ActionAdmission`, `ExecutorSessionViewInput`, `ExecutorSessionLinkView`,
`ExecutorTurnView`, `ExecutorTurnStatus`, `ExecutorHistoryWindow`), projection input (`ProjectedSession`
and the `Projected*` sub-structures, `ProjectedCollection`), read surface (`ExecutorSessionApi`,
`ExecutorApiOptions`, `ExecutorViewEvent`, `ExecutorSessionSource`, `ExecutorSessionRecord`), routes
(`ExecutorRouteRequest`, `ExecutorRouteReply`, `ExecutorRouteRegistrar`), and history/journal
(`ExecutorHistoryRequest`, `ExecutorHistoryPage`, `SelectedHistoryPage`, `ExecutorJournalFrame`,
`ExecutorChatBaseline`, `ExecutorProjectionsBaseline`, `ExecutorActionBaseline`,
`ExecutorOpenTurnBaseline`). `view.ts` also re-exports the `ActionCall` type so a downstream package
does not need an extra import for one type.

```ts
export interface ExecutorSessionApi {
  snapshot(executorSessionId: string, request?: ExecutorHistoryRequest): Promise<ExecutorSessionView>;
  history(executorSessionId: string, request: ExecutorHistoryRequest): Promise<ExecutorHistoryPage>;
  submit(executorSessionId: string, call: ActionCall): Promise<BridgeResult>;
  eventStream(executorSessionId: string, fromSeq?: number): AsyncIterable<ExecutorViewEvent>;
  journal(executorSessionId: string, fromSeq?: number): AsyncIterable<ExecutorJournalFrame>;
}

export function createExecutorSessionApi(options: ExecutorApiOptions): ExecutorSessionApi;
export function createExecutorSessionRoutes(
  api: ExecutorSessionApi,
  options?: { newActionId?: () => string },
): (request: ExecutorRouteRequest) => Promise<ExecutorRouteReply>;
export function registerExecutorSessionRoutes(
  registrar: ExecutorRouteRegistrar,
  api: ExecutorSessionApi,
): () => void;
```

## Usage

```ts
import { createExecutorSessionApi, createExecutorSessionRoutes } from 'dsh-invest-executor-api';

// sessions is an ExecutorSessionSource: get(id) returns { id, header, events({ fromSeq }) } or undefined.
const api = createExecutorSessionApi({ bridge, sessions, now: () => Date.now() });
const routes = createExecutorSessionRoutes(api, { newActionId: () => crypto.randomUUID() });

const snapshot = await routes({ method: 'GET', path: '/dsh-invest/executor-sessions/es_1' });
// { ok: true, status: 200, body: ExecutorSessionView }

const submitted = await routes({
  method: 'POST',
  path: '/dsh-invest/executor-sessions/es_1/actions',
  body: {
    name: 'order.place',
    target: { kind: 'executor', executorId: 'paper:binance:linear-usdt', accountId: 'a-perp' },
    args: { instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', type: 'limit', qty: '0.05', price: '68420' },
    rationale: 'top up manually',
  },
});
// { ok: true, status: 200, body: BridgeResult } — a bridge-level ok:false is a 200 too, see below

const stream = await routes({ method: 'GET', path: '/dsh-invest/executor-sessions/es_1/stream?fromSeq=3' });
if (stream.ok && 'stream' in stream) {
  for await (const frame of stream.stream) {
    // 'id: 3\ndata: {"seq":3,"type":"view/replace","view":{...}}\n\n'
  }
}
```

Routes:

| Method | Path | Call | Success | Failure |
|---|---|---|---|---|
| `GET` | `/dsh-invest/executor-sessions/:id` | `api.snapshot(id)` | 200 + `ExecutorSessionView` | `not-found` → 404; any other `ExecutorApiError` → 400 |
| `GET` | `/dsh-invest/executor-sessions/:id/stream?fromSeq=N` | `api.eventStream(id, N)` | 200 + SSE frames | `bad-from-seq` → 400 |
| `POST` | `/dsh-invest/executor-sessions/:id/actions` | `api.submit(id, call)` | 200 + `BridgeResult` | `missing-target` / `bad-body` / `missing-action-id` → 400 |

An unknown path is 404 `unknown-route`; a wrong method on a known path is 405 `method-not-allowed`. The
`:id` in `EXECUTOR_SESSION_ROUTES` is a string constant for hosts that speak a registrar protocol:
`createExecutorSessionRoutes` matches concrete paths by splitting on `/` and does no placeholder
substitution.

The POST body contract: `target` is required (a missing key or a non-object body → `missing-target`,
returned before the Bridge is touched); `name` must be a non-empty string and `target` must be an
object (otherwise `bad-body`); `actionId` is optional and falls back to `options.newActionId()`, with
`missing-action-id` when no generator was injected; `actor` accepts only `human` / `agent` / `loop` /
`automation` and defaults to `human`; `admission` accepts only `immediate` / `next-turn` / `inject` and
defaults to `next-step`; `args` defaults to `{}`; `rationale` is attached only when it is a string. The
caller's body is never mutated.

## Invariants

- **`asOfSeq` never decreases.** `eventStream` always opens with one tail-page baseline `view/replace`
  (`seq` = last log entry, `activity` = the tail window) and never replays the whole log; events with
  `event.seq <= lastSeq` (duplicates or late arrivals) are skipped; every later `view/patch` carries
  `asOfSeq`, `activity` and `history`.
- **The first frame is `view/replace`; later frames can only be `view/patch`.** A patch holds only the
  sections from `PATCH_SECTIONS[event group]` and never smuggles in another section — the client relies
  on that to replace section by section.
- **`PATCH_SECTIONS` covers all 16 event groups** (session / link / turn / step / clock / market /
  action / risk / venue / order / fill / position / account / reconcile / error / title). Groups with
  no dedicated view field map to an empty list, so no real log can make `eventStream` throw
  `no patch sections` any more.
- **The clock is display state with exactly seven fields**: `status` / `scheduleKind` / `nextAt` /
  `lastTickAt` / `lastCause` / `coalescedCount` / `barCount`. A missing projection is an idle clock
  (`null` timestamps, `0` counts), and schedule parameters (cron, rrule, everyMs) never reach the wire.
- **No FX conversion anywhere.** Each account keeps its own currency, `portfolio.byAccount` has one row
  per account, and `portfolio.currency` is `'mixed'` for a mixed portfolio, the single currency when
  there is exactly one, and `''` when there is none.
- **Amounts and quantities are always decimal strings.** `decimalString` folds non-finite values to
  `''`, so `'0'` and `''` are not interchangeable.
- **Approvals are keyed by `actionId`, one row each.** A later result overwrites the same row instead of
  appending; a decided approval has `remainingMs: 0`, an undecided one has
  `max(0, deadline - now)`.
- **A missing session is `not-found`, never an empty snapshot.** Both `snapshot` and `eventStream` look
  the session up first; `submit` does not (it ignores `executorSessionId`, is a thin delegate to
  `bridge.submit`, writes no inbox row and does not touch the projection).
- **The header is the only source of executors / accounts.** When an action's executor target is not in
  the header the builder throws `foreign-action-target`; inbox rows skip that check and fall back to
  `kind: 'compose'` / `mode: 'paper'`.
- **One matcher, three paths.** `snapshot` and `stream` accept GET only, `actions` accepts POST only, and
  body validation order is fixed at `missing-target` → `bad-body` → `missing-action-id`.
- **The public name list is pinned by tests.** Adding or removing a runtime export requires updating the
  `Object.keys(api)` assertion in `tests/contract.spec.ts`.

## Known limitations and deferred work

- **`eventStream` sends a tail-page baseline and then follows.** The first frame does not replay history
  by `fromSeq` (the client always gets the tail window); with `live` it polls the log tail every
  `pollMs` and emits patches for new events only, and the generator is cancelled when the client
  disconnects. `fromSeq` is now input validation only — it no longer decides the first frame.
- **The first read replays the whole log.** `snapshot()` and `eventStream()` are O(events) the first
  time; afterwards they reuse the event array and fold in-process by `id + lastSeq` (and the action
  catalog signature). There is no checkpoint read and no cross-process cache; once the log changes the
  next read replays naturally.
- **`activity` is the only wire field that carries raw event fields.** It copies `seq` / `time` /
  `type` / `data` per event, so it grows with the window; the browser half renders its chat stream
  from it.
- **`submit` validates no session.** A POST to a non-existent session still reaches the Bridge; codes
  such as `missing-target` come from the Bridge side, not from a pre-check here.
- **The GET / stream handlers of `registerExecutorSessionRoutes` call the api directly** (only POST goes
  through `createExecutorSessionRoutes`), so a missing session throws an `ExecutorApiError` there instead
  of producing a 404 reply. The host currently uses the dispatcher (`createExecutorSessionRoutes`), which
  is the path that yields 404.
- **A Bridge `ok: false` is a 200 body.** The route's failure statuses cover this package's own
  validation errors only; a rejected submission is still HTTP 200 with the error inside `BridgeResult`.

## Development

```bash
pnpm --filter dsh-invest-executor-api exec tsc --noEmit -p tsconfig.json
pnpm --filter dsh-invest-executor-api exec tsc --noEmit -p tsconfig.tests.json
pnpm --filter dsh-invest-executor-api exec vitest run
```

- spec: `docs/invest/index.html` §05.7 (`#ui-implementation`), §07.4, §08.3, §08.6
- plan: [`2026-11-21-invest-executor-10-api.md`](../../../docs/superpowers/plans/2026-11-21-invest-executor-10-api.md)
- neighbouring packages: [bridge](../dsh-invest-executor-bridge/README.en.md),
  [session-format](../../session/dsh-invest-executor-session-format/README.en.md),
  [session-projection](../../session/dsh-invest-executor-session-projection/README.en.md),
  [session-title](../../session/dsh-invest-executor-session-title/README.en.md)
- package rules: [AGENTS.md](AGENTS.md)
