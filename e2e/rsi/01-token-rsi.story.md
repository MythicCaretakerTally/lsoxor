# 01 · Token RSI 路径（US-101）故事设计

> **RSI = Recursive Self-Improvement（递归自我改进）。**
>
> 这条路径要证明的是一个能自供血的循环：
> **用户买 Token Plan → 连交易所 → 开实盘 → 让 agent 用 Token Plan 的模型交易 →
> 赚到钱 → 拿赚到的钱续费 Token Plan → agent 继续运行/继续做下一轮。**
> agent 的产出反过来支付 agent 自己的运行预算，循环因此可以递归下去。
>
> 同名实现：`01-token-rsi.spec.ts`。外部世界全部本地替身（`e2e/fixtures/`），
> DSH 自己的会话、模型选择器、`invest_action` 工具、执行会话、风控与订单门
> 都是真的。

## 为什么叫 RSI

RSI 在这里指 **Recursive Self-Improvement**：agent 用用户付钱的
Token Plan 模型去实盘交易，赚到的收益再买回 Token Plan —— **这一轮的输出是下一轮
的输入**。只验证「登录成功」或「下单成功」都只覆盖了循环里的一段；这条故事要求
同一个闭环里同时出现「模型来自 Token Plan」「钱真的赚到」「赚到的钱回到 Token
Plan」。

## 用户轨迹（7 步）

| # | 用户看到/做了什么 | 页面与入口 | 故事里的关键断言 |
|---|---|---|---|
| 1 | 登录 Token Plan，拿到余额、套餐与模型清单 | 投资面板 →「我的」→ Token Plan → 密码登录 | 余额 `$12.40`、套餐 `Pro`、模型清单里有 `deepseek-v4-flash` / `deepseek-v4-pro` / `qwen3-max`，且出现「用余额续期」 |
| 2 | 添加交易所，连接账户 | 图表页设置 →「交易账户」→ 选 Gate（ccxt 替身）→ 填 Key/Secret → 探针并连接 | 探针通过、四项能力逐项可用、至少派生出一张 live 账户卡（`… · Spot`） |
| 3 | 点资产页右上角「实盘」，打开实盘执行会话 | 投资导航「资产」→ 右上角 `Live` | `POST /trading/live-session` 回 200；执行会话页出现且 id 是 `live` |
| 4 | 标题右边的连接状态与当前 agent session 建联 | 执行会话标题行 `AgentLinkBadge` | 标题右侧是 `Linked`（当前 session 已在连接里；产品默认在打开实盘时自动建联，旧路径会露出「加入」，点它走同一条 link） |
| 5 | 把 agent 的模型切到 Token Plan 模型 | 宿主模型选择器（会话输入框右下角） | 菜单里出现 `dsh-invest Token Plan` 分组；选中 `deepseek-v4-pro` 后触发按钮的 `aria-label` 变成该模型 |
| 6 | 让 agent 买入、再平仓 | 对话输入框发两句话；agent 通过 `invest_action` 调 `executor.actions` / `executor.submit` | 重新打开实盘会话，「Trading」页底部的 **Positions** 页签先出现 `BTC/USDT` 持仓，平仓后持仓消失 |
| 7 | 看到收益，再充值/续费 Token Plan | 实盘会话「Fill history」；投资导航「资产」；再回 Token Plan | 成交历史里卖出价高于买入价（收益）；资产页照一张；用余额续期后套餐结束日期变化 |

## 外部世界怎么模拟

### Token Plan 站点（`e2e/fixtures/mock-token-plan.mjs`）

在原有的登录 / 自述 / 套餐 / 模型 / token 列表之外，补了两条：

- **`POST /v1/chat/completions`**：OpenAI Chat Completions 的 SSE。带
  `invest_action` 工具的请求按「读动作 → 提交 → 收尾」脚本化地回答工具调用；
  标题生成等不带工具的请求回一句普通文字。这样切到 Token Plan 模型后，
  agent 的这一轮是真的发到「Token Plan 站点」的，而不是在会话层伪造一个模型。
- **`POST /api/subscription/balance/pay`**：用余额续期。每次把套餐 `end_time`
  往后推 30 天，界面上的 `Ends …` 随刷新变化 —— 这就是第 7 步的可断言结果。

### 交易所（`e2e/fixtures/mock-ccxt.mjs`）

在原有的 104 个交易所 id 与订单生命周期之外，补了「成交会改变账」：

- `fetchBalance` 读的是实例自己的现货余额；买入扣计价币、加基础币（含 0.1% 手续费），
  卖出反向。
- 买入成交后该标的的标记价上行 10%（卖出不动）。于是 `0.0015 BTC` 在
  `60,000` 买入、`66,000` 平仓，已实现盈亏约 **+$9** —— 恰好够一个月的 Pro（$8）。
  这个上行只存在于本地替身，不改变生产路径。
