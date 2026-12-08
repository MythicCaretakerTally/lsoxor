# dsh-invest-executor

[English](README.en.md) | 中文

一个执行会话的组合根：`ComposeExecutor` 把多个 provider 提供的 Executor 收进同一个 session，
聚合它们各自的 `actions()`，按 `target` 把提交路由到对应 owner 的 inbox，并让每次执行只经
`pumpOne(authorize)` 这一条路。用它的是装配层（core 插件的装配、loop、Bridge/API）；provider
只实现 `Executor` contract，或者只 import `dsh-invest-executor/contract`。

## 职责

这个包拥有三样东西：**contract**、**per-owner inbox**、**组合**。

- **contract**：`Executor`（per-account worker：`actions()`、`inbox()`、`claim()`、`submit()`、
  `pumpOne(authorize?)`、`close()`，外加只读的 `health`）、`ActionDescriptor` / `ActionCall` /
  `ActionListing` / `ExecutorReceipt` / `AuthorizeDecision` 等类型，以及 variant key
  `executorActionKey`。
- **inbox**：每个 Executor 一份 executor inbox，另加一份 compose inbox。`createExecutorWorker`
  把一个 `execute` 回调包成正式 `Executor`；`nextInboxItem` 是 worker 与 loop 共用的唯一挑选
  规则（先 claimed，再 immediate，再 next-step/inject；pending 的 `next-turn` 永不被挑）。
- **组合**：`createComposeExecutor` 做 `ownActions()` + 各 `executor.actions()` 的变体合并、
  `compose.inbox()` 的唯一聚合读、目标路由、结果记账（每个 `actionId` 只记一次
  `action/result`），以及唯一的事件出口 `append`。`ExecutorRegistry` 按 `(pluginId, kind)`
  管理 factory 与实例。

它不拥有：turn/step 与 clock（[`dsh-invest-executor-loop`](../dsh-invest-executor-loop)、
[`dsh-invest-executor-clock`](../dsh-invest-executor-clock)）、session log 与持久化
（[`dsh-invest-executor-session`](../../session/dsh-invest-executor-session) 与
`session-persistence*`）、投影 fold
（[`dsh-invest-executor-session-projection`](../../session/dsh-invest-executor-session-projection)）、
风险与审批策略（由上层通过 `authorize` 注入）、venue 协议与 paper 撮合（在 provider）。这里没有
LLM、没有策略决策、没有 timer，也不 import 任何 provider。

## 在依赖图中的位置

| 方向 | 包 | 说明 |
|---|---|---|
| 上游 | [`dsh-invest-executor-session-format`](../../session/dsh-invest-executor-session-format) | `ActionTarget`（`compose` 或 `executor` + `accountId`）与 `ExecutorEvent`；`PendingExecutorEvent` = `Omit<ExecutorEvent, 'seq' \| 'time'>` |
| 上游 | [`dsh-invest-executor-session-projection`](../../session/dsh-invest-executor-session-projection) | `InboxItem` 基类型；本包的 `InboxItem` 在它之上加 `owner` |
| 下游 | [`dsh-invest-executor-loop`](../dsh-invest-executor-loop) | 在 clock tick 里 claim compose inbox，对 executor-owned item 调 `pumpOne(authorize)`，用 `nextInboxItem` 给 step 编号 |
| 下游 | [`dsh-invest-executor-bridge`](../../api/dsh-invest-executor-bridge)、[`dsh-invest-executor-api`](../../api/dsh-invest-executor-api) | Bridge 只读 `actions()` / `inbox()` 并调 `submit()`；api 把 view model 投影出去 |
| 下游 | [`packages/dsh-invest`](../../dsh-invest) | 装配层：建 worker、建 Compose、注入同一个 serialized writer 作 `append` |
| 旁路 | provider 包 | 只允许 import `dsh-invest-executor/contract`（仓库测试 `packages/dsh-invest/tests/build/executor-wiring.spec.ts` 守着这条），不得 import Compose runtime |

`package.json` 里只有两个 workspace 依赖：session-format 与 session-projection。没有 provider
依赖，也没有 persistence 依赖；包是 `private: true`，`main` / `types` 直接指向 `src/index.ts`，
没有构建步骤。

## 公共出口

`src/index.ts` 依次 re-export `contract.ts`、`action-set.ts`、`executor-inbox.ts`、`compose.ts`、
`registry.ts`、`subscriptions.ts`。`package.json` 另有 `./contract` 子路径，映射到 `src/contract.ts`，给 provider 用。

**类型与取值集合**：`ExecutorMode`、`ActionActor`、`Admission`、`ClaimableAdmission`、
`ActionOwner`、`RiskClass`、`ActionTarget`（从 session-format re-export）。

**contract 对象**：`ExecutorAccount`、`ActionDescriptor`、`ActionCall`、`ActionListing`、
`ApprovalStamp`、`ApprovalRequest`、`InboxItem`、`AuthorizeDecision`、`PumpAuthorize`、
`ExecutorReceipt`、`Executor`、`ExecutorFactory`、`ExecutorSummary`、`PendingExecutorEvent`、
`ComposeErrorCode`。

