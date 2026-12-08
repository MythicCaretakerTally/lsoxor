# e2e/packages/market —— 行情页

| 故事 | 用户轨迹 | 关键断言 | 截图 |
|---|---|---|---|
| US-17 | 打开投资 tab → 点导航「行情」 | 十个分类 tab、默认「全球」；跨资产条六格 + 九格指数（三区域）+ 八格股指期货，至少一条真实报价；已挂载页都离开 loading；`data-scrolled=false` | `market-global.png`、`market-news.png` |
| US-17（页头） | 看行情页页头，点搜索按钮；滚到全球页底部点「自定义布局」 | 搜索按钮在页头正中（≤8px），右侧没有更新时间/刷新/设置图标；点开核心 symbol search 弹窗；每个有模块的分类页底部只有一个「自定义布局」，打开本页设置 | `market-hero-search.png`、`market-search-dialog.png`、`market-layout-footer.png`、`market-layout-dialog.png` |
| US-17（A 股） | 点「A 股」→ 依次点「大盘/板块/个股」 | 三段各有自己的分区：大盘（指数/脉搏/涨跌分布 13 档/大小盘四格/涨跌停/昨日涨停/资金）、板块（板块热力/热点/热门板块）、个股（涨停池/排行）；指数价有数字；三段各截一张 | `market-a-share.png`、`market-limit-review.png`、`market-capital.png`、`market-sectors.png`、`market-limit-up.png`、`market-movers.png` |
| US-17（手势） | 在翻页区拖拽 / 触控板横滑 / 键盘 Home | 三种手势都能切 tab；触控板一次手势只翻一页 | — |
| US-17（粘滞视差） | 520px 矮视口 → A 股「个股」段滚动 | 分类条贴根顶（≤1px）；`data-scrolled=true`；页头 `transform≠none` 且 `opacity<0.2` | `market-scrolled.png` |
| US-17h | 打开全球页：侧栏 → 全屏 → 1920 → 900 → 390 | 「全球指数」九格铺满：侧栏每块区域一行三格且右边缘到报价板边缘；全屏三块区域并排成三栏、栏内横排；超宽仍是三栏；中宽回到上下叠；手机上仍是一行三格且价格不被省略号截断；每种宽度都无横向溢出 | `global-indices-sidebar.png`、`global-indices-wide.png`、`global-wide.png`、`global-ultra-wide.png`、`global-medium.png`、`global-phone.png` |
| US-17b | 点港股 / 美股 / 期货 / 黄金 | 每页自己的分组报价板（指数 + 蓝筹 / 科技龙头 / 国内商品 + 外盘 / 现货 + 期货）；至少一格有真实报价；页脚写明覆盖范围 | `market-hk.png`、`market-us.png`、`market-futures.png`、`market-gold.png` |
| US-17b | 点 ETF / 可转债 / 加密货币 | ETF 页是一张行情板（读数带 + 成交额/涨幅/跌幅切换，宽栏三列并排），可转债/币页仍是三张榜与总览条；都有真实行，页脚点名数据源与刷新节奏 | `market-etf.png`、`market-convertible.png`、`market-crypto.png` |
| US-17b | 点加密货币的一行 | 打开 Binance 标的详情（stock 模板），K 线 `data-status=ready`；返回后页面栈关掉 | `market-crypto-detail.png` |
| US-17b | 点 ETF 榜单的一行 | ETF 详情用 `market:etf` 模板：基金报价带、持仓 tab 默认选中、K 线 ready；返回后页面栈关掉 | `market-etf-detail.png` |
| US-17b | 点全球指数的恒生 / 日经 | 恒生有 K 线 + 报价 tab（新浪快照、腾讯 K 线）；日经 quote-only、明确写没有可用 K 线 | `market-global-index-detail.png`、`market-global-index-quote-only.png` |
| US-17b | 点 A 股指数卡 | 详情页 K 线 ready、facts 行（今开/最高/最低/昨收/成交额）可见 | `market-index-detail.png` |
| US-17b | 在分类页底部点「自定义布局」，关掉「全球指数」 | 分区消失；刷新后仍生效；恢复默认后回来 | `market-settings.png` |
| US-17b | 点「全部分类」 | 九行索引、完整 / 部分两档覆盖度徽标；点一行切过去 | `market-all.png` |
| US-17c | A 股点指数卡 → 详情 → 返回 | 详情是面板内整页（无窗口级 overlay）；返回仍停在 A 股 | `market-index-detail.png` |
| US-17c | 整页刷新后再开 A 股 | 第一帧先画缓存（无骨架），指数价立刻有数字 | `market-reload.png` |
| US-17c | 相关 ETF（需要 `LIXINGER_TOKEN`） | 真实 Lixinger 返回 ETF 列表；无 token 跳过 | `market-related-etfs.png` |
| US-17i | 全屏（约 1380px）打开 A 股指数详情（核心标准布局）并拖动分隔条；缩回 840；再打开恒生指数（行情插件模板） | 两栏：图表在左且铺到页底，tab 条在右，分隔条可见、把手垂直居中；header 收紧、价格进 header、facts 成一条横带；拖动后图表变窄且占比写入 `dsh-invest:detail-split:v1`；缩窄后分隔条隐藏、tab 条回到图表下方；行情插件的 market:index 模板同一套两栏与同一份落盘键 | `market-detail-wide.png`、`market-detail-narrow-again.png`、`market-detail-wide-plugin-template.png` |
| US-17d | 深色主题 | 全球页与 A 股页都还分得清 | `market-dark-global.png`、`market-dark-a-share.png`、`market-dark-pulse.png` |
| US-17d | 720px / 390px | 分类条横滑（390 时 `scrollWidth>clientWidth`）；页面不被撑宽；搜索按钮在视口内 | `market-narrow.png`、`market-phone.png` |

真实数据来自腾讯（A 股指数/成交额）、新浪（全球七资产、港股、美股、期货、黄金、
可转债）、东财（A 股横截面、资讯、ETF 榜单、港美股涨跌榜）、CoinGecko（币种市值榜）
与 Binance（点币种开的 K 线）。东财 `push2`
在部分网络下会失败，所以榜单故事会先点页面自己的「重试」，仍拿不到数据时**跳过**
（`test.skip`）而不是判红；失败分区显示可重试说明，这是正常降级。

版式不变量（粘滞/视差/只有一根纵向滚动条）与分类覆盖矩阵见
[`docs/market/13-market-layout.md`](../../../docs/market/13-market-layout.md)。
| US-17e | 打开行情页后读 `/dsh-invest/scenes`；排除 A 股指数主源再读 | 场景包含 `market:global` / `market:a-share-indices` / `detail:news:stock:cn` / `detail:news:crypto:spot` / `bars:history*`；`mode=auto`；排除后该候选 `excluded=true` 且 `next` 换人；结束时还原 | — |
| US-17f | 没有估值 Token（Lixinger/TuShare）时打开 A 股「大盘」 | 估值 scene 的候选都未配置，整段不渲染；指数/脉搏/资金照常 | — |
| US-17g | 先在无 Token 下打开 A 股「大盘」，再通过 provider 配置只写 TuShare Token（本地替身） | 写前估值段不出现；写后不刷新页面，估值段出现并显示替身 PE | `market-valuation-tushare.png` |
