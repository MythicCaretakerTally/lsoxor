# dsh-invest-executor-api

[English](README.en.md) | 中文

executor session 的对外读取面：把一条会话的 header 与事件日志折成 `ExecutorSessionView`
（`executors` / `accounts` / `actions` / `inbox` / `portfolio` …），再投影成
`/dsh-invest/executor-sessions/*` 下的三条 host 路由与一条按 `seq` 单调的 SSE 增量流；提交只经 Bridge。
host 接线（[`packages/dsh-invest`](../../dsh-invest)）和它的浏览器半都只认这份 view model，不读
`session.jsonl`。

## 职责

它拥有三件事。

**1. wire 类型与纯 builder**（`src/view.ts`）。`ExecutorSessionView` 的字段在这里定义一次：
`executors` / `accounts` / `actions` / `inbox` / `orders` / `fills` / `positions` / `portfolio` /
`approvals` / `reconcile` / `clock` / `activity` / `link` / `turns` / `history`，外加
`executorSessionId` / `asOfSeq` / `status` / `title`。`createExecutorSessionView` 是纯函数：输入 header、
已 fold 的投影、Bridge 的 action 目录和一个 `now`，输出上面那份结构。它只做**形状归一**——数字折成十进制字符串、`Record<id, T>` 与数组两种投影形状
都读、缺省值补齐——不做聚合决策：没有汇率换算、不合并账户、不为缺失的 clock 编一个 schedule。action 的
`target` 指向 header 里没有的 executor 时它直接抛 `foreign-action-target`，不静默降级。

**2. 读取面**（`src/api.ts`）。`snapshot()` 与 `history()` 从 `ExecutorSessionSource` 取 header 与全量
事件，`projectExecutorSession` 折投影，`foldTitle` / `foldStatus` 折标题与状态，`bridge.listActions()`
给能力目录，最后交给 builder。投影永远读全量日志；`activity` 只是最近一页（`selectHistoryPage`），
另带 `history` 窗口元数据。`submit()` 是 `bridge.submit()` 的薄委托；`journal()` 打开对话流。
`eventStream()` 先发一帧尾页 baseline 的 `view/replace`（`seq` = 日志末条，`activity` = 尾页窗口），
之后只对 baseline 之后的新事件发 `PATCH_SECTIONS[事件组]` 的 section 加 `asOfSeq` / `activity` /
`history` 的 `view/patch`；`live` 打开时按 `pollMs` 轮询。

**3. HTTP 形状**（`src/routes.ts`）。三条路径的唯一匹配器、body 校验与 SSE 帧格式。它只把 request 翻成
API 调用，不复制业务逻辑，也不提供第二条提交路径。

它不拥有：日志写入与恢复（`session-persistence*`）、投影 fold（`session-projection`）、标题 reducer
（`session-title`）、事件 schema（`session-format`）、action 目录与提交校验（`executor` 与 `bridge`）、
执行 / 风控 / 审批 / 对账、provider 协议、账户选择、前端渲染。它不 import `dsh-invest`（核心插件）、
`integrations/*`、React 或 `node:*`；`tests/contract.spec.ts` 对 `src/**/*.ts` 逐文件正则钉住这一条。

失败时它只用 `ExecutorApiError` 的五个 code 说话：`not-found` / `missing-target` / `bad-body` /
`foreign-action-target` / `bad-from-seq`。路由层把 `not-found` 折成 404、其余折成 400，形状是
`{ ok: false, status, code, message }`；不属于 `ExecutorApiError` 的异常照抛，由宿主折成 500
（`packages/dsh-invest/src/host/trading/executor-api-host.ts` 现在就是这么做的）。

## 在依赖图中的位置

