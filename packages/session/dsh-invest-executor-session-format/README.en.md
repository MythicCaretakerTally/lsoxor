# dsh-invest-executor-session-format

[中文](README.md) | English

The format layer of executor sessions: the immutable header, the event envelope, the closed catalog of 16 groups / 53 first-class events, and a strict guard for every payload. Writers (executor, clock, loop) and readers (persistence, projection, api) share this one schema. It has zero dependencies (no `dependencies` in `package.json`), is not published, is not a Cordis plugin, and has no profile mount row; it is a workspace-inline library exported straight from `src/index.ts`.

## Responsibility

The package owns three kinds of facts.

The **header**: the closed eight-key shape (`type` / `version` / `executorSessionId` / `createdAt` / `origin` / `clock` / `compose` / `risk`) and its strict parser, the seven keys of each `compose.executors[]` entry (`executorId` keeps the `mode:venue:marketType[:timeframe]` form), the three `clock.schedule` variants `every` / `cron` / `rrule`, and the single creation-path default (`every`/60000ms) that only `resolveSessionClock(undefined)` supplies.

The **events**: parsing `{ seq, time, type, data, ignorable? }`, asserting that `seq` starts at 1 and increments by exactly 1, and the closed registry of 16 groups and 52 types. Unknown first-class types are rejected; `plugin:` records are the only opening for an unknown type, and they must carry `ignorable: true`.

The **payloads**: guards for the 25 types that have a shape of their own (15 standalone types plus all 10 `order/*` types), plus `assertExecutorEventData`, which routes one parsed event to its guard. Every other type is bound by the envelope only.

It owns none of this: it neither parses nor evaluates recurrences (cron/rrule are stored as strings); it does not persist, lock, or recover torn tails (that is `session-persistence-jsonl`); it does not fold state or compute projections (that is `session-projection`); it does not cross-check a type against its payload's meaning (see Known limitations); it imports nothing from the host, React, Node built-ins, or any executor runtime.

On failure: every validation failure throws `SessionFormatError` (`name === 'SessionFormatError'`) whose `message` starts with its `code`, and `code` is one of six closed values: `invalid-header`, `missing-executors`, `secret-field`, `invalid-event`, `unknown-event`, `sequence`. That makes assertions such as `toThrow('invalid-header')` stable and lets logs be triaged on the prefix alone.

## Place in the dependency graph

| Direction | Package | Note |
|---|---|---|
| Upstream | none | `package.json` declares no `dependencies` / `peerDependencies`; only ES2022 built-ins are used |
| Downstream | `dsh-invest-executor` | `ExecutorEvent`, `ActionTarget` types |
| Downstream | `dsh-invest-executor-clock` | `parseClockSchedule` and the clock types |
| Downstream | `dsh-invest-executor-session` | `parseExecutorSessionHeader`, `assertEventSequence`, `assertActionCall`, `SessionFormatError` |
| Downstream | `dsh-invest-executor-session-persistence` | header / event types |
| Downstream | `dsh-invest-executor-session-persistence-jsonl` | `parseExecutorSessionHeader`, `parseExecutorEvent`, `assertEventSequence` |
| Downstream | `dsh-invest-executor-session-projection` | event types plus `ActionTarget` / `ClockSchedule` / `ClockTickCause` |
| Downstream | `dsh-invest-executor-session-title` | header / event types |
| Downstream | `dsh-invest-executor-api` | `groupOf` plus event / header types |
| Downstream | `dsh-invest` (core) | header, event, `ExecutorOrderStatus` and related types |

Two import rules: downstream code always imports from the package name `dsh-invest-executor-session-format`, and `exports` declares only `"."`, so no `src/*` deep import. That keeps an internal file from becoming a de-facto public API, and keeps a single home for the schema version.

The JSONL reader (`session-persistence-jsonl`) parses the header with `parseExecutorSessionHeader`, validates each line with `parseExecutorEvent` + `assertEventSequence`, but never calls `assertExecutorEventData`. That is deliberate: a stricter guard must not be able to make a historical log unreadable.

## Public surface

### Errors and lossless JSON

