# AGENTS.md — dsh-invest-executor-ticket

执行会话里那张下单票：模型派生、草稿校验、`ActionCall` 构造、票与五档盘口的渲染。

## 边界

- 只依赖 React（peer）与 [`dsh-invest-executor-api`](../../api/dsh-invest-executor-api)，且三次引用全是 `import type`。
  不要新增运行时依赖，也不要为了几个类型去 import `dsh-invest-executor` 本体或 api 的 `src/*` ——
  那会把 domain/host 半拖进浏览器包。
- 不要 import [`...-session-ui`](../dsh-invest-executor-session-ui)、core 的 `dsh-invest` 或任何 provider：
  依赖方向是它们指向这里。
- 这个包不注册 Cordis 东西、不发请求、不读文件、不碰 session log。不要在这里加 `apply` / `ctx` / 路由 / `inject`。
- executor 与品种的选择、标的的来源属于 [`...-session-ui`](../dsh-invest-executor-session-ui)；
  盘口抓取属于 core 浏览器半的 `src/client/executor-depth.ts`；下单后的回执与订单状态属于
  session log 与 projection。要动这些，去对应的包。
- `OrderBookLevel` 是跨包类型：core 的 depth 折叠器产出它，`...-session-ui` 的 `loadBook` 签名用它。
  改它的字段就是改 wire 形状，必须同时看 `packages/dsh-invest/src/client/executor-depth.ts`。

## 不变量

- `TICKET_VARIANTS` 是四个品种的唯一默认表。`createTicketModel` 里传了 `capability` 就**整体取代**
  `action.capabilities`（唯一例外是 `instruments` 会回落），不是逐字段合并；改成合并会让
  「capability 说了什么就是什么」这条失效，而 `...-session-ui` 正是靠传第二参覆盖它。
- 加品种/改单位集合要一次动三处：`TicketKind`、`TICKET_VARIANTS`、`legalUnit`。后两处是类型逼着的，
  `legalUnit` 不是——漏了它，capability 给的非法单位会被原样用进票里。
- `legalUnit` 的静默夹取是有意的（capability 说 hk 用 `coin`，票上就是 `share`）。
  不要把它改成抛错：capability 来自 provider，票不能因为一个字段就整张不画。
- `styles.ts` 的 `injected` 是 `WeakSet<Document>`，disposer 会同时删掉守卫以便重挂；
  `ensureTicketStyles()` 的缺省参数是全局 `document`，在任何可能没有 DOM 的环境里调用必须显式传 `doc`。
- 变体注册表是模块级 `Map`，没有清空入口。测试里注册过就必须 dispose，否则同键的下一轮注册会抛
  `duplicate-ticket-variant`；`ticketVariantKeys()` 只服务于诊断与测试，不要当业务 API 用。
- `Ticket.tsx` 里的 `data-ticket-*` / `data-ob-*` 属性是跨包测试与 e2e 的挂钩：
  `...-session-ui` 的 `tests/views.spec.tsx`、`tests/responsive.spec.tsx` 都在查 `data-ticket-submit`。
  改名等于改契约。

## 改动判据

- 新增品种是破坏性改动，不是配置：`TicketKind` 是闭合联合，spec §5.5 的 product ticket matrix 只有四行。
  先改 spec 与 plan，再来改这里。
- 订单类型、tick、整手、涨跌停这类差异要参数化到 capability，不要在 `Ticket.tsx` 里加 `kind === ...` 分支。
- 新的表单形状（预测市场、期权、券商算法单）走 `registerTicketVariant`，不要往通用 `Ticket` 里塞条件。
- 公共出口只从 `src/index.ts` 增加；不要 deep import `src/*`。`model.ts` 里的 `VariantDefaults` 是
  **故意私有**的别名，不要为了「文档好写」把它导出。
- 文案在 `src/i18nZh.ts` / `i18nEn.ts`（key 以 `executor.` 开头）。组件接受 `t?: Translate`：
  生产路径由 session-ui / 核心传入，缺省退回本包中文文案。`OrderBook` 的 `t` 与 `Ticket` 同一条语言面，
  不要另造一个只有一半调用方认的 locale prop。
- 样式只能加 `.dsh-invest-ticket` 前缀的顶层选择器，响应式只能用 `@container`。
  只有 `tests/order-book.spec.tsx` 会逐条扫选择器前缀；core 构建期那两条样式自检
  （`checkClassCoverage` 与 `checkThemeTokens`）只扫 `packages/dsh-invest/src/client` 与 `src/shared`，
  **扫不到这个包** —— 这里的类名拼错或 `--dsw-alias-*` 写成宿主没声明的名字，构建不会报，
  界面只是那一块没样式。

## 验证

```bash
pnpm --filter dsh-invest-executor-ticket exec tsc --noEmit -p tsconfig.json
pnpm --filter dsh-invest-executor-ticket exec tsc --noEmit -p tsconfig.tests.json
pnpm --filter dsh-invest-executor-ticket exec vitest run
```

## 相关文档

- spec：[`docs/invest/index.html`](../../../docs/invest/index.html) §5.5（product ticket matrix）、
  §5.6（响应式与盘口落位）、§11.2 的 I7 / I10
- plan：[`2026-11-21-invest-executor-11-client-ticket.md`](../../../docs/superpowers/plans/2026-11-21-invest-executor-11-client-ticket.md)
- 相邻包：[`dsh-invest-executor-session-ui`](../dsh-invest-executor-session-ui)、
  [`dsh-invest-executor-api`](../../api/dsh-invest-executor-api)
- 仓库级约定：根 [`AGENTS.md`](../../../AGENTS.md)（样式命名空间、注释、i18n、验证链分工）


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
