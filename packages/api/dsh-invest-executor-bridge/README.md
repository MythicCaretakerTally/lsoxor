# dsh-invest-executor-bridge

[English](README.en.md) | 中文

Bridge：agent tool / human UI 与 `ComposeExecutor` 之间唯一的外部适配层。它把 compose 的三次调用包装成 `listActions()` / `submit()` / `inbox()`，并把所有失败折成稳定的 `BridgeResult`。

## 职责

它拥有三件事：

1. **`listActions()`** —— 把 `compose.actions()` 的聚合目录复制成冻结快照：`ownActions()` 与每个 executor 的 actions 的 union，顺序与 compose 给出的一致；同一个 `order.place` 在不同 executor/品种上的 variant 原样保留，不去重、不压平、不补。
2. **`submit(call)`** —— 校验传输形状（target 是否存在、kind 是否认识、executor target 的两个 id 是否非空），通过后把**同一个** `ActionCall` 对象引用交给 `compose.submit`；成功返回 `{ ok: true, actionId, status: 'queued' }`，失败返回 `{ ok: false, code, message }`，异常永不外泄。
3. **`inbox()`** —— 把 `compose.inbox()` 的聚合读（compose inbox 在前、各 executor inbox 按 header 顺序）复制成冻结快照；`owner` / `target` / `status` / `admission` 原样穿过。

它不拥有：action registry（没有第二份 action 列表）、路由决策（哪个 inbox 收到 call 由 Compose 按 target 决定）、claim / pump / 执行、日志写入、投影、provider 协议、账户选择。它不读 executor 的 inbox，也不 import provider、session、loop、projection 或 API 包。

失败时它只回答两件事：code 与固定文案。`foreign-target` / `unknown-action` / `bad-admission` / `closed` 按 compose 的 code 直通；其余一切（包括 compose 抛出的 `missing-target`、`duplicate`、`bad-owner`、`invalid-composition`，以及任何非 compose 形状的异常）都折成 `rejected` / `submit failed`。`submit()` 永远 resolve，不 reject。

## 在依赖图中的位置

| 方向 | 包 | 说明 |
|---|---|---|
| 上游 | [`dsh-invest-executor`](../../core/dsh-invest-executor) | 只 `import type`：`ComposeExecutor`、`ActionCall`、`ActionListing`、`ActionTarget`、`InboxItem` |
| 下游 | [`dsh-invest-executor-api`](../dsh-invest-executor-api) | 只 `import type` `ExecutorBridge`、`BridgeResult`，用于 `submit` 返回值与 view model |
| 下游 | [`packages/dsh-invest`](../../dsh-invest) | host trading 接线为每个 session 建一个 Bridge（`createExecutorBridge(compose)`）；compose 不存在时用本地空桥，不经过本包 |

`package.json` 里只有一个 workspace 依赖 `dsh-invest-executor`。本包不是 Cordis 插件、不发布、没有构建产物：`main` / `types` / `exports` 都直接指向 `./src/index.ts`。

## 公共出口

`src/index.ts` 只有 `export * from './bridge.ts';`，因此出口就是下面四个名字。

```ts
export type BridgeErrorCode = 'missing-target' | 'foreign-target' | 'unknown-action' | 'bad-admission' | 'rejected' | 'closed';

export type BridgeResult =
  | { readonly ok: true; readonly actionId: string; readonly status: 'queued' }
  | { readonly ok: false; readonly code: BridgeErrorCode; readonly message: string };

export interface ExecutorBridge {
  listActions(): readonly ActionListing[];
  submit(call: ActionCall): Promise<BridgeResult>;
  inbox(): readonly InboxItem[];
}

export function createExecutorBridge(compose: ComposeExecutor): ExecutorBridge;
```

`BridgeErrorCode` 与固定文案（`submit` 失败时原样返回，不含 compose 的异常文案）：

| code | message |
|---|---|
| `missing-target` | `target is required` |
| `foreign-target` | `target is not routed by this compose` |
| `unknown-action` | `action is not exposed by this compose` |
| `bad-admission` | `admission is not accepted` |
| `rejected` | `submit failed` |
| `closed` | `compose is closed` |

## 使用

