# AGENTS.md — dsh-invest-executor-loop

本包是一次 tick 的驱动：由注入的 clock 驱动，拥有 `scheduler/*`、`cycle/start|end`、`risk/assess`、`approval/*`、`error/raised` 与 `action/result`（经 `compose.recordResult`）的写入顺序，以及 BarInbox 与 `MarketObservationPort` 端口类型。

## 边界

- 只能依赖 `dsh-invest-executor`（契约、`ComposeExecutor`、`nextInboxItem`、`actionCallOf`）与 `dsh-invest-executor-clock`（`Clock` 与 tick 类型）。**不要** import provider、session、projection、API、client 或 LLM 包；`MarketObservationPort` 就是唯一的外部行情入口，宿主适配它，loop 不反向认识宿主。
- loop 不是 writer：所有事件必须走 `compose.append()` / `compose.recordResult()`，并且经过本包内的 `write()` 串行链。另外开一条 `void compose.append(...)` 会破坏 `seq` 与 cycle 的原子性。
- `venue/*` 由 executor worker 写；本包不补第二份事实（一次 venue 调用只留 worker 那条记录）。
- `InboxItem` 只能由 `submit`/`claim`/`pumpOne` 产生；本包不得构造 item，也不得替 executor claim。`compose.claim` 只用于 compose 自己的 inbox。

## 不变量

- cycle 只能由 clock 的 `onTick` 打开。加 `onBar` 开 cycle、bar-close 监听、timeframe 去重都是对上游决定的回退。
- 一次 tick 先求值（bars + 行情 + inbox），写自己的 `scheduler/tick`；**空 tick 只有这一行，不开 cycle**。
- 打开 cycle 时不再重复求值：`cycle/start` 之后没有第二个 observe 步；`scheduler/tick.fired` 是求值时刻 inbox 里的可 claim 数。
- `cycle/end` 必须在 `finally` 里写，包括所有 throw 路径；漏掉会让恢复路径补一条 `interrupted`。
- executor 的 pump 顺序是 header 顺序、每个 item 一个动作、直到 `pumpOne` 返回 `undefined`。引入并发 pump 会让 `seq` 与 `recordResult` 的假设失效。
- `stop()` 的顺序不可交换：abort approval signal → `clock.stop()`（等 active tick）→ 等 `scheduler/armed` 写入结算 → `scheduler/stopped`。把 abort 挪到 `clock.stop()` 之后会让等待中的 approval 卡死 cycle，`stop()` 永不 resolve。
- 任何新增失败路径都必须收敛：写 `error/raised { code, scope, retryable, message }`，**不能**让 tick handler reject；message 过 `eventText`（≤200 字符、无控制字符）。
- 时间只能从注入的 `now` 取（`LoopDeps.now`），不要直接 `Date.now()`；超时 stamp 的可断言语义依赖它。
- `LoopError.code` 目前只有 `'stopped'` 一个取值。加新 code 前先看是否有调用方按 code 分支。

## 改动判据

- bar 校验/聚合进 `src/bars.ts`，端口类型与合并规则进 `src/market.ts`，状态机/tick/cycle/risk/approval/stop 进 `src/loop.ts`；`src/index.ts` 只做 re-export，**不要**让它长出逻辑。
- 需要新的日志事件或新的 scheduler 字段时，改动属于 session-format；本包不临时加事件——目录固定为 22 组 / 69 类。
- 需要新的行情字段时，先改 `MarketObservationPort`，再改宿主适配器 `packages/dsh-invest/src/host/trading/market-observation-host.ts`。
- 调用方接线（每 session 一个 clock + 一个 loop、`onBar` 转发、release 顺序）属于 `packages/dsh-invest/src/host/trading/executor-session-runtime.ts`，不要在本包内复制一份 runtime。
- 公共出口只从 `src/index.ts` 增加；不要 deep import `src/*`。上游类型（`InboxItem`、`ApprovalRequest`、`ApprovalStamp`、`AuthorizeDecision`、`ExecutorReceipt`）不从本包转出，需要时让调用方去 `dsh-invest-executor` 取。

## 验证

```bash
pnpm --filter dsh-invest-executor-loop exec tsc --noEmit -p tsconfig.json
pnpm --filter dsh-invest-executor-loop exec tsc --noEmit -p tsconfig.tests.json
pnpm --filter dsh-invest-executor-loop exec vitest run
```

只跑本包的用例，不要跑全仓库测试。断言事件序列、返回值与 cycle 的收口，不要断言日志文案。改了 `package.json` 依赖后从仓库根跑 `pnpm install`。

## 相关文档

- spec：`docs/invest/next.html` §04（触发与调度）、§09（事件目录）、§12（恢复）
- 相邻包：[`dsh-invest-executor`](../dsh-invest-executor)、[`dsh-invest-executor-clock`](../dsh-invest-executor-clock)；宿主接线在 [`packages/dsh-invest`](../../dsh-invest)


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
