# dsh-invest-schedule

DSH 插件：invest 的**自动化任务**。到点运行一个具名处理器；内置处理器只有
**事件提醒（event-alert）**，另有**价格预警（price-alert）**这条独立长驻运行时。
事件提醒和价格预警在「我的」各有一个条目；自动化任务页保留内置声明与非事件处理器。
下游功能包用同一份订阅接口接入，不新建对话、不各自造轮询。

## 分层

- **core 的 `ctx.investSchedule`**：调度服务。`declare` 是只读投影（owner 自己驱动 timer），
  `define` 由服务驱动（timer、单实例、超时、补跑）。三条内置（catalog / lake / executor）
  走 `declare`。
- **本包**：tasks / runs / hits 三张表、任务 CRUD、处理器注册、HTTP、
  `me.schedule.event-alert.*` / `me.schedule.price-alert.*` 动作、
  页面。每条任务用 `ctx.investSchedule.define` 注册进 core，时间完全交给 core。
- **本包提供的 `ctx.investScheduleTasks`**：功能包注册任务处理器、读任务与运行记录。
  它不提供 `declare` / `define`；任务处理器由调度器在宿主里执行。
- **本包提供的 `ctx.investEventWatch` / `ctx.investEventSources`**：事件订阅与源注册。
  订阅落成 `handler: event-alert` 的任务；命中时直接 `agent.followup` 写进
  `agentSessionIds` 绑定的会话，不建宿主任务。

插件保留一个 5 分钟的 **storage sweep**，只做工作区清理，不参与任务调度。

## 任务

- 任务默认全局；`workspace` 可选。给了才校验绝对路径，工作区消失时标 `disabled` 并保留记录。
- 任务的 `sessionId` 记录创建它的 agent 会话，并传入处理器；投递目标是另一份
  `agentSessionIds`（事件订阅在 `payload.spec`，价格预警在记录上）。两者都可以为空。
- 时间由 core 驱动：单实例、60 秒看门狗、错过窗口只补最近一次。处理器必须幂等，并在
  `signal` abort 时尽快退出。
- 失败按 30s × 2^(n-1) 退避，上限 6 小时；连续 5 次后 `disabled`。
- 编辑用 `expectedUpdatedAt` 做 CAS，不一致返回 `schedule_conflict`。
- 时间规则输入六种：`cron`、`rrule`、`once`、`every`、`daily`、`weekly`。写入前折成
  等价的 cron / rrule，`rule` 保留用户原始输入。

## 给 provider：declare 还是 define

已经有自己的循环（行情推送、交易所心跳、租约、合并补跑）：用 `declare`，timer 留在自己
手里，只把状态投影出来。

```ts
import type { InvestScheduleService } from 'dsh-invest'

interface Ctx { readonly investSchedule: InvestScheduleService }

export const inject = ['investSchedule']

export function apply(ctx: Ctx): void {
  ctx.investSchedule.declare({
    id: 'acme:nightly-sync',
    owner: 'dsh-invest-provider-acme',
    title: { zh: '夜间同步', en: 'Nightly sync' },
    cadence: { zh: '每天 02:00', en: 'Daily at 02:00' },
    status: () => 'active',
    nextAt: () => nextRunAt,
    lastRun: () => lastResult,
  })
}
```

只有「每隔 N 分钟跑一次」、没有自己的循环：用 `define`，时间、单实例、超时、补跑交给服务。

```ts
import type { InvestScheduleService } from 'dsh-invest'

interface Ctx { readonly investSchedule: InvestScheduleService }

export const inject = ['investSchedule']

export function apply(ctx: Ctx): void {
  ctx.investSchedule.define({
    id: 'acme:daily-check',
    owner: 'dsh-invest-provider-acme',
    title: { zh: '每日检查', en: 'Daily check' },
    cadence: { zh: '每天 09:00', en: 'Daily at 09:00' },
    dueAt: (now) => nextRunAt(now),
    async run({ scheduledAt, cause, signal }) {
      await runCheck(scheduledAt, signal)
      return { ok: true }
    },
    async onSettled({ outcome }) {
      await persistResult(outcome)
    },
  })
}
```

