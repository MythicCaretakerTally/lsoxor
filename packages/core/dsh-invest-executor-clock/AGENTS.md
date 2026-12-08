# AGENTS.md — dsh-invest-executor-clock

executor 侧的时钟：把 `ClockSchedule` 与 bar、manual 请求变成 tick，调用方（executor loop）负责开 turn 和写事件。

## 边界

- 只能依赖 `dsh-invest-executor-session-format` 与 `@deepseek-ai/dsh-util-time`；不要 import executor、executor-loop、session、provider 或 `dsh-invest`。依赖方向是 loop → clock，反过来成环。
- 本包不写 `clock/*`、不读 session header、不持有 `tickSeq`、不碰行情与日志。这些改动落在 `dsh-invest-executor-loop` 或 session 层。
- `ClockSchedule` 与 payload 类型的真源是 session-format；重导出时不改名、不放宽。`everyMs` 区间、未知键拒绝、`rrule` 长度上限都在 format 层，本包只把它的错误折成 `ClockError`。
- 时间来源与定时器只走注入端口 `now` / `ClockTimers`；默认实现是 `Date.now` 与 `unref()` 过的 `setTimeout`。测试用 `tests/helpers/fake-time.ts`，不要用真实 timer 或 sleep。

## 不变量

- 一个 clock 一个 timer：`arm()` 与 `stop()` 都先 clear 再设或等。多出来的 timer 会让真实派发与 `nextAt` 脱钩。
- `at = max(now(), lastAt + 1)`，`lastAt` 只在 `onTick` 成功返回后推进。挪动 `lastAt` 的更新点会同时改变「同一毫秒内两次 tick」与「失败后重试」的语义。
- busy 只留一个 pending：`cause` / `scheduledAt` 取最后一次折叠，`coalescedCount` / `barCount` 累加，`manual` 也折叠（丢一次「人点了下单」比多跑一个 tick 昂贵），`stopping` 中不派发。
- `onCoalesced` 每个 busy episode 至多一次，`pendingCount` 是首次折叠时的计数（实现里恒为 1）；合并总数只出现在下一 tick 的 `coalescedCount`。
- `stop()` 幂等且返回同一个 promise；active tick 结算前 `status` 保持 `running`；`stopped` 是终态，`stopped` / `stopping` 下 `start` 与 `requestTick` 都抛 `stopped`。
- schedule 校验必须在改状态、arm timer 之前完成；失败只能抛 `invalid-schedule`，状态留 `idle`，不 arm。没有未来时刻的规则同样如此。
- handler 的拒绝只能被吞：不能冒出 timer，也不能冒出 `stop()`。错误策略属于 loop。
- `ClockError` 码封闭为 `invalid-schedule` / `not-running` / `stopped`，消息以 `code: ` 开头；测试按前缀匹配，改措辞就是破坏契约。
- catch-up 只在 `lastTickAt !== undefined && catchUp !== false` 时发生，且最多派发一个 `cause: 'restart'`；不要把它展开成每个错过时刻一个 tick。

## 改动判据

- 公共出口只从 `src/index.ts` 增加；不要 deep import `src/*`，外部一律走包名。
- 新的重复规则语义（DST、Vixie day 匹配、RRULE 子集、时区推断）属于 util-time，不要在本包手写或用 `Date` 近似。
- 事件形状、payload 字段、新的 `cause` 取值属于 session-format；turn / `tickSeq` / 日志属于 executor-loop；session 生命周期（pause / stop）属于 session 包。
- `pause` / `resume`、per-executor clock、全局 clock 是已拒绝的设计，不是待补功能；要加先改 plan 与 spec。
- 改时序行为时先改或加 `tests/*.spec.ts` 的用例（注入 fake time），再改 `src/`。

## 验证

```bash
pnpm --filter dsh-invest-executor-clock exec tsc --noEmit -p tsconfig.json
pnpm --filter dsh-invest-executor-clock exec tsc --noEmit -p tsconfig.tests.json
pnpm --filter dsh-invest-executor-clock exec vitest run
```

## 相关文档

- spec：`docs/invest/index.html` §06.1（`#loop-turn`）、§11（`#log` 的 `clock/*` 组）、§13.1（`#packages`）
- plan：`docs/superpowers/plans/2026-11-21-invest-executor-08-core-clock.md`
- 相邻包：`packages/core/dsh-invest-executor-loop`（消费 tick、写 `clock/*`）、`packages/session/dsh-invest-executor-session-format`（schedule 与 payload 类型）、`packages/dsh-invest/src/host/trading/executor-session-runtime.ts`（host 侧每 session 建 clock）