```ts
export type SessionFormatErrorCode =
  | 'invalid-header'
  | 'missing-executors'
  | 'secret-field'
  | 'invalid-event'
  | 'unknown-event'
  | 'sequence';

export class SessionFormatError extends Error {
  readonly code: SessionFormatErrorCode;
  constructor(code: SessionFormatErrorCode, detail: string, options?: ErrorOptions)
}

export function assertLosslessJson(
  value: unknown,
  code: SessionFormatErrorCode = 'invalid-event',
  path = '$',
): void;
export function cloneLosslessJson<T>(value: T): T;
```

A failing `assertLosslessJson` reports the failing path (for example `invalid-header: $.risk.limits.fn`).

### Clock schedule

```ts
export const DEFAULT_CLOCK_EVERY_MS = 60_000;

export type ClockSchedule =
  | { readonly kind: 'every'; readonly everyMs: number }
  | { readonly kind: 'cron'; readonly expression: string; readonly timeZone: string }
  | { readonly kind: 'rrule'; readonly rrule: string };

export interface ExecutorSessionClock {
  readonly schedule: ClockSchedule;
}

export function parseClockSchedule(value: unknown): ClockSchedule;
export function resolveClockSchedule(value?: unknown): ClockSchedule;
export function parseSessionClock(value: unknown): ExecutorSessionClock;
export function resolveSessionClock(value?: unknown): ExecutorSessionClock;
```

The `parse*` functions never default; only `resolve*(undefined)` supplies `every`/60000ms.

### Header

```ts
export interface ComposedExecutorRef {
  readonly executorId: string;
  readonly pluginId: string;
  readonly kind: string;
  readonly mode: 'paper' | 'live';
  readonly accountId: string;
  readonly venue: string;
  readonly accountRef: string;
}

export interface ExecutorSessionHeader {
  readonly type: 'executor-session';
  readonly version: 1;
  readonly executorSessionId: string;
  readonly createdAt: number;
  readonly origin: 'agent' | 'human';
  readonly clock: ExecutorSessionClock;
  readonly compose: { readonly executors: readonly ComposedExecutorRef[] };
  readonly risk: { readonly mode: string; readonly limits: Record<string, unknown> };
}

export function parseExecutorSessionHeader(value: unknown): ExecutorSessionHeader;
export function assertHeaderSequence(header: ExecutorSessionHeader): void;
```

### Event catalog and envelope

```ts
export const EXECUTOR_EVENT_GROUPS = [
  'session', 'link', 'turn', 'step', 'clock', 'market', 'action', 'risk', 'venue',
  'order', 'fill', 'position', 'account', 'reconcile', 'error', 'title',
] as const;

export const EXECUTOR_EVENT_TYPES = [/* 52 entries in spec catalog order */] as const;

export function groupOf(type: ExecutorEventType): ExecutorEventGroup;
export function isExecutorEventType(value: string): value is ExecutorEventType;

export type PluginRecordType = `plugin:${string}`;

export interface ExecutorEvent {
  seq: number;
  time: number;
  type: ExecutorEventType | PluginRecordType;
  data: unknown;
  ignorable?: true;
}

export function parseExecutorEvent(value: unknown): ExecutorEvent;
export function assertEventSequence(events: readonly ExecutorEvent[]): void;
```

`EXECUTOR_EVENT_TYPES` contains exactly four `clock` entries: `clock/started`, `clock/tick`, `clock/coalesced`, `clock/stopped`.

### Payload types and guards

`payloads.ts`:

```ts
export type ActionTarget =
  | { readonly kind: 'compose' }
  | { readonly kind: 'executor'; readonly executorId: string; readonly accountId: string };

export function assertActionCall(value: unknown): asserts value is ExecutorActionCall;
export function assertActionResult(value: unknown): asserts value is ExecutorActionResult;
export function assertOrderEvent(value: unknown): asserts value is ExecutorOrderEvent;
export function assertFillEvent(value: unknown): asserts value is ExecutorFillEvent;
export function assertReconcileResolved(value: unknown): asserts value is ReconcileResolved;
```

Types in the same file: `ExecutorActionCall`, `ExecutorApproval`, `ExecutorActionResult`, `ExecutorOrderStatus`, `ExecutorOrderEvent`, `ExecutorFillEvent`, `ReconcileResolved`.

