# dsh-invest-executor-session-persistence

[English](README.en.md) | 中文

executor session 的持久化**接缝**：它定义 store 与单写者句柄的接口、一组封闭错误码，并附一个纯内存实现和一套每个后端都必须通过的契约测试。用它的有两类代码——`dsh-invest` host 侧的交易服务（只取类型、测试用内存实现），以及真正落盘的后端 [`dsh-invest-executor-session-persistence-jsonl`](../dsh-invest-executor-session-persistence-jsonl)。

## 职责

本包拥有四样东西：`ExecutorSessionPersistence`（create / open / list / read）、`ExecutorSessionWriter`（append / flush / close，并直接暴露已存的 `header`）、`PersistenceError` 与四个错误码，以及 `createMemoryExecutorSessionPersistence()` 这个不碰 I/O 的完整实现。`./testing` 子路径另外给出 `sampleHeader` 与可复用的契约套件。

它不拥有、也不该知道：文件系统、路径编码与 session id 转义、`flock`、generation、JSONL 行格式、压缩，以及 agent session 的 v4 格式。它也不校验事件内容——`ExecutorEvent` 的 `type` 与 `data` 由 `dsh-invest-executor-session-format` 定义，本包只检查 `seq` 是否连续。header 不被解析、不被补默认值；`agents` / `accounts` / `policies` 这些必填字段必须在调用 `create` 之前就由 header builder 填好。

失败一律是 `PersistenceError`，错误码封闭为 `'not-found' | 'closed' | 'duplicate' | 'io'`。内存实现永远不产生 `io`；它只用于真实后端（I/O 失败）。`detail` 非空时消息拼成 `code: detail`。

## 在依赖图中的位置

| 方向 | 包 | 说明 |
|---|---|---|
| 上游 | [`dsh-invest-executor-session-format`](../dsh-invest-executor-session-format) | `contract.ts` / `memory.ts` 只 `import type` 取 `ExecutorSessionHeader`、`ExecutorEvent`；`sampleHeader` 用 `parseExecutorSessionHeader` 构造合法 header |
| 下游 | [`dsh-invest-executor-session-persistence-jsonl`](../dsh-invest-executor-session-persistence-jsonl) | 实现同一组接口，并用 `./testing` 的契约套件自证；另用自己的测试覆盖 `io` 失败后 writer 仍可继续 |
| 下游 | `dsh-invest` 的 host 侧交易服务 | `executor-session-service` / `legacy-session-migrator` 只取 `ExecutorSessionPersistence` 类型，测试注入内存实现 |

运行时依赖只有 `dsh-invest-executor-session-format`，且只在 `./testing` 里是值导入。`src/index.ts` 只再导出 `contract.ts` 与 `memory.ts`，**不导出 `testing.ts`**：`testing.ts` 在模块顶层 import `vitest`，生产代码不能走 `./testing`。

## 公共出口

`"."`（`src/index.ts` → `contract.ts` + `memory.ts`）：

- `PersistenceError`、`PersistenceErrorCode`
- 类型 `ExecutorSessionSummary`、`ExecutorSessionWriter`、`ExecutorSessionPersistence`
- `createMemoryExecutorSessionPersistence(): ExecutorSessionPersistence`

```ts
export type PersistenceErrorCode = 'not-found' | 'closed' | 'duplicate' | 'io';

export class PersistenceError extends Error {
  readonly code: PersistenceErrorCode;
  constructor(code: PersistenceErrorCode, detail?: string, options?: ErrorOptions);
}

export interface ExecutorSessionSummary {
  readonly sessionId: string;
  readonly createdAt: number;
  readonly lastSeq: number;
}

export interface ExecutorSessionWriter {
  readonly sessionId: string;
  readonly header: ExecutorSessionHeader;
  append(events: readonly ExecutorEvent[]): Promise<void>;
  flush(): Promise<void>;
  close(): Promise<void>;
}

export interface ExecutorSessionPersistence {
  create(header: ExecutorSessionHeader): Promise<ExecutorSessionWriter>;
  open(sessionId: string): Promise<ExecutorSessionWriter>;
  list(): Promise<readonly ExecutorSessionSummary[]>;
  read(sessionId: string): Promise<readonly ExecutorEvent[]>;
}
```

`"./testing"`（`src/testing.ts`）：`sampleHeader(sessionId?, createdAt?)`、
`ExecutorSessionPersistenceContractHarness`（`{ label, setup(): Promise<{ persistence, dispose }> }`）、
`describeExecutorSessionPersistenceContract(harness)`。套件内部用 `describe` / `test` 注册，调用方在自己的
`*.spec.ts` 顶层调用一次即可。

## 使用

