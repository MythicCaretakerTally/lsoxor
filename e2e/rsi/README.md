# rsi —— Token Plan → 实盘交易 → 收益 → 续费（Recursive Self-Improvement）

回答的问题：**agent 用自己的产出支付自己的运行预算 —— 这条 Recursive
Self-Improvement（递归自我改进）闭环在真实页面上走得通吗？** 也就是：用户买
Token Plan → agent 用它的模型在实盘赚钱 → 收益再买回 Token Plan。

外部世界是本地替身（`e2e/fixtures/`）；DSH 自己的会话、模型选择器、
`invest_action` 工具、执行会话、风控与订单门都是真的。

设计说明：[`01-token-rsi.story.md`](./01-token-rsi.story.md)（RSI = Recursive Self-Improvement：循环怎么闭合、替身取舍与关键裁定）。

| 文件 | 用户轨迹 | 钉住什么 | 截图（`testInfo.outputPath`） |
|---|---|---|---|
| `01-token-rsi.spec.ts` | 「我的」→ Token Plan 登录 → 设置里连接 gate（mock ccxt）→ 资产页右上角「实盘」→ 标题右边的连接状态 → 宿主模型选择器切到 `deepseek-v4-pro` → 两轮对话让 agent 买入/平仓 → 看成交历史与资产页 → Token Plan 充值入口与用余额续期 | 登录后余额 `$12.40` 与 3 个模型；探针出 4 项能力并至少派生一张 live 账户卡（Spot）；实盘会话 `live` 打开且连接状态是「已连接」；模型选择器的 `aria-label` 变成 Token Plan 模型；重开实盘会话后 Positions 页签里的 `BTC/USDT` 持仓出现又消失；成交历史里卖出价高于买入价；资产页截一张；续期后套餐结束日期变化 | `rsi-01-token-plan.png`、`rsi-02-exchange.png`、`rsi-03-live-session.png`、`rsi-04-agent-linked.png`、`rsi-05-model-menu.png`、`rsi-06-bought.png`、`rsi-06-closed.png`、`rsi-07-profit.png`、`rsi-07-assets.png`、`rsi-08-renew-confirm.png`、`rsi-08-renewed.png` |

## 这条路径依赖的两处替身

- **Token Plan 站点**（`e2e/fixtures/mock-token-plan.mjs`）：登录 / 模型清单 / 余额 /
  套餐之外，多了一条 `/v1/chat/completions`。切到 Token Plan 模型后，agent
  的模型请求真的发到这里；替身按用户是「买入」还是「平仓」脚本化地回
  `invest_action` 工具调用（先 `executor.actions` 拿 target，再 `executor.submit`），
  标题生成这类不带工具的请求回一句普通文字。
- **CCXT 交易所**（`e2e/fixtures/mock-ccxt.mjs`）：现货余额按成交变动，买入成交后
  标记价上行 10%（卖出不动）。于是 `0.0015 BTC` 的买入/平仓会产生约 `+$9`
  的已实现盈亏 —— 正好是一个月 Pro 的价格，故事结尾拿它续费。这个上行只存在于
  本地替身，不改变生产路径。

## 前置与注意

- 这条故事把账户风控档从 live 默认的 `human-approval` 调到 `full-access`
  （与账户编辑同一条 PATCH 路由），好让 agent 自主下单；逐单审批本身由
  `executor-session/03-human-approval` 覆盖。
- 它假设隔离工作区里没有别的 live 账户（套件在 CI 里单独跑；本地跑请只指这个目录）。
- 不需要真实凭据、公网或交易所 Key。

## 跑

```bash
DSH_E2E_PATH=e2e/rsi pnpm run e2e        # 第一次/改过 src
DSH_E2E_PATH=e2e/rsi pnpm run e2e:run    # 只改了 e2e 或 fixtures
```

## TODO
第二条 rsi 路径：策略 rsi：
策略 rsi 是模型在本地下载好历史数据，本地回测、拿到回测结果、分析回测结果、改策略代码、重新回测，如此循环。

第三条 rsi 路径：交易 rsi：
交易 rsi 是模型在实盘过程中沉淀策略，微调策略执行、拿到市场反馈和实盘收益、复盘、调整交易策略，如此循环。

这两条 rsi 路径偏模型侧，e2e 先不做。
