# dsh-invest-executor-session

executor session 的进程内会话句柄与状态机：一个 handle 对应一份日志的**唯一写者**，`seq`/`at` 只能由它推进。

## 公共出口

```ts
createExecutorSession(options: { header; persistence }): Promise<ExecutorSessionHandle>;
openExecutorSession(options: { executorSessionId; persistence }): Promise<ExecutorSessionHandle | undefined>;

interface ExecutorSessionHandle {
  readonly id: string;
  readonly header: ExecutorSessionHeader;
  readonly lastSeq: number;
  readonly state: ExecutorSessionState;
  append(events: readonly ExecutorEvent[]): Promise<void>;
  flush(): Promise<void>;
  close(): Promise<void>;
  events(options?: { fromSeq?: number }): AsyncIterable<ExecutorEvent>;
}

type ExecutorSessionState = 'created' | 'running' | 'stopped' | 'failed';
```

另有纯函数：`reduceExecutorSessionState(events)`、`advanceExecutorSessionState(state, event)`、`isTerminalSessionState(state)`、`stateAfter(state, type)`。

## 状态机

```
created → running → stopped
                  ↘ failed
```

- `session/created` → created；`session/started` → running；`session/stopped` / `session/failed` 是终态。
- `session/recovered` 只在 running 时合法，且**不移动状态**（它证明「宿主接管了一次」，不是一次新的启动）。
- `stopped` / `failed` 之后只允许 `title/title`；其它事件在 append 前抛 `invalid-transition`。

## 不变量

- `append` 的 `seq` 必须从 `lastSeq + 1` 起严格连续；整批先校验再交给 writer。
- 句柄不解释事件语义；它只做信封/归属校验（target / executorId / accountId 必须在 header 里）与状态推进。
- `open` 读全量日志并折叠状态：不重写 header，不补 `session/created`。
- `close` 幂等；之后 `append` / `flush` 抛 `closed`。

## 测试

```bash
pnpm --filter dsh-invest-executor-session exec vitest run
```
