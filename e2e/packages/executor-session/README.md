# 真实 DSH 用户故事点击验证 —— 交易

这里存的是**在真实 DSH Web 页面上点出来**的交易回归轨迹，不是组件测试。
`scripts/e2e.mjs` 会：

1. 建一个**临时 DSH_HOME**，默认工作区也落在临时目录里；
2. 把 `packages/dsh-invest` 与 `packages/dsh-invest-watchlist` 注册进 `web` profile；
3. 起一个本地确定性行情服务，把临时工作区的 `settings.json` 指向它 ——
   仍然走 `settings → HostFeed → /api/v3/klines` 的真实链路；
4. `dsh web --no-open`，把带 token 的 URL 交给 Playwright；
5. 按下面的用户故事逐条点击，截图存到 `artifacts/e2e/`。

临时工作区**每次从没有交易账户开始**。账户的创建、编辑、测试连接和密钥都在
「设置 → 交易账户」（右侧栏「投资」→ 图表右上角设置 → `交易账户` tab）里；交易页
只保留只读的账户选择与创建 Strategy / Executor Session / 下单入口。所以交易故事的真实轨迹都比
过去多两步：**先进设置建账户，关掉设置后再从点导航「策略」进交易**。

## 用户故事与行为轨迹

| 故事 | 用户行为轨迹 | 关键断言 / 证据 |
|---|---|---|
| **US-1 从投资进入交易并选择执行器** | 新会话 → 右侧栏「投资」→ 图表右上角设置 → tab「交易账户」→ 看到交易所连接表单 → 选 Binance、填 Key/Secret → 关闭设置 → 图表钱包 → 交易页 | tab `aria-selected=true`；交易账户页有交易所连接表单与已连接列表；`API Key`/`API Secret` 可见，API Key 占位符提示会读 `BINANCE_API_KEY`（留空也可探针）；关闭后交易页有「设置 → 交易账户」说明、没有 `account-create`/`account-id`，仍有创建 Strategy/Executor Session；`us1-exchange-key.png`、`us1-trading.png` |
| **US-3 人工审批** | 设置 → 交易账户建 paper 账户 → 关闭设置 → 进交易 → 建 human-approval Executor Session → 启动 → 在 dock 下单 → 看到「等待确认」→ 批准 | 下单先暂停在待确认区；批准后变成已提交/成交；`us3-approval.png` |
| **US-4 只看行情的 Key** | 设置 → 交易账户 → 填一把没有账户权限的 Key/Secret → 探针 | 四项能力逐项显示；现货行情可用、账户能力不可用；连接仍保存且状态是「仅行情」；不生成账户卡；移除连接可干净回收；`us4-data-only.png` |
| **US-15 交易所 Key 派生只读卡片**（需真实 Key） | 设置 → 代理页填并测试代理 → 保存 → 交易账户页填真实 Key/Secret → 探针并连接 → 看四项能力与账户卡 → 重新探测 → 尝试移除连接 | 现货行情能力可用；连接卡出现；账户卡只读（没有编辑/删除按钮）；`accounts.json` 不含 secret，工作区里没有 `credentials.json`（密钥在 DSH 官方凭据域）；仓位/运行中 Executor Session 存在时移除被拒绝并给出可读原因；`us15-proxy-test.png`、`us15-probe-result.png`、`us15-exchange-connected.png`、`us15-derived-account.png`、`us15-remove-refused.png` |
| **US-8 创建策略向导** | 策略列表 → 新建策略 → 免责确认 → 提示词 → 名称 → 第 3 步只有数据源（账户在执行时随 Executor Session 指定）→ 「添加数据源」打开设置的数据页 → 风控（Autonomous 标红、上限）→ 确认创建 | 步骤条五步、footer 的禁用原因可见；提示词步骤显示预览路径；设置对话框停在数据页，关掉后向导不丢状态；900×560 下「创建策略」仍在视口内；创建后列表出现该策略；`us8-1-source.png`、`us8-1-prompt.png`、`us8-2-name.png`、`us8-3-settings.png`、`us8-3-bindings.png`、`us8-4-risk.png`、`us8-5-confirm.png`、`us8-5-small.png`、`us8-strategy-wizard.png` |
| **US-50 管理工作区** | 策略 → 更多 → 管理工作区 → 只有执行会话一张卡（策略列表与手动创建卡在策略 tab 里）→ 刷新看到 HTTP seed 的执行会话行 → 切全屏/深色/390px | 页面上没有策略列表与 `strategy-create`；策略只在「新建执行会话」的下拉里；执行会话行有状态胶囊与打开入口；全屏与 390px 都是单列且 `scrollWidth <= innerWidth`；`manage-sidebar-light.png`、`manage-sidebar-rows.png`、`manage-wide-light.png`、`manage-wide-dark.png`、`manage-phone.png` |
| **US-9 图表/自选/策略是同一个投资 tab 的三个页面** | 右侧栏「投资」→ 左侧导航点「策略」→ 再点「图表」 | 导航组三项且顺序为图表/自选/策略；宽屏竖排左侧、图标上文字下；点策略后交易页可见、图表不可见、策略项 `aria-current=page`；点图表回来；两次切换 tab 条始终只有「投资」一个；`us9-chart.png`、`us9-strategy-page.png`、`us9-back-to-chart.png` |
| **US-14 一句话让 agent 自己把交易配起来**（需真实模型） | 新会话里只说「帮我交易…」→ agent 调 `list_actions`（`auto_open_path=strategy`）→ 右侧栏打开并停在「投资策略」→ 读 `account.list`/`strategy.list`/`settings.get`/`source.list` → 缺配置时用 `ask_user_question` 问（用例自动作答）→ 建策略（含 `document`）、建 paper 账户、建 Executor Session、`executor.submit` 下第一笔 → 一次价格观察让信号把 agent 叫醒 | 右侧栏停在「投资策略」且 `.dsh-invest-strategy-list` 可见；`strategies.json` 里有本用例 uuid 前缀的策略，`strategy.md` 里写着 `BTC/USDT`；`accounts.json` 里是 `mode: "paper"`、白名单与单笔上限就是话里给的值；`strategies/<slug>/sessions/**/checkpoint.json` 的 `execution.kind` 是 paper、`transaction.csv` 里有 BTC/USDT 成交行；`us14-agent-trading.png` |
| **US-29 Executor Session 是页面栈上的一页** | 建 Strategy/Executor Session → 返回策略列表 → 展开并点 Executor Session → 整页盖住工作台 → 点返回键回列表 → 从策略详情再进一次 → Esc 退栈 | 整页层 `[data-dsh-invest-page-stack]` 可见、底页 `.dsh-invest-page-shell` 带 `aria-hidden=true`、返回键在执行会话标题行开头、没有额外 PageHeader、正文是 `[data-session-shell]`、整页内没有工作区面包屑/策略与执行会话菜单/待处理徽标；tablist 首字与返回键左缘同线，标题工具与暂停/停止右缘同线；返回后整页层消失、列表还在；从详情进入时 Esc 回到策略详情（不是列表）；`us29-executor-page.png`、`us29-back-to-list.png` |