`payloads-clock.ts`: `ClockTickCause`, `ExecutorClockStarted`, `ExecutorClockTick`, `ExecutorClockCoalesced`, `ExecutorClockStopped`, plus `assertClockStarted` / `assertClockTick` / `assertClockCoalesced` / `assertClockStopped` (all `asserts value is` predicates).

`payloads-market.ts`: `assertMarketBar`, `assertVenueCall`, `assertRiskAssess`, `assertErrorEvent`, `assertTitleEvent`, `assertSessionEvent`, `assertLinkEvent`, `assertTurnEvent`, `assertStepEvent`, `assertPositionSnapshot`, `assertAccountSnapshot`. These assert only; they return nothing and build nothing.

### Dispatch

```ts
export function assertExecutorEventData(event: ExecutorEvent): void;
```

| type | guard |
|---|---|
| `action/call` | `assertActionCall` |
| `action/result` | `assertActionResult` |
| `order/*` (10 types) | `assertOrderEvent` |
| `fill/fill` | `assertFillEvent` |
| `reconcile/resolved` | `assertReconcileResolved` |
| `clock/started` / `clock/tick` / `clock/coalesced` / `clock/stopped` | the matching clock guard |
| `market/bar` | `assertMarketBar` |
| `venue/call` | `assertVenueCall` |
| `risk/assess` | `assertRiskAssess` |
| `error/error` | `assertErrorEvent` |
| `title/title` | `assertTitleEvent` |
| `position/snapshot` / `account/snapshot` | the matching snapshot guard |

Everything else returns untouched. A caller that wants the dedicated guards for `session/*`, `link/*`, `turn/*`, `step/*` must invoke them itself.

## Usage

The excerpt below comes from the end-to-end case in `tests/public-surface.spec.ts` (reduced to two events) and shows input and output: headers and events are plain objects, and parsing yields frozen detached copies.

```ts
import {
  assertEventSequence,
  assertExecutorEventData,
  parseExecutorEvent,
  parseExecutorSessionHeader,
} from 'dsh-invest-executor-session-format';

const header = parseExecutorSessionHeader({
  type: 'executor-session', version: 1, executorSessionId: 'es_1', createdAt: 1762596180000,
  origin: 'human',
  clock: { schedule: { kind: 'every', everyMs: 60_000 } },
  compose: { executors: [{
    executorId: 'paper:binance:linear-usdt', pluginId: 'binance', kind: 'perp', mode: 'paper',
    accountId: 'a1', venue: 'binance', accountRef: 'vault:binance-paper-01',
  }] },
  risk: { mode: 'human-approval', limits: {} },
});

const events = [
  { seq: 1, time: 1, type: 'session/created', data: {} },
  { seq: 2, time: 2, type: 'clock/tick', data: {
    at: 60_000, scheduledAt: 60_000, cause: 'schedule', coalescedCount: 0, barCount: 0,
  } },
].map(parseExecutorEvent);

assertEventSequence(events);
for (const event of events) assertExecutorEventData(event);

header.clock.schedule; // { kind: 'every', everyMs: 60000 }, frozen
```

The creation path normally resolves the default schedule first, then writes the header:

```ts
import { resolveSessionClock } from 'dsh-invest-executor-session-format';

resolveSessionClock(undefined);
// { schedule: { kind: 'every', everyMs: 60000 } }, frozen
```

## Invariants

