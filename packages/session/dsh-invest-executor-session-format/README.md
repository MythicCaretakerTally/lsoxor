# dsh-invest-executor-session-format

[English](README.en.md) | 中文

执行会话的格式层：不可变 header、事件信封、22 组 / 70 条 first-class 事件的封闭目录，以及每个载荷的严格校验。写会话的一方（executor、clock、loop）和读会话的一方（persistence、projection、api）共用这一份 schema。它零依赖（`package.json` 里没有 `dependencies`），不发布、不属于 Cordis 插件、没有 profile 挂载行，直接从 `src/index.ts` 导出，是工作区内联库。

## 职责

它拥有三类事实。

第一是 **header**：`type` / `version` / `executorSessionId` / `createdAt` / `origin` / `clock` / `compose` / `risk` 八个键的封闭形状与严格解析，`compose.executors[]` 每项七个键（`executorId` 沿用 `mode:venue:marketType[:timeframe]`），`clock.schedule` 的 `every` / `cron` / `rrule` 三种形状，以及创建路径上「缺省写 `every`/60000ms」这一条默认（只由 `resolveSessionClock(undefined)` 提供）。

第二是 **事件**：信封 `{ v: 2, seq, at, type, refs?, data, ignorable? }` 的解析、`seq` 从 1 起严格 +1 的连续性断言、22 组 70 类型的封闭注册表。未知一等类型被拒绝；`plugin:` 记录是唯一允许未知 type 的缝，且必须带 `ignorable: true`。

第三是 **载荷**：25 个有专属形状的类型（15 个独立 type 加 `order/*` 的 10 条）的 guard，以及按 type 把这些 guard 路由出去的 `assertExecutorEventData`。其余类型只受信封约束。

它不拥有这些：不解析也不执行 recurrence（cron/rrule 只作为字符串存下）；不持久化、不加锁、不做撕裂尾部恢复（那是 `session-persistence-jsonl`）；不 fold 状态、不算投影（那是 `session-projection`）；不做 type 与 payload 的语义交叉校验（见「已知限制」）；不 import host、React、Node 内置或任何 executor runtime。

失败时怎样：所有校验失败都抛 `SessionFormatError`（`name === 'SessionFormatError'`），`message` 以 `code` 开头，`code` 取自六个封闭值 `invalid-header` / `missing-executors` / `secret-field` / `invalid-event` / `unknown-event` / `sequence`。所以 `toThrow('invalid-header')` 这一类断言是稳定的，日志里也能只看前缀分流。

## 在依赖图中的位置

| 方向 | 包 | 说明 |
|---|---|---|
| 上游 | 无 | `package.json` 没有 `dependencies` / `peerDependencies`，只用 ES2022 内置对象 |
| 下游 | `dsh-invest-executor` | `ExecutorEvent`、`ActionTarget` 类型 |
| 下游 | `dsh-invest-executor-clock` | `parseClockSchedule` 与 clock 相关类型 |
| 下游 | `dsh-invest-executor-session` | `parseExecutorSessionHeader`、`assertEventSequence`、`assertActionCall`、`SessionFormatError` |
| 下游 | `dsh-invest-executor-session-persistence` | header / event 类型 |
| 下游 | `dsh-invest-executor-session-persistence-jsonl` | `parseExecutorSessionHeader`、`parseExecutorEvent`、`assertEventSequence` |
| 下游 | `dsh-invest-executor-session-projection` | event 类型与 `ActionTarget` / `ClockSchedule` / `ClockTickCause` |
| 下游 | `dsh-invest-executor-session-title` | header / event 类型 |
| 下游 | `dsh-invest-executor-api` | `groupOf` 与 event / header 类型 |
| 下游 | `dsh-invest`（核心） | header、event、`ExecutorOrderStatus` 等类型 |

两条 import 规则：下游一律从包名 `dsh-invest-executor-session-format` 取东西；`exports` 只声明 `"."`，不要 deep import `src/*`。这既是为了不让某个包的内部文件变成事实上的公共 API，也是为了让 schema 的版本只有一个出处。

JSONL reader（`session-persistence-jsonl`）解析 header 用 `parseExecutorSessionHeader`，逐行用 `parseExecutorEvent` + `assertEventSequence`，但不调 `assertExecutorEventData`。这是刻意的：更严的 guard 不能让历史日志变得读不出来。