| **US-40 新建执行会话弹窗** | 策略列表 → 行尾「执行会话」→ 执行器清单自动补齐（无「加载更多」）→ 选一个模拟盘市场 → 点「选择标的」按它的场馆搜标的（多选）→ 风控规则单选 → 切「历史回测」把标的收成单选并读预检；另一条把一张实盘账户播进 trading state，看「实盘 + 全权」的确认闸门 | 执行器清单不需要点按钮就翻到第二页（`limit=40` 的请求 ≥2 条）；目录请求带 `venues=binance`、选中项进 chips 与「本次运行」；风控两行单选、切到完全权限后收据跟着变；回测的标的是单选 radio、预检就绪、费用不是 —；深色与 390px 下内容不重排；未勾选确认时「创建并启动」禁用且闸门与按钮同屏；`us40-live.png`、`us40-live-symbols.png`、`us40-backtest.png`、`us40-backtest-dark.png`、`us40-backtest-390.png`、`us40-live-gate.png` |
| **US-18 提供商配置写入全局凭据域** | 图表右上角设置 → tab「提供商配置」→ 在选择器里选 `Kraken`（CCXT 几百个交易所都在选择器里）→ 填 API Key/Secret → 保存 | 选择器选项数 > 50；保存后出现已配置卡片、表单只剩掩码占位且该字段**立刻变为成功色高亮 + Configured 徽标**；值出现在临时 `DSH_HOME/.credentials.yaml`，不产生工作区凭据文件；工作区 `.env` 的 `LIXINGER_TOKEN` 读取时优先于启动环境/全局凭据；`us18-provider-config-saved-form.png`、`us18-provider-config-configured.png`、`us18-provider-config-connections.png` |
| **US-23 单个执行器的数据就绪台账** | 进交易页 → 右上角「模拟交易」→ 管理页的「插件 → 市场 → 品种」行 → 点该行的数据动作（`data-action="open-data"`，本次是 `补齐数据`）→ 停在「准备历史数据」台账 | 数据是湖里真的：先用 `POST /lake/downloads/static` 给 `binance · coinm` 种 10 条 static Intent（三只标的：一只两段窗口中间留 2 天真缺口、一只连续、一只只有 1h），由湖调度器自己去 Binance 公开 K 线接口取数并结算；管理页那行是 3 标的 / 66% / 需准备（最近两天的口径）；台账里覆盖环 57%、KPI `3`/`4 / 7`/`3 处`/`76.2 KB`/日期，矩阵 8 格全是真百分比（1h 67%、4h/1d 50%、小计 57%），缺口表 3 行（4h 50%、1d 50%、1h 67%，各 1 标的 / 1 段），「当前方案」7 条序列 / 4 / 7 / binance；`us23-manager-row.png`、`us23-data-ledger.png`、`us23-data-ledger-wide.png`、`us23-data-ledger-panel.png`、`us23-data-ledger-panel-wide.png` |
| **US-24 添加交易所 Key 卡片上的出口 IP** | 设置 → 提供商配置 → 添加交易所 API Key → 看到当前出口 IP（IPv4 / IPv6 分行）→ 复制 IPv6 → 出站代理改「不使用」→ 改「专用代理」并填地址 | IPv4 与 IPv6 分开显示、分开复制（点 IPv6 的复制后剪贴板里就是 IPv6）；默认跟随全局代理是 GET；「不使用代理」发出 POST `{proxy:{mode:'none'}}`；专用代理未填地址时不探测、填好后带 URL 重探；`us24-egress-ip.png`、`us24-egress-direct.png`、`us24-egress-custom.png` |
| **US-38 交易详情把会话事实读全** | seed 一条双账户的实盘形状会话 → 打开「交易详情」→ 看四个组合 KPI、账户账本与账户市值卡 → 展开账户菜单切到永续账户 → 切 1 日区间 → 深色与窄栏 | 权益 42.39 / 未实现盈亏 +1.15 / 持仓市值 230.53 / 挂单·审批 0；市值卡从「所有账户都报过快照」的 41.61 起算（+0.78，不是 +42.39），现金 30.46、持仓 230.53、区间高低 42.39/41.61、Live 徽标、本地时区时间轴；账本的现金/持仓/浮盈是真值；切永续后曲线变成 32.39；1 日区间仍可画；900px 下卡片无横向溢出；`us38-trade-detail.png`、`us38-trade-detail-dark.png`、`us38-trade-detail-narrow.png` |
| **US-114 会话面板里的自选** | 新会话 → 收起右侧栏 → 面板默认展示 5 条轮换自选 → 展开/收起 → hover 自选行看标的 header 与 SVG K 线或分时 → 点击行进标的页 | 7 条自选与 96 宽行内 spark（带零点虚线），默认 5 条轮换；标题尾部标出自选总数 7，底部「展开」只列 5 条、「收起」列全部并按涨幅从高到低排序且停止轮换；hover 卡有名称、代码、市场、当前价、涨跌幅、最高、最低、开盘；币图覆盖完整 24h 的原始 1m，A 股分时复用行情 spark 并按交易窗口压缩午休；图内当前价与卡片头部一致；点击行进标的页。空的自选/交易分区由 US-115 覆盖；`us114-session-panel-watch-default.png`、`us114-session-panel-watch-expanded.png`、`us114-session-panel-hover.png`、`us114-session-panel-hover-dark.png`、`us114-session-panel-hover-a-share.png` |
| **US-EXEC-RECORDS 执行会话记录页的分页与过滤** | 建 paper 执行会话 → 打开「订单历史」→ 首屏 20 笔 → 下滑自动加载 → 按方向过滤 → 清除 → 切「成交历史」→ 按标的过滤 | 首屏只渲染一页且显示「已加载 20」；滚到底自动追加；补到 45 笔后是「已加载全部 45 笔」；方向过滤后 22 笔、行都含「卖出」、清除回到 45 笔；成交按 `ETH/USDT` 过滤后 15 笔；快照替身只换 orders/fills，executor/action 目录仍是真的；`us-records-orders-top.png`、`us-records-orders-end.png`、`us-records-orders-filtered.png`、`us-records-fills-filtered.png` |
| **US-EXEC-TRAJECTORY 轨迹 tab 的诊断内容** | 建 paper 执行会话（只读快照用确定性替身）→ 打开会话 → 看 tab 间距/文字对齐 → 切「轨迹」看折叠 dock 自动展开 → 看轮次分组/活动概览 → 搜价格 → 按「交易」收窄 → 只看「异常」→ 全部折叠 → 展开一条动作 | tab 间距 20px、tab 与暂停按钮文字上缘对齐；切页签后 dock 从折叠变展开且 inner 有 transform 过渡；10 条可见事件、1 异常；轮次头有「第 1 轮」「正常完成」；动作行摘要含标的/方向/价格；展开后有字段与原始 JSON；搜索 `68420` 命中 3 条、交易族 2 条、异常 1 条；折叠后只剩 3 个分组头；`us-exec-trajectory.png`、`us-exec-trajectory-dark.png` |
| **US-EXEC-INVENTORY 每个 provider 的每个 executor 都注册** | 打开宿主 → `GET /dsh-invest/trading/executors` → 按 provider 分组核对 | Binance `paper:binance:spot`/`usdm`；Longbridge `testnet`/`live`；CCXT 六个 curated venue 各至少一个；Eastmoney 五个；Infoway 九个；FMP 两个；SSE/SZSE 各一个；Tencent 七个；Polymarket 一个；缺任何一个 executor id 即失败；`21-executor-inventory.spec.ts` |
| **US-STRATEGY-OPEN 策略 tab 秒开** | 右侧栏「投资」→「策略」→ 有/无上一份缓存 → 恢复一个真实的 JSONL Executor Session → 在会话页里等正文 → 切走再切回 | 200 ms 内出现确定的界面（缓存列表或骨架），1 s 内列表/会话正文；保存的 JSONL 会话视图会真正打开整页（不静默退回策略详情，不出现「一开一关」）；会话 `view` 请求超过 30 s 读时限时出现可重试错误；空投影不再烧 18.05 s；验收口径与测量方法见 `28-strategy-tab-fast-open.story.md`（暂无对应 spec） |
| **US-41 Chat 列表两行轮次头** | 建 paper 执行会话 → 打开 Chat → 下一笔单触发轮次 → 看轮次头 | 轮次头第一行「Trigger / 触发」，第二行「Completed / 已完成」与时间，不出现「第 1 轮」；`chat-list-header.png` |
| **US-42 待审批接管 composer 与 dock** | 建 human-approval 的 paper 执行会话 → 在 dock 票据下单 → 宿主真实审批进 Chat → 点「去底部审批」→ 批准 | Chat 审批行可见且带入口；点击后焦点在 `[data-approval-composer]` 内；审批期间 composer 覆盖、`[data-dock]` 与页签 hidden；批准后 composer 消失、dock 与 Order 页签恢复可点；`approval-pending.png`、`approval-allowed.png` |
| **US-UI Chat 状态图册** | 用真实 ChatView 渲染 72 个状态（设计稿 11 例 + 会话/轮次/动作/订单/成交/审批/对账/风控/系统/密度）→ 逐页断言并截图 | 每个状态有可见的断言文本与稳定 id；截图在 `artifacts/e2e/executor-session-ui/<id>.png`；审批卡用真实 provider OrderCard |
| **US-42 Chat 列表 11 个用例** | 用真实 ChatView 把 main / risk / rejected / approval / reconcile / reconcileOrder / stop / external / agent / agentOffline / failed 渲染成 fixture HTML → 浏览器逐 case 截图 | 每 case 有 Session 卡、日期线、对应 kind 与关键文案；`case-<id>.png` |
| **US-EXEC-CONTROLS 下单票据控件都有反应** | 建 paper 执行会话（合约）→ 点保证金/持仓/可用+ → 点类型 info → 切市价/限价、开仓/平仓、杠杆 50x、最优价、50% 比例、TP/SL → 提交 | 保证金/持仓/可用+显示账户级说明；类型 info 显示对应帮助；杠杆 50x 后可开 500,000、保证金 5,000；提交的 `order.place` args 带 `leverage=50`；`29-controls.spec.ts` |
| **US-EXEC-DOCK 下单与持仓面板** | 建 paper 执行会话（快照替身为合约）→ 展开「下单」→ 看到价格/数量/仓位比例/开仓平仓/止盈止损/盘口 → 切「持仓」→ 账户条与持仓卡（持仓数量/保证金/持仓占比 + 开仓/标记/强平价格） → 点「平仓」把只减仓市价单带回下单面板 | 价格字段在数量上方；仓位比例是五档菱形；盘口七行买卖（按 USDT 名义量）；持仓卡有开仓价格/标记价格/强平价格/市值/盈亏/持仓占比、平仓与保护单；平仓后自动切回下单并预填 `0.05`、`reduceOnly`、`卖出 / 做空 BTC/USDT`；`us-dock-order.png`、`us-dock-positions.png`、`us-dock-close-seeded.png` |
| **US-EXEC-MISSING 被删掉的执行会话给出退路** | 种一条 Strategy/Executor Session → 让会话读取回 404 → 从策略列表点开 → 弹窗与页内都说「不存在」→ 关掉弹窗 → 点「返回」 | 会话缺失时弹窗与页内都给「返回」、不给「重试」；返回后整页退栈、策略列表仍在；`exec-missing-dialog.png`、`exec-missing-page.png`、`exec-missing-back-to-list.png` |
| **US-43 聊天页 header 的执行会话入口** | 新会话说「先纸面盘跑一周」→ agent 建出 paper Executor Session → header 右上角出现执行会话入口 → 从自动打开的会话页返回 → 收起右侧栏 → 点入口 | 绑定前没有入口；绑定后入口只有一个 icon、可访问名称是执行方式（模拟盘/Paper）、`data-executor-session-id` 指向那条会话；侧栏收起时入口仍在；点击后侧栏重新展开并停在同一条会话整页；`us43-chip-collapsed.png`、`us43-opened.png` |
| **US-EXEC-SCOPE 前端路径按工作区记忆** | 种一条执行会话 → 同一工作区的路径恢复整页（正控）→ 换成没有工作区的旧键与另一个工作区的键 → 重开页面 | 只有同一工作区记下的路径会恢复；旧键/别的工作区键既不开整页、也不弹「这条执行会话不存在」；`exec-scoped-path.png` |