| 方向 | 包 | 说明 |
|---|---|---|
| 上游 | [`dsh-invest-executor`](../../core/dsh-invest-executor) | 只 `import type`：`ActionCall`、`ActionListing`、`ActionTarget`、`ExecutorMode` |
| 上游 | [`dsh-invest-executor-session-format`](../../session/dsh-invest-executor-session-format) | `ExecutorSessionHeader`、`ExecutorEvent`、`ExecutorEventType` 类型，以及运行时的 `groupOf` |
| 上游 | [`dsh-invest-executor-session-projection`](../../session/dsh-invest-executor-session-projection) | 运行时的 `projectExecutorSession`；`ExecutorSessionSnapshot` 类型 |
| 上游 | [`dsh-invest-executor-session-title`](../../session/dsh-invest-executor-session-title) | 运行时的 `latestTitle` |
| 上游 | [`dsh-invest-executor-bridge`](../dsh-invest-executor-bridge) | 只 `import type`：`ExecutorBridge`、`BridgeResult` |
| 下游 | [`packages/dsh-invest`](../../dsh-invest) | host 侧 `createExecutorSessionApi` + `createExecutorSessionRoutes` 挂到 `/dsh-invest/executor-sessions/*`；client 侧只 `import type` `ExecutorSessionView` / `ActionCall` |

`src/view.ts` 只有 type import；运行时的 import 只出现在 `api.ts` / `source.ts` / `snapshot-map.ts`
（投影、标题、`groupOf`）。

`package.json` 还声明了 `dsh-invest-executor-session`，但本包源码不 import 它：会话句柄契约在
`src/source.ts` 里以 `ExecutorSessionSource` / `ExecutorSessionRecord` 本地重述，只需要 header 与一个
事件异步迭代器。

本包不是 Cordis 插件、不发布、没有构建产物：`private: true`，`main` / `types` / `exports` 都直接指向
`./src/index.ts`。

## 公共出口

`src/index.ts` 是七行 `export *`，把下面七个模块的导出原样合并。**运行时值**恰好 18 个，名单由
`tests/contract.spec.ts` 的 `Object.keys(api)` 断言钉死：

| 名字 | 用途 |
|---|---|
| `createExecutorSessionView` | 纯 builder：header + 投影 + action 目录 → `ExecutorSessionView` |
| `createExecutorSessionApi` | 组装 `snapshot` / `history` / `submit` / `eventStream` / `journal` |
| `createExecutorSessionRoutes` | 把 request 派发成 API 调用，返回 `ExecutorRouteReply` |
| `registerExecutorSessionRoutes` | 把同样三条路径注册到带 `get` / `post` / `stream` 的注册器，返回一个组合 disposer |
| `toSseFrames` | 把 `ExecutorViewEvent` 流编码成 `id: <seq>\ndata: <json>\n\n` 帧 |
| `toProjectedSession` | 投影快照 → wire 归一后的 `ProjectedSession`（数字变字符串、`Record` 变数组；可传 `eventTimes` 把 `asOfSeq` 补成订单/成交的时间） |
| `readList` | 读 `Record<id, T>` 或数组两种投影形状，统一成数组 |
| `decimalString` | 数字或 undefined → 十进制字符串，非有限数返回 `''` |
| `foldStatus` | 事件序列 → `ExecutorSessionStatus`（`stopped` 是终态） |
| `foldTitle` | 事件序列 → 最新 `title/title` 文本（没有就 `''`） |
| `pendingInboxOf` | 从 view 里筛 `status === 'pending'` 的 inbox 行 |
| `PATCH_SECTIONS` | 事件组 → 该组增量要替换的 view section 列表 |
| `EXECUTOR_SESSION_ROUTES` | 三条路径的字符串常量（带 `:id` 占位） |
| `ExecutorApiError` | 带 `code` 的类型化错误（`instanceof` 可判） |
| `selectHistoryPage` | 从全量日志按 Turn 对齐切一页历史窗口（`beforeSeq` / `throughSeq` / 事件与 Turn 预算） |
| `HISTORY_MIN_EVENTS` | 历史页默认至少包含的事件数（50） |
| `HISTORY_MIN_TURNS` | 历史页默认至少包含的完整 Turn 数（2） |
| `HISTORY_MAX_EVENTS` | 单个 Turn 过长时的事件硬上限（500） |