`define` 的撤销会停掉 timer 并 abort 在跑的 run。`declare` / `define` 都不写本包 domain，
也不注册成 agent 动作。服务由 core 常驻；功能包仍建议用
`ctx.inject(['investSchedule'], ...)` 以免装在旧宿主上时 pending。

## 注册处理器

功能包通过 `ctx.investScheduleTasks` 注册处理器；任务记录里只存 id。

```ts
import type { InvestScheduleTasksSeam } from 'dsh-invest-schedule'

interface Ctx { readonly investScheduleTasks: InvestScheduleTasksSeam }

export const inject = ['investScheduleTasks']

export function apply(ctx: Ctx): void {
  ctx.investScheduleTasks.registerHandler('acme.daily-check', async ({
    task, occurrenceAt, sessionId, signal,
  }) => {
    // task.workspace 可能为空：全局任务没有工作区。
    // sessionId 是创建任务的 agent 会话；投递目标由事件 spec / 预警记录决定。
    await runCheck(task.workspace, occurrenceAt, signal)
  }, { title: 'Acme daily check' })
}
```

创建任务前服务会校验 handler 已注册。任务处理器内置只剩 `event-alert`（价格预警是独立运行时，见下）；
已退役的旧处理器任务没有等价实现，启动时连同 runs/hits 一起清理。

## 事件提醒

```ts
const watch = ctx.investEventWatch.subscribe({
  title: '业绩预告',
  query: '业绩预增',
  subjects: [{ venue: 'tencent', ticker: '600519' }],
  every: 3_600_000,
  lookbackMs: 86_400_000,
  judge: { keywords: ['预增'], prompt: '是否构成业绩预增' },
  agentSessionIds: ['session-1'], // 空数组 = 只记录命中
  locale: 'zh', // detail 源取数语言；省略按 zh
});
await watch.ready;

ctx.investEventSources.register({
  id: 'acme:events',
  title: { zh: 'Acme 事件', en: 'Acme events' },
  async search({ spec, since, signal, note }) {
    // 用 ctx.investReads 取数；未覆盖的标的调用 note('not-covered: …')。
    return []
  },
})
```

契约细节（cursor、判定、直接投递、内置三源）见 `docs/schedule/index.html`
的「事件订阅契约」一节。

## 价格预警

价格预警不走 `event-alert` 的 cursor/keywords/prompt：它盯**已收盘 K 线**的 close，
`above = previous < level && current >= level`，`below` 反之。定义与用户意图落
`alerts`，命中落 `price_hits`；运行时状态（lastBarAt/lastClose/lastError/transport）
只在内存，页面可见时轮询。

核心面是 `ctx.investMarketWatch`（`read / supports / subscribe`），复用
`liveSourceFor` / `liveRegistry`，和 executor 盯盘、浏览器推送同一条上游。arm 先
`read` 一根已收盘 bar 播种，没有就 error + 退避且不订阅；进行中的 bar 按
`time + timeframe` 设 bar-close timer，11:30 / 15:00 的最后一根不用等下一交易日。
v1 一条预警一条规则，周期只做 `1m / 5m / 15m / 30m / 1h`。

### mux 与 agent 订阅

core 提供 mux kind `alerts`（journal，key `{ alertId? }`）与
`ctx.investAlertStream`。schedule 在 `hit` / `changed` / `status` 时 publish；
agent 用 `executor.subscribe`（`{ kind:'alerts', key:{alertId?} }`）或 executor session 的
`subscribe` action 收命中，用 `executor.unsubscribe` / `unsubscribe` 退订；浏览器用
`ctx.invest.alerts`。`agentSessionIds` 决定命中是否直接写进 agent 会话：
空数组只写 `price_hits` 并发布 mux 事件；非空时逐个目标 `agent.followup`。
离线与已归档会话只跳过，不激活、不唤醒；子 agent 会话同样只在活着时投递。
agent 订阅是独立通道，收不收 mux 事件与投递目标无关。订阅目前不按 owner
过滤（有 executor session 的 agent 可按 alertId 或空 key 订阅）。页面收到事件后
合并 `refresh()`，10 秒轮询保留为断线兜底。

### 全局 outbox 与消息中心