| **US-PINE 从建策略到收到 Pine 信号** | 真实宿主里种策略 + `signal.pine` → 建 paper Executor Session（策略脚本被复制成 `strategy-signal`）→ `script.write` 写会话脚本 → `trigger.define`/`arm`（`market.pine`）→ 订 `session-signals` → 等下一次 1m 收盘，Pine 求值器 fire，agent 收到注入并回执 | `session.sqlite` 里依次出现 `script/written(strategy-signal)`、`script/written(e2e-pine)`、`trigger/defined`、`trigger/armed`、`market/watch-opened(pine:…)`、`trigger/fired`（evidence 带 scriptId/state/barTime）、`inject/prepared/sent/delivered`；聊天里出现「收到 Pine 信号。」；`pine-signal.png` |

**US-43 与 US-14 一样需要「一个 agent」**：US-43 用 paper 模板的脚本化模型
（`DSH_E2E_SCRIPTED_MODEL=1`），不需要真实凭据。

**US-PINE 需要外网（Binance public klines）与本地脚本化模型**：

```bash
DSH_E2E_SCRIPTED_MODEL=1 \
  DSH_E2E_PATH=e2e/packages/executor-session/37-pine-signal.spec.ts pnpm run e2e:run
```

没有 `DSH_E2E_SCRIPTED_MODEL=1` 时该故事跳过（需要模型回执）。