**类型导出**按用途分五组：view 层（`ExecutorSessionView`、`ExecutorView`、`AccountView`、`ActionView`、
`InboxView`、`OrderView`、`FillView`、`PositionView`、`PortfolioView`、`PortfolioSlice`、`ApprovalView`、
`ReconcileView`、`ClockView`、`ClockScheduleKind`、`ActivityEventView`、`ActionCapabilities`、
`ActionListingWithCapabilities`、`ExecutorSessionStatus`、`ActionActor`、`ActionAdmission`、
`ExecutorSessionViewInput`、`ExecutorSessionLinkView`、`ExecutorTurnView`、`ExecutorTurnStatus`、
`ExecutorHistoryWindow`）、投影输入侧（`ProjectedSession` 与 `Projected*` 各子结构、
`ProjectedCollection`）、读取面（`ExecutorSessionApi`、`ExecutorApiOptions`、`ExecutorViewEvent`、
`ExecutorSessionSource`、`ExecutorSessionRecord`）、路由（`ExecutorRouteRequest`、`ExecutorRouteReply`、
`ExecutorRouteRegistrar`）、历史与对话（`ExecutorHistoryRequest`、`ExecutorHistoryPage`、
`SelectedHistoryPage`、`ExecutorJournalFrame`、`ExecutorChatBaseline`、`ExecutorProjectionsBaseline`、
`ExecutorActionBaseline`、`ExecutorOpenTurnBaseline`）。`view.ts` 还转出 `ActionCall` 类型，省得下游为了
一个类型多引一个包。

```ts
export interface ExecutorSessionApi {
  snapshot(executorSessionId: string, request?: ExecutorHistoryRequest): Promise<ExecutorSessionView>;
  history(executorSessionId: string, request: ExecutorHistoryRequest): Promise<ExecutorHistoryPage>;
  submit(executorSessionId: string, call: ActionCall): Promise<BridgeResult>;
  eventStream(executorSessionId: string, fromSeq?: number): AsyncIterable<ExecutorViewEvent>;
  journal(executorSessionId: string, fromSeq?: number): AsyncIterable<ExecutorJournalFrame>;
}

export function createExecutorSessionApi(options: ExecutorApiOptions): ExecutorSessionApi;
export function createExecutorSessionRoutes(
  api: ExecutorSessionApi,
  options?: { newActionId?: () => string },
): (request: ExecutorRouteRequest) => Promise<ExecutorRouteReply>;
export function registerExecutorSessionRoutes(
  registrar: ExecutorRouteRegistrar,
  api: ExecutorSessionApi,
): () => void;
```

## 使用

```ts
import { createExecutorSessionApi, createExecutorSessionRoutes } from 'dsh-invest-executor-api';

// sessions 是 ExecutorSessionSource：get(id) 返回 { id, header, events({ fromSeq }) } 或 undefined。
const api = createExecutorSessionApi({ bridge, sessions, now: () => Date.now() });
const routes = createExecutorSessionRoutes(api, { newActionId: () => crypto.randomUUID() });

const snapshot = await routes({ method: 'GET', path: '/dsh-invest/executor-sessions/es_1' });
// { ok: true, status: 200, body: ExecutorSessionView }

const submitted = await routes({
  method: 'POST',
  path: '/dsh-invest/executor-sessions/es_1/actions',
  body: {
    name: 'order.place',
    target: { kind: 'executor', executorId: 'paper:binance:linear-usdt', accountId: 'a-perp' },
    args: { instrument: { venue: 'binance', ticker: 'BTCUSDT' }, side: 'buy', type: 'limit', qty: '0.05', price: '68420' },
    rationale: '手动补仓',
  },
});
// { ok: true, status: 200, body: BridgeResult }——bridge 的 ok:false 也是 200，见下

const stream = await routes({ method: 'GET', path: '/dsh-invest/executor-sessions/es_1/stream?fromSeq=3' });
if (stream.ok && 'stream' in stream) {
  for await (const frame of stream.stream) {
    // 'id: 3\ndata: {"seq":3,"type":"view/replace","view":{...}}\n\n'
  }
}
```