价格预警与事件提醒命中后，schedule 在落各自的命中表之后调用
`ctx.investOutbox.push(...)`，写一条给用户看的消息：`title` 是规则/候选标题，
`body` 是 `ticker + 方向 + 价位`（事件是订阅名 + 摘要），`refs` 带结构化标的、
`alertId` / `hitId` / `taskId` 与 URL。宿主把消息落 SQLite 并发布 mux `outbox`；
核心浏览器半弹 toast，并在首页右上角的「消息」与图表页的「提醒」里列出。页面没
运行时不弹 toast，消息仍在宿主库里，下次打开可见。

## 存储

`defineDomain({ name: 'dsh_invest_schedule', version: 1, layout: 'per-record' })`，五张表：

| 表 | 内容 |
|---|---|
| `tasks` | 任务记录（timing、rule、scheduledAt、status、failures、lastResult、workspace?、sessionId?） |
| `runs` | 每次执行的记录（trigger、occurrenceAt、耗时、错误） |
| `hits` | 事件提醒命中（occurrenceKey、判定、理由、每个目标的投递结果、时间；每任务保留 200 条） |
| `alerts` | 价格预警定义 + `enabled`（用户意图）；运行期状态不落盘 |
| `price_hits` | 价格预警命中（barAt、price、level、direction、每个目标的投递结果；每预警保留 200 条） |

`ctx.storageDomain.open(spec)` 挂在 `ctx.effect` 里，卸载时 `close()`。读是同步内存读，
写按 domain 的唯一写链排队；界面只在 `domain/changed`（经 SSE）后重读。

## 界面

「我的」下的三张二级页：

- **事件提醒（event-alerts）**：`event-alert` 任务的**发车板**。左列是下次触发的钟点与
  相对日，任务按它排序；全页只有一个「下一个」用品牌蓝标出。空态给「新建事件提醒」。
  点一行进**任务详情页**：下次触发、倒计时、规则原文、执行/暂停/删除、执行历史与命中；
  新建/编辑走事件编辑器（标的 symbol picker、查询、节奏、来源、关键词/prompt、投递）。
- **自动化任务（schedule）**：只列非 `event-alert` 的任务与只读的「应用内置」；
  没有可新建的非事件处理器时不显示「新建」。
- **价格预警（price-alerts）**：状态徽章、最近收盘/最近触发、筛选与搜索；详情列规则、
  运行时状态与最近命中；编辑器填标的、方向、价位、周期、投递与工作区。

三个条目都在 `dsh-invest-me.items` 注册，页头返回走页面栈，窄屏与全屏同一套版式。

## 动作

事件提醒一组 `me.schedule.event-alert.{list,create,update,pause,resume,run,lastResult}`：
`create` 只建 `event-alert` 任务，`payload = { spec }` 且节奏从 `spec.every` 推出；
`payload.spec.agentSessionIds` 是投递目标（省略时用动作上下文会话，`[]` 只记录）；
任务上的 `sessionId` 记录创建它的会话。`update` 的 `workspace: null` 清成全局；
`list` 只列事件提醒。动作只操作持久任务，不暴露 `declare` / `define`。

价格预警一组 `me.schedule.price-alert.{list,create,update,pause,resume,remove,lastEvent}`；
`create` 的 `agentSessionIds` 决定投递目标；省略时用动作上下文会话作默认，显式空数组
表示只记录命中。`update` 省略时保留原目标，传 `[]` 或 `null` 清空。

## 路由

`/dsh-invest-schedule/*`（loopback）：`GET/POST /tasks`、`GET/PATCH/DELETE /tasks/:id`、
`POST /tasks/:id/{run,pause,resume}`、`GET/POST /alerts`、`GET/PATCH/DELETE /alerts/:id`、
`POST /alerts/:id/{pause,resume}`、`GET /events`（SSE）、`GET /status`、
`GET /agent-sessions`（可绑定会话与在线/归档状态）。

## 已知限制

- 任务与运行记录分两条写；崩在中间会重跑同一个发生时点。处理器必须幂等。
- 运行记录每个任务保留最近 50 条。
- 价格预警一条规则、周期不含日线、不补发停机期间错过的穿线；运行时状态不落盘，
  重启后从最后一根已收盘 bar 重新播种。
