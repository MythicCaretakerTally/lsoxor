# dsh-invest-executor-session-projection

执行会话日志 → `ExecutorSessionSnapshot` 的纯 fold 层。日志是唯一权威；本包不持有状态、不写文件、不做 IO。

## 公共出口

```ts
export function projectExecutorSession(events: readonly ExecutorEvent[]): ExecutorSessionSnapshot;
export type {
  ExecutorSessionSnapshot, ExecutorSessionState,
  Subscription, Approval, Reconcile, Order, Fill, Book, Inject, InjectSource,
} from './types.ts';
```

`ExecutorSessionSnapshot`：

```ts
{
  asOfSeq, state, title?, agents,
  subscriptions, approvals, reconcile,
  orders, fills, book?, injects,
}
```

- `state` 由 `dsh-invest-executor-session` 的 `reduceExecutorSessionState` 折叠；本包不自己拼状态。
- 每行派生对象记自己的 `asOfSeq`：它是「最后一个被应用事件的 seq」。
- `orders` / `fills` 在出口是普通对象（内部 Map → `Object.fromEntries`），`__proto__` 这类 id 也是自有键。

## 折法要点

| 组 | 规则 |
|---|---|
| `session/*` | 状态机折叠；终态之后不再改状态 |
| `link/agent-*` | 打开集合；`closed` 只删一个；`agents` 只由这一组改 |
| `action/call` | 全部 action 事实；`subscribe` 额外开一行 pending 订阅 |
| `action/result` / `action/rejected` | accepted 把订阅落成 open；失败撤回 pending 行 |
| `approval/*` | 按 `approvalId` 一请求一裁决 |
| `order/*` | 按 `clientOrderId` 合并；后到事件只覆盖自己带的字段；`unknown` 锁定，只有 `adopted` 能改 |
| `fill/fill` | 按 `fillId` 去重 |
| `book/snapshot` | 只认 `source:'venue'`；positions/balances 是不透明 JSON |
| `reconcile/*` | `drift` 建行、`resolved` 收口；`outstanding:true` 仍未决 |
| `inject/prepared` | 建行；`sent`/`delivered`/`failed` 按 `injectionId` 更新 |

## 不变量

- 纯 fold：不改输入、不改事件数组、未知 `type` 不抛错（历史日志里有别组事件）。
- 时间一律来自事件 `at` / 载荷里的时间字段，不调 `Date.now()`。
- `asOfSeq` 只前进；截断到任意前缀重放得到同一结果。

## 测试

```bash
pnpm --filter dsh-invest-executor-session-projection exec vitest run
```