- The header's top-level keys are the closed eight; `compose` holds only `executors`, `risk` only `mode` + `limits`. An extra key or a misspelled key throws `invalid-header`; there is no "ignore unknown fields" forward compatibility.
- `parseExecutorSessionHeader` never defaults: a missing `clock`, a missing `clock.schedule`, or a missing `compose.executors` is rejected (the last one as `missing-executors`). Defaults exist only in `resolveClockSchedule(undefined)` / `resolveSessionClock(undefined)`.
- A key at any depth in the header matching `/secret|token|api[_-]?key|password|passphrase|private[_-]?key|credential|authorization|cookie/i` throws `secret-field`. This scan runs before the unknown-key check.
- `compose.executors` allows 1..64 entries; `executorId` and `accountId` are each unique within the header.
- The returned header is deep-cloned and frozen: the header itself, `clock`, `clock.schedule`, each executor, the `executors` array, `compose`, `risk`, and `risk.limits` all pass through `Object.freeze`. Objects nested inside `limits` are deep-cloned but not recursively frozen.
- String budgets: `executorSessionId` 512 characters, every other header string 200, cron `expression` 200, `timeZone` 100, `rrule` 2000. Header strings reject control characters (`\u0000-\u001f`); `rrule` exceptionally allows `\t`, `\n`, `\r` because it is a two-line-capable string.
- `everyMs` must be a safe integer between 1000 and 86400000; `createdAt` and `time` are non-negative safe integers; `seq` starts at 1 and increments by exactly 1.
- The two opposite `ignorable` rules both hold: a first-class event carrying `ignorable` is rejected, and a `plugin:` record without `ignorable: true` is rejected, as is one with an empty suffix.
- Every `data` must survive a JSON round trip: `undefined`, functions, symbols, bigints, `NaN` / `Infinity`, sparse arrays, class instances, and cycles are all rejected.
- `turn/start` carries neither `bars` nor `cause`; `trigger` can only be `{ kind: 'clock', tickSeq }`. Cause and counts live on `clock/tick` alone.
- Clock payloads use exact keys: `clock/coalesced` accepts only `schedule|bar` with `pendingCount >= 1`; `clock/tick`'s `cause` is one of four values; `clock/stopped` has only `reason`.
- `order/unknown` is a valid state, and only `order/reconciled` closes it; the guard never invents a `done` status.
- `assertExecutorEventData` covers only the 25 types in the table above. Its silence about a type does not make that `data` valid.

## Known limitations and deferred work

- **Dispatch deliberately covers a subset**: `session/*`, `link/*`, `turn/*`, `step/*`, `action/rejected`, `risk/kill-switch`, `venue/result`, `venue/error`, `market/stream/*`, `market/observation`, `market/gap`, and every `reconcile/*` except `resolved` are not validated by `assertExecutorEventData`. Call the matching guard yourself when you need those shapes.
- **No semantic cross-checks**: `{ type: 'order/ack', data: { executorId: 'e', accountId: 'a', mode: 'paper', clientOrderId: 'c', status: 'filled' } }` passes (`assertOrderEvent` only checks that `status` belongs to the closed set, never against the envelope type), and a `clock/tick` with `cause: 'restart'` and `barCount: 5` passes too because the two are not coupled. That kind of consistency belongs to projection / lint.
- **No time arithmetic**: `clock/started.nextAt` is only checked as a non-negative safe integer, never evaluated against the schedule; whether `turn/start.trigger.tickSeq` exists in the same log is not the format layer's concern (the plan leaves it to projection/lint).
- **`risk.limits` is opaque**: it is only checked to be a plain object holding lossless JSON; the limit fields inside are interpreted by the risk side.
- **`assertStepEvent` does not check `turn` / `step` values**: it permits the keys but leaves their value types to the caller.

## Development

```bash
pnpm --filter dsh-invest-executor-session-format exec tsc --noEmit -p tsconfig.json
pnpm --filter dsh-invest-executor-session-format exec tsc --noEmit -p tsconfig.tests.json
pnpm --filter dsh-invest-executor-session-format exec vitest run
```

- Spec: [`docs/invest/index.html` §08](../../../docs/invest/index.html) (8.1 header and event envelope, 8.2 event catalog)
- Plan: [`2026-11-21-invest-executor-01-session-format.md`](../../../docs/superpowers/plans/2026-11-21-invest-executor-01-session-format.md)
- Neighbouring packages: `dsh-invest-executor-session` ([directory](../dsh-invest-executor-session)), `dsh-invest-executor-session-persistence-jsonl` ([directory](../dsh-invest-executor-session-persistence-jsonl)), `dsh-invest-executor-session-projection` ([directory](../dsh-invest-executor-session-projection)), `dsh-invest-executor-clock` ([directory](../../core/dsh-invest-executor-clock))


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