## 公共出口

### 错误与无损 JSON

```ts
export type SessionFormatErrorCode =
  | 'invalid-header'
  | 'missing-executors'
  | 'secret-field'
  | 'invalid-event'
  | 'unknown-event'
  | 'sequence';

export class SessionFormatError extends Error {
  readonly code: SessionFormatErrorCode;
  constructor(code: SessionFormatErrorCode, detail: string, options?: ErrorOptions)
}

export function assertLosslessJson(
  value: unknown,
  code: SessionFormatErrorCode = 'invalid-event',
  path = '$',
): void;
export function cloneLosslessJson<T>(value: T): T;
```

`assertLosslessJson` 失败时报告失败路径（例如 `invalid-header: $.risk.limits.fn`）。

### clock 调度

```ts
export const DEFAULT_CLOCK_EVERY_MS = 60_000;

export type ClockSchedule =
  | { readonly kind: 'every'; readonly everyMs: number }
  | { readonly kind: 'cron'; readonly expression: string; readonly timeZone: string }
  | { readonly kind: 'rrule'; readonly rrule: string };

export interface ExecutorSessionClock {
  readonly schedule: ClockSchedule;
}

export function parseClockSchedule(value: unknown): ClockSchedule;
export function resolveClockSchedule(value?: unknown): ClockSchedule;
export function parseSessionClock(value: unknown): ExecutorSessionClock;
export function resolveSessionClock(value?: unknown): ExecutorSessionClock;
```

`parse*` 不补默认；只有 `resolve*(undefined)` 补 `every`/60000ms。

### header

```ts
export interface ComposedExecutorRef {
  readonly executorId: string;
  readonly pluginId: string;
  readonly kind: string;
  readonly mode: 'paper' | 'live';
  readonly accountId: string;
  readonly venue: string;
  readonly accountRef: string;
}

export interface ExecutorSessionHeader {
  readonly type: 'executor-session';
  readonly version: 1;
  readonly executorSessionId: string;
  readonly createdAt: number;
  readonly origin: 'agent' | 'human';
  readonly clock: ExecutorSessionClock;
  readonly compose: { readonly executors: readonly ComposedExecutorRef[] };
  readonly risk: { readonly mode: string; readonly limits: Record<string, unknown> };
}

export function parseExecutorSessionHeader(value: unknown): ExecutorSessionHeader;
export function assertHeaderSequence(header: ExecutorSessionHeader): void;
```

### 事件目录与信封

```ts
export const EXECUTOR_EVENT_GROUPS = [
  'session', 'link', 'turn', 'step', 'clock', 'market', 'action', 'risk', 'venue',
  'order', 'fill', 'position', 'account', 'reconcile', 'error', 'title',
] as const;

export const EXECUTOR_EVENT_TYPES = [/* 70 条，顺序即 spec 的分类树顺序 */] as const;

export function groupOf(type: ExecutorEventType): ExecutorEventGroup;
export function isExecutorEventType(value: string): value is ExecutorEventType;

export type PluginRecordType = `plugin:${string}`;

export interface ExecutorEvent {
  seq: number;
  time: number;
  type: ExecutorEventType | PluginRecordType;
  data: unknown;
  ignorable?: true;
}

export function parseExecutorEvent(value: unknown): ExecutorEvent;
export function assertEventSequence(events: readonly ExecutorEvent[]): void;
```

`EXECUTOR_EVENT_TYPES` 里 `clock` 恰好四条：`clock/started`、`clock/tick`、`clock/coalesced`、`clock/stopped`。

### 载荷类型与 guard

`payloads.ts`：

```ts
export type ActionTarget =
  | { readonly kind: 'compose' }
  | { readonly kind: 'executor'; readonly executorId: string; readonly accountId: string };

export function assertActionCall(value: unknown): asserts value is ExecutorActionCall;
export function assertActionResult(value: unknown): asserts value is ExecutorActionResult;
export function assertOrderEvent(value: unknown): asserts value is ExecutorOrderEvent;
export function assertFillEvent(value: unknown): asserts value is ExecutorFillEvent;
export function assertReconcileResolved(value: unknown): asserts value is ReconcileResolved;
```

