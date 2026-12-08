# AGENTS.md — dsh-invest-executor

执行会话的组合根：ComposeExecutor（主 agent 位置）与每个 provider 的 Executor（subagent 位置）在这里共用一套 contract、一份 per-owner inbox 与一条执行路径。

## 边界

- 只能依赖 `dsh-invest-executor-session-format`（事件类型）。不要在 `package.json` 里加 provider、session、persistence、loop 依赖——provider 侧要以 contract-only 方式依赖本包，加了 runtime 边就把这条边变成环。
- 跨包只从包根（`dsh-invest-executor`）或 `dsh-invest-executor/contract` 导入。第二条只给 provider 用，且只映射到 `src/contract.ts`；不要把 Compose runtime 塞进这个子路径。
- session log、投影 fold、clock、cycle 调度、Bridge 都不在这里。事件只经注入的 `append`；本包不写文件、不开 timer、不 import provider。

## 不变量

- `pumpOne` 在返回前就 settle。若随后 `recordResult` 的 append 失败，运行时 item 已消失而投影仍是 pending，重启会重新排队——不要用第二次写、sidecar 或延迟 settle 去「补偿」，那会多出一个 writer。
- `createComposeExecutor` 的 `known` / `ids` 会把 restore 进来的**所有**行（含 executor-owned）都收进去，所以它才能替 executor 记 `action/result`。别把这两个集合收窄成「只认 compose 条目」。
- worker 每次 `submit` 都重新求值 `options.actions()` 来查 action 名，`compose.actions()` 也会在构造时调每个 `actions()`。`actions()` 必须是纯的、便宜的；在里面做副作用或缺动作会让 `submit` 与目录不一致。
- `ActionSetError` 转成 `ComposeError` 时 message 带两层前缀（`asComposeError` 传的 message 已含 code，`ComposeError` 再加一次）。断言只认 `code` 或 `toThrow('code')`，不要匹配完整 message。
- `ComposeErrorCode` / `ActionSetErrorCode` / `ExecutorRegistryError` 的 `code` 是公共契约（Bridge、UI 与测试都在用）。加码要同时改类型、抛错处和 README 的失败语义，不要只加一个裸 `Error`。
- `ExecutorRegistry.fork()` 只复制 provider 注册，不复制实例表；`release()` 只删实例、留注册。改这两处前先看 `packages/dsh-invest` 的装配与 `dsh-invest-executor-loop` 的用法——「一个 session 一份实例表」是它们的前提。

## 改动判据

- 执行语义（claim / pump / authorize / settle）属于本包；调度（clock、tick/cycle）去 `dsh-invest-executor-loop` 与 `dsh-invest-executor-clock`。
- 事件 schema、`ActionTarget`、`ExecutorEvent` 的字段去 `dsh-invest-executor-session-format`；持久化与恢复去 `session-persistence*`；投影 fold 去 `dsh-invest-executor-session-projection`；provider 协议与 venue 调用去 `integrations/dsh-invest-provider-*`；对外 view model 去 `dsh-invest-executor-api` / `-bridge`。
- 公共出口只从 `src/index.ts` 增加；不要 deep import `src/*`。给 contract 加字段或方法会波及 14 个包和 provider 的 contract-only 入口，先改 `src/contract.ts`，再确认 `src/index.ts` 与 `./contract` 两个出口的形状。
- 改 `executorActionKey` 的分隔符（compose 分支末尾那个冒号）或 `nextInboxItem` 的优先级之前停下来：前者是 Bridge/UI 的 `actionId` 主键，后者同时决定 `pumpOne` 行为与 loop 的 action 顺序。
- 测试是 node 环境（`vitest.config.ts` 无 jsdom）；不要在本包加 DOM/React 断言，也不要为了跑测试加 jsdom。
- 只跑本包的测试（`pnpm --filter dsh-invest-executor exec vitest run`），不要跑全量测试。

## 验证

```bash
pnpm --filter dsh-invest-executor exec tsc --noEmit -p tsconfig.json
pnpm --filter dsh-invest-executor exec tsc --noEmit -p tsconfig.tests.json
pnpm --filter dsh-invest-executor exec vitest run
```

## 相关文档

- spec：`docs/invest/index.html` §03.5 / §07 / §11
- plan：`docs/superpowers/plans/2026-11-21-invest-executor-07-core-executor.md`
- 相邻包：`../dsh-invest-executor-clock`、`../dsh-invest-executor-loop`、`../../session/dsh-invest-executor-session-format`、`../../session/dsh-invest-executor-session-projection`、`../../api/dsh-invest-executor-bridge`、`../../api/dsh-invest-executor-api`、`../../dsh-invest`
- 本包文档：`README.md`（中文）、`README.en.md`


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
