# executor session chat 状态图册

覆盖 `dsh-invest-executor-session-ui` 的 Chat 列表在**各种会话/事件状态**下的渲染。
设计稿的 11 个用例 + 61 个边缘状态，共 72 个页面；每个页面都跑真实 `ChatView`，
断言关键文案/行类型，并输出一张 760px 宽的截图。

## 文件

- `cases.ts`：状态 → `ExecutorSessionView` + activity 的数据。设计稿 11 例复用
  `packages/client/dsh-invest-executor-session-ui/tests/chat-cases.ts`，边缘状态在本文件。
- `render.mjs`：用 esbuild 打包真实 `ChatView`，把每个状态写成静态 HTML。
- `chat-states.spec.ts`：Playwright 逐页打开、断言、截图。
- 产物：`artifacts/e2e/executor-session-ui/<id>.png` 与 `.../html/`。

## 跑

```bash
# 只跑图册（不需要启动 DSH）
cd e2e/packages/executor-session
../../../node_modules/.bin/playwright test ui/chat-states.spec.ts --config ../../../playwright.config.ts

# 单独重渲染，不跑浏览器
node e2e/packages/executor-session/ui/render.mjs
```

## 覆盖

| 分组 | 数量 | 状态 |
|---|---:|---|
| 设计稿 11 例 | 11 | main / risk / rejected / approval / reconcile / reconcileOrder / stop / external / agent / agentOffline / failed |
| 会话 | 4 | 只有启动卡、宿主恢复（recovered）、session/failed、停止与撤单（详细） |
| 轮次 | 7 | error / aborted / interrupted / 多轮折叠 / 行情推送触发 / 真实 cycle/start（无 turn 字段）/ tick 与轮次同头 |
| 动作 | 4 | pending（无 result）/ risk denied / result unknown / action/rejected（未接纳） |
| 订单 | 6 | intent / partial / canceled / rejected / unknown / adopted（对账补记） |
| 成交 | 2 | external / reconciled |
| 审批 | 6 | approved / rejected / timeout / withdrawn / 两条待审批 / 带拟下单预览 |
| 对账 | 13 | adopt / ignore / halt / outstanding / failed-retryable / 解决后重开 / 人工采纳 / Agent 处理后已解决 / Agent 处理 / Agent 离线 / prepared / sent / snapshot |
| 风控 | 4 | warn / ask / kill-switch latched / cleared |
| 系统 | 12 | 连接断开/恢复、行情缺口/截断/关闭、调度停滞/停止、日志修复、未知事件、交易所错误、检查点 |
| Agent | 1 | agent/turn |
| 密度 | 2 | 超长决策理由（详细）、待审批（精简） |

## 边界

图册只渲染 `ChatView`（会话内正文 + 底部以外的 chat 行）。`SessionHeader` 的状态行、
dock composer 的审批接管属于 `SessionShell`，由真实页面故事
`31-approval-dock.spec.ts` 与 journey 的 paper 路径覆盖，不在这里重复。

审批卡的订单信息走 `executorOrderCard`（provider 注册的 `OrderCard`），聊天里取
`history` 紧凑档、底部 dock 取完整执行档；图册里注册的是真实的 Binance /
Longbridge provider，不是手写的假卡。

## 加一个状态

1. 在 `cases.ts` 的 `EDGE_CASES` 里加一条：id 稳定（`edge-*`）、`group`、`mode`、
   `view`、`expectKind?`、`expectText`。
2. `view` 用 `view({...})` 构造；事件用 `ev(seq, type, data)`，`cycle/start` 会自动补
   `stimulus.cause = schedule`。
3. 跑上面的 Playwright 命令；截图落在 `artifacts/e2e/executor-session-ui/`。
