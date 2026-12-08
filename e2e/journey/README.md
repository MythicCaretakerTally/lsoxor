# journey —— 新用户路径的真实页面故事

回答的问题：**一个刚装好 dsh-invest 的人，按「首跑 → 看盘 → 自选 → 建策略 →
纸面盘 → 复盘」走一遍，每一步都走得通吗？**

这套故事按安装顺序编号，但每条自己建数据，可以单独跑。共用 `scripts/e2e.mjs`
起的隔离 DSH（临时 `DSH_HOME` + 临时工作区 + mock Viben），行情走公网。

| 文件 | 用户轨迹 | 钉住什么 | 截图（`testInfo.outputPath`） |
|---|---|---|---|
| `01-install.spec.ts` | 装好之后打开投资面板 | 左栏有入口；七个一级页面都在；`/dsh-invest/health` 200 且 `ok`；不是「装上了但什么都没注册」 | `journey-installed.png` |
| `02-first-run.spec.ts` | 干净 home 首开 → 选市场/目标 → 关掉 → 刷新 | 引导自动出现；没选市场时禁用原因贴着选项；选完提示消失；关掉后刷新不再弹 | `journey-onboarding.png` |
| `03-chart.spec.ts` | 打开图表 → 切到与当前不同的一档周期 | K 线画出来（canvas 可见）、没有「数据源不可用」死屏；图上周期标识跟着换。文档落盘由 `e2e/packages/chart` 覆盖（那条要等 4h 数据） | `journey-chart.png` |
| `04-watchlist.spec.ts` | 打开空自选 → 加一只 BTC/USDT | 空态有可读出路；空表不显示「等待行情」；首次建空文件不弹系统警告；加完行里有真实价格与「实时」 | `journey-watchlist-empty.png`、`journey-watchlist.png` |
| `05-strategy.spec.ts` | 新建策略 → 免责门 → 提示词/名字/风控 → 确认 | 走完五步向导；列表出现该策略；右侧栏默认宽度下名字完整可读、行上有 `strategies/<slug>` | `journey-strategy.png` |
| `06-paper.spec.ts` | 策略行 → Executor Session → 选 paper 执行器/资金 → 开始 | 执行会话页出现 Stop、五个视图都在、状态是 running；没有 1970 这种坏日期 | `journey-paper.png` |
| `07-review.spec.ts` | 从策略列表打开 paper 会话 → 交易详情 / 订单历史 / 成交历史 | 权益与「至少需要两个样本」的曲线说明；订单/成交空态都有下一步；不是空白表 | `journey-review-trade.png`、`journey-review-orders.png`、`journey-review-fills.png` |
| `08-hot-list.spec.ts` | 首页「热榜」→ 快速连切到最远的类目再切回 | 只预取相邻类目时，快速切换的落点仍有行 / 可见加载标签 / 可重试失败说明之一；不是空卡，也没有「数据面未就绪」这种内部词 | `journey-ranking.png` |
| `09-template-watch.spec.ts` | 首跑 → 选 cn/watch → 模板卡「盯住一只票」→ 发送 → 600519 日线 + MA → 我的 → 价格预警 | 图里是 600519 的 `D` 周期且至少一条指标；价格预警列表里有 600519、状态 active/starting；`onboarding.json` 的 `templates` 记住已跑过的卡（需 `DSH_E2E_SCRIPTED_MODEL=1`） | `journey-template-watch.png` |
| `10-template-paper.spec.ts` | 首跑 → 选 crypto/paper-trade → 模板卡「先纸面盘跑一周」→ 发送 → paper 会话 | 会话运行中、交易页有权益；该会话目录的 `session.sqlite` 里 header 是 paper、绑着 agent 建的策略（需 `DSH_E2E_SCRIPTED_MODEL=1`） | `journey-template-paper.png` |
| `11-template-chart.spec.ts` | 首跑 → 选 crypto/research → 模板卡「一句话出图」→ 发送 → BB + MACD + 画线 | `chart.json` 里有两条指标与一条画线（需 `DSH_E2E_SCRIPTED_MODEL=1`） | `journey-template-chart.png` |
| `12-paper-trading.spec.ts` | 新建策略 → 策略行的「执行会话」→ 选 Binance 现货模拟盘、起始资金 10000、完全权限 → 启动 → 票据里按市价买入 0.001 BTC/USDT → 看持仓/权益/敞口 → 用持仓的「平仓」市价卖出 → 复盘订单与成交 → 停会话 | 买入后持仓是 0.001 BTC/USDT、权益仍是 10000 附近、敞口不是 0；卖出后持仓空态、敞口 0.00%、订单与成交各两条；会话库里的头是 paper、两笔 `fill/fill` 已落盘 | `us52-holding.png`、`us52-equity.png`、`us52-orders.png`、`us52-fills.png`、`us52-stopped.png` |
| `13-workbench-states.spec.ts` | 两条：① 两执行器会话的 dock/执行器/账户/五个视图/聊天模式；② 单执行器 perp 票据的七种订单类型、买卖、只减仓、止盈止损、校验、待审批→批准/拒绝 | 执行器 all 行的 indeterminate/checked/selectionCleared；multi-executor prompt；账户筛选的 no-account 空态；三档聊天模式与折叠时机的 localStorage；七种类型的字段与 submit 禁用/启用；审批卡 pending/approved/rejected | `us53-multi-executor.png`、`us53-perp-ticket.png`、`us53-ticket-types.png`、`us53-approval.png`、`us53-approved.png` |

