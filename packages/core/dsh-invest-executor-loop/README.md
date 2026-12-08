# dsh-invest-executor-loop

[English](README.en.md) | 中文

一个 executor session 的 tick 循环：clock 每给一个 tick 先求值（bar 聚合 + 行情快照 + inbox），空 tick 只写一行；有活时才开 cycle，跑 Compose 自己的 action，再逐个 `pumpOne(authorize)` 每个 Executor 的 inbox。它不决策，只按 clock 的节奏把已经提交的 action 推过 risk/approval 并落到 venue。

## 职责

它拥有四件事：**scheduler/cycle 的括号**（`scheduler/tick` → 有活时 `cycle/start` → action → `cycle/end`）、**BarInbox**（按 `venue|instrument|timeframe` 聚合的内存收件箱）、**`MarketObservationPort` 这个端口**（由宿主实现，loop 只负责调用与挑选）、以及 **dispatch**（谁 claim 哪个 item、按什么顺序 `pumpOne`）。它还拥有 stop 的收尾顺序与 `LoopError`。

它不拥有：调度本身（timer、schedule 解析、busy 合并都在 `dsh-invest-executor-clock`）、inbox 与 claim 语义（`dsh-invest-executor` 的 ComposeExecutor/Executor）、`venue/*` 事件（只有 executor worker 知道调用何时开始）、以及任何 provider 协议、bar close 检测、strategy 决策或 LLM。

失败一律就地收敛，不把异常漏给 clock：行情端口抛错写 `error/raised { code: 'market-observe-error', retryable: true }`，保留已 drain 的 bar 聚合，本 cycle 仍照常跑；executor 抛错写 `error/raised { code: 'executor-pump-error', retryable: true }` 并结束该 executor 的 pump；`pumpOne` 返回 `queued` 视为契约违规，写 `executor-not-pumped`；业务拒绝不是错误，正常写 `action/result`。tick handler 本身永不 reject。

## 在依赖图中的位置

| 方向 | 包 | 说明 |
|---|---|---|
| 上游 | [`dsh-invest-executor`](../dsh-invest-executor) | `ComposeExecutor` / `Executor` 契约、`InboxItem`、`PumpAuthorize`、`nextInboxItem`、`actionCallOf` |
| 上游 | [`dsh-invest-executor-clock`](../dsh-invest-executor-clock) | `Clock`、`ClockHandlers`、`ClockSchedule`，以及它转出的 tick/coalesced 类型 |
| 下游 | [`packages/dsh-invest`](../../dsh-invest) 的 host trading runtime | 每 session 建一个 clock + 一个 loop（`src/host/trading/executor-session-runtime.ts`），并实现 `MarketObservationPort`（`src/host/trading/market-observation-host.ts`） |

它不 import 任何 provider、session、projection、API、client 或 LLM 包。`MarketObservationPort` 定义在这里、由宿主适配——这是它唯一的外部数据入口。

## 公共出口

`src/index.ts` 只是三条 `export *`，没有逻辑。

状态机与组装：

```ts
export type LoopStatus = 'idle' | 'running' | 'stopped';
export type TurnReason = 'completed' | 'heartbeat' | 'denied' | 'error' | 'pending' | 'interrupted';
export type StepStatus = 'ok' | 'denied' | 'error' | 'pending';
export function createExecutorLoop(deps: LoopDeps): ExecutorLoop;
export class LoopError extends Error {
  readonly code: 'stopped';
  constructor(code: 'stopped', detail: string);
}
```

`ExecutorLoop` 的五个成员与 `LoopStartOptions`：

```ts
export interface ExecutorLoop {
  readonly status: LoopStatus;
  start(schedule: ClockSchedule, options?: LoopStartOptions): void;
  onBar(bar: InboundBar): boolean;
  stop(reason?: string): Promise<void>;
  inbox(): readonly BarAggregate[];
}
export interface LoopStartOptions {
  readonly catchUp?: boolean;
  readonly lastTickAt?: number;
  readonly tickSeq?: number;
}
```

门禁：`RiskDecision`、`RiskGate`、`ApprovalGate`，以及 `LoopDeps`（`compose`、`clock` 必填，`now` / `observation` / `series` / `authorize` / `risk` / `approval` 可选）。

bar 聚合：`InboundBar`、`BarAggregate`、`BarInbox`、`barKey`、`createBarInbox`。

行情观察：`MarketSeries`、`MarketQuote`、`MarketObservationPort`、`MarketObservation`、`observationKey`、`mergeObservation`。

⚠️ `InboxItem`、`ApprovalRequest`、`ApprovalStamp`、`AuthorizeDecision`、`ExecutorReceipt` 只出现在签名里，**不从本包转出**；写 `risk` / `approval` 门禁时从 `dsh-invest-executor` import。

## 使用

