# AGENTS.md — dsh-invest-executor-session

executor session 的记录层：`create` / `open` 造出句柄，`append` 是唯一写入口，`seq` 计数器与状态机只在这里推进。

## 边界

- 只依赖 `dsh-invest-executor-session-format` 与 `dsh-invest-executor-session-persistence`（见 `package.json`）。不要 import core/executor、loop、projection、title、client、provider —— 需要驱动、投影、标题或锁时，改对应的包，不要在这里加依赖。
- 生产代码不得 import persistence 的 `./testing`：`sampleHeader` 只为测试存在。
- 公共出口只从 `src/index.ts` re-export；`src/*` 不是公共面。
- 一条日志、一个 writer。本包不写 sidecar，也不物化第二份事实。
- `header.clock` 是必填输入；默认值属于 header builder，不在这里补。

## 不变量

- `append` 的校验顺序是契约：seq 连续 → target 归属 → 状态转换 → 最后才 `writer.append`。任何一步失败都不能动 `lastSeq`、`state` 或日志，三者只在写成功后推进。测试钉住了失败后 `lastSeq` 不变，没有钉 `state` 也不变 —— 别把 `nextState` 提前赋给句柄。
- 每个句柄只有一条 promise 链串行 `append`；`flush()` / `close()` 刻意不在这条链上。「先 `await append` 再 `flush`」是调用方的责任。别顺手把 `flush` 塞进队列 —— 那会破坏「append 之前也能 flush」这条已钉住的行为。
- `EXECUTOR_SESSION_TRANSITIONS` 是导出值，等价于日志兼容性：已落盘的日志必须能被 `reduceExecutorSessionState` 重新折叠。`stopped` 必须保持终态（空数组）。
- 错误映射不要「美化」：`open` 只把 `sequence` 翻译成 `sequence`，其余恢复失败一律归 `invalid-header`；`persistence.create` / `persistence.open` 自身抛出的错误（`not-found` / `duplicate` / `io`）原样冒泡；只有 `append` 内部把 persistence 的 `duplicate` / `closed` 翻成 session 的 `sequence` / `closed`。调用方按 `code` 分支，改映射等于改 API。
- `close` 不写事件、不 flush、不合成 `session/stopped`：从未 append 过的会话关闭后必须仍是空日志。
- 本包不调用 format 的信封 / payload 校验（`parseExecutorEvent` / `assertExecutorEventData`），`append` 只保证 seq、target、状态三件事。「让 `append` 顺手拒绝坏事件」是契约变更：先改 plan/format，不要只补一行校验。
- 只有六个事件是状态事件，`session/policy` 不是（`isSessionStateEvent` 对它返回 `false`）。
- `seq` 只由本包推进。任何绕过 `append` 直接写 writer 的代码都会让 `lastSeq` 与日志分叉，而 `open` 之后才暴露。

## 改动判据

- 属于本包：句柄 API、seq 校验、target 归属、会话状态机、`create`/`open` 的恢复与错误映射、`close`/`flush` 语义。
- 不属于本包：clock 调度与 `clock/*` 事件（`dsh-invest-executor-clock`）、turn/step 驱动（`dsh-invest-executor-loop`）、订单/持仓投影（`dsh-invest-executor-session-projection`）、标题（`dsh-invest-executor-session-title`）、锁与文件布局（persistence 后端）、Bridge 与 HTTP（`dsh-invest-executor-api`）。
- 加状态、加错误码、改转换表都是日志兼容性变更：要同时改类型、`reduceExecutorSessionState` 与测试，并确认旧日志还能折叠。
- 新增公共符号只加到 `src/index.ts`。不要为了下游少写一行而把内部辅助函数（例如 `sequence`、`validateTargets`）变成出口。

## 验证

```bash
pnpm --filter dsh-invest-executor-session exec tsc --noEmit -p tsconfig.json
pnpm --filter dsh-invest-executor-session exec tsc --noEmit -p tsconfig.tests.json
pnpm --filter dsh-invest-executor-session exec vitest run
```

测试 import `../src/*` 与 persistence 的 `./testing`；只跑本包的用例，不要跑全量仓库测试。

## 相关文档

- spec：[`docs/invest/index.html`](../../../docs/invest/index.html) §03 / §08 / §09 / §11 —— 包定位、事件目录、对象模型
- plan：[`2026-11-21-invest-executor-04-session.md`](../../../docs/superpowers/plans/2026-11-21-invest-executor-04-session.md)
- 相邻包：[`dsh-invest-executor-session-format`](../dsh-invest-executor-session-format)、[`dsh-invest-executor-session-persistence`](../dsh-invest-executor-session-persistence)、[`dsh-invest-executor-session-persistence-jsonl`](../dsh-invest-executor-session-persistence-jsonl)
