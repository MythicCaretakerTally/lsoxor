# Changelog

## [Unreleased]

- **新增 `tencent:ticks` 当日逐笔**：最近一个交易日的**全部分笔**（约 3 秒一笔，价/手/元/方向），
  从最新往前翻到当日第一笔。页与页之间按内容对齐（上游后台有几份明细、序号差几笔），
  载荷带 `complete`（是否翻到第一笔）与 `pages`；北交所与指数回 `bad-args`。
  与 `trades` 通道互补：通道给增量、dataset 给整天。

- **`tencent:etf` 目录改读场内基金榜**：原来所有市场共用 A 股榜，ETF 槽位被写成
  5582 只 A 股。现在 `etf` 市场走 `rank/fund/getList?fund_type=inner&board_type=ETF`
  （实测 1743 只，保留 `sh` / `sz` 前缀），`stock` 市场仍走 `getBoardRankList`。

- **湖日历补齐 1990–2023 的沪深休市日（由指数日线反推），周末从 1990 生成到 2030**：全历史回填不会再在
  1990 年代以来的国庆/春节窗口上对每个标的取一次空页；湖驱动与 `lake.caps.calendars`
  都显式提供这份日历。

## Unreleased

- **港股目录换成全量**：`tencent.hk` 的 49 条蓝筹种子换成 HKEX 2824 行（含中文名），静态表。
- **指数补静态 `catalog`**：`tencent.index` / `tencent.index.world` 各带一份蓝筹种子
  （常见 A 股指数 11 个、港 / 美指数 6 个），指数代码进入标的搜索与图表选择器。
  上游没有目录端点，这是种子而不是全市场，读取不发请求。

- **首页卡片失败态重做**：body 只答「为什么没有数据」（两行以内）并给「重试」，
  状态词交给外框状态章；配色从涨跌红换成警告琥珀，不再套第二层卡片框。详情页共用同一块。

- **首页卡片的过期提示统一交给外框状态章**：成交趋势 / 全球机会的卡片 body 不再画
  「行情可能已过期」；详情页保留这句（详情没有状态章）。
- **指数 K 线改走不复权端点**：`fqkline/get` 被腾讯 WAF 整条挡成 501（2026-11-27
  三台主机同挡），`kline/kline` 同期 200。`tencent.index` / `tencent.index.world`
  只声明 `adjust: ['none']` 并改读 `kline/kline`（指数本来就没有复权价）；
  个股的 qfq 仍走 `fqkline`，被挡时如实报错，不拿不复权价冒充。

- **补 `ticker` 通道**：与 `orderbook` 分成两条独立连接（`tencent#ticker#<symbol>` /
  `tencent#orderbook#<symbol>`），ticker 只读 `qt.gtimg.cn` 的报价字段、5s 一枪；
  盘口 3s。行情时间不再前进时降到 60s。覆盖 0/3/6 开头的 A 股；场内基金（5/1 开头）
  仍不提供。

- **修正分钟周期的市场范围**：腾讯 `mkline` 只认沪深代码，`hk00700` / `hkHSI` /
  `usINX` 一律回 `param error`。`tencent.hk` 与新增的 `tencent.index.world`
  因此只声明日 / 周 / 月；分钟请求在切面层直接折成 `not-covered`，不再打上游。
- **`tencent.index` 拆出 `tencent.index.world`**：`tencent.index` 只留 A 股指数
  （含分钟）；港 / 美指数移到 `tencent.index.world`（日 / 周 / 月）。旧写法
  `tencent.index:hkHSI` 的日线不再解析，行情页已改用新 venue。
- **主 venue 不再认领港股代码**：`tencent` 的市场语法收成 A 股 / 场内基金，
  港股走 `tencent.hk`（HK 时钟、HK 目录），避免港股拿到 A 股时钟与假的分钟周期。

- 详情页表格补行分隔与内边距（全球机会 / 成交趋势）：长列表不再挤成一片，数值列与
  表头保持同一条右对齐线。

- 新增 dataset **`tencent:quotes`**（批量行情）：`symbols` 逗号分隔、最多 100 只，
  一次请求取一块成分股/持仓的现价、涨跌幅与成交额，5s 一轮；空/非法/超量是
  `bad-args`，单只坏行进 `unavailable`。给 `dsh-invest-market` 的成分股名单用。
- 首页「全球机会」卡重做成**分组行情台账**：全球指数 / 商品两组，行内是名称 +
  零轴两侧的相对涨跌条 + 最新价 + 涨跌额/涨跌幅；顶部一句涨跌家数，底部更新
  时间与来源。去掉七个卡片套卡片，窄卡按容器查询逐级收掉条形与涨跌额。
- 成交趋势卡继续收紧：柱状图首尾贴住内容边线，最新值行改四列网格，盘中口径
  提示只留在详情；全球机会第 7 个资产不再留下半格空位。

## 0.2.0 - 2026-11-18

0.2.0 从未发布到 registry（registry 上只有 0.1.0）；这里合并了原 `Unreleased` 的两张
首页卡与 `tencent:turnover` 载荷重做，发布任务按这一版直接落日期即可，不需要再升版本。

- **新增首页「全球机会」卡与详情（第 10 张）。** 卡片 id 仍是 seed 的
  `tencent:global`，但 dataset 指向新浪的 `sina:global`，且**不带参数**（新浪读入口
  拒绝任何 `params`；seed 的 `{ limit: 20 }` 不再适用）。卡片画上证/恒生/纳指/韩综/
  日经/布伦特/纽约金七行（标签按 id 由 i18n 给）+ 涨跌 + asOf + 「数据来源：新浪
  财经」；详情是八列表；无标的行。`unavailable` 画灰行，五态 + 重试复用
  `cards/common.tsx`。
