# dsh-invest-executor-clock

[English](README.en.md) | 中文

每个 executor session 一个的内存时钟：把 `ClockSchedule`（`every` / 五字段 cron / rrule）与显式的 bar、manual 请求变成有序的 tick，经回调交给调用方。它只回答「现在该开一个 turn 了吗」，不写事件、不读 session、不碰行情。

## 职责

拥有三件事：

- **重复规则的算术**（`src/schedule.ts`）：`resolveSchedule(schedule, { anchor })` 给出 `nextAfter(after)`。`every` 是 `anchor + k * everyMs`，相位由 anchor 决定（用上次提交的 tick 作 anchor，重启不跳相）；`cron` 与 `rrule` 分别交给 `@deepseek-ai/dsh-util-time` 的 `Cron.parse` / `RRule.parse`，本包不手写重复规则。裸 `FREQ=...` 会用 anchor 补一行 `DTSTART`，两行写法原样传入。
- **状态机与 timer**（`src/clock.ts`）：`idle → running → stopped`，任意时刻至多一个 timer、一个 active tick、一个 pending tick。定时器延迟超过 `MAX_TIMER_DELAY_MS` 时按上限分段重设；提前醒来只会重设同一个时刻，迟到则跳过错过的时刻，不补播。
- **给调用方的契约**：`at` 尽量单调、busy 时合并成一个 pending、重启最多补一个 `cause: 'restart'`、`stop()` 等 active tick 落地后才变 `stopped`。

不拥有：`clock/*` 事件的写入、`header.clock.schedule` 的读取与落盘、turn/step 与 `tickSeq`、bar 聚合与限流、`pause` / `resume`、per-executor 或全局时钟。事件由 executor loop 在 `onTick` / `onCoalesced` 里写；schedule 在 session 创建时由 session 层写进不可变 header。这些是设计边界，不是待办。

## 在依赖图中的位置

| 方向 | 包 | 说明 |
|---|---|---|
| 上游 | [`dsh-invest-executor-session-format`](../../session/dsh-invest-executor-session-format/src/clock.ts) | `ClockSchedule` 的严格 parser（`parseClockSchedule`）与 `ExecutorClockTick` / `ExecutorClockCoalesced` / `ClockTickCause`；本包只重导出这些类型名，不重新定义 |
| 上游 | `@deepseek-ai/dsh-util-time` | `Cron.parse(expression, timeZone)`、`RRule.parse(expression, { rejectIneffectiveSetPositions: true })`；Temporal 留在它内部 |
| 下游 | [`dsh-invest-executor-loop`](../dsh-invest-executor-loop/src/loop.ts) | 只 import 类型（`Clock` / `ClockHandlers` / `ClockSchedule` / `ExecutorClockTick` / `ExecutorClockCoalesced`），把 `onTick` 接成 turn，并负责写 `clock/*` |
| 下游 | `dsh-invest`（host 运行时） | `packages/dsh-invest/src/host/trading/executor-session-runtime.ts` 每 session 建一个 `createClock(...)` 并交给 loop；`loop.start(header.clock.schedule, { catchUp, lastTickAt: seed.lastTickAt, tickSeq })` 再转成 `clock.start(schedule, handlers, …)` |

跨包 import 只有表里那两条；本包不 import executor、loop、session、provider，避免成环。

## 公共出口

入口全部从 `src/index.ts` 出去，运行时只有四个值：

```ts
function createClock(options?: ClockOptions): Clock;
function resolveSchedule(schedule: ClockSchedule, options: { readonly anchor: number }): ResolvedSchedule;
const MAX_TIMER_DELAY_MS = 2_147_483_647;
class ClockError extends Error { readonly code: ClockErrorCode }
```

`Clock` 的面（没有 `pause`、没有 `every()` 循环助手、不写事件）：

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

构造与启动选项、回调：

```ts
export interface ClockOptions {
  readonly now?: () => number;
  readonly timers?: ClockTimers;   // setTimer / clearTimer；测试注入 fake time 用
  readonly maxTimerDelayMs?: number;
}

export interface ClockStartOptions {
  readonly catchUp?: boolean;      // 传 false 关闭补 tick
  readonly lastTickAt?: number;    // 上次已提交 tick 的 at
}

export interface ClockHandlers {
  onTick(tick: ExecutorClockTick): void | Promise<void>;
  onCoalesced?(event: ExecutorClockCoalesced): void | Promise<void>;
}
```

其余导出是类型：`ClockErrorCode`（`'invalid-schedule' | 'not-running' | 'stopped'`）、`ResolvedSchedule`、`ClockTimers`，以及从 session-format 原样重导出的 `ClockSchedule`、`ClockTickCause`、`ExecutorClockTick`、`ExecutorClockCoalesced`。

## 使用

```ts
import { createClock } from 'dsh-invest-executor-clock';

const clock = createClock(); // 默认 Date.now() + unref 过的 setTimeout

clock.start(
  { kind: 'every', everyMs: 60_000 },
  {
    onTick: async (tick) => { /* loop：一个 tick 开一个 turn，tick.at 是派发时刻 */ },
    onCoalesced: () => { /* 一次 busy episode 只来一次；合并总数在下一 tick 的 coalescedCount */ },
  },
  { lastTickAt: lastCommittedTickAt }, // 只有存在已提交 tick 时才可能补 cause:'restart'
);

clock.requestTick('bar'); // bar 到达；busy 时折进 pending
clock.requestTick();      // manual；busy 时直接丢弃
await clock.stop();       // 先撤 timer、丢弃 pending，再等 active tick，最后 status === 'stopped'
```

