# dsh-invest-executor-session

In-process session handle and state machine: one handle is the single writer of one log; only it advances `seq` / `at`.

## Public surface

```ts
createExecutorSession({ header, persistence }): Promise<ExecutorSessionHandle>;
openExecutorSession({ executorSessionId, persistence }): Promise<ExecutorSessionHandle | undefined>;

type ExecutorSessionState = 'created' | 'running' | 'stopped' | 'failed';
```

Pure helpers: `reduceExecutorSessionState`, `advanceExecutorSessionState`, `isTerminalSessionState`, `stateAfter`.

## State machine

```
created → running → stopped
                  ↘ failed
```

`session/recovered` is only legal while running and never moves the state. After `stopped` / `failed`, only `title/title` is appendable; anything else throws `invalid-transition`.

## Invariants

- `append` requires `lastSeq + 1` and a contiguous batch; the whole batch is validated before the writer sees it.
- The handle does not interpret business payloads: it checks envelope/ownership (target and executor/account ids must be in the header) and advances state.
- `open` replays the log to fold the state; it never rewrites the header or fabricates `session/created`.
- `close` is idempotent; later `append` / `flush` throw `closed`.


---

📡 Signals: [free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