**错误**：`ComposeError`（`code` 的取值集合见 `ComposeErrorCode`）、`ActionSetError` /
`ActionSetErrorCode`、`ExecutorRegistryError`。

**key 与目录合并**：`executorActionKey`、`assertActionCallTarget`、`mergeActionSets`、
`ExecutorActionSource`。

**executor inbox 与 worker**：`createExecutorInbox`、`ExecutorInbox`、`InboxOwner`、`ownerOf`、
`restoreInboxItems`、`nextInboxItem`、`createExecutorWorker`、`ExecutorWorkerOptions`。

**compose**：`createComposeExecutor`、`ComposeExecutor`、`ComposeExecutorOptions`、`OwnAction`、
`OwnActionResult`、`actionCallOf`。

**订阅**：`SubscriptionPort`、`createSubscriptionActions`。

**registry**：`ExecutorRegistry`、`ExecutorProviderRegistration`。

关键签名（与源码一致）：

```ts
export function executorActionKey(listing: Pick<ActionListing, 'owner' | 'name' | 'target'>): string;
export function nextInboxItem(items: readonly InboxItem[]): InboxItem | undefined;
export function createExecutorWorker(options: ExecutorWorkerOptions): Executor;
export function createComposeExecutor(options: ComposeExecutorOptions): ComposeExecutor;
export function createSubscriptionActions(port: SubscriptionPort): OwnAction[];

// Executor 上仅有的两个写方法
submit(call: ActionCall): Promise<ExecutorReceipt>;                    // 只入队，status:'queued'
pumpOne(authorize?: PumpAuthorize): Promise<ExecutorReceipt | undefined>; // 唯一执行路径
```

## 使用

```ts
import {
  createComposeExecutor,
  createExecutorWorker,
  type ExecutorAccount,
  type PendingExecutorEvent,
} from 'dsh-invest-executor';

const account: ExecutorAccount = {
  accountId: 'a1', mode: 'paper', venue: 'binance', accountRef: 'vault:binance-paper-01',
};

// Compose 与每个 Executor 必须共用同一个 serialized session writer
const events: PendingExecutorEvent[] = [];
const append = async (event: PendingExecutorEvent): Promise<void> => { events.push(event); };

const executor = createExecutorWorker({
  executorId: 'paper:binance:linear-usdt',
  pluginId: 'binance',
  kind: 'perp',
  account,
  actions: () => [{ name: 'order.place', owner: 'executor', inputSchema: {}, riskClass: 'write' }],
  execute: async () => ({ requestId: 'r1', status: 'accepted', data: { filledQty: 0.02 } }),
  append,
});

const compose = createComposeExecutor({
  ownActions: [{
    descriptor: { name: 'compose.pause', owner: 'compose', inputSchema: {}, riskClass: 'write' },
    execute: async () => ({ status: 'accepted', data: { paused: true } }),
  }],
  executors: [executor],
  append,
});

// 1. 只入队：venue 还没被调用，executor inbox 里多一条 pending
await compose.submit({
  actionId: 'a1', name: 'order.place', actor: 'human', admission: 'next-step',
  target: { kind: 'executor', executorId: 'paper:binance:linear-usdt', accountId: 'a1' },
  args: { symbol: 'BTCUSDT', side: 'buy', qty: '0.02' },
});
// → { actionId: 'a1', status: 'queued' }

// 2. 唯一执行路径；deny / ask 都不会碰 venue
const receipt = await executor.pumpOne(() => ({ outcome: 'allow' }));
// → { requestId: 'req-paper:binance:linear-usdt-a1', actionId: 'a1', status: 'accepted', data: {…} }

// 3. 每个 actionId 只记一次结果
await compose.recordResult('a1', receipt!);
```

## 不变量

- **一个 owner 一份 inbox**。`compose.inbox()` 是唯一聚合读：compose inbox 在前，随后按
  `options.executors` 的顺序拼上各 executor 的 inbox。别处直接读 executor inbox 就是绕过
  Compose。
- **`compose.claim()` 只 claim compose inbox 里的条目**，永不返回 executor-owned item；executor
  的条目只由它自己的 `claim()` / `pumpOne()` 消费。
- **`submit` 只入队**。executor 侧返回
  `{ requestId: 'queued:<actionId>', actionId, status: 'queued' }`；compose 侧返回
  `{ actionId, status: 'queued' }`。两者都不执行。
- **`pumpOne` 是唯一执行路径**：claim 一条（先 claimed，再 immediate，再 next-step/inject）→
  调 `authorize` → 只有 `allow` 才进入 `execute`。`deny` 直接 settle 成 `rejected`
  （`data.code = 'authorize-denied'`）；`ask` 返回 `status: 'pending'`、
  `data.code = 'awaiting-approval'`，item 保持 claimed，且不写任何 `venue/*` 事件。
- **不传 `authorize` 等于放行**（默认 `{ outcome: 'allow' }`）。风险门在上层；这个包不会因为
  缺 `authorize` 而拒绝。