`lastTickAt` 的用法就是重启路径：`catchUp !== false` 且 `resolved.nextAfter(lastTickAt) <= now()` 时，只把这一次错过作为 `cause: 'restart'` 派发（`scheduledAt` 是那个错过时刻，`at` 是当前时刻），随后 `nextAt` 从 `now()` 重新算，所以积压不会被逐条回放。不传 `lastTickAt`（或 `catchUp: false`）就完全从 `now()` 开始。

## 不变量

- **一个 timer**：`arm()` 与 `stop()` 都先 `clearTimer()`；不存在两个并发定时器。
- **`at` 由 `max(now(), lastAt + 1)` 决定**，`lastAt` 只在 `onTick` 成功返回后推进。handler 拒绝不推进 `lastAt`，所以在同一毫秒内紧随失败 tick 之后派发的 tick 可能复用同一个 `at` —— 单调性只对成功的 tick 成立。
- **busy 只留一个 pending**：active `onTick` 未结算时，到点的 schedule 与 bar 请求折叠进同一个 pending，`cause` / `scheduledAt` 取最后一次折叠，`coalescedCount` / `barCount` 累加；`manual` 在 busy 时直接丢弃；pending 只在 active tick 结束后派发，`stopping` 中不派发。
- **每个 busy episode 至多一次 `onCoalesced`**，且它的 `pendingCount` 是首次折叠时的计数（当前实现恒为 1）；被合并的总数只在下一 tick 的 `coalescedCount` 里。
- **`start()` 只在 `idle` 时生效**：`running` 时静默返回（不换 schedule、不换 handlers），`stopped` 时抛 `ClockError('stopped')`。`stop()` 幂等且返回同一个 promise；它先清 timer 与 `nextAt`、丢 pending，`status` 在 active tick 结算前保持 `running`，之后进入终态 `stopped`。
- **`stop()` 后 `requestTick` / `start` 都抛 `stopped`**（`stop()` 已被调用但尚未落地时同样抛）；`start()` 之前 `requestTick` 抛 `not-running`。
- **schedule 在 `start()` 里校验**：走 session-format 的严格 parser（未知键、`everyMs` 不在 1000–86400000、空表达式都拒）加 util-time 的 parser；失败抛 `ClockError('invalid-schedule')`，状态不变、不 arm timer。没有未来时刻的规则（例如 `COUNT=1` 已用尽的 RRULE）同样被拒。
- **handler 的异常被吞掉**：`onTick` 拒绝不中断 timer，`onCoalesced` 拒绝不会从 `stop()` 冒出来。错误策略属于 loop。
- **`ClockError` 消息以 code 开头**（`invalid-schedule: ...`、`not-running: ...`、`stopped: ...`），测试按前缀匹配。
- **默认 timer 调 `unref()`**：跑着的 clock 不会把 Node 进程钉住。

## 已知限制与后续

- 没有 `pause` / `resume`，`stopped` 是终态，同一个 clock 不能重启。要「暂停」只能由上层停止派发（不 `requestTick`）或重建 clock；不要顺手给本包加 `pause`。
- `onCoalesced.pendingCount` 不携带合并总数（见上），要总数得等下一 tick。
- `at` 的单调性依赖成功的 tick，跨失败 tick 不保证严格递增。
- 本包不做时区推断：cron 的 `timeZone` 必须是 IANA 名，缺失或非法由 format / util-time 层拒绝；rrule 的时间语义由 `DTSTART` / anchor 决定。
- 不传 `lastTickAt` 时 `every` 以 `now()` 为相位：同一个 `everyMs` 重启后不会自动对齐回旧相位，这是「不逐条回放积压」的代价。

## 开发

```bash
pnpm --filter dsh-invest-executor-clock exec tsc --noEmit -p tsconfig.json
pnpm --filter dsh-invest-executor-clock exec tsc --noEmit -p tsconfig.tests.json
pnpm --filter dsh-invest-executor-clock exec vitest run
```

测试用 `tests/helpers/fake-time.ts` 注入 `now` 与 `ClockTimers`，不使用 Vitest 的 fake timers；`tests/` 一律 import `src/**`。

相关文档：

- spec：[`docs/invest/index.html`](../../../docs/invest/index.html) 的 §06.1（[Turn = clock tick](../../../docs/invest/index.html#loop-turn)）、§11（[`clock/*` 事件组](../../../docs/invest/index.html#log)）、§13.1（[包清单](../../../docs/invest/index.html#packages)）
- plan：[`2026-11-21-invest-executor-08-core-clock.md`](../../../docs/superpowers/plans/2026-11-21-invest-executor-08-core-clock.md)
- 相邻包：[`dsh-invest-executor-loop`](../dsh-invest-executor-loop/src/loop.ts)（消费 tick 并写事件）、[`dsh-invest-executor-session-format`](../../session/dsh-invest-executor-session-format/src/clock.ts)（schedule 与 payload 的类型真源）
