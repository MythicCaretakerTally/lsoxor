# dsh-invest-executor-clock

[中文](README.md) | English

One in-memory clock per executor session: it turns a `ClockSchedule` (`every` / five-field cron / rrule) plus explicit bar and manual requests into ordered ticks and hands them to a callback. It only answers "is it time to open a turn?" — it writes no events, reads no session, and never looks at market data.

## Responsibility

The package owns three things:

- **Recurrence arithmetic** (`src/schedule.ts`): `resolveSchedule(schedule, { anchor })` yields `nextAfter(after)`. `every` is `anchor + k * everyMs`, with the anchor deciding the phase (pass the last committed tick as the anchor and a restart does not shift the phase); `cron` and `rrule` go straight to `Cron.parse` / `RRule.parse` from `@deepseek-ai/dsh-util-time`, so no recurrence rule is hand-written here. A bare `FREQ=...` value gets a `DTSTART` line framed from the anchor; a two-line value is passed through untouched.
- **State machine and timer** (`src/clock.ts`): `idle → running → stopped`, with at most one timer, one active tick and one pending tick at any moment. A timer delay beyond `MAX_TIMER_DELAY_MS` is re-armed in capped hops; waking up early just re-arms the same occurrence, and waking up late skips the occurrences it missed instead of replaying them.
- **The caller contract**: `at` as monotonic as the implementation can guarantee, busy runs folded into a single pending tick, at most one `cause: 'restart'` tick after a restart, and `stop()` resolving only after the active tick settles.

It does not own: writing `clock/*` events, reading or persisting `header.clock.schedule`, turn/step and `tickSeq`, bar aggregation or throttling, `pause` / `resume`, per-executor clocks or a global clock. The executor loop writes events from `onTick` / `onCoalesced`; the session layer puts the schedule into the immutable header at creation time. Those are design boundaries.

## Place in the dependency graph

| Direction | Package | Notes |
|---|---|---|
| Upstream | [`dsh-invest-executor-session-format`](../../session/dsh-invest-executor-session-format/src/clock.ts) | The strict `ClockSchedule` parser (`parseClockSchedule`) plus `ExecutorClockTick` / `ExecutorClockCoalesced` / `ClockTickCause`; this package re-exports those type names and never redefines them |
| Upstream | `@deepseek-ai/dsh-util-time` | `Cron.parse(expression, timeZone)`, `RRule.parse(expression, { rejectIneffectiveSetPositions: true })`; Temporal stays inside it |
| Downstream | [`dsh-invest-executor-loop`](../dsh-invest-executor-loop/src/loop.ts) | Imports types only (`Clock` / `ClockHandlers` / `ClockSchedule` / `ExecutorClockTick` / `ExecutorClockCoalesced`), turns `onTick` into a turn, and owns the `clock/*` log |
| Downstream | `dsh-invest` (host runtime) | `packages/dsh-invest/src/host/trading/executor-session-runtime.ts` creates one `createClock(...)` per session and hands it to the loop; `loop.start(header.clock.schedule, { catchUp, lastTickAt: seed.lastTickAt, tickSeq })` then becomes `clock.start(schedule, handlers, …)` |

Those two cross-package imports are the whole edge set; this package never imports the executor, the loop, the session or any provider, so no cycle can form.

## Public surface

Everything leaves through `src/index.ts`. There are only four runtime values:

```ts
function createClock(options?: ClockOptions): Clock;
function resolveSchedule(schedule: ClockSchedule, options: { readonly anchor: number }): ResolvedSchedule;
const MAX_TIMER_DELAY_MS = 2_147_483_647;
class ClockError extends Error { readonly code: ClockErrorCode }
```

The `Clock` face (no `pause`, no `every()` loop helper, no event writing):

```ts
export interface Clock {
  readonly status: 'idle' | 'running' | 'stopped';
  readonly nextAt: number | undefined;
  readonly schedule: ClockSchedule | undefined;
  start(schedule: ClockSchedule, handlers: ClockHandlers, options?: ClockStartOptions): void;
  stop(): Promise<void>;
  requestTick(cause?: 'bar' | 'manual'): void;
}
```

Construction, start options and handlers:

```ts
export interface ClockOptions {
  readonly now?: () => number;
  readonly timers?: ClockTimers;   // setTimer / clearTimer; inject fake time in tests
  readonly maxTimerDelayMs?: number;
}

export interface ClockStartOptions {
  readonly catchUp?: boolean;      // false disables the catch-up tick
  readonly lastTickAt?: number;    // at of the last committed tick
}

export interface ClockHandlers {
  onTick(tick: ExecutorClockTick): void | Promise<void>;
  onCoalesced?(event: ExecutorClockCoalesced): void | Promise<void>;
}
```

The rest is types: `ClockErrorCode` (`'invalid-schedule' | 'not-running' | 'stopped'`), `ResolvedSchedule`, `ClockTimers`, plus `ClockSchedule`, `ClockTickCause`, `ExecutorClockTick` and `ExecutorClockCoalesced`, re-exported unchanged from session-format.

## Usage