路由表：

| 方法 | 路径 | 调用 | 成功 | 失败 |
|---|---|---|---|---|
| `GET` | `/dsh-invest/executor-sessions/:id` | `api.snapshot(id)` | 200 + `ExecutorSessionView` | `not-found` → 404；其它 `ExecutorApiError` → 400 |
| `GET` | `/dsh-invest/executor-sessions/:id/stream?fromSeq=N` | `api.eventStream(id, N)` | 200 + SSE 帧 | `bad-from-seq` → 400 |
| `POST` | `/dsh-invest/executor-sessions/:id/actions` | `api.submit(id, call)` | 200 + `BridgeResult` | `missing-target` / `bad-body` / `missing-action-id` → 400 |

未知路径 404 `unknown-route`，已知路径上方法不对 405 `method-not-allowed`。`EXECUTOR_SESSION_ROUTES` 里的
`:id` 只是给按注册器协议注册路由的宿主用的**字符串常量**：`createExecutorSessionRoutes` 自己按 `/` 切段
匹配具体路径，不做占位符替换。

POST 的 body 契约：`target` 必填（缺键或 body 不是对象 → `missing-target`，在触达 Bridge 之前就返回）；
`name` 必须是非空字符串且 `target` 必须是对象（否则 `bad-body`）；`actionId` 可省，省略时用
`options.newActionId()`，没有生成器就 `missing-action-id`；`actor` 只认 `human` / `agent` / `loop` /
`automation`，其余落 `human`；`admission` 只认 `immediate` / `next-turn` / `inject`，其余落
`next-step`；`args` 默认 `{}`；`rationale` 只在是字符串时附上。body 不被就地改写。

## 不变量

- **`asOfSeq` 只增不减。** `eventStream` 的首帧固定是尾页 baseline 的 `view/replace`（`seq` = 日志末条，
  `activity` = 尾页窗口），不回放整段；`seq <= lastSeq` 的事件（重复/迟到）直接跳过；之后每个
  `view/patch` 都带 `asOfSeq`、`activity` 与 `history`。
- **首帧是 `view/replace`，之后只能是 `view/patch`。** patch 的 section 只含
  `PATCH_SECTIONS[事件组]` 里的那几个，client 靠这一点做按 section 替换。
- **`PATCH_SECTIONS` 覆盖全部 16 个事件组**（session / link / turn / step / clock / market / action /
  risk / venue / order / fill / position / account / reconcile / error / title）。没有专属 view 字段的组
  映射到空数组，日志里出现任何一组都不再让 `eventStream` 抛 `no patch sections`。
- **clock 是展示态，且只有七个字段**：`status` / `scheduleKind` / `nextAt` / `lastTickAt` / `lastCause` /
  `coalescedCount` / `barCount`。缺投影就是 idle（`null` 时间、`0` 计数），schedule 的表达式（cron、
  rrule、everyMs）永不上 wire。
- **没有汇率换算。** 每个 account 保留自己的 currency，`portfolio.byAccount` 一行一个，混合时
  `portfolio.currency` 是 `'mixed'`、只有一个币种时就是那个币种、一个都没有时是 `''`。
- **金额与数量一律十进制字符串。** `decimalString` 把非有限数折成 `''`，所以 `'0'` 与 `''` 不能互换。
- **approval 按 `actionId` 一行。** 后到的结果覆盖同一行而不是追加；已决的 `remainingMs` 固定为 `0`，
  未决的是 `max(0, deadline - now)`。
