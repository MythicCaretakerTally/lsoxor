# AGENTS.md — dsh-invest-executor-session-persistence

executor session 的持久化接缝：接口、封闭错误码、内存实现、跨后端契约套件。落盘实现在 [`../dsh-invest-executor-session-persistence-jsonl`](../dsh-invest-executor-session-persistence-jsonl)。

## 边界

- 唯一允许的依赖是 `dsh-invest-executor-session-format`，而且只在 `contract.ts` / `memory.ts` 里 `import type`。不要 `import 'node:fs'`、`node:path`、锁或 generation 相关代码——那些是 jsonl 后端的事。
- 事件的 `type` / `data` 合法性归 format 包；本包只校验 `seq` 连续。不要在这里加 schema 校验：一旦内存实现和 jsonl 后端各有一套判据，`./testing` 的契约就不再是共同标准。
- `src/testing.ts` 在模块顶层 `import { describe, expect, test } from 'vitest'`，只能经 package.json 的 `./testing` 入口到达。`src/index.ts` 只导出 `contract.ts` 与 `memory.ts`；不要让生产代码或 `.` 再导出它。
- header 是调用方给的不可变出生信息。本包不补默认值、不迁移、不重算 `clock`；缺字段的 header 该在 format 的 parser 或 header builder 那里就被拒绝。

## 不变量

- 单写者由 `StoredSession.writerOpen` 表达：`create` 立刻置 `true`，`open` 只在该字段为 `false` 时置 `true`，`close` 置回 `false`。`read` / `list` 碰这个字段就会把「读」变成「占写者」。
- `append` 必须整批校验完再 `push`。先写后校验会在 `duplicate` 时留下半批事件；`tests/memory-writer.spec.ts` 的「append rejects gaps and duplicates, then accepts the contiguous batch」正是钉这条。
- `close` 幂等，且此后 `append`（含空数组）与 `flush` 都抛 `closed`。如果有人想在 close 后仍允许 open，先去看 jsonl 的跨进程锁语义——两边的所有权规则必须一致。
- `PersistenceError` 的消息格式是 `detail === undefined || detail === '' ? code : \`${code}: ${detail}\``；`tests/contract.spec.ts` 钉住了 `'closed'` 与 `'io: disk full'`。不要给消息加前缀或改成分隔符。
- `list()` 的排序（`createdAt` 升序、同刻按 id）只写在 plan 与实现里，测试全是单会话断言，没有多会话排序用例。改 `list()` 时别以为跑绿就守住了。
- `writer.header` 与 `StoredSession.header` 是同一对象，运行期没有冻结。事件才做 `structuredClone`；要返回独立 header 就得自己克隆，但那是契约变更，不是修 bug。

## 改动判据

- 要碰文件系统、路径转义、`flock`、generation、压缩：去 jsonl 包或新后端，本包只加接口。接口一旦加成员，所有后端都得实现。
- 要加错误场景：先映射到 `'not-found' | 'closed' | 'duplicate' | 'io'` 之一（非连续 seq 用 `duplicate` 是既定选择）。确实要加第五个码时，必须同时改 `PersistenceErrorCode`、契约套件、以及每个后端。
- 要改 `describeExecutorSessionPersistenceContract` 的断言：那是所有后端的准入门槛。加断言前先确认内存实现能满足——它永远不会 I/O 失败，所以「失败后还能重试」这类断言只能由具体后端自己的测试承担（目前 jsonl 只覆盖了 `append` 的 `io` 失败，`flush` 失败没人覆盖）。
- 公共出口只从 `src/index.ts` 增加；`./testing` 是独立入口，不要从 `.` 再导出，也不要把内部文件做成第三个入口。

## 验证

```bash
pnpm --filter dsh-invest-executor-session-persistence exec tsc --noEmit -p tsconfig.json
pnpm --filter dsh-invest-executor-session-persistence exec tsc --noEmit -p tsconfig.tests.json
pnpm --filter dsh-invest-executor-session-persistence exec vitest run
```

只跑本包就够了：接口改动之后，另需（在 jsonl 包里）确认契约套件对新后端仍然通过。

## 相关文档

- spec：`docs/invest/index.html` §08.4（为什么不是 `ctx.sessionPersistence`）、§09 / §09.1（目录树与逐路径表）
- plan：`docs/superpowers/plans/2026-11-21-invest-executor-02-session-persistence.md`
- 上游：[`../dsh-invest-executor-session-format`](../dsh-invest-executor-session-format)
- 下游：[`../dsh-invest-executor-session-persistence-jsonl`](../dsh-invest-executor-session-persistence-jsonl)、`packages/dsh-invest/src/host/trading/executor-session-service.ts`