- **新增浏览器半：首页发现页「成交趋势」卡与详情。** host 半同时通过
  `ctx.investHomeCards` 注册卡片元数据（跨度 2、`target: detail`）；卡片画近 30 个
  交易日两市成交额的柱状走势 + 最新值/日期，详情是放大图与逐日列表。样式在
  `.dsh-invest-tencent-*` 命名空间下，五态 + 重试 + 中英文案齐全。
  新增 `dsh.client` / `exports["./client"]` / `lib/client.js` 与 React、ReactDOM、
  `dsh-invest-home` 三个可选 peer；`scripts/verify.mjs` 同时核对两半产物。
- **重做 `tencent:turnover` 载荷**：从「今日累计 / 上一交易日同一分钟 / 近 5 日」
  改成近 N 个交易日的**逐日两市成交额** `{ points: [{ date, amount }] }`（元），
  `limit` 1–100、缺省 30、60s。数据走 `newfqkline/get` 的日线（下标 8 是成交额，
  单位万元），沪 `sh000001` + 深 `sz399001` 按日相加。旧字段
  （`todayAmount`/`previousAmount`/`changePct`/`series`/`unavailable`…）**已移除**，
  `dsh-invest-market` 的脉搏区同步改成读 `points` 并改标「最新交易日 / 上一交易日」。
  日频口径下「较前日」盘中比较的是部分成交额，卡片/行情页会写明。空 `day` 是空载荷；
  缺成交额列、缺 `day`、`code != 0` 折 `upstream-error`；429 折 `rate-limited`。
- 新增行情侧栏 dataset（`ctx.invest.provideDatasets`）：
  - `tencent:index-quotes` → 4 个 A 股指数的最新快照 + `marketStatus`（5s）；
- **休市日改成数据文件 + 生成脚本**：`src/host/holidays.json`（年份 → 该年休市日）
  由 `scripts/update-holidays.mjs <年份>` 从深交所官方月历生成，`holidays.ts` 只做
  汇总。手写常量漏一天的失败是静默的（图开在没数据的交易日上）；现在新增年份是
  一条命令，`tests/holidays.spec.ts` 钉住「升序去重、不含周末、每年 5–25 天、覆盖
  2026」。2027 的安排尚未发布，官方月历一出就 `node scripts/update-holidays.mjs 2027`。

- **修复北交所 `920xxx` 号段被当成沪市**：裸 `9` 开头一律判 `sh`，于是 `920982` 会请求
  `sh920982`（北交所老号段已整体迁到 920）。现在 `92` 先于 `9` 判断，映射到 `bj`；
  沪市 B 股 `900xxx` 不受影响。
- **复权方式按查询取**：`caps.adjust` 声明 `['qfq','hfq']`（第一项仍是默认），
  `fetch` 读 `SeriesKey.adjust` 拼上游参数，`parseTencent` 按 `qfq*` / `hfq*` / 裸 key 选列 ——
  此前 URL 里的 `qfq` 是硬编码、`q.series.adjust` 被忽略，caps 与实现不一致。

- **日线主备回退**：腾讯 WAF 在 `ifzq.gtimg.cn` / `web.ifzq.gtimg.cn` 之间来回切
  （11-16 与 11-17 正好相反），日线固定写一台就会整条链路 501。现在按主/备回退、
  记住可用主机，501/403/网络错误换另一台，429/4xx 照旧按原样报错。
- **目录声明 `caps.names`**：排行榜每行都有中文简称；有行情湖的源在湖里只有代码时，
  据此改走目录切面，选标的与自选不再显示纯代码。
- **湖的 `instrument.json` 带上中文简称**（`name`），目录与 K 线同一份来源。

- 修复新股 / 次新股的日线图只剩 1 根 K 线：图表回溯分页请求上市日之前的窗口时，
  腾讯返回合法包络 + 空 K 线数组，此前被当成 `upstream-error`（502），把已画出的
  整批 K 线一起丢掉。现在用同一包络里的 `qt.<symbol>` 区分「代码不存在」（仍是
  可读错误）与「该区间没有交易日」（正常的空结果）。

- 增加 `locale/en.json` 与 `locale/zh.json`:插件页「包含的组件」里这一行的开关标题与
  说明改成可读文案(缺元数据时 DSH 会回退成包名)。

- 注册 `tencent:depth` 详情 provider：A 股五档盘口 + 快照统计；
  首次用 `fqkline` 取 UTF-8 名称与第一屏，轮询 `qt.gtimg.cn`；科创板量按股、
  其余按手归一。数据只在面板可见时轮询。
- 声明 A 股交易时钟（`Asia/Shanghai`，09:30–11:30 / 13:00–15:00）；并声明 2026 年沪深交易所休市日。


## 0.1.0

- 首个版本：注册 venue `tencent`。
- A 股 / 指数日、周、月 K 线（前复权），分钟线 `m1/m5/m15/m30/m60`。
- 标的归一化：`600519` → `sh600519`、`000001` → `sz000001`、`430047` → `bj430047`；
  显式 `sh000001` 保留为上证指数。
- 形状不对的 ticker 在请求前折成 `not-covered`，不打上游。
- 标的目录：`Venue.symbols` 分页读取腾讯 `getBoardRankList`（约 5500 只 A 股），
  图表「搜索全部标的」能搜到中文名；股票用裸 6 位代码，指数保留前缀。
- 行情湖：`tencent/stock` 驱动，只回填日线 `1d`，
  当天 15:00 CST 收盘后即可入库。