```ts
import { createClock } from 'dsh-invest-executor-clock';
import { createExecutorLoop } from 'dsh-invest-executor-loop';

// compose 由 dsh-invest-executor 装配；它的 append 与每个 executor worker 的 append 必须是同一个串行 writer。
const clock = createClock();
const loop = createExecutorLoop({
  compose,
  clock,
  now: () => Date.now(),
  series: () => [{ venue: 'binance', instrument: 'BTCUSDT', timeframe: '1m' }],
  observation: marketObservationPort,
  risk: () => ({ verdict: 'allow' }),
});

loop.start({ kind: 'every', everyMs: 60_000 }, { lastTickAt: projected.lastTickAt, tickSeq: projected.tickSeq });
loop.onBar({ venue: 'binance', instrument: 'BTCUSDT', timeframe: '1m', time: 60_000, open: 100, high: 103, low: 99, close: 102, volume: 2 });
// 下一个 tick 依次写：scheduler/tick →（有活时）cycle/start → action/* → cycle/end
await loop.stop('session-closed');
```

`onBar` 返回 `true` 表示 bar 已入聚合且已向 clock 请求 tick；`inbox()` 是当前未 drain 的聚合快照（只读、冻结）。

## 不变量

- **一个 tick 一次求值。** `onBar` 从不直接开 cycle，只 `requestTick('bar')`；没有 bar-close 监听、没有 timeframe 去重。
- `scheduler/tick` 逐字段与 tick payload 同形（`at` / `scheduledAt` / `cause` / `evaluated` / `fired`）；空 tick 只有这一行，不开 cycle。
- 开 cycle 时不再重复求值：`cycle/start` 带 `{ cycleId, stimulus }`，`stimulus.tickSeq` 与本次 tick 同号。
- BarInbox 每 tick 恰好 drain 一次；非法 bar 被丢弃且不计数（时间必须是非负安全整数，OHLC 必须有限且 > 0，`high >= low`，volume 有限且 ≥ 0）。bar 与 executor inbox 都只在内存里。
- 只保留**自己问过**的 series 的 quote，且 `last` 必须有限；其余 quote 直接丢。
- **claim 顺序固定**：cycle 内先 `compose.claim('next-turn')`，再按 header 顺序对每个 executor `claim('next-turn')`；然后跑 compose 自己的 `immediate` 与 `next-step`；最后按 header 顺序逐个 pump executor。executor 的 item 绝不由 `compose.claim` 认领。
- 对每个 executor 顺序调 `pumpOne` 直到返回 `undefined`，没有跨 executor 并发。
- risk/approval 永远在 Executor 之上：只把**一个** `authorize` 传进 `pumpOne`。`deny` → 拒绝；`ask` 写 `approval/request` 后返回 `defer`，item 放回 pending，cycle 以 `blocked` 结束；裁决后写 `approval/decided` 并 `wake()` 一次，新 cycle 消费 stamp。没有 gate 时当场按 timeout 拒绝。
- cycle reason 优先级：`interrupted`（stop）> `error` > `denied` > `blocked` > `heartbeat` > `completed`。
- 所有写（`compose.append` 与 `compose.recordResult`）串在同一条 promise 链上，所以 `seq` 顺序等于 loop 的顺序，`scheduler/coalesced` 不会插进半个 cycle。
- `stop(reason)` 幂等且返回同一个 promise：先 abort approval signal，再 `clock.stop()`（等 active tick），撤回未决审批，然后写 `scheduler/stopped { reason }`。停止后 `start` 抛 `LoopError`，`onBar` 返回 `false`，迟到的 tick 不开 cycle。
- 事件所有权：本包只写 `scheduler/*`、`cycle/start|end`、`risk/assess`、`approval/*`、`error/raised`，以及经 `compose.recordResult()` 的 `action/result`。`venue/*` 由 executor worker 写。

## 已知限制与后续

- BarInbox 与 executor inbox 都不持久化：重启后只由 projection 的 pending 行重建，未消费的 bar 丢失。
- 同一 session 只有一个活动 cycle；busy 期间到达的 bar 由 clock 合并，本包不会并发处理两个 tick。
- 没有跨 executor 并发（设计选择，不是缺口）：executor 按 header 顺序串行 pump。
- `LoopError.code` 只有 `'stopped'` 一个取值。`start()` 遇到「clock 没有下一次触发」也抛 `LoopError { code: 'stopped' }`，但那时状态仍停在 `idle`；调用方不能只靠 code 判断 loop 是否已经停止。

暂无其他已知的、会影响调用方的限制。

## 开发

```bash
pnpm --filter dsh-invest-executor-loop exec tsc --noEmit -p tsconfig.json
pnpm --filter dsh-invest-executor-loop exec tsc --noEmit -p tsconfig.tests.json
pnpm --filter dsh-invest-executor-loop exec vitest run
```

测试就在本包 `tests/`，全部 import `src/**`（不需要先构建）；`tests/helpers/fake-clock.ts` 与 `tests/helpers/fake-compose.ts` 是真实 clock/ComposeExecutor 之上的替身。

相关文档：spec 的 [§06 ComposeExecutor Loop](../../../docs/invest/index.html#loop)；本包的 plan 是 [`2026-11-21-invest-executor-08-core-executor-loop.md`](../../../docs/superpowers/plans/2026-11-21-invest-executor-08-core-executor-loop.md)；相邻包 [`dsh-invest-executor`](../dsh-invest-executor) 与 [`dsh-invest-executor-clock`](../dsh-invest-executor-clock)。
