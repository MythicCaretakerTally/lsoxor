# AGENTS.md — dsh-invest-executor-session-projection

执行会话日志 → `ExecutorSessionSnapshot` 的纯 fold 层。executor 核心、api（合成 wire 快照）与核心插件的交易工作台都读它；它自己不持有任何状态、不写任何文件。行为与出口见 [README](./README.md)，这一节只写改代码时会踩的坑。

## 边界

- 依赖只有两条，且都必须是纯函数：`dsh-invest-executor-session-format`（事件类型，全部 `import type`）与 `dsh-invest-executor-session`（**唯一的 value import** 是状态机 `reduceExecutorSessionState` —— 快照的 `state` 必须与日志读侧同一份折叠，复制一份状态机等于允许两处漂移）。不要 import `dsh-invest-executor`、`dsh-invest-executor-api`、client 包、host、React 或 Node 内置 —— 本包是纯函数，任何 IO 都属于 `session-persistence*`。
- 事实所有权：日志是权威（`session-format` + persistence），本包只派生。不要在这里加缓存、加文件、加 `ctx.*`：它不是 Cordis 插件，没有 `apply`。
- 公共出口只从 `src/index.ts` 增加，`exports` 只有 `"."`；下游按包名 import，任何 `src/*` deep import 都算破坏边界。

## 不变量

- **`asOfSeq` 只来自事件**：它是「最后一个被应用事件的 `seq`」，每个 unit 自己的 `asOfSeq` 也只在真的应用了事件时前进。任何 `Date.now()` 都会同时破坏这条与前缀重放的确定性。
- **`state` 来自状态机，不是事件拼出来的**：`projectExecutorSession` 直接调 `reduceExecutorSessionState`，非法转换照样抛 `SessionLifecycleError`；不要在校验前吞掉或改写成默认状态。
- **`order/*` 是按前缀进入的**：新增一条 `order/xxx` 会落进同一分支，它要求 `data.status` 属于 `ORDER_STATUSES`，否则 fold 直接抛错。加事件类型与扩 `ORDER_STATUSES` 必须同时做。
- **`unknown` 是锁**：一旦某订单落到 `status:'unknown'`，除 `order/adopted` 外任何 order 事件都整条忽略（连字段都不合并）。
- **`orders` / `fills` 不许用 `obj[key] =`**：内部是 `Map`，出口经 `Object.fromEntries`；`__proto__` 这样的 id 只能是普通自有键（用 `{}` 赋值会改原型）。
- **订阅是 action 的投影**：`action/call{name:'subscribe'}` 开 pending 行，accepted 结果的 `subscriptionId` 落成 open；`action/rejected` 与 `action/result{status:'rejected'|'unknown'}` 命中 pending 行时整行删除（`subscriptionByAction` 的行号表要重建），已 `open` 的行绝不动；`link/agent-closed` / 会话终态把行关成 `closed`，迟到的 accepted 不能复活它们。
- **inject 四态只覆盖它自己带的字段**：`prepared` 建行，`sent`/`delivered`/`failed` 按 `injectionId` 更新；找不到行的后续事件忽略。`messageId` 只由 prepared 写。
- **book 只认交易所原话**：`book/snapshot` 的 `positions` / `balances` 是不透明 JSON，`source:'venue'` 之外不覆盖；不要在投影里猜持仓字段。
- **approval 是独立组**：`approval/request|decided|withdrawn` 按 `approvalId` 收口，一次请求一次裁决；`action/*` 里不再嵌 approval 字段。
- **reconcile 按 driftId 收口**：`drift` 建行，`resolved` 更新 decision/outcome；`resolved{outstanding:true}` 仍未决，不是已修账；不要引入 `assigned`/`disposition`。
- **纯 fold**：不改输入 state、不改事件数组、不为未知 `type` 抛错（历史日志里有别组事件）。任何按引用修改数组或 map 的「优化」都会让前缀重放与快照深比较失效。

## 改动判据

- 改 fold 规则、加 unit、改 `ExecutorSessionSnapshot` 字段：属于本包，但同一改动要过 `dsh-invest-executor-api` 的 `view.ts` 与核心插件的 `src/host/trading/*` —— 它们直接读快照字段。
- 改事件形状、载荷键、`seq` 规则：去 `packages/session/dsh-invest-executor-session-format`。本包只消费，不定义。
- 改 claim、分发、`compose.actions()`、owner inbox 的运行时语义：去 `packages/core/dsh-invest-executor`。本包只给冷 fold 出来的 pending/settled。
- 改 wire 形状（`ExecutorSessionView`、字符串化金额、`ClockView`）：去 `packages/api/dsh-invest-executor-api`。本包只给数值与快照。
- 改持久化、flush、锁、checkpoint：去 `packages/session/dsh-invest-executor-session-persistence-jsonl`。

## 验证

```bash
pnpm --filter dsh-invest-executor-session-projection exec tsc --noEmit -p tsconfig.json
pnpm --filter dsh-invest-executor-session-projection exec tsc --noEmit -p tsconfig.tests.json
pnpm --filter dsh-invest-executor-session-projection exec vitest run
```

- 基线是 `tests/projection.spec.ts` 全绿，两条 tsc 零错误。三条命令都在仓库根跑；不要在根目录 `npx vitest`（pnpm isolated linker 让根目录看不到本包的 vitest）。
- 断言行为而不是日志文本：用返回值、`toEqual` 与抛出的 `SessionLifecycleError.code`，不要 spy `console`（本包不写 console）。快照的确定性用例（同一份事件重放深相等）比逐字段断言更能挡住回归。

## 相关文档

- spec：`docs/invest/next.html` §11（投影与保留）、§12（崩溃恢复）
- 相邻包：`../dsh-invest-executor-session-format`（事件 schema）、`../dsh-invest-executor-session-persistence-jsonl`（日志读写）、`../../core/dsh-invest-executor`（claim / 分发）、`../../api/dsh-invest-executor-api`（wire view model）


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
