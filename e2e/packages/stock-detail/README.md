# 标的详情：真实 DSH 用户故事

这个目录存的是「标的详情」面板在**真的 DSH 页面**里点出来的验收轨迹：
点顶栏面板按钮 → 标题位置的 tab 条（核心三 tab + 插件 tab）→ 资讯/简况/盘口的内容与状态，每一步留截图。

它不替代组件测试：组件测试回答「组件画对没有」，这里回答「用户点得到、Host 路由通、
自动推送会停、刷新后 tab 还在」。数据用 `page.route` 注入固定信封，避免东财/腾讯当天
返回什么影响断言；真实 provider 烟测单独 opt-in。

## 运行

```bash
pnpm run build:all
DSH_E2E_PATH=e2e/packages/stock-detail node scripts/e2e.mjs
# 只跑一条
DSH_E2E_PATH=e2e/packages/stock-detail/01-open.spec.ts node scripts/e2e.mjs
# 真实 provider（需要公网 + 东财/腾讯可用）
DSH_E2E_REAL_DETAIL=1 DSH_E2E_PATH=e2e/packages/stock-detail/07-real-provider.spec.ts node scripts/e2e.mjs
```

e2e runner 已经把核心 + 腾讯 + 东财 + 其余 provider 装进临时 web profile，项目里
不需要再注册。截图经 `testInfo.outputPath` 写进本次运行的 `artifacts/e2e/results-<executorSessionId>/`，
**不进仓库**。

## 用户故事

| ID | 故事 | 点击轨迹 | 关键断言 | 截图 |
|---|---|---|---|---|
| US-1 | 打开面板与 tab 集合 | 顶栏「标的详情」→ 资讯 → 简况 | 面板可见；核心三 tab + 插件 tab（如 Fundamentals）；默认资讯；`data-venue=tencent` / `data-ticker=600519` | `s1-open`、`s1-news`、`s1-profile` |
| US-2 | 资讯列表与加载更多 | 第一页 2 条 → 「加载更多」 | 2 条 → 3 条；外链 `target=_blank`；更多按钮消失 | `s2-news`、`s2-news-more` |
| US-3 | 简况 15 段与折叠 | 简况 → 全部展开 → 点 warning 重试 | 15 段；前 3 段默认展开；全部展开后 s15 也展开；warning 可见 | `s3-profile`、`s3-profile-expanded`、`s3-profile-warning` |
| US-5 | 空态 / 错误 / 重试 | not-covered → 502 → 点重试 | 404 空态；502 错误卡；重试后出现资讯 | `s5-empty`、`s5-error`、`s5-retry` |
| US-6 | tab 持久化与切标的 | 简况 → reload → 切 000001 | dock 实例的 `localStorage` tab 记忆为 `core:profile`；reload 仍简况；000001 仍简况 | `s6-persist`、`s6-reload`、`s6-switch` |
| US-7 | 窄面板 | 桌面视口打开 → viewport 560 | 无横向滚动；面板仍可读 | `s7-narrow` |
| US-8 | 真实 provider（opt-in） | 真实 600519 三 tab | 三个 tab 都 ready；来源腾讯/东财 | `s8-real-*`（只有 `DSH_E2E_REAL_DETAIL=1` 才生成） |
| US-10 | ETF 基金资料 | SSE:510300 → 简况 | 基金概况/费率/规模/折溢价 | `s10-etf-profile` |
| US-11 | 美股简况（opt-in） | 长桥 US profile | 有 token 才跑；无 token 明确 skip | `s11-us`（需要 `LONGBRIDGE_*`） |
| US-12 | 美股 FMP（opt-in） | profile/news | 有 `FMP_API_KEY` 才跑；无 Key 明确 skip | `s12-*`（需要 `FMP_API_KEY`） |
| US-13 | 加密盘口/资料/公告（Binance） | BINANCE:BTCUSDT → 盘口 → 简况 → 资讯 | 五档 ready；币种概况/24h 行情；Binance 公告按 BTC 过滤；provider 不可用时简况空态 | `s13-binance-depth`、`s13-binance-profile`、`s13-binance-news`、`s13-binance-profile-empty` |
| US-14 | 长尾加密盘口（CCXT） | GATE:BTC/USDT → 盘口 | mock ccxt `watchOrderBook` 五档 | `s14-ccxt-depth` |
| US-15 | 加密通用资讯/资料（opt-in） | 真实 BTCUSDT → 资讯 → 简况 | 来源 CoinDesk/The Block/Binance；CoinGecko/Binance 资料 | `s15-crypto-news`、`s15-crypto-profile`（`DSH_E2E_REAL_DETAIL=1`） |
| US-16 | Binance 实时盘口（opt-in） | 真实 BTCUSDT → 盘口 | 首屏后盘口内容持续变化（WS 或 3s REST 回退） | `s16-binance-live`（`DSH_E2E_REAL_DETAIL=1`） |
| US-18 | 详情页「分时」tab（昨收居中 + 量柱 + 刻度） | 600519 → 点「分时」 | 左轴中点 = 昨收、右轴中点 `+0.00%`；5 条网格；价格线 240 个点、240 根量柱；时间刻度 09:31–15:00；最新/涨跌/均价/昨收取自替身导出（`TREND_FIXTURE`，只伪造 `secid=1.600519`） | `us18-intraday`、`us18-intraday-panel` |
| US-17 | 各面板的窄档底部抽屉 | 右侧栏逐个开订单/Pine/详情 → 全屏 → 900 / 390 视口 | 每个面板贴画布下沿、全宽、≤六成高、body 不越出面板；宽容器回右栏；详情 header ≤44px、tab 24–32px | `s17-narrow-sheet`、`s17-orders-sheet`、`s17-pine-sheet`、`s17-wide-column`、`s17-900-sheet`、`s17-phone-sheet` |
| US-19 | 中等宽度下导航不被抽屉盖住 | 全屏侧栏 → 视口 800 → 聚焦导航 | 图表容器 ≤860（抽屉）、应用 >720（左侧竖栏）；两者相交处命中导航，不是抽屉 | `s19-nav-over-drawer` |
| US-20 | 相邻 tab 的延迟预加载与切页动画 | 资讯停留 → 切盘口 → 切回资讯 | 相邻 tab 按钮出现 `data-warm`；页面 DOM 只有当前 tab 一个 panel（预热正文在离屏宿主）；panel 的 `data-enter` 方向与 tab 次序一致；`reduce` 下 `animationName` 为 `none` | `us20-warm`、`us20-depth`、`us20-news` |