```ts
import { createMemoryExecutorSessionPersistence } from 'dsh-invest-executor-session-persistence';
import { sampleHeader } from 'dsh-invest-executor-session-persistence/testing';

const persistence = createMemoryExecutorSessionPersistence();
const writer = await persistence.create(sampleHeader('es_1'));

// seq 由调用方给；本包不生成序号，只要求整批连续。
await writer.append([
  { v: 2, seq: 1, at: 1762596180001, type: 'order/ack', data: { clientOrderId: 'c1', status: 'ack' } },
  { v: 2, seq: 2, at: 1762596180002, type: 'order/ack', data: { clientOrderId: 'c1', status: 'ack' } },
]);
await writer.flush();

expect(await persistence.list()).toEqual([
  { sessionId: 'es_1', createdAt: 1762596180000, lastSeq: 2 },
]);
await writer.close();

// 关闭之后同一个 id 才能重新取得唯一写者，seq 从存储尾部继续。
const reopened = await persistence.open('es_1');
await reopened.append([{ v: 2, seq: 3, at: 1762596180003, type: 'order/ack', data: { clientOrderId: 'c1', status: 'ack' } }]);
```

让新后端复用同一套判据（以 jsonl 包为例）：

```ts
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describeExecutorSessionPersistenceContract } from 'dsh-invest-executor-session-persistence/testing';
import { createJsonlExecutorSessionPersistence } from 'dsh-invest-executor-session-persistence-jsonl';

describeExecutorSessionPersistenceContract({
  label: 'jsonl',
  setup: async () => {
    const root = await mkdtemp(join(tmpdir(), 'executor-contract-'));
    return {
      persistence: createJsonlExecutorSessionPersistence({ root }),
      dispose: async () => {
        await rm(root, { recursive: true, force: true });
      },
    };
  },
});
```

## 不变量

- **单写者**：`create` 之后 writer 未 `close` 之前，`open` 同一 id 必抛 `duplicate`；`close` 之后才可 `open`。一个 store 实例内不存在两个 writer。
- **整批先校验后落盘**：`append` 要求 batch 内每条 `event.seq` 恰为「存储尾部 + 下标 + 1」；任何一条不连续就整批抛 `duplicate`，存储不变，随后的连续 batch 仍能成功。空数组直接 resolve（未 close 时）。
- **`close` 幂等**：第二次 `close` resolve；此后 `append`（包括空数组）与 `flush` 都抛 `closed`。
- **读不拿锁**：`read` / `list` 从不创建或占用 writer，writer 关闭后仍可读。
- **返回分离副本**：`append` 会对事件做 `structuredClone` 后存入，`read` 每次返回新的克隆数组与克隆事件；改传入 batch 或改返回值都不影响存储。
- **`list` 有序**：按 `createdAt` 升序，同刻按 id 字典序；空会话的 `lastSeq` 为 `0`。
- **错误码封闭**：`not-found`（open/read 缺失）、`duplicate`（create 撞 id、二次 open、seq 不连续）、`closed`（关闭后写）、`io`（真实后端 I/O）。新增失败路径必须落在这四个里。

## 已知限制与后续

- `writer.header` 与存储里的是**同一个对象**（只有事件被克隆）。类型上是 `readonly`，运行期没有冻结；调用方硬改它会改掉 `list()` 的 `createdAt` 与排序。要一份独立 header 请自己 `structuredClone`。
- `flush()` 在内存实现里只检查 `closed` 然后 resolve——没有持久性承诺可给。真正「append 是尽力而为、flush 才是屏障」的语义只在落盘后端上成立。
- `append` 只做序号校验，不看 `type` / `data` 是否合法，也不检查 batch 里的元素类型：`undefined` 元素（稀疏数组）会落到 `duplicate` 而不是参数错误。
- 契约套件只钉住 8 条进程内行为。`flush` 失败后保留 writer 并允许重试这条目前没有任何测试覆盖；jsonl 包钉住的是 `append` 的 `io` 失败后 writer 仍能继续写。

## 开发

```bash
pnpm --filter dsh-invest-executor-session-persistence exec tsc --noEmit -p tsconfig.json
pnpm --filter dsh-invest-executor-session-persistence exec tsc --noEmit -p tsconfig.tests.json
pnpm --filter dsh-invest-executor-session-persistence exec vitest run
```

相关文档：

- spec：[`docs/invest/index.html`](../../../docs/invest/index.html) §08.4（为什么不是 `ctx.sessionPersistence`）、§09 / §09.1（两棵目录树与逐路径表）
- plan：[`2026-11-21-invest-executor-02-session-persistence.md`](../../../docs/superpowers/plans/2026-11-21-invest-executor-02-session-persistence.md)
- 上游格式包：[`../dsh-invest-executor-session-format`](../dsh-invest-executor-session-format)
- 落盘后端：[`../dsh-invest-executor-session-persistence-jsonl`](../dsh-invest-executor-session-persistence-jsonl)