```ts
import { createClock } from 'dsh-invest-executor-clock';

const clock = createClock(); // Date.now() plus an unref'd setTimeout by default

clock.start(
  { kind: 'every', everyMs: 60_000 },
  {
    onTick: async (tick) => { /* loop: one turn per tick; tick.at is the dispatch instant */ },
    onCoalesced: () => { /* once per busy episode; the merged total lands on the next tick's coalescedCount */ },
  },
  { lastTickAt: lastCommittedTickAt }, // only a committed tick can produce cause:'restart'
);

clock.requestTick('bar'); // a bar arrived; folded into the pending tick while busy
clock.requestTick();      // manual; dropped outright while busy
await clock.stop();       // clear the timer, drop the pending tick, await the active tick, then status === 'stopped'
```

`lastTickAt` is the restart path: when `catchUp !== false` and `resolved.nextAfter(lastTickAt) <= now()`, exactly that one missed occurrence is dispatched as `cause: 'restart'` (`scheduledAt` is the missed instant, `at` is the current one); `nextAt` is then recomputed from `now()`, so a backlog is never replayed. Without `lastTickAt` (or with `catchUp: false`) the clock simply starts from `now()`.

## Invariants

- **One timer.** Both `arm()` and `stop()` clear the previous handle first; two live timers cannot exist.
- **`at` comes from `max(now(), lastAt + 1)`**, and `lastAt` advances only after `onTick` resolves successfully. A rejected handler leaves `lastAt` untouched, so a tick dispatched in the same millisecond right after a failed one can reuse the same `at` — monotonicity only holds across successful ticks.
- **Busy keeps exactly one pending tick.** While the active `onTick` is unsettled, due schedule occurrences and bar requests fold into the same pending tick: `cause` / `scheduledAt` come from the most recent fold, `coalescedCount` / `barCount` accumulate, `manual` is dropped, and the pending tick is dispatched only after the active handler settles — never while `stopping`.
- **At most one `onCoalesced` per busy episode.** Its `pendingCount` is the count at the first fold (always 1 in the current implementation); the merged total is only carried by the next tick's `coalescedCount`.
- **`start()` only takes effect from `idle`.** While `running` it returns silently (neither schedule nor handlers are replaced); after `stopped` it throws `ClockError('stopped')`. `stop()` is idempotent and returns one stable promise: it clears the timer and `nextAt` and drops the pending tick, keeps `status` at `running` until the active tick settles, then becomes the terminal `stopped`.
- **`requestTick` / `start` throw `stopped` once `stop()` has been called** (even before it settles); `requestTick` before `start()` throws `not-running`.
- **Schedules are validated inside `start()`**: session-format's strict parser (unknown keys, `everyMs` outside 1000–86400000 and empty expressions are all rejected) plus the util-time parser. Failures throw `ClockError('invalid-schedule')`, leave the state untouched and arm nothing. A rule with no future occurrence (for example an exhausted `RRULE` `COUNT=1`) is rejected the same way.
- **Handler failures are contained**: a rejected `onTick` does not stop the timer, and a rejected `onCoalesced` cannot escape `stop()`. Error policy belongs to the loop.
- **`ClockError` messages start with their code** (`invalid-schedule: ...`, `not-running: ...`, `stopped: ...`); tests match on that prefix.
- **The default timer calls `unref()`**, so a running clock never keeps the Node process alive.

## Known limitations and deferred work

- No `pause` / `resume`, and `stopped` is terminal: the same clock cannot be restarted. To "pause", the caller either stops requesting ticks or builds a new clock; do not add `pause` here.
- `onCoalesced.pendingCount` does not carry the merged total (see above); read the next tick when the total matters.
- `at` monotonicity relies on successful ticks and is not guaranteed across failed ones.
- No time-zone inference: a cron `timeZone` must be an IANA name, and a missing or invalid one is rejected by the format / util-time layer; rrule timing comes from `DTSTART` / the anchor.
- Without `lastTickAt`, `every` uses `now()` as its phase: the same `everyMs` does not realign to its old phase after a restart, which is the price of not replaying a backlog.

## Development

```bash
pnpm --filter dsh-invest-executor-clock exec tsc --noEmit -p tsconfig.json
pnpm --filter dsh-invest-executor-clock exec tsc --noEmit -p tsconfig.tests.json
pnpm --filter dsh-invest-executor-clock exec vitest run
```

Tests inject `now` and `ClockTimers` through `tests/helpers/fake-time.ts` and never use Vitest fake timers; `tests/` imports `src/**` directly.

See also:

- spec: [`docs/invest/index.html`](../../../docs/invest/index.html) §06.1 ([Turn = clock tick](../../../docs/invest/index.html#loop-turn)), §11 ([the `clock/*` event group](../../../docs/invest/index.html#log)), §13.1 ([package list](../../../docs/invest/index.html#packages))
- plan: [`2026-11-21-invest-executor-08-core-clock.md`](../../../docs/superpowers/plans/2026-11-21-invest-executor-08-core-clock.md)
- neighbours: [`dsh-invest-executor-loop`](../dsh-invest-executor-loop/src/loop.ts) (consumes ticks and writes events), [`dsh-invest-executor-session-format`](../../session/dsh-invest-executor-session-format/src/clock.ts) (type source for schedules and payloads)


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