- **pending 的 `next-turn` 永不被 pumpOne 挑中**；只有 turn 开始时的 `claim('next-turn')` 把它
  标成 claimed 才可执行。`claim('next-step')` 会顺带 claim `inject`（compose 与 executor 两侧
  规则相同）。
- **variant key = `owner:name:target`**，compose 的 target 拼成空串，所以形如
  `compose:compose.pause:`。同一个 `order.place` 在两个 executor 上是两个 `actionId`，绝不压平。
- **owner 不对是硬失败**：executor 返回 `owner: 'compose'` 的 descriptor，或 own action 不是
  `owner: 'compose'`，`createComposeExecutor` 抛 `bad-owner`，不会静默改写；空组合、重复
  `executorId`、重复 `accountId` 抛 `invalid-composition`。
- **订阅是 compose-owned action**：`createSubscriptionActions(port)` 提供 `subscribe` /
  `unsubscribe`，两者只接受 `actor: 'agent'` 与非空 `agentSessionId`；参数或归属不合法时返回
  `status: 'rejected'`，`data.code` 为 `bad-actor` / `missing-agent-session` / `bad-args`。
  `port.close()` 返回 `false`（不是该 agent 的订阅或已不存在）时抛
  `ComposeError('unknown-subscription')`；`runOwn` 把结果记成 rejected 并在 `data.code` 保留该 code。
- **每个 `actionId` 只写一条 `action/result`**。第二次 `recordResult` 抛 `unknown-action`；
  `queued` / `pending` 的 receipt 抛 `bad-admission`。
- **所有事件只经一个 `append` sink**。本包不写文件、不 import 持久化；worker 的 `venue/call`、
  `venue/result`、`venue/error` 与 Compose 的 `action/call`、`action/result` 走同一个 writer。
- **restore 只吃 projection 的 pending 行**：`restoreInboxItems` 按 target 过滤、丢掉
  `status: 'settled'` 的行、按 projection 的 `seq` 排序，再按 owner 把 `seq` 重编号成 `1..n`。
  inbox 本身不持久化，也没有 sidecar。
- **`close()` 幂等**：Compose 与 registry 的重复调用拿到同一个 promise，worker 的 `close()`
  只置 `closed`；经 Compose 关闭时每个 executor 只 close 一次。之后
  `submit` / `claim` / `runOwn` / `recordResult` / `append` 抛 `closed`；
  `actions()` / `inbox()` / `executors()` 仍可读。
- **读方法返回的是快照**，每次调用都是新数组。`compose.actions()` / `compose.inbox()` 连数组、
  条目与 `target` 一起冻结；`executor.inbox()` 只冻结条目本身（数组是普通数组）。
- **错误 message 以 code 开头**（`code: detail`），所以 `toThrow('bad-owner')` 是可依赖的断言；
  但 `ActionSetError` 被包成 `ComposeError` 时前缀会出现两层，断言只认 `code`。

## 已知限制与后续

- **没有 fan-out**。一次 `submit` 只进一个 owner 的 inbox；「全部平仓」这类组合动作必须由上层
  显式展开成 N 个带 target 的 child。
- **没有取消**。已入队的 item 只能被 `pumpOne` 消费或被 `close` 放弃——`Executor` 接口上没有
  `cancel`，`claim` 之后也不会退回 pending（`ask` 的 item 保持 claimed）。
- **`recordResult` 只做记账校验**：actionId 已知、receipt 不是 queued/pending、且没记过。它不
  核对 receipt 与 action 的 name/target 是否匹配，那是路由方的责任。
- **`ExecutorRegistry.create(..., restore)` 原样透传**给 factory，不按 target 切分；切分由调用
  方用 `restoreInboxItems(rows, ownerOf(target))` 做。
- **`runOwn(call)` 要求该 `actionId` 已在 compose inbox 里**（先 `submit`、再 `claim`、再
  `runOwn`），否则抛 `unknown-action`。own action 抛错不会穿透：返回 `status: 'rejected'` 并记
  一条 `action/result`；`ComposeError` 的 `code` 留在 `data.code`（同时有 `data.error`），其它
  异常只有 `data.error`。

## 开发

```bash
pnpm --filter dsh-invest-executor exec tsc --noEmit -p tsconfig.json
pnpm --filter dsh-invest-executor exec tsc --noEmit -p tsconfig.tests.json
pnpm --filter dsh-invest-executor exec vitest run
```

测试是 node 环境（`vitest.config.ts` 没有 jsdom），断言的是 inbox 状态、receipt、registry 内容、
事件序列与冻结性，不是日志文本。

- spec：[`docs/invest/index.html`](../../../docs/invest/index.html) §03.5 / §07 / §11
- plan：[`2026-11-21-invest-executor-07-core-executor.md`](../../../docs/superpowers/plans/2026-11-21-invest-executor-07-core-executor.md)
- 相邻包：[clock](../dsh-invest-executor-clock)、[loop](../dsh-invest-executor-loop)、
  [session-format](../../session/dsh-invest-executor-session-format)、
  [session-projection](../../session/dsh-invest-executor-session-projection)、
  [bridge](../../api/dsh-invest-executor-bridge)、[api](../../api/dsh-invest-executor-api)
