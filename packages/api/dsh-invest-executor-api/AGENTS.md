# AGENTS.md — dsh-invest-executor-api

executor session 的读取面：把 header + 事件日志折成 `ExecutorSessionView`，再给出 HTTP 路由与一条 SSE 增量流。它是 wire 的唯一形状定义处，不是事实源。

## 边界

- 只依赖 `dsh-invest-executor`、`-session-format`、`-session-projection`、`-session`、`-session-title`、`-bridge` 六个包；不 import `dsh-invest`（核心插件）、`integrations/*`、React、`node:*`。
- 事实源在别处：事件 schema → `session-format`；fold → `session-projection`；标题 → `session-title`；action 目录与提交校验 → `executor` / `bridge`；日志写入与恢复 → `session-persistence*`；HTTP 服务器接入 → `packages/dsh-invest/src/host/trading/executor-api-host.ts`。本包只读 header 与事件，不 append、不落盘。进程内按 `id + lastSeq` 缓存重放结果，日志一变即失效。
- `src/view.ts` 只有 type import 与纯函数（`createExecutorSessionView` / `ExecutorApiError`）；运行时 import 集中在 `api.ts` / `source.ts` / `chat-baseline.ts` / `turn-outline.ts` / `history.ts`（`routes.ts` 只取 `ExecutorApiError`）。
- 公共出口只从 `src/index.ts` 增加，不要 deep import `src/*`；下游只按包名引。

## 不变量

- **view 键集被测试钉死。** `tests/api.spec.ts` 断言 `ExecutorSessionView` 恰好 21 个键（含 `activity` / `turns` / `history` / `subscriptions` / `injects`）。增删任何一个都要同一条断言一起改。
- **`activity` 是刻意留在 wire 上的原始事件通道。** 它带 `seq/time/type/data`，白名单只放展示字段（标量，或 `stimulus` / `schedule` / `balances` 这类只含展示字段的小对象）；`args` / `args.data` / 本地值等不透明载荷绝不转发（可能与凭据同处一个对象）。不要再开第二条原始事件通道。`plugin:` 记录（执行器自己的账本）也在通道上、投影忽略它；不画它是对话层的事——不要按事件类型删除事件，`seq` 连续是历史分页的前提。
- **首帧是尾页 baseline，不是整段回放。** `eventStream` 先 yield 一帧 `view/replace`，`seq` = 日志末条，`activity` = `selectHistoryPage` 的尾页窗口；之后 `lastSeq` 变化时再 yield 增量帧。**唯一的例外是动作目录**：它是视图的一段却不来自日志（会话 attach 完成后 `order.place` 才出现），所以 `eventStream` 另盯一份动作签名，目录变了也 yield 一帧——否则页面要等下一拍事件才看得到下单表单。投影永远读全量日志：不能拿 `activity` 窗口当投影输入（会漏掉更早的订单/持仓）。
- **Turn 由 cycle 折叠。** `turnsOf` 把 `cycle/start..cycle/end` 折成 `ExecutorTurnView`，`scheduler/tick` 是 Turn header；历史分页按 cycle 边界回退。不要再按 `turn/*` / `clock/*` 找边界。
- **错误 code 到 HTTP 状态的映射写在 `routes.ts` 里。** 现在 `not-found` → 404、其余 `ExecutorApiError` → 400。新增 code 必须同时给出映射，否则会掉进宿主的 500；判断一律用 `instanceof ExecutorApiError`，别用 `error.code` 字符串兜（跨副本时会漏）。
- **路由匹配是切段，不是模板替换。** `EXECUTOR_SESSION_ROUTES` 里的 `:id` 只是给注册器用的字符串常量；`routeOf` 按 `/` 切段匹配具体路径。
- **builder 是纯函数。** 时间从 `now` 注入，不要在 `view.ts` 里 `Date.now()`；数字一律走 `decimalOf`（非有限数 → `''`）；不做汇率换算，混合币种只报 `'mixed'`。
- **宿主只消费少数出口。** `packages/dsh-invest` import `createExecutorSessionApi`、`createExecutorSessionRoutes`，以及 `ExecutorSessionApi` / `ExecutorSessionRecord` / `ExecutorSessionSource` / `ExecutorHistoryPage` / `ExecutorHistoryRequest` 等类型；浏览器半只 `import type` view 类型。改 view 字段或这两个函数的行为会直接改下游编译面。
- **`submit` 不查会话。** 它忽略 `executorSessionId`、不写 inbox、不碰投影，这是“提交只经 Bridge”的边界。

## 改动判据

- 属于本包：wire 字段与归一、路由匹配与 body 校验、SSE 帧格式、错误 code 到状态映射、cycle 分页。
- 不属于本包：新事件类型 / schema（去 `session-format`）、新投影或投影字段（去 `session-projection`）、标题规则（去 `session-title`）、action 目标路由与提交校验（去 `executor` / `bridge`）、凭据与 venue 协议（去 `integrations/*`）、HTTP 服务器与探测（去 `packages/dsh-invest` 的 host）。
- 新增运行时导出 = 改 `tests/api.spec.ts` 的键集断言；只加类型不受影响。

## 验证

```bash
pnpm --filter dsh-invest-executor-api exec tsc --noEmit -p tsconfig.json
pnpm --filter dsh-invest-executor-api exec tsc --noEmit -p tsconfig.tests.json
pnpm --filter dsh-invest-executor-api exec vitest run
```

## 相关文档

- spec：`../../../docs/invest/next.html` §11（投影）、§15（下游）
- 相邻包：[bridge](../dsh-invest-executor-bridge/AGENTS.md)、
  [session-format](../../session/dsh-invest-executor-session-format/AGENTS.md)、
  [session-projection](../../session/dsh-invest-executor-session-projection/AGENTS.md)、
  [session-title](../../session/dsh-invest-executor-session-title/AGENTS.md)
- 本包说明：[README.md](README.md) / [README.en.md](README.en.md)
