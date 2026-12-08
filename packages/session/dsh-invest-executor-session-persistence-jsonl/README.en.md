# dsh-invest-executor-session-persistence-jsonl

The only on-disk executor-session backend: one directory per session, `session.jsonl` (header first line) plus `session.lock`.

## Layout

```
<root>/<encoded sessionId>/
  session.jsonl
  session.lock
```

`<root>` is the workspace's own executor-session directory, so there is no project grouping level. The root must be absolute; ids reject empty strings and anything containing `/`, `\`, NUL or `..`, then are encoded as one path segment.

## Public surface

```ts
createJsonlExecutorSessionPersistence({ root, onWarning? }): ExecutorSessionPersistence;
sessionDirectory(root, sessionId): string;
sessionFile(directory): string; // session.jsonl
acquireSessionLock(directory): Promise<SessionLock>;
```

`create(header)` only makes the directory and lock; the first non-empty `append` or `flush` materialises the header. `open(id)` takes the lock, reads the log and truncates a torn tail. `list()` skips unmaterialised sessions and reports unreadable ones as `unreadable-session`.

## Invariants

- The header is the immutable first line; `create()` and `append([])` write nothing.
- `append` validates the whole batch's `seq` before writing; gaps throw `duplicate` and leave the file untouched. Failures roll back with `sizeBefore`.
- `append` / `flush` fsync before resolving; `flush` is both barrier and materialisation.
- Only a missing trailing newline counts as a torn tail; a corrupt middle line or seq gap is `io`.
- Reads take no lock and create no files. `read()` returns `structuredClone`d events; `readHeader()` returns `undefined` for a missing session.
- One directory, one log file: `create()` throws `duplicate` when `session.jsonl` already exists.
- The lock is a real file (`open(path, 'wx')`); a stale lock is reclaimed only on the same host with a dead pid. Never delete a lock you cannot attribute.

## Limitations

No rollover or compaction; runtime logs are never truncated. The lock is not `flock`. Directory entries are not fsynced. `list()` is O(total bytes).