```ts
import { createExecutorBridge } from 'dsh-invest-executor-bridge';

// compose 由 dsh-invest-executor 装配，每个 executor session 一个。
const bridge = createExecutorBridge(compose);

const actions = bridge.listActions();
// 同一 action 的两个 variant 都在，target 各指自己的 executor/account：
// executor:order.place:paper:binance:linear-usdt:a1
// executor:order.place:paper:binance:spot:a2

const result = await bridge.submit({
  actionId: 'a1',
  name: 'order.place',
  actor: 'human',
  admission: 'next-step',
  target: { kind: 'executor', executorId: 'paper:binance:linear-usdt', accountId: 'a1' },
  args: {},
});
// { ok: true, actionId: 'a1', status: 'queued' }

const queued = bridge.inbox();
// [{ actionId: 'a1', name: 'order.place', owner: 'executor', target: { kind: 'executor', ... },
//    status: 'pending', ... }]
```

被拒的调用在 `compose.submit` 之前就返回，compose 的提交记录不增长：

```ts
await bridge.submit({ ...call, target: { kind: 'host' } as never });
// { ok: false, code: 'foreign-target', message: 'target is not routed by this compose' }

await bridge.submit({ ...call, target: undefined as never });
// { ok: false, code: 'missing-target', message: 'target is required' }
```

一次成功只代表「已排队」，不代表已执行。执行由 Compose/Executor 的 claim 与 `pumpOne` 推进。

## 不变量

- **target 优先于一切。** 缺失 / `null` / executor target 的 `executorId` 或 `accountId` 为空 → `missing-target`；kind 不是 `compose` 或 `executor` → `foreign-target`。两条都在 `compose.submit` 之前返回。Bridge 永远不自动挑第一个 executor。
- **`submit` 只读 `call.target`。** `name` / `args` / `admission` / `rationale` 归 Compose 校验；在本包加 action 白名单或参数校验会变成第二份 schema。
- **`call` 原对象透传。** 不改写 args、不补 target、不 clone；测试用引用相等（`compose.submits[0]` 就是传进去的 `action`）钉住这条。
- **成功结果里的 `status` 是字面量 `'queued'`。** 它不是 `compose.submit` 返回值的透传（Compose 本来也只回 `{ actionId, status: 'queued' }`），本包只取 `actionId`。
- **错误映射按字符串 code 结构判定**（`typeof value === 'object' && 'code' in value && typeof code === 'string'`），不用 `instanceof`：跨包错误对象不共享类身份。`duplicate` / `bad-owner` / `invalid-composition` 与 compose 抛出的 `missing-target` 都映射成 `rejected`；异常 `message` 永不进入结果。
- **`listActions()` 与 `inbox()` 每次调用都新建数组，并冻结数组、每个 item 与 `target`。** 它们是快照，不是活视图；不要缓存后在调用间复用。
- **`inbox()` 顺序就是 `compose.inbox()` 顺序**（compose inbox 在前，各 executor inbox 按 compose 的 header 顺序；本包不改顺序）。不排序、不去重、不按 owner 过滤、不合并投影行。
- **只调 `compose.actions()` / `compose.submit()` / `compose.inbox()`。** `compose.executors()`、`executorOf()` 与任何 executor 方法出现在这里就是多了一条读取路径。

## 已知限制与后续

- 一次 `submit` 只证明「已排队」，不等待执行结果；回执与终态要从投影或后续 `inbox()` 读，本包不跟踪。
- 存在性校验只到「id 非空」，不校验 `(executorId, accountId)` 是否真在这个 compose 里——那是 `compose.submit` 的 `foreign-target`。
- 返回值被冻结，调用方改不了；它也不会回写 compose，所以想让 UI 看到更新必须重新调用 `listActions()` / `inbox()`。
- 没有分页或增量：`inbox()` 每次读全量聚合，读取频率由调用方决定。

## 开发

```bash
pnpm --filter dsh-invest-executor-bridge exec tsc --noEmit -p tsconfig.json
pnpm --filter dsh-invest-executor-bridge exec tsc --noEmit -p tsconfig.tests.json
pnpm --filter dsh-invest-executor-bridge exec vitest run
```

测试就在本包 `tests/`，全部 import `src/**`（不需要先构建）；`tests/helpers/fake-compose.ts` 是一个带 compose inbox、per-executor inbox 与可配置 `submit` 失败的 `ComposeExecutor` 替身。

相关文档：spec 的 [§03.5.4 ComposeExecutor](../../../docs/invest/index.html#model-compose)、[§07 Action 与插件](../../../docs/invest/index.html#actions)、[§11.2 I9](../../../docs/invest/index.html#objects)、[§13.1 包目录](../../../docs/invest/index.html#packages)；本包的 plan 是 [`2026-11-21-invest-executor-09-api-bridge.md`](../../../docs/superpowers/plans/2026-11-21-invest-executor-09-api-bridge.md)；相邻包 [`dsh-invest-executor`](../../core/dsh-invest-executor) 与 [`dsh-invest-executor-api`](../dsh-invest-executor-api)。
