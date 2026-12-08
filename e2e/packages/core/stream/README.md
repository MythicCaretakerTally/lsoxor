# 合并推送：真实 DSH 里的「一条上游连接」

这条故事回答的是单元测试回答不了的问题：**在真的 DSH 页面里开图、开盯盘之后，
宿主到底挂了几条到交易所的 WebSocket？**

## 用户故事

| 故事 | 用户行为轨迹 | 关键断言 / 证据 |
|---|---|---|
| **一只工作区一条上游连接** | 起一个只统计 CONNECT 的本地代理并写进工作区 `settings.json` → 设置里建 paper 账户 → 进交易 → 建策略（白名单 `BTC/USDT, ETH/USDT`）→ 建 Executor Session（`sourceId: binance`，与 agent 建 Executor Session 同一个路由）并启动 → 等盯盘订阅 → 回图表 | `data-stream.binance.vision:443` 的 CONNECT 隧道**任何时刻都只有 1 条**：等它出现 → 采样 15 秒峰值 ≤ 1 → 图表起来后仍是 1 |

## 为什么用代理数，而不是 `lsof`

合并推送的收益是**宿主侧的连接数**，浏览器里看不见。第一版用 `lsof -p <宿主 pid>`
数，但在这台机器上 Playwright worker 里的 `lsof` 看不到 e2e 宿主进程的 socket
（同一条命令在 shell 里能看见，能看到系统其它 daemon）。代理是这里唯一稳定的观测点，
而且它测的正是用户真实走的路径：宿主按设置走 `CONNECT` 隧道 → 交易所。

代理只做三件事：读 `CONNECT host:port`、回 `200`、双向 `pipe`。**`CONNECT` 头可能和
TLS ClientHello 粘在同一个包里**，所以必须按 `\r\n\r\n` 切开、把剩下的字节原样转给
上游 —— 多转一个字节就是 `tls_get_more_records: packet length too long`。

## 为什么 Executor Session 走 HTTP 而不是表单

盯盘订阅的前提是 `session.provenance.providerId`（“这条 Executor Session 盯哪个数据源”），而
**建 Executor Session 的表单里没有这个字段** —— 只有 agent 走 `POST /dsh-invest/executor-sessions`
时才会带策略与数据源声明。用工单建出来的 Executor Session 在宿主日志里是「没有绑定数据源,行情订阅跳过」。
所以账户与策略仍然走界面，Executor Session 走同一个 HTTP 路由。

## 本地运行

前置：`dsh` 在 PATH、本机有 Chrome、能访问 Binance 公共端点。

```bash
pnpm e2e                                        # 全量（会先 build:all）
DSH_E2E_PATH=e2e/packages/core/stream/01-single-upstream.spec.ts pnpm e2e   # 只跑这条
```

`scripts/e2e.mjs` 建临时 `DSH_HOME` + 临时工作区、注册各包、起 `dsh web --no-open`，
再把带 token 的 URL 与工作区路径交给 Playwright。