```bash
DSH_E2E_SCRIPTED_MODEL=1 \
  DSH_E2E_PATH=e2e/packages/executor-session/35-session-binding-chip.spec.ts pnpm run e2e:run
```

**US-14 需要「一个 agent」**（[`08-agent-led-trading.spec.ts`](./08-agent-led-trading.spec.ts)），
默认跳过。两种跑法：

```bash
# 脚本化模型：不需要任何凭据，CI 也能跑（只替换模型那一层，agent loop / 工具 / 订单门都是真的）
DSH_E2E_SCRIPTED_MODEL=1 \
  DSH_E2E_PATH=e2e/packages/executor-session/08-agent-led-trading.spec.ts pnpm run e2e:run

# 真实模型：验证的是「模型会不会照着 playbook 做」，需要凭据
DSH_E2E_REAL_MODEL=1 DSH_E2E_REUSE_CREDENTIALS=1 \
  DSH_E2E_PATH=e2e/packages/executor-session/08-agent-led-trading.spec.ts pnpm run e2e:run
```

它不点设置、不点向导、不点下单抽屉：所有状态都由 agent 用 `invest_action` 造出来，
用例只断言「面板开了」与「文件真的落盘了」。脚本化模型在
[`../../fixtures/scripted-model.mjs`](../../fixtures/scripted-model.mjs)，故事与逐轮进度见
[`08-agent-led-trading.spec.ts`](./08-agent-led-trading.spec.ts)。


