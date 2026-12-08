# dsh-invest-executor-session-title

[中文](README.md) | English

The title layer of executor sessions: the title is a log-only `title/title` event, derived deterministically from the immutable header and appended only when the text changes. There is no title field in the header and no per-session sidecar file.

## Responsibility

It owns three things.

First, **derivation**: `deriveExecutorSessionTitle(header, options?)` turns the header composition into a
single line `<strategy> · <labels> · <mode>`. `strategy` is `options.strategyName` when it is a
non-empty string, otherwise `DEFAULT_TITLE_STRATEGY` (`'执行会话'`); `labels` are each executor's
`pluginId/kind`, in `header.compose.executors` order, deduplicated by exact label (first occurrence
wins); `mode` is `paper` when every executor is paper, `live` when every executor is live, and
`mixed` when both occur. Derivation is pure: no clock, no network, no LLM, and `strategyName` is
never written back into the header — the same header always yields the same line.

Second, **folding**: `titleReducer` / `latestTitle` take the latest `title/title` from an event
stream. Events of any other type are returned by reference, untouched and without an error, so a
whole log can be fed in one pass.

Third, **write planning**: `titleEventIfChanged` / `planTitleWrite` compare the derived text with the
current state and return a pending `title/title` event or `undefined`; `appendSessionTitle` is the
only convenience seam. It hands the plan to the caller-injected `append` callback and performs no IO
of its own.

It does not own: header parsing (`parseExecutorSessionHeader` and the count/uniqueness checks on
`compose.executors` live in `dsh-invest-executor-session-format`), log writing or `seq` / `time`
assignment (that is the session writer), persistence, projections, or deciding whether an event
belongs to the current session. How a manual title is stored, whether accounts and venues are shown,
and when to refresh the title are all caller decisions.

On failure: the only error class is `TitleError` (`name === 'TitleError'`) and its `message` starts
with the `code`. The code has exactly two values — `missing-executors` (empty header composition,
fails closed instead of returning a partial title) and `invalid-title` (the `title/title` `data` is
not an object, or `text` is not a string). A rejection from the `append` callback propagates
unchanged; this package neither retries nor swallows it.

## Place in the dependency graph

| Direction | Package | Notes |
|---|---|---|
| Upstream | `dsh-invest-executor-session-format` | the only `dependencies` entry; `import type` only, for `ExecutorEvent` and `ExecutorSessionHeader` — no runtime import |
| Downstream | `dsh-invest-executor-api` | `foldTitle` in `src/source.ts` calls `latestTitle(events)?.text ?? ''` |
| No source edge | core `dsh-invest` | lists it under `devDependencies` (the 14-package build wiring); `src` does not import it |

Three import rules: consumers import by package name; `exports` declares only `"."`, so do not deep
import `src/title.ts`; this package imports no persistence, projection, session, api, host, React, or
Node built-in.

## Public surface

### Constants and error

```ts
export const DEFAULT_TITLE_STRATEGY = '执行会话';
export const MAX_TITLE_LENGTH = 80;

export class TitleError extends Error {
  readonly code: 'missing-executors' | 'invalid-title';

  constructor(code: 'missing-executors' | 'invalid-title', detail: string);
}
```

### Derivation

```ts
export function deriveExecutorSessionTitle(
  header: ExecutorSessionHeader,
  options: { strategyName?: string } = {},
): string;
```

### State and folding

```ts
export type TitleSource = 'auto' | 'manual';

export interface TitleState {
  readonly text: string;
  readonly source: TitleSource;
}

export type PendingTitleEvent = Omit<ExecutorEvent, 'seq' | 'time'>;

export function titleReducer(state: TitleState, event: ExecutorEvent): TitleState;
export function titleReducer(state: TitleState | undefined, event: ExecutorEvent): TitleState | undefined;

export function latestTitle(events: readonly ExecutorEvent[]): TitleState | undefined;
```

### Write planning

```ts
export function titleEventIfChanged(
  previous: TitleState | undefined,
  nextText: string,
  source: TitleSource = 'auto',
): PendingTitleEvent | undefined;

export function planTitleWrite(
  header: ExecutorSessionHeader,
  options: { strategyName?: string } | undefined,
  events: readonly ExecutorEvent[],
): PendingTitleEvent | undefined;

export async function appendSessionTitle(options: {
  header: ExecutorSessionHeader;
  events: readonly ExecutorEvent[];
  append: (event: PendingTitleEvent) => Promise<void>;
  strategyName?: string;
}): Promise<string | undefined>;
```

`PendingTitleEvent` carries only `type` and `data` (plus the optional `ignorable`); `seq` / `time`
are added by the session writer, not here.

## Usage

The following is taken from `tests/title-writer.spec.ts`, with the header expanded to the fixture
shape. Both calls share one `events` array, which shows why the second call appends nothing:

```ts
import type { ExecutorEvent, ExecutorSessionHeader } from 'dsh-invest-executor-session-format';
import { appendSessionTitle, type PendingTitleEvent } from 'dsh-invest-executor-session-title';

const header: ExecutorSessionHeader = {
  type: 'executor-session',
  version: 1,
  executorSessionId: 'es_1',
  createdAt: 1_760_000_000_000,
  origin: 'agent',
  clock: { schedule: { kind: 'every', everyMs: 60_000 } },
  compose: {
    executors: [{
      executorId: 'paper:binance:linear-usdt',
      pluginId: 'binance',
      kind: 'perp',
      mode: 'paper',
      accountId: 'a1',
      venue: 'binance',
      accountRef: 'vault:paper',
    }],
  },
  risk: { mode: 'human-approval', limits: {} },
};

const events: ExecutorEvent[] = [];
const appended: PendingTitleEvent[] = [];
const append = async (event: PendingTitleEvent): Promise<void> => {
  appended.push(event);
  events.push({ ...event, seq: events.length + 1, time: events.length + 1 });
};

await appendSessionTitle({ header, events, append });
// '执行会话 · binance/perp · paper'; appended has one event

await appendSessionTitle({ header, events, append });
// still '执行会话 · binance/perp · paper'; appended still has one event
```

Replaying an existing session needs no derivation — just read the latest event:

```ts
import { latestTitle } from 'dsh-invest-executor-session-title';

latestTitle(events); // { text: '执行会话 · binance/perp · paper', source: 'auto' }
latestTitle([]);     // undefined
```

## Invariants

- **The same header always produces the same title.** Derivation has no clock, randomness, network,
  or cache; `header.clock` and `createdAt` do not participate, and neither do `accountId`, `venue`,
  or `accountRef`. Adding an input changes the title semantics.
- **A paper/live blend must read `mixed`**, never `paper` or `live`. This follows from the two-boolean
  computation, not from the label text.
- **Derivation reads only `header.compose.executors`.** It never mutates the header and never writes
  `strategyName` into it.
- **Titles are append-only.** `titleEventIfChanged` / `planTitleWrite` produce pending events; there
  is no entry point that deletes, rewrites, or edits a historical event in place. Changing a title
  means appending another one.
- **A manual title is never overwritten by automatic derivation**: `planTitleWrite` returns
  `undefined` whenever `current.source === 'manual'`. `derive` runs before the manual
  branch, so an empty composition throws `missing-executors` first — a manual title does not shield
  that fail-closed path.
- **Equal text is not appended**, and the comparison is exact: no trimming, no whitespace folding, no
  Unicode normalization. `'组合 '` and `'组合'` are different titles.
- **The 80-character budget applies to the `strategy` segment only.** Labels and mode are never
  truncated; on truncation the strategy keeps `budget - 1` characters and gains `…`, so the segment
  fills the budget exactly. When the ` · labels · mode` suffix is itself ≥ 80, the suffix is returned
  via `suffix.slice(3)` (leading ` · ` dropped) and the line may still exceed 80.
- **`titleReducer` only reacts to `title/title`**: every other type returns the input state by
  reference. For `title/title`, `data` must be a plain object and `text` a string, otherwise
  `invalid-title` is thrown; any `source` other than `'manual'` folds to `'auto'` (lenient). The
  strict rejection of an invalid source belongs to the format layer's `assertTitleEvent`.
- **Deduplication relies on the caller feeding the new event back.** `appendSessionTitle` and
  `planTitleWrite` hold no state and read no log; if the appended event is dropped, the next call
  appends again.
- **No title file, no header field.** The `title/title` event is the single source of truth (the spec
  §08.1 header deliberately has no title).

## Known limitations and deferred work

- **No runtime writer is wired yet.** In this repository only `dsh-invest-executor-api`'s `foldTitle`
  consumes `latestTitle`; `deriveExecutorSessionTitle`, `planTitleWrite`, and `appendSessionTitle`
  are not connected to the session-creation path. Writing the first title on creation belongs to the
  session / persistence side.
- **The dedupe key is `pluginId/kind`, not the whole executor.** Two different accounts (even
  different venues or `executorId`s) on the same plugin/kind produce one label, while `mode` still
  covers every executor. Accounts and venues therefore never appear in a title, and two sessions on
  the same machine with different accounts get the same title.
- **Length is counted in UTF-16 code units** (`String#length`) and truncation uses `slice`. A strategy
  name containing surrogate pairs (an emoji, say) can be cut in the middle of one at the budget edge.
- **Manual titles are not length-limited.** `titleReducer` does not clip `text`; the 80-character
  budget only constrains the automatically derived line.
- **No LLM and no asynchronous summarization.** A title is either a pure function of the header or a
  manual text supplied by the caller.

## Development

```bash
pnpm --filter dsh-invest-executor-session-title exec tsc --noEmit -p tsconfig.json
pnpm --filter dsh-invest-executor-session-title exec tsc --noEmit -p tsconfig.tests.json
pnpm --filter dsh-invest-executor-session-title exec vitest run
```

- spec: `docs/invest/index.html` §08 (8.1: the header has no title; 8.2: the `title/*` row) and §13.1
- plan: [`2026-11-21-invest-executor-06-session-title.md`](../../../docs/superpowers/plans/2026-11-21-invest-executor-06-session-title.md)
- neighbours: `dsh-invest-executor-session-format` ([directory](../dsh-invest-executor-session-format)),
  `dsh-invest-executor-session` ([directory](../dsh-invest-executor-session)),
  `dsh-invest-executor-api` ([directory](../../api/dsh-invest-executor-api))


---

📡 daily picks: [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
