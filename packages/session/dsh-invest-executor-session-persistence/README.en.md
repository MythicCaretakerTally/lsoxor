# dsh-invest-executor-session-persistence

[中文](README.md) | English

The persistence **seam** for executor sessions: it defines the store and single-writer handle interfaces, a closed error vocabulary, and ships an in-memory implementation plus a contract suite every backend must pass. Two kinds of code use it — the `dsh-invest` host-side trading services (types only; tests inject the memory adapter) and a real on-disk backend, [`dsh-invest-executor-session-persistence-jsonl`](../dsh-invest-executor-session-persistence-jsonl).

## Responsibility

This package owns four things: `ExecutorSessionPersistence` (`create` / `open` / `list` / `read`), `ExecutorSessionWriter` (`append` / `flush` / `close`, exposing the stored `header`), `PersistenceError` with its four codes, and `createMemoryExecutorSessionPersistence()` — a complete, I/O-free implementation. The `./testing` subpath adds the `sampleHeader` fixture and a reusable contract suite.

It does not own, and must not learn about: the filesystem, path encoding and session-id escaping, `flock`, generations, JSONL framing, compression, or the agent-session v4 format. It does not validate event content either — the `type` and `data` of an `ExecutorEvent` belong to `dsh-invest-executor-session-format`; the only structural check here is that `seq` is contiguous. The header is neither parsed nor defaulted: required fields such as `clock` must already be filled in by the header builder before `create` is called.

Every failure is a `PersistenceError` whose code is closed to `'not-found' | 'closed' | 'duplicate' | 'io'`. The in-memory implementation never produces `io`; that code exists for real backends. A non-empty `detail` becomes the message `code: detail`.

## Place in the dependency graph

| Direction | Package | Notes |
|---|---|---|
| Upstream | [`dsh-invest-executor-session-format`](../dsh-invest-executor-session-format) | `contract.ts` / `memory.ts` take `ExecutorSessionHeader` and `ExecutorEvent` via `import type` only; `sampleHeader` uses `parseExecutorSessionHeader` to build a valid header |
| Downstream | [`dsh-invest-executor-session-persistence-jsonl`](../dsh-invest-executor-session-persistence-jsonl) | Implements the same interfaces and proves itself with the `./testing` suite; its own tests cover a writer that survives an `io` failure |
| Downstream | `dsh-invest` host-side trading services | `executor-session-service` / `legacy-session-migrator` consume the `ExecutorSessionPersistence` type; tests inject the memory adapter |

The only runtime dependency is `dsh-invest-executor-session-format`, and it is a value import exclusively inside `./testing`. `src/index.ts` re-exports `contract.ts` and `memory.ts` and **never `testing.ts`**: `testing.ts` imports `vitest` at module scope, so production code must not reach it through the `./testing` subpath.

## Public surface

`"."` (`src/index.ts` → `contract.ts` + `memory.ts`):

- `PersistenceError`, `PersistenceErrorCode`
- types `ExecutorSessionSummary`, `ExecutorSessionWriter`, `ExecutorSessionPersistence`
- `createMemoryExecutorSessionPersistence(): ExecutorSessionPersistence`

```ts
export type PersistenceErrorCode = 'not-found' | 'closed' | 'duplicate' | 'io';

export class PersistenceError extends Error {
  readonly code: PersistenceErrorCode;
  constructor(code: PersistenceErrorCode, detail?: string, options?: ErrorOptions);
}

export interface ExecutorSessionSummary {
  readonly sessionId: string;
  readonly createdAt: number;
  readonly lastSeq: number;
}

export interface ExecutorSessionWriter {
  readonly sessionId: string;
  readonly header: ExecutorSessionHeader;
  append(events: readonly ExecutorEvent[]): Promise<void>;
  flush(): Promise<void>;
  close(): Promise<void>;
}

export interface ExecutorSessionPersistence {
  create(header: ExecutorSessionHeader): Promise<ExecutorSessionWriter>;
  open(sessionId: string): Promise<ExecutorSessionWriter>;
  list(): Promise<readonly ExecutorSessionSummary[]>;
  read(sessionId: string): Promise<readonly ExecutorEvent[]>;
}
```

`"./testing"` (`src/testing.ts`): `sampleHeader(sessionId?, createdAt?)`,
`ExecutorSessionPersistenceContractHarness` (`{ label, setup(): Promise<{ persistence, dispose }> }`),
and `describeExecutorSessionPersistenceContract(harness)`. The suite registers `describe` / `test` blocks
itself, so a backend calls it once at the top level of its own `*.spec.ts`.

## Usage