## 测试数据策略

| 需求 | 做法 |
|---|---|
| 确定性 | `page.route('**/dsh-invest/detail/*/<ticker>/<section>*')` 注入固定信封；mock 只匹配 600519，避免默认 BTCUSDT 的初始请求消费序列 |
| 符号准备 | `seedTencentSymbol` 优先用 chart API 把 `symbol` 写成 `TENCENT:600519`；已经是这只票就不 reload（reload 会提前消费 route 序列）；API 失败回退 symbol picker |
| 不绑价格 | 只断言出现/顺序/计数/状态 |
| 自动推送 | 资讯/简况/公告首屏走 HTTP（可 page.route 注入），后续走 mux dataset；盘口只有 mux `orderbook` 通道（推送或轮询由 provider 决定） |
| 持久化证据 | 读页面 `localStorage` 的 `dsh-invest:detail:tab:dock:dock`（dock 实例） |
| 截图 | 经 `testInfo.outputPath` 落在 `artifacts/e2e/results-*`，不进仓库 |

## 已知缺口（不假装通过）

- **自定义 candle 涨跌色的点击故事**：Vela 设置对话框里的颜色控件没有稳定
  `data-testid`/accessible name，硬点会绑在 Vela DOM 上。颜色读取与
  `onConfigChanged` / `theme:changed` 由 `tests/client/detail-vela-colors.spec.ts`
  和 `stock-detail-mount.spec.tsx` 钉住；e2e 只覆盖面板本身。
- **主题切换故事（US-9）暂未落成**：属于同一类「Vela 设置控件没有稳定选择器」；
  颜色/主题订阅由组件测试覆盖，等 Vela 暴露稳定选择器再补点击故事。
- **真实 provider 的失败路径**：08 只有 opt-in；网络/风控失败时按 skip 处理，
  不把「今天东财封了」写成界面回归。
- **非 A 股 provider**：已落地的 ETF/Binance/FMP/CCXT/长桥故事在 US-10..14；
  指数/期货/期权**这次没有新建 provider 包**（覆盖计划 Task 6 明确是单独估的
  大任务），所以没有 US-15；不是用一个假 provider 把空态装成通过。
- **ETF 盘口**：e2e 不再注入 HTTP depth（路由已退场）；ETF 五档由东财 orderbook
  轮询提供，是否可达取决于本机网络，未作为确定性断言。
- **FMP / 长桥**：没有 Key/token 时对应故事是明确 skip，不是通过。
- **Binance live**：上游 WS 走宿主代理；连不上时回退 3s REST，而不是 5 分钟。
- **CoinDesk / The Block**：都是全站 RSS，只按标题里的代码/别名匹配，没有按币种
  的分页/历史；没有命中时返回 `not-covered`，让服务回退到 Binance 公告。
- **CoinGecko**：公开 API 只有币种资料；News 是 PRO 档，不抓页面、不伪造新闻。