### US-52 的细化轨迹

1. 打开投资，等图表页把图表列表读完，再切策略页；新建策略（提示词、名字、允许 `BTC/USDT`），列表行尾出现「执行会话」。
2. 点「执行会话」，在启动器里确认：Binance 现货模拟盘已选中、起始资金 `10000`、标的 chips 是 `BTC/USDT`、风控是完全权限、启动按钮可用。
3. 启动后先看执行会话页：状态是运行中，账户是 Paper。
4. 展开底部「下单」，把标的切到 `BTC/USDT`，等盘口 ready；票据显示 spot、当前持仓 `—`；切「市价」，数量填 `0.001`，点买入。
5. 时间线出现 Place order、Accepted、Account balance updated——这是用户能看到的受理与扣款回执。
6. 持仓卡出现 `0.001 BTC/USDT` 的开仓价格/标记价格/市值/PnL；「挂单」页是空态；交易页权益仍在 10000 附近，敞口不再是 0。
7. 在持仓卡点「平仓」，票据预填一张卖出市价单：方向 sell、数量 `0.001`；确认后提交。
8. 持仓回到空态；订单历史两条（Buy / Sell，都是 Filled），成交历史两条（都带 Fee）；交易页敞口 `0.00%`，PnL 已结算（正负由两次成交价决定）。
9. 停止会话；读 `.dsh/invest/executor-sessions/<session-id>/session.sqlite`，确认 header 是 paper、两笔 `fill/fill` 已落盘，状态是 stopped。

### US-53 的状态覆盖

`13-workbench-states.spec.ts` 把工作台的状态分成两块，全部用页面上的 `data-*` 锚点与可读文本断言：

| 状态面 | 覆盖到的状态 |
|---|---|
| `SessionUiState` | dock 折叠 / 展开；dock 页签 order / positions / orders；内建视图 chat / trajectory / trade / history / fills；聊天模式 detailed / balanced / compact；折叠时机 completion / next-input；执行器 1 个 / 2 个 / 全选 / 清空、all 行 indeterminate / checked / selectionCleared；账户全选 / 全不选（持仓与挂单各自的空态）；`order-submitted` 后 dock 折叠（US-52 的成交步骤） |
| 票据 | 七种订单类型 limit / market / stop-limit / stop-market / take-profit-limit / take-profit-market / trailing-stop 的字段组合；买 / 卖；只减仓开关；止盈止损展开 / 收起；缺价的校验文案与 submit 禁用；市价无价格输入 |
| 审批 | 待审批卡（pending、倒计时、策略行）、批准后成交、拒绝第二笔后不产生新成交；策略按钮 auto-reject / auto-accept / agent 的默认选中态 |

执行器菜单用 `Escape` 关闭（host `Menu` 自己的关闭键），不要用坐标点击页面空白，否则可能误触票据的标的搜索并把遮罩留在场上。

## 跑

```bash
# 第一次/改过 src：先构建
DSH_E2E_PATH=e2e/journey pnpm run e2e

# 已构建过，只重跑
DSH_E2E_PATH=e2e/journey pnpm run e2e:run

# 只跑一条
DSH_E2E_GREP='US-44' pnpm run e2e:run
```

需要公网（Binance / 腾讯 / 新浪的行情），Viben 的 tab 走 `e2e/fixtures/mock-viben.mjs`。
`07` 用 host 路由种一条 paper 执行会话（创建轨迹由 05/06 覆盖），不需要真实模型凭据。

`09`/`10`/`11` 的模板卡只把 prompt 预填进输入框，发送之后的 agent 回合走脚本化模型：
跑这三条（或整条套件）时带 `DSH_E2E_SCRIPTED_MODEL=1`，CI 的 journey 套件已带；
没有这个变量时它们自己 skip。

## 已知边界

- 「装包」本身由 `scripts/e2e.mjs` 的 `dsh plugin add` 完成；`01` 钉的是装完后的
  可观察结果（入口、七个页面、health），不是再点一遍安装。
- 首跑引导里的「开始引导」只把用户带到模板卡；点卡才开 agent 会话并预填 prompt。
  `02` 只验问卷与关闭，不验模型对话。
- 行情失败时首页/图表会落到各自的错误态；这套故事不注入失败时序，失败分支由各包的
  vitest 覆盖。