US-15 需要一把真实 Binance Key（探针要签名）；没有 `DSH_E2E_BINANCE_KEY_FILE`
时整条跳过。本地用本机凭据跑：

```bash
DSH_E2E_BINANCE_KEY_FILE=$PWD/keys.json \
  DSH_E2E_PATH=e2e/packages/executor-session/09-exchange-key.spec.ts pnpm run e2e:run
```

US-23 故意用 `binance · coinm` 种数据：其它故事会读 binance spot（图表）与
binance usdm（`e2e/download-historical-data/` 里的下载故事）的行情，而「读即订阅」
会给湖建 Intent；COIN-M 没有任何故事会写，所以台账上的 7 条序列只可能来自
US-23 自己。它不依赖前序故事，跑 `DSH_E2E_PATH=e2e/packages/executor-session/13-data-ledger.spec.ts`
时也会自己把湖种好（一轮 60s 的调度 tick，超时 150s）。

每个故事用唯一 id（`unique()` 带时间戳后缀），互不依赖执行顺序；Playwright
`workers: 1` 因为 DSH 是单进程、单工作区，故事顺序共享同一份 profile/布局。

## 本地运行

前置：`dsh` 在 PATH（`npm i -g @deepseek-ai/dsh@next`）、本机有 Chrome。

```bash
pnpm run e2e                                  # 构建 core/watchlist/pine，然后跑 e2e/ 下全部故事（含自选）
DSH_E2E_PATH=e2e/packages/executor-session pnpm run e2e:run     # 已构建过时，只跑 e2e/packages/executor-session 下的全部交易故事
DSH_E2E_GREP='US-1' pnpm run e2e:run          # 只跑一个故事
```

保留现场（临时 DSH_HOME / 工作区路径会打印出来）：

```bash
DSH_E2E_KEEP=1 pnpm run e2e:run
```

截图和 HTML 报告在 `artifacts/e2e/`（已 gitignore；CI 作为 artifact 上传）。
本地失败时会保留 Playwright trace；截图与 HTML 报告同在 `artifacts/e2e/`。
