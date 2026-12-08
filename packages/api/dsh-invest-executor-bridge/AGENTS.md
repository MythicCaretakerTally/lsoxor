# AGENTS.md — dsh-invest-executor-bridge

本包是 agent tool / human UI 与 `ComposeExecutor` 之间唯一的外部适配层：三个方法把 compose 的 `actions()` / `submit()` / `inbox()` 暴露出去，并负责 target 形状校验与错误折平。

## 边界

- 只能依赖 `dsh-invest-executor`，且只能 `import type`。不要 import provider、session、loop、projection、api、client 包，也不要 value-import core 的任何实现。
- 只允许调 `compose.actions()`、`compose.submit()`、`compose.inbox()`。`executors()`、`executorOf()`、`claim()`、`pumpOne()`、`recordResult()`、`append()` 都不属于本包；出现任何一个就是多了一条读取/写入路径。
- 收件箱路由归 Compose：本包不决定哪个 inbox 收到 call，也不读 executor inbox、不合并、不排序、不按 owner 过滤。
- 本包不写日志、不执行、不持有 action registry、不选账户。action schema 只在 `compose.actions()` 里有一份。
- 下游 `dsh-invest-executor-api` 只 `import type` `ExecutorBridge` / `BridgeResult`；改接口形状会先打断它。

## 不变量

- target 校验必须在 `compose.submit` 之前：缺失 / `null` / executor target 的 `executorId` 或 `accountId` 为空 → `missing-target`；kind 不是 `compose` / `executor` → `foreign-target`。测试用「compose 的提交记录不增长」钉住这条。
- `ActionCall` 原对象透传：不改 args、不补 target、不 clone。不能读 `name` / `args` / `admission` / `rationale` 来做本包自己的校验，那是 Compose 的职责，重复校验会拒绝合法变体。
- 成功结果的 `status` 是硬编码字面量 `'queued'`，不是 `compose.submit` 返回值的透传。
- 错误映射按字符串 `code` 结构判定，不能用 `instanceof`：跨包的错误对象不共享类身份。`MESSAGES` 里的文案是契约的一部分；异常 `message` 永不进入结果。
- `COMPOSE_CODES` 比直通表宽：`duplicate` / `bad-owner` / `invalid-composition` 与 compose 抛出的 `missing-target` 都走 `rejected`，不要误以为 `missing-target` 会直通。
- `listActions()` / `inbox()` 每次调用都新建数组，并冻结数组、item 与 `target`。不要为“省一次分配”缓存快照：那会把快照变成活视图，破坏调用方对不可变的假设。
- `inbox()` 顺序完全跟随 `compose.inbox()`（compose inbox 在前，各 executor inbox 按 compose 的 header 顺序）。不要在这里排序或去重。
- `src/index.ts` 只做 re-export，不要让它长出逻辑。

## 改动判据

- 新 action 语义、新 target 约束、新错误码都先在 `dsh-invest-executor`（ComposeExecutor）里定义；本包只跟随映射。新增 code 时三处一起改：`BridgeErrorCode`、`COMPOSE_CODES`、`MESSAGES`，并决定它是直通还是折成 `rejected`。
- 需要 executor 列表 / picker 时，调用方直接读 `compose.executors()`（api 包就是这么做的），不要给 Bridge 加 `executors()`。
- host 路由、SSE、view model、投影读取属于 `dsh-invest-executor-api`；每 session 建 Bridge 的接线属于 `packages/dsh-invest` 的 host trading 层。不要在本包复制其中任何一层。
- 想加「action 白名单」「参数校验」「自动挑 executor」都是越界：这些要么已经在 Compose，要么明确被禁止。
- 公共出口只从 `src/index.ts` 增加；不要 deep import `src/*`。

## 验证

```bash
pnpm --filter dsh-invest-executor-bridge exec tsc --noEmit -p tsconfig.json
pnpm --filter dsh-invest-executor-bridge exec tsc --noEmit -p tsconfig.tests.json
pnpm --filter dsh-invest-executor-bridge exec vitest run
```

只跑本包的用例，不要跑全仓库测试。错误映射目前只用 `toMatchObject({ code })` 断言，改文案不会被现有测试抓住——改 `MESSAGES` 时要同时补断言或确认下游不依赖文案。改了 `package.json` 依赖后从仓库根跑 `pnpm install`。

## 相关文档

- spec：`docs/invest/index.html` §03.5.4（`#model-compose`）、§07（`#actions`）、§11.2 I9（`#objects`）、§13.1（`#packages`）
- plan：`docs/superpowers/plans/2026-11-21-invest-executor-09-api-bridge.md`（本包）；跨包前提见同目录 00 workspace、07 core-executor、08 core-executor-loop、10 api、14 wiring
- 相邻包：[`dsh-invest-executor`](../../core/dsh-invest-executor)（ComposeExecutor 契约与错误码）、[`dsh-invest-executor-api`](../dsh-invest-executor-api)（唯一 type-only 下游）


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
