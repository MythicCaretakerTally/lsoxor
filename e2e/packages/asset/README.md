# 资产页

| 故事 | 文件 | 回答什么 |
|---|---|---|
| US-1 | [`01-open-assets.spec.ts`](./01-open-assets.spec.ts) | 从交易页回到投资导航组，打开「资产」；默认落到有数据的策略切片、账户空态与「看策略」出口 |
| US-2 | [`02-asset-layout.spec.ts`](./02-asset-layout.spec.ts) | 默认栏宽下的 hero/构成带/六格数字行/折叠账目/对账,以及 390 与深色下的可读性 |
| US-3 | [`03-asset-sort-filter.spec.ts`](./03-asset-sort-filter.spec.ts) | 持仓按敞口/盈亏排序、按多空筛选、计数与恢复；两种排序给不同顺序才看得出来 |
| US-4 | [`04-provider-positions.spec.ts`](./04-provider-positions.spec.ts) | 账户切片用 provider 的只读持仓卡（Binance 永续），策略切片回退通用表；390 下卡片单列 |
| US-5 | [`05-asset-notices.spec.ts`](./05-asset-notices.spec.ts) | 读取失败、逐条 failures 与对账残差共用一套页边批注；亮/暗/390 都成立 |
| US-6 | [`06-asset-push.spec.ts`](./06-asset-push.spec.ts) | 订阅推送到达即更新，不需要手动刷新；全程没有 `/trading/portfolios` 的 HTTP 请求 |
| US-7 | [`07-live-session.spec.ts`](./07-live-session.spec.ts) | 右上角「实盘」按钮；没有 live 连接时点击弹出宿主弹窗（标题 + 服务端说明 + 重试/关闭），关掉后按钮回到可点状态；锁被另一个实例持有时弹窗给「强制接管」，点击带 `force` 再请求并压页 |
| US-8 | [`08-connect-account.spec.ts`](./08-connect-account.spec.ts) | 右上角「连接交易账户」打开核心的偏好对话框，并停在交易账户页；Esc 关闭 |

## 前置数据

US-1 自己用真实点击建一条 Strategy 与一条 paper Executor Session（**不启动**，所以不依赖公网行情）。
paper 账户是 Executor Session 的内部账，不出现在账户切片里；资产页因此落在策略切片。
想看到真实持仓，需要在交易页启动 Executor Session 并下 paper 单。

US-2 / US-3 / US-4 / US-5 用 [`helpers.ts`](./helpers.ts) 的 `mockPortfolios` 替掉 mux 上的
`portfolios` 订阅（多空持仓、多个账户、对账差额；US-3 的三行仓位让敞口序与盈亏序不同），
其余帧照常转发给真实宿主。判断的是版面、交互与告警面，而不是某一刻的真实权益；
不依赖公网。

## 跑

```bash
DSH_E2E_PATH=e2e/packages/asset pnpm run e2e
```

`scripts/e2e.mjs` 会把 `packages/dsh-invest-asset` 注册进隔离的 `web` profile。