- `fetchPositions` 回到空数组：旧实现里那条固定的 `BTC/USDT:USDT` 多头会让实盘
  会话一打开就带着 +200 的浮盈，既不来自 agent 的交易，也让「收益」无法与下单
  建立因果。

## 关键裁定

1. **风控档**：live 账户默认 `human-approval`。这条故事要让 agent 自主下单，
   所以在打开实盘前用账户编辑同一条 `PATCH /trading/accounts/:id` 把本次派生的
   live 账户调成 `full-access`。逐单审批本身由
   `executor-session/03-human-approval` 覆盖，不在这条路径里重复。
2. **实盘会自动建联**：资产页的「实盘」按钮把当前 agent session 写进会话 header，
   所以标题右边通常直接是「已连接」。故事同时兼容「加入」入口（旧宿主 / 没带
   session 时会出现）。
3. **出生名单要进投影**：header 里的 `agents` 是创建时的事实，事件流里没有对应的
   `link/agent-opened`。读侧冷折（无检查点）时必须把 header 的出生名单交给投影，
   否则要等到第一条链接事件才能看见「已连接」。修复在
   `dsh-invest-executor-api` 的 `checkpointStateOf` 与 `api.ts`，用例
   `tests/api.spec.ts` 的「keeps the header birth roster …」。
4. **agent 动作是宿主动作**：模型只调用唯一的 `invest_action` 工具；
   `executor.submit` 里的 `target` 从 `executor.actions` 的返回里取（同一个会话可能
   还有永续账户，按 `executorId` 的 `:spot` 后缀挑）；`admission: immediate` 让
   提交立即唤醒 loop，不用等 5 分钟的定时拍。
5. **收益的口径**：会话页脚 PnL 对 live 账户没有 `initialCash` 基线，恒为 0；
   资产页的「Realized P&L」由成交重放（`bookFromFills`）得到，但同一轮 SPA 里的
   组合投影可能还拿着平仓前的一帧（刷新/重进才会变）。所以收益的**判据**放在
   live 会话视图的成交上：卖出成交价 > 买入成交价；成交历史页是用户看得到的那
   一面，资产页只照一张相。
6. **动作完成后要重新打开实盘页**：`executor.submit` 是 display 动作，动作完成后
   投资面板会被建议回默认页、执行会话页随之卸载；页面卸载会停掉这条 live 会话的
   loop，排队的 action 要等下一次打开页面 resume 才执行。所以故事在发完指令、
   等这一轮收尾后重新点「实盘」打开会话，再等成交 —— 这既是用户会做的事
   （回来看一眼），也让「排队 → resume → 成交」的时序稳定。
7. **submit 后的唤醒要打在对的栈上**：`executorSessionsFor.submit` 里的
   `executorHostFor(root)` 是**工作区**栈，而 `live` 会话的数据根在
   `~/.dsh/invest/live`。拿错栈时 wake 是 no-op，agent 的 submit 会一直排队到
   页面 resume 或下一次自然 tick（5 分钟）。修复是改走 `(await stackOf(id)).host.wake(id)`，
   让「下单 → 立即成交」在 agent 动作里成立。
8. **动作清单的 target 要收窄**：`executor.actions` 给界面的 target 带着
   `pluginId/kindLabel/mode`（选型用），而 `action/call` 事件只允许
   `kind/executorId/accountId`。agent 把清单里的 target 原样回传给
   `executor.submit` 时，格式层会把多出来的键判成 `invalid-event`，整条提交落空。
   修复在 `dsh-invest-executor` 的 `compose.ts`：写日志前统一收窄
   （`eventTargetOf`），用例在 `tests/compose-queue.spec.ts`。

## 数据与账户

- 登录账号：`e2e-token-plan` / `e2e-token-plan`（`mock-token-plan.mjs` 导出）。
- 连接：Gate（ccxt 替身）+ `mock-key` / `mock-secret`。
- 账户：由探针派生，id 形如 `gate-live-<随机>-spot`；不用手写账户文件。
- 交易：`BTC/USDT`，市价买卖各 `0.0015`（名义 90 / 99 USDT，正好落在默认风控
  上限 `maxOrderNotional=100` 之内）。

## 产物（`testInfo.outputPath`）

`rsi-01-token-plan.png`、`rsi-02-exchange.png`、`rsi-03-live-session.png`、
`rsi-04-agent-linked.png`、`rsi-05-model-menu.png`、`rsi-06-bought.png`、
`rsi-06-closed.png`、`rsi-07-profit.png`、`rsi-08-renew-confirm.png`、
`rsi-08-renewed.png`。

## 跑

```bash
DSH_E2E_PATH=e2e/rsi pnpm run e2e        # 第一次/改过 src
DSH_E2E_PATH=e2e/rsi pnpm run e2e:run    # 已构建过，只改 e2e 或 fixtures
```

套件在 CI 里单独跑（`SUITES` 的 `rsi`），假设隔离工作区里没有别的 live 账户；
不需要真实凭据、公网或交易所 Key。


---

📡 daily picks: [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