同文件导出的类型：`ExecutorActionCall`、`ExecutorApproval`、`ExecutorActionResult`、`ExecutorOrderStatus`、`ExecutorOrderEvent`、`ExecutorFillEvent`、`ReconcileResolved`。

`payloads-clock.ts`：`ClockTickCause`、`ExecutorClockStarted`、`ExecutorClockTick`、`ExecutorClockCoalesced`、`ExecutorClockStopped`，以及 `assertClockStarted` / `assertClockTick` / `assertClockCoalesced` / `assertClockStopped`（都是 `asserts value is` 谓词）。

`payloads-market.ts`：`assertMarketBar`、`assertVenueCall`、`assertRiskAssess`、`assertErrorEvent`、`assertTitleEvent`、`assertSessionEvent`、`assertLinkEvent`、`assertTurnEvent`、`assertStepEvent`、`assertPositionSnapshot`、`assertAccountSnapshot`。这一组只做断言、不返回、不构造对象。

### dispatch

```ts
export function assertExecutorEventData(event: ExecutorEvent): void;
```

| type | guard |
|---|---|
| `action/call` | `assertActionCall` |
| `action/result` | `assertActionResult` |
| `order/*`（10 条） | `assertOrderEvent` |
| `fill/fill` | `assertFillEvent` |
| `reconcile/resolved` | `assertReconcileResolved` |
| `clock/started` / `clock/tick` / `clock/coalesced` / `clock/stopped` | 对应 clock guard |
| `market/bar` | `assertMarketBar` |
| `venue/call` | `assertVenueCall` |
| `risk/assess` | `assertRiskAssess` |
| `error/error` | `assertErrorEvent` |
| `title/title` | `assertTitleEvent` |
| `position/snapshot` / `account/snapshot` | 对应 snapshot guard |

其余 type 直接返回。想让 `session/*`、`link/*`、`turn/*`、`step/*` 走它们自己的 guard，必须由调用方显式调用。

## 使用

下面这段取自 `tests/public-surface.spec.ts` 的端到端用例（事件减到两条），能看出输入输出：header 与事件都是普通对象，解析结果是冻结的独立副本。

```ts
import {
  assertEventSequence,
  assertExecutorEventData,
  parseExecutorEvent,
  parseExecutorSessionHeader,
} from 'dsh-invest-executor-session-format';

const header = parseExecutorSessionHeader({
  type: 'executor-session', version: 1, executorSessionId: 'es_1', createdAt: 1762596180000,
  origin: 'human',
  clock: { schedule: { kind: 'every', everyMs: 60_000 } },
  compose: { executors: [{
    executorId: 'paper:binance:linear-usdt', pluginId: 'binance', kind: 'perp', mode: 'paper',
    accountId: 'a1', venue: 'binance', accountRef: 'vault:binance-paper-01',
  }] },
  risk: { mode: 'human-approval', limits: {} },
});

const events = [
  { seq: 1, time: 1, type: 'session/created', data: {} },
  { seq: 2, time: 2, type: 'clock/tick', data: {
    at: 60_000, scheduledAt: 60_000, cause: 'schedule', coalescedCount: 0, barCount: 0,
  } },
].map(parseExecutorEvent);

assertEventSequence(events);
for (const event of events) assertExecutorEventData(event);

header.clock.schedule; // { kind: 'every', everyMs: 60000 }，已冻结
```

创建路径上通常先落默认调度，再写 header：

```ts
import { resolveSessionClock } from 'dsh-invest-executor-session-format';

resolveSessionClock(undefined);
// { schedule: { kind: 'every', everyMs: 60000 } }，已冻结
```

## 不变量