- **缺会话是 `not-found`，不是空 snapshot。** `snapshot` 与 `eventStream` 都先查源；`submit` 不查
  （它忽略 `executorSessionId`，是 `bridge.submit` 的薄委托，不写 inbox、不碰投影）。
- **header 是 executors / accounts 的唯一来源。** action 的 executor target 不在 header 里时 builder 抛
  `foreign-action-target`；inbox 行不做这项检查，回落成 `kind: 'compose'` / `mode: 'paper'`。
- **同一个匹配器只认三条路径。** `snapshot` 与 `stream` 只接受 GET，`actions` 只接受 POST；body 校验顺序
  固定为 `missing-target` → `bad-body` → `missing-action-id`。
- **公共出口名单被测试钉死。** 增删运行时导出必须同时改 `tests/contract.spec.ts` 的
  `Object.keys(api)` 断言。

## 已知限制与后续

- **订单/成交的 `instrument` 是结构化字段；`side` 来自投影的 intent。** `order/*` 事件自己带结构化标的，`fill/fill` 没写时按订单补；没有对应 intent 的旧日志在记录页只会少一个方向过滤选项，不会编造方向。记录页的时间由 `toProjectedSession` 的 `eventTimes` 从事件日志补，缺席时 `time` 保持未定义。
- **`eventStream` 先发尾页 baseline，再跟随。** 首帧不按 `fromSeq` 回放历史（客户端永远拿到尾页窗口）；
  `live` 打开时按 `pollMs` 轮询日志尾部并只发新事件的 patch，客户端断开时生成器被取消。
  `fromSeq` 现在只做输入校验，不再决定首帧内容。
- **首次读取全量重放日志。** `snapshot()` 与 `eventStream()` 的第一次仍是 O(事件数)；之后按 `id + lastSeq`（以及 action 目录签名）在进程内复用上次的事件数组与 fold 结果。没有读 checkpoint，也没有跨进程缓存；日志变化后下一次自然重放。
- **`activity` 是 wire 上唯一带原始事件字段的出口。** 它逐条复制 `seq` / `time` / `type` / `data`，体积随
  窗口增长；浏览器半的对话流靠它渲染。
- **`submit` 不校验会话。** POST 到不存在的 session 仍会到达 Bridge；`missing-target` 之类由 Bridge 那一侧
  的 code 说明，本包不预检。
- **`registerExecutorSessionRoutes` 的 GET / stream 处理器直接调 api**（只有 POST 走
  `createExecutorSessionRoutes`），所以缺会话时它们抛出 `ExecutorApiError` 而不是返回 404 reply；宿主目前
  用的是 dispatcher 版本（`createExecutorSessionRoutes`），那条路径才有 404。
- **Bridge 的 `ok: false` 是 200 body。** 路由的失败状态只覆盖本包自己的校验错误；提交被 Bridge 拒绝时
  HTTP 仍然是 200，错误在 `BridgeResult` 里。

## 开发

```bash
pnpm --filter dsh-invest-executor-api exec tsc --noEmit -p tsconfig.json
pnpm --filter dsh-invest-executor-api exec tsc --noEmit -p tsconfig.tests.json
pnpm --filter dsh-invest-executor-api exec vitest run
```

- spec：`docs/invest/index.html` §05.7（`#ui-implementation`）、§07.4、§08.3、§08.6
- plan：[`2026-11-21-invest-executor-10-api.md`](../../../docs/superpowers/plans/2026-11-21-invest-executor-10-api.md)
- 相邻包：[bridge](../dsh-invest-executor-bridge/README.md)、
  [session-format](../../session/dsh-invest-executor-session-format/README.md)、
  [session-projection](../../session/dsh-invest-executor-session-projection/README.md)、
  [session-title](../../session/dsh-invest-executor-session-title/README.md)
- 包级约束：[AGENTS.md](AGENTS.md)