```ts
import { createMemoryExecutorSessionPersistence } from 'dsh-invest-executor-session-persistence';
import { sampleHeader } from 'dsh-invest-executor-session-persistence/testing';

const persistence = createMemoryExecutorSessionPersistence();
const writer = await persistence.create(sampleHeader('es_1'));

// seq comes from the caller; this package generates none and only requires the batch to be contiguous.
await writer.append([
  { seq: 1, time: 1762596180001, type: 'order/ack', data: { clientOrderId: 'c1', status: 'ack' } },
  { seq: 2, time: 1762596180002, type: 'order/ack', data: { clientOrderId: 'c1', status: 'ack' } },
]);
await writer.flush();

expect(await persistence.list()).toEqual([
  { sessionId: 'es_1', createdAt: 1762596180000, lastSeq: 2 },
]);
await writer.close();

// Only after close can the same id get its single writer back; seq continues from the stored tail.
const reopened = await persistence.open('es_1');
await reopened.append([{ seq: 3, time: 1762596180003, type: 'order/ack', data: { clientOrderId: 'c1', status: 'ack' } }]);
```

Reusing the same criteria for a new backend (taking the jsonl package as the example):

```ts
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describeExecutorSessionPersistenceContract } from 'dsh-invest-executor-session-persistence/testing';
import { createJsonlExecutorSessionPersistence } from 'dsh-invest-executor-session-persistence-jsonl';

describeExecutorSessionPersistenceContract({
  label: 'jsonl',
  setup: async () => {
    const root = await mkdtemp(join(tmpdir(), 'executor-contract-'));
    return {
      persistence: createJsonlExecutorSessionPersistence({ root }),
      dispose: async () => {
        await rm(root, { recursive: true, force: true });
      },
    };
  },
});
```

## Invariants

- **One writer**: after `create`, `open` on the same id throws `duplicate` until that writer is closed; only then may `open` succeed. A single store instance never has two writers for one session.
- **Validate the whole batch before writing**: each `event.seq` must equal "stored tail + index + 1". One gap or duplicate rejects the entire batch with `duplicate`, stored state is untouched, and a subsequent contiguous batch still succeeds. An empty array resolves immediately (while not closed).
- **`close` is idempotent**: a second `close` resolves; afterwards `append` (including an empty array) and `flush` both throw `closed`.
- **Reads never take the writer**: `read` and `list` never create or hold a writer, and still work after the writer closed.
- **Returned data is detached**: `append` stores a `structuredClone` of each event, and `read` returns a fresh cloned array of cloned events. Mutating the batch you passed in, or the values you got back, does not touch stored state.
- **`list` is ordered**: ascending `createdAt`, ties broken by id; an empty session reports `lastSeq` as `0`.
- **Closed error vocabulary**: `not-found` (`open` / `read` on a missing id), `duplicate` (create on an existing id, second `open`, non-contiguous seq), `closed` (write after close), `io` (real backends). New failure paths must pick one of the four.

## Known limitations and deferred work

- `writer.header` is the **same object** as the one held by the store (only events are cloned). It is `readonly` in the type system but not frozen at runtime; mutating it in practice changes `list()`'s `createdAt` and ordering. `structuredClone` it yourself if you need an independent header.
- `flush()` in the memory adapter only checks `closed` and resolves — there is no durability promise to make. The real "append is best-effort, flush is the barrier" semantics exist only on disk-backed backends.
- `append` checks sequence numbers only; it neither validates `type` / `data` nor the element type of the batch: an `undefined` element (sparse array) surfaces as `duplicate`, not as an argument error.
- The contract suite pins 8 in-process behaviours. Nothing covers "keep the writer and allow retry after a failed `flush`"; what the jsonl package pins is that a writer survives an `io` failure on `append` and can keep writing.

## Development

```bash
pnpm --filter dsh-invest-executor-session-persistence exec tsc --noEmit -p tsconfig.json
pnpm --filter dsh-invest-executor-session-persistence exec tsc --noEmit -p tsconfig.tests.json
pnpm --filter dsh-invest-executor-session-persistence exec vitest run
```

See also:

- spec: [`docs/invest/index.html`](../../../docs/invest/index.html) §08.4 (why not `ctx.sessionPersistence`), §09 / §09.1 (the two directory trees and the per-path table)
- plan: [`2026-11-21-invest-executor-02-session-persistence.md`](../../../docs/superpowers/plans/2026-11-21-invest-executor-02-session-persistence.md)
- upstream format package: [`../dsh-invest-executor-session-format`](../dsh-invest-executor-session-format)
- on-disk backend: [`../dsh-invest-executor-session-persistence-jsonl`](../dsh-invest-executor-session-persistence-jsonl)


---

📡 Signals: [free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