- header 的顶层键是封闭的八个，`compose` 只有 `executors`，`risk` 只有 `mode` + `limits`；多一个键、拼错一个键都抛 `invalid-header`，不做「忽略未知字段」的前向兼容。
- `parseExecutorSessionHeader` 不补默认：缺 `clock`、缺 `clock.schedule`、缺 `compose.executors` 一律拒绝（后者是 `missing-executors`）。默认值只出现在 `resolveClockSchedule(undefined)` / `resolveSessionClock(undefined)`。
- header 内任何层级的键名命中 `/secret|token|api[_-]?key|password|passphrase|private[_-]?key|credential|authorization|cookie/i` 就抛 `secret-field`。这条扫描先于未知键检查。
- `compose.executors` 允许 1..64 项；`executorId` 与 `accountId` 各自在 header 内唯一。
- 返回的 header 是深拷贝 + 冻结：header 自身、`clock`、`clock.schedule`、每个 executor、`executors` 数组、`compose`、`risk`、`risk.limits` 都被 `Object.freeze`。`limits` 内部的嵌套对象只被深拷贝，不递归冻结。
- 字符串上限：`executorSessionId` 512 字符，其余 header 字符串 200，cron `expression` 200，`timeZone` 100，`rrule` 2000。header 字符串拒绝控制字符（`\u0000-\u001f`）；`rrule` 例外地允许 `\t`、`\n`、`\r`（它是可两行的字符串）。
- `everyMs` 必须是 1000..86400000 之间的安全整数；`createdAt`、`time` 是非负安全整数；`seq` 从 1 起、严格 +1。
- `ignorable` 的两条相反规则同时成立：一等事件带 `ignorable` 即拒绝；`plugin:` 记录不带 `ignorable: true` 也拒绝，且后缀不能为空。
- 所有 `data` 必须能无损经过 JSON：`undefined`、函数、symbol、bigint、`NaN` / `Infinity`、稀疏数组、类实例、循环引用全部拒绝。
- `turn/start` 不携带 `bars` 或 `cause`；`trigger` 只能是 `{ kind: 'clock', tickSeq }`。cause 与计数只在 `clock/tick` 上。
- clock 载荷用 exact-keys：`clock/coalesced` 只接受 `schedule|bar` 且 `pendingCount >= 1`；`clock/tick` 的 `cause` 是四值；`clock/stopped` 只有 `reason`。
- `order/unknown` 是合法状态，只有 `order/reconciled` 关闭它；guard 不会凭空造出一个 `done`。
- `assertExecutorEventData` 只覆盖上表那 25 个 type。它对某个 type 沉默，不代表那个 `data` 合法。

## 已知限制与后续

- **dispatch 的覆盖面是刻意的子集**：`session/*`、`link/*`、`turn/*`、`step/*`、`action/rejected`、`risk/kill-switch`、`venue/result`、`venue/error`、`market/stream/*`、`market/observation`、`market/gap`、以及 `reconcile/*` 中除 `resolved` 外的四条都不会被 `assertExecutorEventData` 校验。需要这些形状时自己调对应 guard。
- **不做语义交叉校验**：`{ type: 'order/ack', data: { executorId: 'e', accountId: 'a', mode: 'paper', clientOrderId: 'c', status: 'filled' } }` 会通过（`assertOrderEvent` 只检查 `status` 属于封闭集合，不与信封 type 对照）；`clock/tick` 里 `cause: 'restart'` 配 `barCount: 5` 也通过，两者不耦合。这类一致性属于 projection / lint。
- **不评估时间**：`clock/started.nextAt` 只校验「非负安全整数」，不与 schedule 求值比对；`turn/start.trigger.tickSeq` 是否真存在于同一份日志，也不在格式层（plan 明确留给 projection/lint）。
- **`risk.limits` 是不透明对象**：只校验「是 plain object 且 lossless JSON」，里面的限额字段由 risk 一侧解释。
- **`assertStepEvent` 不校验 `turn` / `step` 的取值**：只允许它们出现，字段值的类型留给调用方。

## 开发

```bash
pnpm --filter dsh-invest-executor-session-format exec tsc --noEmit -p tsconfig.json
pnpm --filter dsh-invest-executor-session-format exec tsc --noEmit -p tsconfig.tests.json
pnpm --filter dsh-invest-executor-session-format exec vitest run
```

- spec：[`docs/invest/index.html` §08](../../../docs/invest/index.html)（8.1 header 与事件信封、8.2 事件目录）
- plan：[`2026-11-21-invest-executor-01-session-format.md`](../../../docs/superpowers/plans/2026-11-21-invest-executor-01-session-format.md)
- 相邻包：`dsh-invest-executor-session`（[目录](../dsh-invest-executor-session)）、`dsh-invest-executor-session-persistence-jsonl`（[目录](../dsh-invest-executor-session-persistence-jsonl)）、`dsh-invest-executor-session-projection`（[目录](../dsh-invest-executor-session-projection)）、`dsh-invest-executor-clock`（[目录](../../core/dsh-invest-executor-clock)）
