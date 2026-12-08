# CHANGELOG

本项目的版本记录。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [0.12.0] - 2026-12-18

### Added

- **会话面板的盯盘与交易分区**：会话面板新增「自选 / Watchlist」与「交易」两块，
  随当前工作区的内容显隐；交易分区可在实时（只读）与当前会话绑定的执行会话之间切换，
  显示收益率、未实现盈亏、市值 / 权益等指标与持仓行，悬停卡片给出成本 / 现价、成交量、
  盈亏与权益 24 小时曲线；空分区自动隐藏，行数少于五条时收起「展开」入口。
- **自选与持仓的迷你走势和只读 K 线预览**：自选行、会话面板的持仓行与权益行以及
  画布 K 线卡片都画出迷你走势，并按昨收 / 成本 / 权益 24 小时起点画虚线基准；
  悬停 K 线改用 SVG，补上分时标注、价格与涨跌坐标和成交量，数据源没有分时数据的
  场所退回日线收盘价。
- **更多分钟线与场所**：新浪新增 ETF 与指数场所（1 分钟历史），雅虎新增世界指数场所
  （分钟线），东财世界指数补 1 分钟，上交所补当日 5 分钟；报价取数优先使用数据源
  在清单里声明的最细分时周期。

### Changed

- **东财世界指数场所改名**：`eastmoney.world` → `eastmoney.index.world`，旧 id 仍作为
  别名被接受；返回与展示里的场所 id 是新 id。
- **依赖基线**：React 19、jsdom 31、vitest 5、@types/node 26、primitives `0.2.2-rc.5`
  与 Vela `0.11.2`。

### Fixed

- **DSH `0.3.0-rc.3` 兼容性**：在隔离 profile 里验证 `/dsh-invest/health`、
  `/dsh-invest/actions`（带令牌）、`/dsh-invest/mux` 与 CLI `doctor`，并打开插件详情页
  确认设置面板；`0.2.2-rc.5`、`0.3.0-rc.1` 与 `0.3.0-rc.2` 仍在支持范围内。rc.3 的
  内置聊天预设只提供 `web_search` / `web_fetch`，`invest_action` 要在标准模式使用。
- **执行会话摘要**：摘要包含策略关联的会话。
- **Token Plan**：打开页面与手动刷新都会重新拉取最新模型清单；请求透传宿主 sessionId。
- **热重载后的样式**：资产页在插件热重载后重新注入样式。
- **宿主样式与订阅接缝**：插件弹窗宽度不再被宿主后注入的样式覆盖；组合订阅首帧丢失时
  仍能给出重试入口。
- **依赖与安全**：升级依赖并清掉安全告警；KRX 目录解析不再重复解码 HTML 实体。

## [0.11.1] - 2026-12-15

### Fixed

- **DSH `0.3.0-rc.2` 兼容性**：在隔离 profile 里验证 `/dsh-invest/health`、
  `/dsh-invest/actions`（带令牌）、`/dsh-invest/mux` 与 CLI `doctor`，并打开插件详情页
  确认设置面板；`0.2.2-rc.5` 与 `0.3.0-rc.1` 仍在支持范围内。

## [0.11.0] - 2026-12-15

### Added

- **周期由数据源声明**：图表、自选、预警、回测与执行会话可以请求 provider 在
  `history.caps.timeframes` 里声明的任意周期，秒级（`1s`）、tick（`3t`）与年线（`1y`）
  都在语法里；核心不再维护固定的档位白名单，图表周期菜单里出现哪些档位由源自己决定。
  契约字段同时接受 N+单位（`1h` / `1d` / `3M` / `1y`）与 Vela 写法（`60` / `D` / `M` /
  `Y`），内部统一规范化为 N+单位（`60m` → `1h`、`7d` → `1w`）。
- **42.space 只读数据源**：新增 `dsh-invest-provider-fortytwo`，提供事件结果代币的目录、
  价格 K 线、批量报价与简况；免 Key、只读，按 USDT 原始价格交付，不把价格当概率、
  不夹进 0–1、不要求同一市场的价格和为 1。已随开箱组合 `dsh-invest-workbench` 安装。
- **预测市场按原始价格显示**：K 线、价格轴、图例、详情与自选统一用原始价格，去掉
  0–1 夹逼、百分比轴与按市场家族隐藏成交量；预测市场也允许参与股票底图的 K 线叠加
  （42.space / Kalshi 有 OHLC），宏观序列仍不可叠加。

### Changed

- **发布链支持子集发布**：`order` / `pack` / `verify-installed` / `verify-mirror` /
  `publish` 接受 `--only pkg[,pkg]`，打包目录只含点名的包；没有核心时的正式 tag 用
  workbench 或单包的名字（如 `dsh-invest-workbench-v1.0.0`）。`verify-mirror` 对自家包
  设 `minimumReleaseAgeExclude`，第三方依赖仍按 24h 冷静期校验。

### Fixed

- **周期在各层的边界**：`/data` 与 Vela 周期的互译、`chart.set_timeframe` 接受并归一
  契约写法、`market.watch` 按契约周期比较、bars 缓存与本地聚合、调度价格预警、回测
  读取与执行会话的 live gap 判定都改用同一份周期解析器；年线与秒级周期、`60m`/`60`
  等别名不再在某一层被拒绝。
- **市场区域归类**：搜索面板按 `/sources` 声明的市场展示名认区域，JPX 不再被归进
  「股票」；`jp` 规则补上 `jpx`。
- **组合包装不上**：SheetJS 的 URL 子依赖被 pnpm 11 拒绝（`ERR_PNPM_EXOTIC_SUBDEP`）；
  抽出共享编译产物 `dsh-invest-shared`，cnindex / worldbank / sws / pbc / jpx 改为
  依赖它，发布清单里不再有 URL 依赖。

## [0.10.0] - 2026-12-14

### Added

- **图表「叠加」面板**：每条叠加现在显示最新价、窗口涨跌、相对主图强弱、收益相关性、
  覆盖率与迷你走势，标的名称取自目录（代码退到副标题）；点行打开设置弹窗，可以改名称、
  颜色、蜡烛/收盘线、线宽、独立或主图价格轴、不透明度与轴标签，也能更换标的或恢复默认
  外观。叠加同时出现在图左上角的 legend 里（名称用目录名，隐藏/删除与面板共享同一个
  handle）。读数与外观跟随 chart.json 落盘，光标移到图上时该行切到光标所在 bar 的价格。
- **图表顶栏的标的详情入口**：标的详情仍是一个面板，入口挪到顶栏指标按钮右侧，
  按下态与面板开合同步；手机档不重复投放（底栏抽屉已经列出全部面板）。
- **交易 / 叠加 / 预测面板支持最大化**：Vela 的最大化按钮改由面板描述符开启，
  三类面板补齐后与自选、Pine、详情一致。
- **自选 AI 列：列菜单、运行状态与单行刷新**：表头右键菜单支持升/降序、隐藏、左右移动；
  AI 列另有「刷新整列」「运行状态」「编辑 AI 列」，运行状态页给出每个指标的最近一次
  运行、当前失败行与最近历史；单元格右缘的 `↻` 只重算这一行，其余格子的值与时间不动。
  group 模式按 20 行切块调用，某块拿不到 `values` 时退回逐行。表格设置弹窗加宽到
  1040px，窄屏折成单栏。
- **自选 AI 文本列可画两行、列宽可设**：一个文本值里的换行（或 `｜`）拆成上下两行，
  用于「方向 + 五档概率」这类同一次调用产出的两段；文本上限 12→48 字，
  `watchlist.ai_columns.set` 新增 `width`（40–600px）；group 模式单次调用超时 20→90 秒。
- **首页引导页补策略迭代示例**：示例提示词从四条扩到五条，新增图表页 Pine 策略迭代
  循环（逐轮说明改动、跑回测、记收益率 / 最大回撤 / 夏普 / 交易数，带达标线、轮次上限
  与连续无改善停止）。
- **Token Plan**：登录后页头新增直达站点首页的「网站」链接；「去充值」改成页面里直达
  站点 `/wallet` 的链接，不再依赖宿主开系统浏览器；用余额购买或续期前先按钱包余额
  判断能否支付，不够时禁用按钮并说明差额。

### Fixed

- **叠加图例**：新建叠加在历史数据回来之前也先写标的名称，不再短暂显示指标类型的
  静态标题（「Overlay candles」）。
- **图表交易面板的实盘账户**：实盘账户属于工作区的唯一实盘会话，不再为它自建会话
  而被宿主以 400 拒绝；会话没在跑时说明原因，失败时保留上游错误码与说明。
- **图表面板正文可选中**：Vela 工作区根的 `user-select: none` 曾覆盖面板正文，
  价格与摘要无法复制；现在只对本插件的面板正文恢复选择，面板头部仍是 chrome。
- **自选 AI 值缓存**：网络失败、非 2xx、`{ok:false}` 与形状不对的响应不写缓存，
  `savedAt` 更旧的晚到快照也不能覆盖已有值；宿主先回空快照时 IndexedDB 里的旧值仍会补上。
- **自选设置与运行详情弹窗**：宿主 `.dialog` 的同权重后注入会盖掉 380px，改用双类名
  抬高权重，表格设置、运行详情与分组弹窗按各自尺寸显示。
- **Token Plan 余额购买失败**：站点返回的 `Insufficient balance`、套餐停售、购买上限
  等业务失败折成稳定码与可读文案，不再只留一个错误码。

## [0.9.1] - 2026-12-14

### Fixed

- **JPX**：适配 J-Quants 的真实响应结构；图表请求的窗口整个落在免费档订阅终点之后时，返回订阅里最后一段真实数据，不再给空页。
- **NSE**：归档主机对自报家门的爬虫 User-Agent 会挂住连接，出站改回浏览器 User-Agent。
- **KRX**：缺少密钥的错误说明里注明要用 data.go.kr 的 Decoding 版本。
- **调度**：拆卸时不再重排核心定时器，修掉宿主退出时的崩溃。

## [0.9.0] - 2026-12-14

### Added

- **浏览器半导出 `startCreatorSession`**：子插件可以开一个创造模式任务（宿主建空白会话、
  选创造模式、把提示词预填进输入框），不用各自持有 `uiWorkspace`。没有该服务的部署返回
  `false`。

## [0.8.1] - 2026-12-10

### Changed

- **发布前多一道镜像校验**：新增 `release:verify-mirror`，把 tarball 解成 workspace
  成员、用 pnpm 从 npmmirror 装一遍，再跑一次 `--frozen-lockfile`。用户侧更新时
  pnpm 会按 `minimumReleaseAge` 校验整份锁文件，查不到发布时间就整体失败；这道
  校验在发布前复现同一条路径。

### Fixed

- **0.8.0 在国内镜像上装不上**：运行期依赖把图表引擎带进了安装图 ——
  `@luxalgo/vela@^0.11.2` 在镜像上最高只有 0.11.1；它的 UI 包
  `@luxalgo/vela-ui@0.4.7` 又钉死 `@zag-js/*@1.49.1`，镜像最高 1.49.0。这些代码
  本来就打进客户端产物，Vela / Vela UI / Pinets 改为构建期依赖，用户安装不再
  解析它们。
- **长桥 SDK 的平台二进制缺件**：`longbridge@^4.5.0` 在镜像上缺 linux 平台包，
  pnpm 校验锁文件时会整体失败、让插件更新报错。锁到各平台都在的 `5.6.1`。

## [0.8.0] - 2026-12-10

### Added

- **行情与目录接进动作面**：新增 `quote.read`（按 venue + ticker 批量读最新价、前收、
  涨跌与成交，页面没开也能读；缺的标的单独列出）与 `catalog.*` 七个动作：`slots`
  （哪个市场有标的）、`search`（跨源搜索，keyset 翻页）、`instrument`、`event`、
  `refresh`、`alternatives`（同一标的在其它 venue 的等价代码）与 `screen`（对目录
  快照跑只读 SQL）。

- **自选 AI 列可排序**：数值型 AI 列的表头出现排序入口，按列里第一个数值指标比较
  （百分比同类），缺失值恒排最后；切组后残留的 AI 排序键退回默认顺序。

- **指标库**：仓库收录 176 个 Pine Script v6 指标（mihakralj/pinescript 143 个、
  OpenMarket 移植 28 个、TradingView 经典 5 个），可直接粘进图表页的 Pine 编辑器，
  也可以用 `chart.apply_script` 挂到图上。

### Changed

- **升级 Vela 到 0.11.2**（配 `@luxalgo/vela-ui` 0.4.7、`@luxalgo/vela-pinets` 0.3.6）：
  上游带来 Heatmap、自定义画线工具（`defineDrawing`）、All Hours 时段、指标自带设置面
  （`registerIndicatorSettings`）与服务器时间校正；图表代码不用改，新增的 `MarketSession`
  的 `'all'` 我们不声明也不服务。
- **动作面按渐进披露收口**：工具结果只有 4000 字符预算，超出会截成半段 JSON。
  这些动作的默认返回改成了「摘要 + 计数 + 明确的分页/放大参数」：
  `source.list` / `provider.list`（默认一页 + `total`/`counts`，`id` 或 `detail:"full"` 才回字段）、
  `executor.list`（摘要行；`id` 命中回费用/手数/凭据字段）、`strategy.list`（摘要行；
  风控配置走 `strategy.status`）、`portfolio.list`（切片摘要 + 持仓数）、
  `account.positions`（分页）、`download.list`（精简 Intent 行 + `stateCounts`）、
  `executor.inbox`（`{items,total}` + 尾页）、`executor.events`（默认 20 条且不带 data）、
  `detail.read`（资讯/公告默认 10 条、默认不带摘要）、`chart.bars`（默认 30 根，`offset` 翻页）、
  `chart.get_state`（状态摘要 + `chart.json` 路径）、`strategy.nav`（默认降采样 30 点）、
  `chart.run_script`（穿越序列只留最近 20 条）、`watchlist.list`（分组摘要与计数，
  传 `id` 才回完整分组）。
- **文档类动作只回文件路径**：`strategy.document.get` / `strategy.signal.get` 回
  `path` + `absolutePath` + 字节数/行数，正文交给 agent 的文件工具读；`chart.get_state`
  同样给 `chart.json` 的绝对路径。`strategy.files` 增加目录 `absolutePath`。
- **核心包变小**：host 产物只内置 node-sql-parser 的 sqlite 解析器（`node-sql-parser`
  降为 devDependency），`lib/index.js` 7.4MB → 3.7MB，单装核心的体积 254MB → 155MB，
  发布 tarball 3.7MB → 3.3MB。
- **ccxt 改成运行期依赖**：`dsh-invest-provider-ccxt` 的 `ccxt` 从可选 peer 挪到
  `dependencies`，装包即带 ccxt（约 11MB 下载、72MB 解压）；仍用变量说明符动态加载，
  不烘焙进产物。

### Fixed

- 自选客户端兼容旧宿主的分钟轴：只收到 `sparkAxis.start` / `minutes` 时按起始时间与
  点数定位，宿主重启后自动切到真实时间。
- 窄屏下图表切换标的的搜索先收起行内「加入自选」，给标的名让位；首页账号弹窗的
  登录/注册表单补齐窄屏布局。

## [0.7.0] - 2026-12-09

### Added

- **自选 AI 列**：每个分组可定义 0–20 列、每列 1–2 个指标，由宿主直接调模型算值；
  结果存作用域 SQLite（`watchlist-ai.sqlite`），浏览器端用 IndexedDB 做首屏缓存。
  支持逐行与整组两种模式（60 行、并发 4、每分钟最多 6 次刷新），表格里是两行单元格
  与表头刷新按钮，设置页有 AI 分类、编辑器与批量刷新；新增
  `watchlist.ai_columns.list/values/set/remove/refresh` 五个动作。

- **动态分组改成 text2sql**：模型按分组问句生成 SQL，先在宿主侧做语法与只读校验、
  再由复核模型检查，长结果落 CSV 并回报路径与行数，模型可调 `web_search` /
  `web_fetch` 补上下文。创建时由模型决定刷新方式（`sql` 只重跑 SQL、`prompt` 按问句
  重新生成）并随分组保存，进入分组时刷新一次，不再注册定时任务。新增
  `watchlist.dynamic.create/run` 宿主动作。

- **行情页的 A 股大盘段**：新增涨跌分布（13 档柱形）、大小盘对比（四个规模指数与
  小盘减大盘）、昨日涨停表现（均涨/中位/晋级率/涨跌平）、涨跌停情绪（涨停/跌停/
  炸板率/最高连板、连板梯队）与板块热力（行业按涨跌幅铺格，格内带主力净额）；
  指数卡补涨跌额与成交额。

- **全球页的跨资产条**：首位新增六格（VIX、美元指数、美债 10Y、WTI、布伦特、
  COMEX 黄金），各自独立失败；海外报价格补涨跌额，title 给 OHLC。

- **行情页页头与模块设置**：页头居中搜索，设置入口移到底部「自定义布局」；模块 id
  改用完整页面前缀（`a-share.` / `global.` / `etf.` …），旧短前缀设置读取时自动迁移。

- **两个 A 股行情源**：KlineShare 与 TickDB 各自提供目录、实时报价、多周期 K 线与
  Tick WebSocket（API Key）。两者都进 workbench 与插件页的数据源目录。

- **下单 dock 的行情栏**：订单票据右侧显示最新价、买一/卖一、涨跌幅与五档盘口；
  东财与 Infoway 的自定义票据复用同一栏，SSE/SZSE/Infoway 没有盘口通道时映射到
  腾讯同代码行情面。

- **A 股模拟盘补交易规则**：分钟撮合读日线昨收，停牌或当日无成交时拒市价单；限价
  穿价按更优开盘价成交；科创 200 股起、1 股递增；跨境/债券/黄金/货币 ETF 支持
  T+0；补经手费与证管费；涨跌停按板块与退市整理期判定，科创创业有 ±2% 价格笼子；
  集合竞价按闭市处理。五个 A 股/ETF provider 接上 venue 交易时钟，无策略的模拟
  会话按起始现金推导风控上限，开箱即可下单。

- **会话内 Pine 脚本与 `market.pine` 信号**：执行会话可以跑 Pine 脚本，并用 `alert`
  把信号写进消息中心；新增 `chart.open_intraday` / `chart.close_intraday` 两个图表
  动作。

- **消息中心（outbox）**：宿主 SQLite 落消息、浏览器 IndexedDB 镜像、mux `outbox`
  实时推送；首页右上角「消息」与图表页顶栏「提醒」都压入同一个 `invest:outbox`
  页面栈消息页。价格预警、事件提醒与图表脚本 `alert` 都写入这里。设计见
  `docs/superpowers/specs/2026-12-09-outbox-message-center-design.md`。

- **行情帧按会话限流**：一次推送就是一条 agent 消息、一个 turn，现在按会话给行情帧
  一个地板（`marketFloorMs`，缺省 60 秒），窗内只留同一订阅的最新一帧。成交提示补
  方向、数量、价格、名义、手续费、已成交量与订单类型；投给 agent 的每一帧都带可读
  正文，不再是整份 key 的 JSON。

- **定时任务直投多个 agent 会话**：事件提醒与价格预警改用 `agentSessionIds`（空数组
  只记录），命中逐目标写结果；新增 `/agent-sessions` 清单与多选目标。离线或已归档
  会话只标注不激活，子 agent 会话只在存活时投递。

- **账户通道由会话账本供给**：paper 的账户在会话日志里，实盘账户投影到同一条视图；
  agent 订阅 `balance` / `orders` / `positions` / `myTrades` 时与
  `executor.snapshot` 同形（首帧快照 + 只推变化行）。账户帧带上 `executorId` /
  `accountId`，多账户会话能指出是哪一本账。

- **标的详情 tablist 的相邻 tab 预加载**：当前 tab 稳定 500ms 后把左右相邻 tab 的
  正文预挂到离屏宿主（不进页面 DOM，正文里的测试 id 不会重复），插件 tab 的首屏数据
  与核心 section 的 HTTP 预取因此在用户点过去之前就取回来；切页按 tab 次序做方向
  动画，`prefers-reduced-motion: reduce` 下不动。预挂正文的 `ctx.warm === true`。

- **行情页与详情页补齐应用场景**：直连卡片（快讯、热点、成交额、资金流）迁入场景，
  东财/新浪/腾讯按同一份载荷自荐，主源故障自动换源；ETF 资讯有了第二源。9 个新场景
  覆盖涨跌分布、大小盘、昨日涨停与跨资产六格。

- **首页「今天炒什么」迁入首页插件**：卡片与详情改由 `dsh-invest-home` 注册，数据仍
  订阅 `home:today` 场景（东财主源、新浪第二源）；首页其余卡片槽位与榜单也改场景
  订阅并补第二源，兼容列按行数据显隐。

- **新增日股、韩股、台股与印度股**：Yahoo 四个市场各一份 manifest，行情进入
  `stock:jp` / `stock:kr` / `stock:tw` / `stock:in` 平面，与 Infoway 形成双源。
  详情侧的个股资讯、A 股公告、美股公告与美股指数也补上第二源。

- **帧缓存收进核心**：数据集与同名场景各存各的，宿主快照键补 `via` 与载荷版本；
  浏览器侧从 localStorage 换成 IndexedDB，首页与行情页两套自有缓存库与 HTTP 路由
  撤掉，两页直接吃核心帧缓存。

- **命令行 `help` 投影动作自描述**：按同一份动作注册表印出 `class`、`displayAt`、
  `returns`、`examples`、`errors` 与 `links`。

- **自选导航浮层显示分组平均涨幅**：每组行尾显示成员平均涨跌幅（含子分组），悬停
  「自选」导航按钮展开分组浮层，点一行切到自选页并选中该分组。

- **工作区改版为策略与执行会话两卡**：策略卡支持行内挂载/取消挂载与带标签的手动
  创建表单；执行会话卡把账户/本地模拟盘收成二选一，支持多选执行器、起始资金与杠杆，
  列出会话状态、所属策略与打开入口。

- **云 trace 迁入独立插件**：新增 `dsh-invest-telemetry`，订阅核心遥测事件送 OTLP；
  公开构建默认走 `telemetry.dsh-invest.com` relay，安装包不再烘焙本机端点。

### Changed

- **行情与详情全部改走场景**：行情页不再直连 dataset，分时、涨停四池、板块资金流、
  期货、黄金、加密总览、港美涨跌榜，以及详情页的板块/研报/资金与股东/资金流/期权链/
  板块成分/股本变动/估值/关联 ETF/基金资料与净值/成分股批量报价都先声明场景再由
  provider 自荐；客户端直订白名单只剩首页两个 id。

- **自选菜单与列行为**：移除「重置自选」与整份替换链路，「更多」菜单去掉「在投资
  工作台打开」和「导入 JSON」（两者另有入口）；涨幅/最新价列按涨幅排序，隐藏 24H
  列后价格格仍显示涨幅；分组涨幅请求按 500 只分批。

- **执行会话去掉审计流水**：工作区级 `audit.jsonl` 与 `audit.list` 动作删除，会话级
  `audit.jsonl` 写入也移除；订单/风控/审批事实只在 `session.sqlite` 的事件流里。

- **定时任务的路由与目标编辑**：`delivery=host` 只检查 `ctx.schedule`，宿主投递全局
  开关与设置面删除；事件提醒更新时省略 `agentSessionIds` 保留原目标，显式空数组才
  清空。

- **ccxt 升到 4.5.96**：交易所 105 个（新增 bit2me / interactivebrokers，移除 bydfi），
  长尾注册 91 个 venue。

### Removed

- **`audit.list` 动作与工作区审计流水**：`audit.jsonl`、动作与 i18n 标签一并删除；
  执行会话的订单、风控与审批仍完整留在 `session.sqlite`。
- **定时任务的宿主投递开关**：`hostPage` 设置面与对应配置删除。
- **自选的整份替换入口**：「重置自选」按钮、`emptyDocument` 与相关确认链路删除。

### Fixed

- 自选分时按每个点自己的时间落点：宿主下传每个点的时刻与本场交易窗口，午休与上游缺分钟不再被平均摊平；A 股收盘后取整场分钟线，不再从 10:50 才开始。
- 报价流首帧失败后永久挂在状态行；现在首帧失败就退回 HTTP 轮询，任何报价帧到达都
  清掉报价面的错误。
- 自选的 AI 刷新只读基础报价字段，避免换一条缓存键与表格订阅抢上游；AI 输出预算
  提到 1600 + 80×N，裸数字或裸数组回复也能解析。
- 分组涨幅超过 500 只时整批 400；现在串行分批取，导航浮层的过期行情也计入平均。
- 腾讯的 ETF 裸代码与场内基金代码在行情、深度与 paper 里统一归一。
- A 股 paper 的实时报价回退只对沪深北生效；东财 paper 在没有新鲜 bar 时按委托参考价
  成交；对账改读会话级快照，纸面持仓不再被外部仓位抹掉。
- 挂单受理与撤单后立即刷新会话快照；`not-covered` 按拒单收口。
- 下单票据的涨跌停幅度按板块显示，科创/创业不再统一 10%；科创板判定兼容交易所后缀。
- 同一根 bar 只让 tick 提前一次，避免多个标的在同一分钟各开一个 turn。
- 价格预警通知直接展示行情事实，事件提醒标题按消息上限截断，图表提醒不再塞标的显示名。
- 图表标的图标模板回到 manifest，状态栏恢复真实 logo，默认标的不再显示灰色「?」。
- 遥测导出关闭 keepAlive 并显式直连 agent，公开构建不再烘焙端点。
- 策略风控上限的一致性落在规整阶段，冻结点不会被读取时放宽。
- 执行会话的接入快照只对 paper 主动公布，live/testnet 保留对账可见的差异。

## [0.6.0] - 2026-12-07

### Added

- **任意一级页面都能打开偏好对话框**：新增 `ctx.invest.preferences.open(tab)`（能力
  `preferences`），请求由核心挂在 tab 根的宿主统一画成 `PreferencesDialog`；左右两个
  席位同时挂着时只画一份。资产页的「连接交易账户」用它停在交易账户页。

- **图表标签页支持右键重命名**：改名写进 `chart.json` 的 `name`，之后不再跟随标的；
  没改过名的标签默认显示标的名称，换标的后自动更新，同名时按标签位置编号。

- **执行会话的操作面按需展开**：`executor.snapshot` / `executor.actions` 默认回摘要
  （快照不带 `actions` / `activity` / `turns`，`orders` / `fills` / `inbox` 只回尾页；
  动作只回名字与参数名），要全量用 `detail=full` 或 `name` / `include`。新增
  `executor.market`（现价与 `minNotional` / `stepSize` 等合约规格）、`executor.events`
  （脱敏后的原始事件，按 `type` / `seq` 收窄）与 `executor.paths`（`session.sqlite`
  与锁的真实路径）。

- **动作面自描述**：每个动作声明 `returns` / `examples` / `errors` / `links`；
  `list_actions` 裸调用回按前缀分组的索引，带 `query` 时按正则匹配并附完整参数
  schema，`view_action` 看单个动作。不带 `auto_open_path` 时不再打开面板。

- **执行会话的卡片仪表盘改用 masonry 网格**：与发现页共用同一套 8px 自动行布局，
  ≥680 / 1200 / 1900px 逐档加列；动作页的固定主/侧栏换成窄卡、双列与整行。

- **标的搜索收口到统一入口**：窄屏（<640px）把搜索作为过渡页（`transient`）压进页面栈，
  宽屏仍挂弹窗；首页头部、图表顶栏、自选「添加标的」、执行会话标的与下载选标的共用
  这一份实现。选中标的时详情页替换搜索页（栈深度不变，返回一次回到原处），
  home 自己那份搜索页与路由删除。

### Changed

- **执行会话的持仓/订单/成交完全结构化**：`ExecutorSessionView` 与 `session.log` 上的
  `instrument` 都是 `{ venue, ticker, market? }`，不再保存 `venue:market:ticker` 展示串，
  也不再另带一个 `instrumentRef`；持仓/挂单/成交卡、记录页、对账、导出与 agent 的
  执行事件提示全部读结构。旧日志里只有字符串的行按完全迁移约定丢掉标的身份。
- **自选存储去掉 `instrumentId`，改成结构化标的**：`watchlist.json` 升到 schema 3,
  条目带 `venue` / `ticker` / `market?` / `family?` / `name?`；顶层 `labels` 显示缓存删除
  (名字随条目存)。自选报价面只收 `{ venue, ticker, market? }`,回包以
  `instrumentRefKey` 对齐；`watchlist.add/remove` 动作、`ctx.invest.watchlist` 的
  add/removeInstrument 与 `dsh-invest/identity` 的新 `instrumentRefKey` /
  `instrumentSymbolOf` 一起迁移。旧 schema 文件不再自动迁移。

- **报价订阅首帧按 venue 分组渐进下发**：首屏不再等全部报价一起回来，也不再把
  「最慢的一家 × 组数」串行相加；每个分组读完就发一帧、并立即接上自己的轮询/推送。
  慢的源（例如从本机访问 Binance）只影响它自己那几行。

- **标的详情只认结构化目标（完全迁移）**：`InstrumentDetailTarget.ticker` 与
  `InstrumentOpenTarget.ticker` 都必填，`openInstrument` 的字符串重载删除；首页卡片 /
  榜单 / 行情页 / 资产页 / 自选 / 画布 / 执行会话全部把 `venue/ticker/market` 一起传下来。
  `detailTargetOf` 只做去空白，不再解析 `instrumentId`；旧持久化目标缺 `ticker` 时直接
  丢弃（当作没有最后标的），provider 不再各自拆串（东财分时 tab 的
  `parseInstrumentRef` 兜底已删）。
- **`/router/quote` 改走 `quote` 切面**：以前只用 `HostFeed.tickers`（`snapshot` 切面），
  而声明 `quote` 的源（腾讯、东财、新浪、ccxt、finnhub…）远多于声明 `snapshot` 的源 ——
  同一只标的在 `/watchlist/quotes` 有价、在 `/router/quote` 却是 `not-covered`。
  现在优先问 `quote`（与自选/订阅同一条上游），缺席或失败才回落旧快照；目录选源也同时
  接受 `quote` 与 `snapshot` 能力。

- **标的身份改为结构直传**：`DetailQuery` / `DetailTarget` 带 `assetClass/market/family`；
  Hub 与客户端订阅不再从 `linear-usdt:` 前缀反推市场。binance 删除了
  `splitTicker` / `withoutVenue` / `marketOfTicker` / `tickerOf`，目录行的 `ticker`
  不再带市场段，市场写在 `VenueSymbol.market`；`instrumentIdOf` 增加可选 `market`。
  客户端删除 `chart-avatar.tickerOf` / `symbol-search-picker.tickerOf`，改用结构字段。

- **行情页的同义多源槽位改订阅场景**：ETF 持仓、股东户数、个股四榜、全球指数与 ETF
  排行不再由客户端直订候选 dataset；新增 `instrument:etf-holdings` /
  `instrument:shareholder-count` / `market:a-share-movers` 等场景与 provider 绑定。
  东财的 `movers` dataset 改名 `a-share-movers`，与新浪及场景 id 对齐。

- **价格预警与事件提醒改订阅推送**：前端去掉 `tasks` / `alerts` 轮询，改由 mux
  推送；页面不在时错过的命中在回来时补发 toast。

- **旧 binance 执行器 id 完全迁移**：`usdm` / `coinm` 兼容分支删除，核心与 provider
  只认 `linear-usdt` / `inverse-btc`。旧会话用
  `node packages/dsh-invest/scripts/migrate-executor-session-id.mjs <workspace...> --write`
  一次性改写（先停会话；脚本用 `VACUUM INTO` 留备份）。

### Removed

- **`ready` 帧不再携带 dataset 目录**：浏览器侧没有消费者，但每条 WS 连接都要重新
  投影整份目录，并传输约 145KB 未压缩 JSON（其中 `title`/`description`/`params`
  在客户端解析时又被丢掉）。mux 信封版本升到 2；`GET /datasets` 与
  `GET /datasets/:id` 保留，诊断与按需目录读取走 HTTP。

### Fixed

- **执行会话的前端路径按工作区记忆**：记忆键里同时带 workspace 与 agent session，
  切到另一个 agent session / 工作区不再把别处记住的执行会话恢复过来（读侧 404）；
  换工作区时上一份会话列表也一起收起，刚恢复的整页不会被旧列表判成「不存在」而
  一开一关。会话真的被删掉时，弹窗与页内都换成「返回」——这条会话重试读不回来，
  而整页盖着工作台，退不出去就连导航都点不到。
- **执行会话创建继承策略风控**：`executor.create` 只给 `strategyId` 时回读策略的
  `riskRuleId` / `riskRuleConfig.limits` 与 `symbolAllowlist`；显式
  `riskMode` / `policies` / `instruments` 仍优先。空白名单现在表示「不限制标的」，
  不再是「一张单都下不了」。
- **图表顶栏不再露出市场段（`spot:BTC/USDT`）**：币安现货的目录行来自湖名录的上游
  写法（`BTCUSDT`），而目录/图表用规范标的（`BTC/USDT`）；overlay 按 ticker 精确
  匹配，provider 的规范行整批被丢掉，`/data/binance/symbol` 因此查不到 `BTC/USDT`，
  图表解析不到显示名后回退成 Vela 的 `spot:BTC/USDT`。`LakeMap` 新增 `canonical`，
  目录把湖名录折回规范 ticker；`symbol-labels` 的回退也改用结构化 ticker，不再借
  Vela 的字符串。
- **股票图表头像不再显示 `ST`**：Vela 串只保留 `venue:ticker`，市场轴改由
  `ChartDocument.instrument` 与新增的 `workspaceInstruments`（按 cell id）携带；
  provider 的市场事实与 Vela 状态栏/对象树图标都从结构字段来。旧的
  `VENUE:MARKET:TICKER` 只在读旧文档/外部字符串时解析一次。
- **审批不再重复与过期**：同一个 action 已有待裁决审批时不再重复挂卡；视图只画每个
  action 的最新一条，过期且未裁决的请求从 `approvals` / `pendingApprovals` /
  `attention` 里移除。
- **空轮次不再进 chat**：纯行情推送且没有可执行项时不再开空 cycle；历史日志里的
  「行情推送 / 已完成」空轮次不再画轮次头。
- **页面失败时仍有退路**：执行会话页与页面栈在渲染失败时给出「重试 / 返回 / 返回
  首页」；退出口经 context 下发给页面内部，独立挂载时退回服务单例。
- **订阅投递有背压**：K 线按 bar time 只投已收盘或被下一根替换的那一根，最新值
  kind 只留最后一帧，其余队列满丢最旧；action/result 的失败原因带进 `inbox` 与
  `activity`，agent 不必翻事件日志才知道为什么被拒。
- **整份设置不再被拆成两个文件**：工作区根是 `$DSH_HOME` 的父目录时，全局与工作区
  指向同一个 `settings.json`；判据落在真实路径（含符号链接）上，命中时退回单文件
  读写并作废全局 store 的内存缓存。
- **组合视图跳过旧检查点里的展示串标的**：`PROJECTION_STATE_VERSION` 升到 3，旧
  检查点回落到事件重放，`portfolio.list` / `status` 不再整片不可用。
- **触发器与 agent 订阅的 key 对齐**：`session-signals` 的投递形状改成
  `{ dataset, params: { sessionId } }`，webhook 不再永远 `no-agent`。
- **执行器身份补回**：ccxt 的 live/testnet 执行器补回 venue 与账户能力，binance
  testnet/实盘补回凭据环境变量名；执行器身份与账户能力纳入一致性检查。
- **湖与两融**：湖身份按市场键选，两融翻页与腾讯子 venue 修复；reader 自建的
  Intent 遇致命错误后删除。
- **symbol search 的 venue 范围下沉到服务端**：查询带 `q + venues` 走
  `/catalog/search`，不再先拉整份目录在浏览器里过滤。

## [0.5.0] - 2026-12-04

### Changed

- **catalog 刷新按交易日历与周期错峰，内容未变不再重建**：基础周期由市场时钟与支持的最细
  timeframe 决定（日 / 周 / 月），每个 slot 有确定性错峰；连续几代 digest 相同就按
  1 → 2 → 7 → 30 个周期放宽（30 天封顶，预测市场 24 小时）。协调器睡到最近一次到期，
  不再 1 秒轮询；在途 slot 不重复入队，租约被占时写回排期。内容未变的提交只更新时点，
  不写 staging / FTS / 冷库；有变化的提交分块写并让出事件循环，冷库归档移到 gc。
  `/catalog/status` 不再做 sources 的 N+1；客户端 revision 去抖 400ms。
- **catalog 的配置类错误不再重试**：缺 token / 凭据无效 / 无权限 / 源不覆盖的 slot 标
  `blocked`，自动刷新暂停；启动与 provider 挂载都不重排。手动刷新、provider 配置保存，
  或启动时已经配好凭据（`unconfigured`）才恢复。调度页显示为 paused，搜索面板单独列出
  暂停的源。
- **catalog 错误分类纠偏**：provider 把 401 标成 `upstream-error` 时按状态码纠正为
  `unauthorized`；`requires apiKey` 归为 `unconfigured`；Cloudflare 挑战页的 403 不算
  无权限；`bad-args` 保留为暂停项（上游参数契约变了，重试不会好）。图表订阅把 Vela
  周期翻成契约写法后再进 Hub，修掉 `bad-args: 周期 60 没有 Vela 写法` 导致的推送
  退化成轮询。
- **首页的插件更新检查挪到首屏之后**：第一次订阅只读本地 receipt，自动检查延迟 10 秒再问
  registry；手动检查（设置 → 关于、首页按钮重试）不受影响。此前首页挂载就发
  `/update-check`，宿主那次可能跑 `pnpm view`，首屏自己的数据请求会排在它后面。
- **`/catalog/refresh` 改收结构化目标**：请求体为
  `{targets:[{venue, marketType, assetClass?}], force?}`，单目标也可用
  `?venue=&marketType=&assetClass=&force=1`；宿主按 slot 声明解析，不再接受
  `venue:market` 拼好的 slot id。市场可以声明自己的 `assetClass`（腾讯的 ETF
  市场声明 `etf`），slot 状态与目录行都按市场记账。
- **数据读接口补结构化入口**：`/router/quote`、`/router/coverage` 接受
  `venue` + `ticker` + `market`（`coverage` 原先会丢掉市场段）；`/lake/coverage`
  接受 `venue`/`marketType`/`symbol`/`kind`/`tf` 五段；`/trading/instrument`
  接受 `venue` + `ticker`。旧的 `instrument` / `seriesId` 串仍认。

### Added

- **预测市场视图按原型重构**：controller 预取 30 天（720 根）全部 outcome 概率，native 一次画最多 8 条曲线；图内 legend 一项一行并带叠加开关；面板补齐事件问题、当前概率、24h 变化、结算倒计时与状态（live/stale/no trades/resolved）；左上角 symbol 显示「问题 + 当前候选」。自定义 symbol search 的预测事件不再请求 spark，避免把 CLOB 历史请求排在图表前面。
- **`portfolios` kind**：资产页组合视图的订阅面。首帧读一次 `portfolioViews()`，之后由执行会话
  `fill/fill` 与账户/策略写入触发重算，按 `refreshSec` 节流推送；key 带可选 `workspace`。
- **通用 symbol search 面板**：从自选包搬入 `SymbolSearchPanel`（搜索 / 资产类别 / 市场 / 交易所列表，多选与单选，弹窗与页面内嵌）；自选「添加标的」与首页头部搜索共用。目录端口 `SymbolCatalogPort` 与全市场 HTTP 实现 `createSymbolCatalogApi` 一并放在核心。
- **symbol search 的过滤与图标**：市场 tab 由数据源打平生成（A 股 / 港股 / 美股 / ETF…）、单行横滑；右侧改为 venue 单选（含全部），按源下推目录查询；缺省图标按资产类别画（A 股 `A`、港股 `HK`、美股 `US`、ETF、加密…），不再用代码首字。
- **symbol search 的预测事件与行文案**：预测市场按 `eventId` 聚合成事件行，右侧列 multi outcome（结果名 + 概率）；股票行主文案改为名称。tablist 高度 48 → 38px（触屏 40px）。
- **跨源代码规范化聚合**：同一股票的不同代码形态（`hk09988` / `09988` / `09988.HK` / `9988.HK`，`000002` / `000002.SZ`）先去前缀/后缀、港码去前导零，再按「市场 + 规范代码」聚成一行；A/H 等不同市场不混。
- **多市场预测事件用候选名做 outcome**：一个 event 下有多个 market 时，右侧 outcome 取 market 问题里的候选名（`Will Alice win …?` → Alice），不再全部显示二值合约的 Yes。
- **标的目录收敛为统一 catalog plane**：`slot = venue × market`，SQLite 热库保存
  active + previous，冷库保存 retired generation；提交/搬代/GC 有租约与原子换指针。
  搜索、湖名录与 `/data/:venue/symbols` 读同一份 active generation；客户端用 mux
  `catalog` kind（DOM 事件桥）替代 `/catalog/status` 轮询。旧的 `warm`、per-workspace
  symbols JSON 与湖 24h 名录定时器删除。
- **预测市场 overlay 收口到原型形态**：controller 预取全部 sibling history 后只挂一次
  native indicator，等 market 切换落定再 add；图内 custom outcome legend 逐项显示
  颜色/概率/当前项，面板可关闭叠加，关闭后只保留当前 outcome 主线。
- **Polymarket 同 market outcome 叠加**：native indicator 一次 emit 多条 raw 概率线，
  按当前 bar 对齐并持有上一个点；默认打开，和 P0 面板共用 selected。
- **Polymarket `/events` 多 outcome**：目录把 negRisk 事件的 market 合并进 `/symbols`，
  行上带 `eventId` / `eventTitle` / `outcomeIndex`；面板优先按事件聚合，每个候选只取 Yes，
  当前选中的 No 仍保留。
- **CLOB prices-history 限流**：按官方 30/min 在 provider 内串行摊平（2.2s/条），
  429/5xx 做 5s/10s 退避；图表、面板、叠加共享同一条节奏，避免把图打成 Data source unavailable。
- **预测市场视图有了真实页面验收**：`e2e/charts/13-prediction.spec.ts` 在隔离 DSH 里种
  Prediction/Crypto 两张图，验证概率轴、outcomes 面板、点 sibling 切换与切回 crypto
  后面板收起；同时补 `prediction-panel` / `prediction-outcome` 等 `data-testid`。
- **标的目录透传概率价**：`symbols` wire 增加可选 `price`，预测市场面板优先用它，
  缺失时回退历史；面板对目录读取与历史读取加了超时和一次自动重试，冷启动不再
  永久停在 loading。
- **场景订阅显式化**：`ctx.invest.data.scene.subscribe / refresh / peek` 成为独立入口，
  wire 上 dataset key 带 `scene: true`。dataset 订阅只收 `<plugin>:<local>`、场景 id
  允许多段；宿主按标记二选一，**不再**用 `scenes.has()` 猜未标记的 key。旧写法
  （把场景 id 塞进 `data.subscribe`）对多段场景 id 会得到 `bad-args`。
- **工作台插件页直接显示「工作台偏好」**：桌面端装的是 `dsh-invest-workbench`，
  内核只是它 patch 里的一行 —— 偏好卡片原先只按 `dsh-invest` 这个 key 注册，那一页
  永远不匹配，于是涨跌配色 / 左栏固定 / 外部链接这些开关对装工作台的人不可见。现在
  工作台页把同一张卡片排在数据源总览前面，两种安装形态都能看到。
- **外部链接可以留在应用内打开**：插件详情页新增「外部链接 / 浏览器打开 · 应用内打开」
  （默认浏览器打开，升级后行为不变）。应用内打开时，右侧栏 tab 里点资讯/公告/研报/
  文档链接会新开一个宿主浏览器 tab；左侧栏全局面板里则把应用内浏览器压进页面栈，
  页面只有返回、刷新与「在浏览器打开」。整条策略由核心统一执行，子插件与第三方
  provider 画的链接同样遵守，不要求它们各自接一遍；同源链接与修饰键点击保持原样。
- **工作台里的链接支持右键菜单**：宿主 `contextMenus` 里注册我们自己的目标族
  （`dsh-invest.link`），右键（或键盘 ContextMenu / Shift+F10）给出「在应用内打开 /
  在浏览器打开 / 复制链接」，三项各带图标（渲染器注册在宿主的 `contextMenu.icon`
  席位，与动作共用同一组 key，不靠 host 内置图标）。左键仍按偏好走；右键是显式选择
  —— 应用内放不下时那一项直接禁用，而不是偷偷换去处。弹层、焦点与 Toast 都用宿主
  同一套，不污染宿主自己的 URL 菜单。
- **应用内浏览器页会先说清楚「这个站点不让内嵌」**：打开之前由 host 的
  `/dsh-invest/browser-probe` 读一次目标站点的响应头（`x-frame-options` /
  `frame-ancestors`），判死时给替代面板（在浏览器打开 / 仍然加载），不再是一帧
  空白。iframe 停在不透明 origin（沙箱不含 `allow-same-origin`），被打开页面读不到
  本应用的存储，也没法把应用导航走。

- **K 线场景按「可互换分组」拆平面（`history.caps.planes`）**：分组成员能回答同一批
  请求，成功率/耗时才可比。`stock` 不再是一个平面，而是 `stock:cn` / `stock:hk` /
  `stock:us` / `stock:jp` …；指数、板块、ETF、期货各成一档。内置 provider 的 manifest
  同步声明。另加 `history.caps.synthetic`：测试网的 K 线不是真实行情，不进平面、不进
  裸标的的自动选源（显式 `VENUE:TICKER` 仍可读）。
- **K 线平面的 pin / exclude 能用了**：场景 id 放开多段（`bars:history:stock:cn`），
  候选源校验接受 venue id（`tencent.sh` 这类没有冒号的）。此前这类写请求一律 400。
- **`openInstrument` 可带显示名**：`ctx.invest.openInstrument(instrumentId, template?, name?)`
  与 `instrument` 页面参数都接受 `name`。板块、海外指数这类没有目录/简况的标的打开后
  header 不再只显示裸代码。

### Fixed

- **行情湖驱动强制提供交易日历**：`BarSource.calendar` 与 `lake.caps.calendars` 都改成必填，
  `createMarket` 不再补 24×7 缺省；注册表在驱动缺日历时直接拒绝。`MarketCalendar.firstDay`
  记录交易所首个交易日（沪 1990-12-19、深 1991-07-03），之前一律不算开市；24×7 市场
  （加密、预测）显式声明 UTC 全天开市，A 股源补齐 1990–2023 的休市日。
- **整段休市的空页不再无限重试**：覆盖按日历判 `closed`；即使请求落到休市窗口，
  空页也写 `verified-empty` 而不是 `empty`。2022 国庆这类历史窗口不再让每个标的取一次空页。
- **暂停会取消调度器里在跑的那条下载**：每个 work item 前重读一次 suppressions；
  暂停落盘后，当前请求完成、后续窗口不再取。
- **图表窄档抽屉不再盖住一级导航**：容器 ≤860px 的侧栏面板改成底部抽屉后沿用了
  Vela 面板的 `z-index: 25`，而导航条是 10；中等宽度（应用 >720、图表 ≤860）竖栏
  自动收起，指针把它揭示出来的那一刻，抽屉会把整条导航切掉。抽屉降到 9（页面内容
  在导航之下），`e2e/stock-detail/19-nav-above-drawer.spec.ts` 用命中测试钉住。
- **到期的目录 slot 不再空转占住队头**：刷新前只跳过「`nextRefreshAt` 还在未来」
  的竞态；`asOf` 落在 retention 内不再当作跳过理由。此前 cadence 比 retention 短的
  slot 会每秒被重新选中、又不写回排期，桌面端 126 个到期 slot 时宿主长期占着
  80–100% CPU，后面的 slot 一直轮不到。来源不在本部署里的 slot 推后 5 分钟再试。
- **目录失败重试按错误动态退避**：`slot` 表新增 `failures` 与最后一次错误；上游错误从
  1 分钟指数退避到 6 小时，限速 15 分钟，缺 Key/无权限/参数错 30 分钟，均带 ±20% 抖动。
  成功一次清零；首次刷新失败的占位行也会落重试点。
- **目录自动更新补齐非 ccxt 市场**：`provideVenues` 批量注册漏了 `catalog` 切面，
  只有逐条 `provideVenue` 的 ccxt 源进了目录；所有走批量注册的 venue（Binance、A 股、
  美股、指数、外汇……）现在都有 slot。
- **目录节奏只保留「收盘后 / 1 天」**：有时钟的市场按交易所时区的收盘 + 15m 触发
  （跳过周末与 `clock.holidays`），没有时钟的 24h 市场按 1 天；6 小时 / 1 小时的
  加密与预测节奏删除。
- **首次刷新失败不再永久停在「等待首次刷新 / 当前没有排期」**：超出每拍预算的
  demand 不再被丢弃；首次失败会落一条 generation 0 的占位行，重试点进入
  `due` 与页面声明的 `nextAt`。
- **标的目录索引不再写进真实 home**：`catalog.sqlite` 原先直接用 `homedir()` 拼，
  设了 `DSH_HOME` 也会落到 `~/.dsh`。现在走 `host/paths.ts` 的 `globalCacheDir()`，
  与其余全局库同一条规则：`$DSH_HOME/invest/cache/catalog.sqlite`（与工作区的
  `.dsh/invest/cache/` 同形）。
- **安静的订阅不再被自己的存活看门狗每 45 秒判死**：看门狗原先拿 `refresh` 当探针，
  而它只对实现了 `refresh` 的 kind 有效 —— 只订了 catalog 的页面（投资 tab 没打开时的
  常态）永远换不来回帧，于是连接每 45 秒断一次、重连、重推整份目录快照。改成
  `ping`/`pong`：宿主对 `ping` 无条件回 `pong`，任何 kind 都成立。
- **通道重连后能重新自报就绪**：传输层已经回到 `open` 时新建的 lane 视图收不到
  `open`（`subscribe` 只转发之后的状态变化），通道一直以为没连上，`ready` 不再重发。
  现在构造时就绪的视图会在微任务里补报一次。

### Changed

- **简况的折叠段不再预建表格**：只有展开的段才算数字列、才把每一格造成元素。默认展开前三段时，其余十几段的 React 元素树与逐格正则不再建完就丢。
- **详情正文不再跟着 ticker 帧重渲染**：header 价与报价块各自订阅报价槽，盘口与简况
  只在自身数据变化时重建；槽按值去重，同一帧不重复通知。视图本身也做了 memo，外层
  页面重渲染不会带着整棵详情树。插件若在正文里展示实时报价，改用 `ctx.subscribeQuote`
  （`ctx.quote` 仍是读取时的最新值）。
- **详情场景按 section × 平面拆开**：场景 id 从 `detail:news` 变成
  `detail:news:stock:cn` / `detail:news:crypto:spot` 这类带平面的形式；候选 id 从
  `<venue>:detail` 变成 `<venue>:<section>`（`eastmoney.sh.stock:news` /
  `coindesk:news`）。平面由 detail 切面的 `caps.planes` / `planeOf` 声明，A 股/ETF/
  美股/港股与现货/永续不再共用同一个候选组。测试网与 `fmp-1d` 的重复详情注册一并去掉。
- **编辑策略弹窗换成 CodeMirror**：行号、查找、撤销与 `⌘S` 由编辑器提供，Markdown 高亮走宿主令牌；查找面板跟随界面语言。未保存确认、读取失败重试、文件路径与保存状态保留。
- **标的搜索**：票据目录改为按 offset 翻完索引并显示预热状态，当前标的可标出，
  读取失败可重试；列表改成 150 行窗口 + 输入合并；排序改为精确 ticker/base 优先、
  分隔符折叠，命中片段高亮、显示结果数并记住最近选择；补背景 inert、稳定 live
  region、页签 roving 与分组 ←→。`symbol-picker` 的目录读取抽到共享
  `symbol-search/catalog.ts`。
- **宽档导航自动收起**：能悬停的精细指针下，左侧竖栏默认滑到屏幕外，指针进左缘
  28px 热区才在 240ms 内滑入，离开导航/悬停浮层 320ms 后滑出；左缘留一条 3px
  提示线。刚打开、或从底部换到左侧时先完整亮 3 秒再收。悬停浮层与键盘焦点会保持展开，焦点进入导航本身也会把它拉出来。因为
  导航不再长期占位，这一档页面的 `--dsh-invest-nav-inset-left` 变成 0，各 tab 可以
  真正铺满左缘。触摸/无悬停环境保持常驻并按旧规则让位；`prefers-reduced-motion`
  下不做滑动。
- **一级导航改成浮层玻璃胶囊**：导航条不再占一条硬边距，而是压在 tab 页面内容之上。
  宽档是左侧竖栏、窄档（含手机横屏这类矮面板）是底部横栏，离页面边缘各留 8px 并带
  模糊底；页面照旧铺满整个面板，由自己声明让位。收起的是硬边距，不是页面宽度 ——
  图表 Vela 的可操作区域不再被导航条盖住。整页（页面栈）打开时导航条让位，
  `inert` 保证键盘不会停在看不见的按钮上。新接缝：CSS 继承变量
  `--dsh-invest-nav-{width,height,inset-*}`（核心的图表/交易页与首页/行情/自选/资产页
  已接），以及 `InvestNavPageProps.navGeometry` 给需要按导航矩形排版的画布。
- **（对 provider 是破坏性变更）批量报价改成结构化目标**：`QuoteFacet.quote` 的入参
  从 `readonly string[]` 改为 `readonly QuoteTarget[]`（`{ instrumentId, venue, ticker, market? }`）。
  核心已经按 venue/市场分组并把 ticker 填好，provider 直接用 `target.ticker`，不再从
  `instrumentId` 里剥 venue 前缀 —— 三/四段 id（`BINANCE:linear-usdt:BTC/USDT:USDT`）按
  冒号切会把市场段留在 ticker 里。仓内 provider 已全部迁移；尚未迁移的第三方 provider
  需要同时升级。
- **图表页的预测市场按概率来画**：`/sources` 声明的周期表会写进 `SymbolInfo.timeframes`，
  顶栏把源供不了的档位置灰；切到表外周期时不再停在空白图，而是切到最近的可用档位并说明
  原因。预测市场（`type: 'prediction'`）的 `volume: false` 让图不再自动加一条永远空的
  成交量栏；还没有存过 `priceStyle` 的新图默认用 Line（概率是阶梯，零振幅的蜡烛不画）。
- **图表页的预测市场概率轴与 outcomes 面板**：prediction 标的的 price pane 使用 0–100%
  概率刻度（按可见区间收窄，50% 高亮），切到非 prediction 标的恢复内置刻度；右侧新增
  outcomes 面板，按同一 question 列出最多 8 个 outcome 与最后概率，当前项高亮，点击切换。
  面板只在 prediction 活跃标的时自动打开，目录/取数失败显示可重试状态。
- **标的详情的 chrome 可在运行期改（新增 `setChrome` 与 `chrome.chart`）**：`chrome.chart: false`
  时布局不再挂载详情自带的 Vela 图（图表贡献、overlay、工具条一起不渲染），供「主图已经
  可见」的分栏使用；`back` 也可以跟着页面栈开关。
- **图表页所有侧栏面板的 header 统一成 32px（触屏 42px）**：标题 + 右侧面板按钮一行，
  订单/详情/自选与 Vela 自带的侧栏面板同高。详情面板的 tab 条仍压在 header 里，不再
  把空 header 撑到 40px 以上。**自选面板只在图表容器 ≤860px 时首次打开最大化**，
  宽/中等屏并排，不自动铺满。
- **盘口阶梯与逐笔表迁到 `dsh-invest-ui-primitives`**（`OrderBook` / `TradeTape`）：表头、
  累计、档位/成交行复用、深度条宽度过渡；档位价格变化也原地更新，不重建行、不做入场
  动画，数字不闪。`prefers-reduced-motion` 下关掉宽度过渡。样式标签按 CSS 内容版本隔离，独立打包的旧消费包先注入
  也不会挡住新组件。
- **盘口 tab 加表头，并按品种分两套列**：股票是 `档位 / 价格(元) / 数量(股) / 合计(股)`；
  加密是 `价格(计价币) / 数量(币) / 合计(计价币)`，价格按量级给小数位、数量与合计用
  K/M。「合计」从最优档往外累计，背景条按累计深度画，股票/加密都适用。
- **标的详情页的 Vela 图表默认带 MA20 / 布林带 / RSI**：新图一次加这三条；旧状态里
  只有 MA20 的补上 BOLL/RSI，用户自己的组合（含显式清空、Pine 脚本）不动。整页详情
  的图表高度从 38vh 提到 46vh（`clamp(380px, 46vh, 480px)`），给 RSI 副图留出空间。
- **详情面板的 tab 条复用页面详情页的同一实现，并按标的实际模板取 tab**：dock 不再自带一份，也不再被 `dock` 模板滤掉插件注册的 tab（Fundamentals / Filings / Sectors / Fund flow / Research / Ownership 等都会出现）；键盘导航、`aria-label` 与标题取法跟着页面走，tab 的 `data-testid` 统一为 `instrument-detail-tab-<id>`。
- **标的详情的「盘口」tab 改成五档 + 逐笔双栏**：左栏五档阶梯与买一/卖一/价差，右栏逐笔
  成交（最新在上、按方向着色）；窄容器上下堆叠，逐笔列表限高。两条订阅互相独立：逐笔
  不被该源支持时整列隐藏、五档占满宽度，任一列失败都不影响另一列。
- **下单票据的盘口面板不再闪没**：有盘口接缝时面板常驻，还没选标的就画无数据态；同一次页面
  里画过盘口的话，先用那份快照占位（标题跟着快照的标的走），不再空白一帧。
- **标的详情面板去掉顶部那个「?」按钮**：它只有 hover 的 title、点击没有动作；来源改由面板的 `data-source` 暴露。
- **设置对话框去掉「金融数据」，交易所连接移到「交易账户」**：行情/数据 Key 统一在
  「提供商配置」，用可搜索的分组选择器（已配置在前）替换原生下拉，并可跳到该
  provider 的插件详情页；交易所连接（探针、能力、派生账户）从提供商页移到交易账户页，
  旧的账户列表不再出现，探针也不再生成数据源卡。连接成功后若该 provider 的全局数据
  Key 还空着，会提示把同一把 Key 设为全局数据 Key。

- **插件详情页补上「通用 / 回放 / 代理」**：偏好卡片新增三个分组，与设置对话框
  同一份工作区设置；改动即时写回 `/settings`，代理地址可单独保存与测试。

### Removed

- **图表页的「交易日记」面板**：顶栏图标、侧栏面板与写进 `chart.json` 的 `journal`
  扩展状态一起移除。已有文档里的 `journal` 字段不再读，也不迁移。
- **图表页底部的交易面板**（`.dsh-invest-chart-trading`）：账户/持仓/挂单/算法/
  成交/订单历史/策略页签，连同折叠展开与拖动改高度的交互一起移除；图表区回到纯画布。
  这些视图仍在交易页。

### Fixed

- **A50 等传统期货被归进加密货币页签**：标的搜索沿用了 Vela 旧版「crypto 也收
  futures」的特例，而 `sina.futures` 的股指/国债连续合约正是 `futures`。现在
  `futures` 只进期货页签，加密永续统一归 `crypto`；湖里的 `linear-*` / `inverse-*`
  市场也不再被当成传统期货。另把 provider 的 `equity/gp`、`perp`、`fx`、`future`
  在图表适配层归一到 Vela 页签词表，两个 picker 不再各漏一半。
- **股票与加密页签漏掉腾讯 / Infoway 的目录行**：页签只认 Vela 的 `stock` /
  `crypto`，而腾讯目录发 `equity` / `gp`、Infoway 永续发 `perp`。现在股票页签同时认
  这三个词里的前两个，加密页签同时认 `perp`。
- **图表标的搜索的外汇与大宗商品页签没有可选标的**：外汇页签只认 `forex`，而 Infoway
  的目录行是 `fx`；大宗商品页签没有 provider 发 `commodity`，期货源又没有目录。现在
  `forex` 同时认 `fx`，`ecb.fx` 提供 ECB 每日欧元参考汇率（直盘与交叉盘，免 Key），
  `sina.futures` 补上静态连续合约目录（商品归大宗商品、股指/国债归期货）。
- **经代理读二进制文件不再被 utf8 往返毁掉**：代理出站只实现了 `text()` / `json()`，
  `binary: true` 只能把已按 utf8 解码的文本再编码回字节，官方 xls（中证/上交所/深交所）
  被解析成「能打开但内容全错」的文件（症状是「文件缺少市盈率列」）。代理响应现在实现
  `arrayBuffer()`，按 `content-encoding` 解压后交原始字节。
- **一级页面拿不到会话/工作区**：`InvestTab` 已经算出了 `sessionId` / `workspace`，却
  没传给 `ShellBody`，于是所有 `ctx.invest.nav` 注册的页面收到的都是 `undefined`。
  画布因此永远停在「没有工作区，画布不能保存」；自选也只能退回会话作用域。现在两者
  随页面 props 一起透传。
- **左栏全局面板压栈后「点了没反应」**：页面栈此前只在右栏 tab 席位渲染
  （`ShellBody` 硬编码 `setSeat('tab')`），全局面板拿得到同一个栈却看不见它。现在席位由
  真实挂载驱动（`pages.retainSeat`）：两个席位都承载整页，最后挂上的席位是活动席位，
  卸载后回到仍在场的席位；同一时刻只画一份，Esc 只退一格。market 的「全局面板走窗口级
  浮层」与策略页「`main` 席位保持局部视图」两条绕行随之删掉。
- **数据面端口晚到时不再把发现页画成「布局同步不可用」**：mux 的 dataset 端口由
  `connection` 服务晚到才装上，而布局/卡片的订阅可能在它之前就建立了 —— 句柄落在
  永远断开的空端口上，12s 首帧超时后整页退回默认占位。现在端口装好后账本按新端口
  重开一次（`reconnect()`）；首帧计时器也改成跟着句柄走，句柄停掉时一并撤掉，旧计时器
  不会在重开后误报一次失败。
- **宿主重挂后标准 props 不再丢**：`ctx.slots.provideRoot` 的注册挪到二次挂载守卫之前。
  席位可能比它那一轮的上下文活得久，守卫早退会把 `useDataNeed` / `useQuoteBatch` 一起
  漏掉 —— 握着旧席位的卡片下一次渲染就是 `useQuoteBatch is not a function`，整块发现页
  回退成默认占位。另一份挂载已提供同名 prop 时吞掉冲突，不再中断 `apply`。
- **名录刷新的 24 小时 TTL 跨进程生效**：上次成功刷新的时刻写进 `_cache/lake.sqlite` 的 `meta`
  （`instruments.refreshedAt`），重启落在冷却期内就不再拉名录 —— 此前 `lastAt` 只在内存里，
  桌面端每重启一次就按 100 行/页重翻五个市场共 70 页目录（2026-11-27 实测一秒 22 次 `clist`，
  把 IP 打进东财风控）。名录表写失败不落时刻，下次启动照常重试；时刻坏掉或在未来（改过钟）
  当作没有。
- **窄档抽屉里的「盘口」页不再套两层滚动**：逐笔列表在抽屉里取消自己的 320px 滚动区，整个 body 只留一个滚动条，最后几笔能直接滚到。
- **标的详情页（页面栈里的整页）不订阅任何行情**：`instrument` / `market:instrument`
  两个页面创建详情实例时没有 `setVisible(true)`，盘口、ticker 与 tab 数据都停在
  loading。现在页面变体默认可见，并用 `visibilityRoot` 在页面切走/隐藏时暂停。
- **mux 行情帧多包了一层 `payload`**：Hub 的 topic 帧是 `{ payload, closed? }`，mux 的行情
  规划器把它原样当载荷转发，客户端于是收到 `{ payload: … }` —— 盘口有帧但没有档位、逐笔
  有帧但没有价量。现在在规划器里解开信封。
- **manifest 的 `announcements` 没有被投影**：`projectDetail` 只桥 `news` / `profile` /
  `live`，而 `DetailProvider` 有 `announcements`、`DetailService` 又按方法过滤候选 ——
  结果是 supplier 声明了公告 section 也永远拿到 `not-covered`（巨潮公告就是这么被吞掉的）。
  现在与 `news` 走同一条投影与 hooks 记录。
- **执行会话的下单盘口把标的改写成上游符号**：`depthTickerOf` 去掉 `ANT/USDT:USDT`
  的斜杠，provider 于是把 `ANTUSDT:USDT` 读成「venue=ANTUSDT、symbol=USDT」并订阅一个
  不存在的标的 —— 首帧永远不到，票据显示「暂无盘口」，而同一标的的 K 线是通的。盘口
  查询改为原样透传 instrument，市场键前缀（`linear-usdt:`）翻成 family/contract，与
  图表/详情共用同一份身份。
- **首帧到达前不再先画「暂无盘口」**：session-ui 传的 `book={[]}` 被当成「盘口就是空的」。
  现在空数组只当占位，首帧到达前画「正在读取盘口」，空态文案也不再声称要「接上行情」。
- **下单票的卖盘上下颠倒、价差取到第五档**：`OrderBook` 按原始顺序切片、把最后一档当卖一。
  档位契约是买一→买五 / 卖一→卖五，Binance、CCXT、Polymarket 都是最优在前，于是卖一成了
  第五档（价差与中间价全错），卖盘柱子也上下颠倒。现在按价格重排：买盘最优在上，卖盘最优
  在下、贴着中间价。
- **执行器自带市场身份，票据不再靠名字推**：`ExecutorView.marketType` 在视图投影时从执行器
  注册表现取（不落会话 header、不做迁移），盘口查询与 ccxt 票据的分派都读它；缺席 = 执行器
  已不在注册表，票据就不订盘口，不再拿品种名去猜市场。盘口接缝的第三个参数随之从「品种
  kind」改名为「市场身份」（`loadBook(venue, instrument, market)`），`/executors` 也不再
  从执行器 id 推导 marketType。
- **长桥 / Polymarket 这类 venue 的盘口永远空着**：票据的盘口查询只带 ticker，客户端按缺省
  `spot` 发出去，而长桥的 stream 只声明 `stock`、Polymarket 只声明 `prediction` —— 宿主在
  能力检查那一行就判 `not-covered`。盘口接缝（`loadBook` / `subscribeBook` /
  `useOrderBookFeed`）多带一个 executor `kind`：`bookQueryOf` 先看 ticker 自带的 市场键，
  再按 kind 翻成 family/contract（`hk` / `ashare` → `stock`，ccxt 的 `linear-usdt` → perp +
  合约；只说 `perp` 不猜合约，留给 provider 从 ticker 推导）。
- **图表里的下单面板没有盘口**：`buildDockViews` 早就收 `loadBook` / `subscribeBook`，但图表
  侧从没传过，票据的盘口整块不出现。首屏快照与推送收进 `createBookFeed()`，会话页与图表
  dock 共用同一条查询。provider 自定义票据改用新的 `useOrderBookFeed()`（带 `loading`），
  不再在首帧前画空态。

### Changed

- **市场标签与模拟执行器 id 跟着规范市场键走**：模拟盘 / 下载台账的市场标签改用
  `linear-usdt` / `inverse-btc`；`/lake/installations` 的 `paperExecutorId` 改由宿主注入
  （执行器 id 的市场段不一定等于市场键），启动器关联安装状态时按 `venue:marketType` 兜底。
- **`StreamCaps.unwatch` 真的被采用了**：为 `false` 时 Hub 不再调用
  `driver.unsubscribe`（账本照常减引用），退订只能靠关连接。此前该字段只校验、不消费。
- **删除两个没有消费者的契约字段**：`QuoteFacet.classifyError`（报价服务整组 catch 后
  直接回落 ticker 聚合，任何代码都不调它）与 `StreamCaps.maxSymbolsPerConn`（Hub 从不
  按 symbol 数拆连接，也没有 provider 声明它）。
- `HistoryQuery.credentials` / `DetailQuery.credentials` / `DetailPorts.credentials`
  在类型上标注 `@deprecated`：默认装配不填，provider 应改用
  `ctx.invest.credentials.resolve(ref)`（工作区 `.env` → 启动环境 → 官方凭据域）。

### Added

- **顶栏窄档自适应折叠**：图表页容器装不下时，Vela 顶栏的面板开关（≤1000px）、截图与
  画线工具（≤780px）、回放与布局（≤700px）依次收进「更多」（⋮）菜单，菜单项仍按
  `ctx.panels`/`ctx.togglePanel` 现算，点面板行真开底部抽屉、点布局行真开布局弹层；
  宽档按钮全部回来，手机档交给 Vela 自己的抽屉（不重复加行）。
- **升级 Vela 0.10.19**（配 `@luxalgo/vela-ui` 0.4.5、`@luxalgo/vela-pinets` 0.3.5）：
  新增比较标的、价格轴百分比快捷开关、指标值/名称标签、全屏入口、逐笔周期等；核心包与
  pine 包的类型检查、构建均通过。

- **`StreamTicker` 补开高低与昨收**：`open` / `high` / `low` / `prevClose` 四个可选字段，
  ticker 通道不必再额外订 bars 才能拿到今开/最高/最低。腾讯、东财、Binance、CCXT、
  新浪期货都已填；长桥的报价没有昨收，缺省。

- **订阅 hook 改由宿主 ui-slots standard props 注入**：`useDataNeed` / `usePrice` /
  `useQuoteBatch` / `useDataJournal` 不再挂在 `ctx.invest` 上；核心在
  `ctx.slots.provideRoot` 注入 `GlobalStandardProps`，Body 声明
  `dsh-invest-home.tabs` 子席位，home 通过 `renderSlot` 渲染 tab / 发现面 / 卡片，
  卡片组件从 props 解构 hook。依赖新增 `@deepseek-ai/dsh-client-ui-slots` peer/dev。

- **detail/quotes 端口切 dataset，涨停卡复用页面级 quotes**：`createMuxDetailPort`
  的 news/announcements/profile 走 `dsh-invest:detail-*`，depth 走 market
  `orderbook`；`createMuxQuotesPort` 走 `dsh-invest:quotes`，旧宿主才回退
  `detail`/`quotes` kind。`DatasetProvider.minIntervalOf` 让 quotes 按
  `refreshSec` 取地板（5s 不变，30s 不在 5s 轮询）。首页把核心 `useQuoteBatch`
  包成 `QuoteBatch` 组件槽，东财热门/涨停卡只渲染槽；与热门股票卡同股时只发一条
  报价订阅。
- **资讯流帧不再覆盖已加载页**：detail-news 的 60s 流帧按 id 合并回已加载的更多页，
  保留当前游标与列表长度。

- **东财热门股票接入页面级 quotes（P0）**：首页把 `ctx.invest.useQuoteBatch` 包成
  `QuoteBatch` 组件槽，卡片在槽内拿报价覆盖行内价格/涨跌；同页其它卡要同一只票时由
  NeedBus 合并。
- **detail.depth 从 provider 退场（P1b 收口）**：Tencent/Eastmoney/Longbridge/
  Infoway 的 detail 切面不再声明 depth，盘口由 market `orderbook` 提供；执行会话
  首屏也改读 orderbook。详情 action / mux `detail` kind 已拒绝 `depth`。
- **executor view/journal 切到 session dataset（P2d）**：视图与日志订阅优先走
  `dsh-invest:session-view` / `dsh-invest:session-journal`，旧宿主回退
  `exec-view` / `exec-journal`；视图跳号时重订阅 `fromSeq:0` 拿快照。
- **journal 前端入口（P2c）**：`ctx.invest.useDataJournal` 逐帧消费
  `session-view` / `session-journal` dataset；旧宿主回退 `exec-*` kind。
- **执行会话收进 dataset（P2b）**：`dsh-invest:session-view` /
  `dsh-invest:session-journal` 包住 `ExecutorSessionApi` 的 `snapshot/eventStream/
  journal`，两者都用 journal 投递；客户端仍走 `exec-*` kind，下一步切。
- **dataset 支持 per-dataset delivery（P2a）**：`DatasetProvider.delivery` 可以是
  `journal`，`DatasetHub`/broker/`MuxServer` 按它选择有界队列与补发语义；为
  session-view/journal 收进 dataset 做地基。
- **自选报价收进 dataset（P3）**：`dsh-invest:quotes` 包住
  `WatchlistService.getQuotes`；`NeedBus` 的 `price/quote-batch` 优先走它，按
  `(global, refreshSec)` 分组并对 ids 取并集，旧宿主回退到 `quotes` kind。
- **详情内容收进 dataset（P1a）**：`dsh-invest:detail-news` /
  `dsh-invest:detail-announcements` / `dsh-invest:detail-profile` 三个 core-owned
  dataset 包住 `DetailService.read`；`ready.datasets`、`/datasets` 与 mux
  `dataset` kind 都能看到它们。`NeedBus` 的 news/announcements/profile 优先走
  dataset，旧宿主 `not-covered` 时回退 `detail` kind。
- **组合订阅 hook（P0）**：`ctx.invest.useDataNeed` / `usePrice` /
  `useQuoteBatch` 在页面内按语义 need 合并：同一只票被多张卡片要价时只发一条
  `quotes` 订阅；quotes 批量按 `refreshSec/global` 取 id 并集，再按卡片切片扇出。
  `features` 新增 `dataNeed`。
### Changed (breaking)

- **工作区数据根是 `<workspace>/.dsh/invest/`**：与行情湖既有的
  `.dsh/invest/lake` 统一，一个工作区只有一个数据根；全局自选在
  `$DSH_HOME/invest/watchlist.json`。
- **detail 的 `depth` section 删除**：`DETAIL_SECTIONS` 只剩 `news` /
  `announcements` / `profile`；`DetailApi.depth`、`/dsh-invest/detail/.../depth`、
  `detail.read` 的 depth、controller 的 orderbook 订阅与 `sections.depth` 全部移除。
  插件若读 `ctx.sections.depth` 会编译失败。
- **盘口 tab 只画档位**：`core:depth` 的 id 不变，内容改成独立订阅的 `orderbook`
  （买一/卖一/价差 + 五档 + 时间），不再重复 header 的报价摘要。
- **header 改订 `ticker`**：单标的报价不再走 `quotes` 批量视图；`NeedBus` 新增
  `ticker` need，`DetailContext` 新增可选的 `quote`。ticker 未就绪时退回
  `quoteHint`。
- **A 股新增 `ticker` 通道**：腾讯（0/3/6 A 股，轮询 5s）与东财（stock + ETF，
  轮询 5s）都声明 `ticker`；腾讯的 orderbook 仍 3s，东财 orderbook 仍只给 ETF。

### Changed

- **图表页侧栏面板：窄档改底部抽屉**：容器宽度 < 860px 时，Vela 侧栏的每一个
  面板（订单 / 日记 / Pine / 详情，含 Vela 自带的对象树与数据窗口）都从右栏改成
  贴着图表下沿的抽屉（全宽、半高、上限 520px），300–380px 的右栏不再把 K 线压成
  一条；宽档仍是右栏，最大化仍按 Vela 的 `data-maximized` 铺满画布。详情面板的
  header 同时从 62px 收到 35px：tab 条在 Vela header 的 slot 里按控制条行高排，
  触屏（`pointer: coarse`）仍保 40px 点按目标。
- **面板正文不再重复标题与说明文案**：订单 / 日记 / Pine / 自选面板的正文去掉与
  Vela header 重复的标题，以及「保存在 chart.json」「下单时自动创建执行会话」这类
  说明文字；订单面板只在真绑定了执行会话时显示会话名，其余只留控件与状态。

- **Longbridge 接入官方 SDK 实时行情**：新增 `longbridge` 依赖，用 `QuoteContext`
  的 `setOnQuote/setOnDepth/setOnTrades` 接 `ticker` / `orderbook` / `trades`；
  `subscribe/unsubscribe` 跟着 spec 增删，SDK 自己维护 binary WS。
- **Longbridge 私有推送**：SDK `TradeContext` 的 `TopicType.Private` 已接
  `orders` / `myTrades`；`balance` / `positions` 没有推送接口，建连时各发一次
  快照并 30s 刷新。
- **Binance 私有流（永续）**：`balance` / `orders` / `positions` / `myTrades` 走
  `listenKey` 用户数据流；`ACCOUNT_UPDATE` / `ORDER_TRADE_UPDATE` 映射成 wire
  payload，凭据按 `credentialRef` 从 provider 存储读取。
- **行情通道补齐**：Binance 的公开流从只有 `bars` 扩到 `ticker` / `trades` /
  `orderbook` / `markPrice` / `fundingRate` / `liquidations` / `bidsAsks`（期货/币本位
  才有后四项）；CCXT Pro 增加 `watchOrderBook`；Polymarket 接入 CLOB 公共行情
  `orderbook` / `trades`；新浪期货接入 `ticker`。
- **`orderbook` 只由 provider `StreamFacet` 提供**：删除 `depth-stream.ts` 与
  `compose.ts`，市场盘口只来自 provider 自己的 `StreamFacet`；没有实时盘口的源
  明确 `not-covered`。
- **mux broker 保留帧 meta**：`stale` / `source` / `degraded` 现在随扇出与 `last`
  一起保留，迟到者的 `replay` 不再丢来源。
- **W7 退场：页面只保留 `/dsh-invest/mux` 一条 WebSocket**。删除旧的
  `/dsh-invest/ws`、`/dsh-invest/stream`、`/dsh-invest/detail/ws` 升级路由及对应的
  客户端单例/退避；动作通道只作为 mux 的控制车道。`mux: 'off'` 部署开关与
  `/health.mux.legacy` 一并移除；没有 mux 时图表退回 HTTP 轮询、详情保留 HTTP 首屏。
  **升级后请刷新页面**（旧 bundle 不会热替换）。
- **提供商配置增加工作区 `.env` 读取层**：写入永远进全局凭据域；读取顺序为
  工作区 `.env` > 启动环境 > 全局凭据域。图表设置的「提供商配置」与插件详情页共用
  同一个表单；保存后字段立刻变成「已配置」高亮，状态行无需刷新页面。

### Fixed

- **样式表 180 个「丢了选择器」的裸声明块**：旧下载页清理误删了这些规则的选择器行，
  浏览器从错位处开始整段丢弃规则 —— 详情面板的 header/body、下载弹窗、提供商配置列表
  等 13 条规则因此静默失效（面板 header 一直是 62px 的直接原因）。删掉无主声明块和两个
  空 `@container`，把被塞进坏块里的 depth-foot / badge 两条规则放回正常位置；新增
  `tests/build/styles-structure.spec.ts` 作为结构门禁（裸声明、悬空 `}`、未闭合块）。
  CSSOM 复核：新增 13 条恢复生效的规则，0 条丢失。

- **工作区 `.env` 改按调用方工作区解析**：提供商配置与 `provider.list` 之前用
  进程 cwd 当工作区根，桌面端因此落在 profile 目录，用户仓库里的 `.env` 永远读不到。
  `CredentialSeam.resolve/describe` 与 `ProviderConfigBackend.read/write` 现在接收
  显式的 `workspaceRoot`；action 用会话 cwd、HTTP 用 `x-dsh-invest-session` /
  `x-dsh-invest-workspace` 头，经 `resolveWorkspace` 解析后再传给 provider。

## [0.4.0] - 2026-11-23

### Added

- **盘口 / 报价 / 逐笔走 Hub**：页面唯一 WS 新增 `orderbook` / `ticker` /
  `trades` 三个通道。`orderbook` 由宿主适配器把 detail 的 depth 读/推投影成流 ——
  有原生推送的 provider（Binance depth WS、CCXT Pro `watchOrderBook`）直接复用，
  其余按 3s 回退 `detail.read`，REST 源不必各自再写一个轮询驱动。`connKey` 按通道
  分开；`orderbook` 的订阅身份不含周期，同一标的在 1m / 5m 图表上命中同一个 topic。
- **CCXT Pro 推送**：发现阶段实例化 `ccxt.pro` 类读 `has.watchOHLCV` /
  `watchTicker` / `watchTrades`，有哪项就声明哪个通道，随 `handle.replace` 生效；
  `stream-pro.ts` 用 Pro 的 watch 方法，WS 代理经 `proxyUrl` → `wsProxy` 下发。
  REST 类上的同名方法只是 `NotSupported` 桩，不能拿来判能力。
- **提交动作后唤醒 loop**：执行会话的写动作提交成功后请求一次 manual tick，不再等
  下一次定时 tick（默认 5 分钟）；`inject` 准入按定义不唤醒，只在下一次本来就会
  发生的 tick 上生效。
- **执行会话 CSV 导出**：订单 / 成交 / 持仓 / 组合由 session 投影现算，列顺序沿用旧
  `transaction.csv` / `position.csv`，用户拿到的仍是同一张表。
- **会话渲染注册表**：`ChatView` 的行渲染改成 NodeKind → renderer 的单一分派
  （`chat-row-view.tsx`）；审批线程、系统通知与气泡的版式/密度归同一个组件，
  未注册的 kind 保留通用行并留下 `data-chat-unknown-surface`。
- **字面量翻译 key 门禁**：`tests/build/client-i18n-keys.spec.ts` 扫 `t('…')` /
  `translate('…')` 的字面量 key，字典里没有就失败（动态 key 不在判据内）。

- **`invest_action` 的两个元操作**：`list_actions` 列清单；`view_action`
  （`{"name":"view_action","args":{"name":"<动作名>"}}`）读单条动作的完整定义与
  调用示例。工具描述按「元操作 / 正常动作调用」两段重写，`args` 里补齐两者的参数。
- **创建执行会话后自动打开整页**：`session.create` / `executor.create` 成功后，
  宿主向本会话的前端推一条 `view` 帧；页面栈压入该执行会话（复用入场动画），
  面板关着时顺带展开右侧栏。它只是建议：没有页面、页面属于别的会话、旧客户端
  不认这条帧，都静默丢弃，动作本身照常成功。

- **场景化 provider 选择（v1）**：应用插件声明场景（id / 载荷版本 / `validate` /
  可选 `accept`·`order`·`budgetMs`），provider 自荐绑定；核心按
  `(scene, version, source)` 记样本到全局 `$DSH_HOME/invest/selection.sqlite`
  （每对 200 条、总 2 万、14 天，批量落盘，坏库重建，打不开降级内存），用
  `reliability × speed × freshness` + 冷启动/再探测配额选择源，支持一次顺序回退、
  软降级（30s）、硬熔断（2 次/60s）、半开探测与 60s 粘滞。`ctx.invest` 新增
  `provideScene` / `provideSceneBinding` / `scenes()`，`features` 新增 `scenes`；
  `DatasetEvent` 新增 `source` / `degraded`。
- **未配置候选默认隐藏（D-20）**：`SceneBinding.available` 自报 Token/API Key 状态；
  不可用候选不记账、不触发熔断；全部不可用时返回 `unconfigured`，
  `useDataset` 增加独立状态，`SectionBody`/估值卡默认隐藏。理杏仁指数估值已接入
  `market:index-valuation` 作为首个 demo。
- **配置补齐即时恢复**：provider 配置写成功会刷新活着的场景 topic；客户端对
  `unconfigured` 每 5s 重订阅（含缓存里的旧状态），补完 Key 后卡片无需手动刷新。
- **候选覆盖与配置快照**：`SceneBinding.supports` 让候选按请求参数声明覆盖范围
  （例如 TuShare 只覆盖 A 股 6 位指数）；hub 在 subscribe 时先问
  `scene.configured`，全不可用先发 `unconfigured`，source 仍会轮询，补完 Key 后恢复。
  需要 Key 的 dataset 缺配置时也折成 `unconfigured`（不进样本/熔断）。
- **`/scenes` 诊断与排除**：`GET /dsh-invest/scenes` 返回每个场景的候选权重、样本数、
  成功率、p50、熔断与选择理由，信封里带 `mode`（`auto` / `declared`）；
  `PUT /dsh-invest/scenes/:scene/exclude` 按工作区设置/取消排除。插件页新增
  「场景选择」段（权重、读数与逐候选参与开关；`declared` 下开关禁用并说明）。
- **部署开关 `sceneSelection`**：`auto`（默认，完整算法）或 `declared`（只按先验
  顺序取第一个，不探测/不熔断/不回退）。非 volatile，只从 `cordis.yml` 配置。
- **详情 / bars 场景选择（M6）**：`detail:news` / `detail:announcements` /
  `detail:depth` 与 `bars:history` 复用同一套 `select` + 账本；详情候选来自 manifest
  的 detail 切面（profile 合并式与 live 推送不变），bars 候选来自目录 venue 表。
  bars 只在上游尝试后记账（湖/缓存命中不算），失败最多换一个 venue（预算 5s），
  空 bar 页不回退；bars 统计按市场拆成 `bars:history:<market>`。`declared` 下两者
  保持旧行为。详情载荷在记账前做基本形状校验，
  坏载荷记 `malformed` 且不写正缓存；`/health.scenes.registered` 现在同时包含
  core-owned 的详情/bars 场景。
- **首个真实双源场景**：`market:a-share-indices` 同时接受腾讯
  `tencent:index-quotes` 与东财 `eastmoney:index-quotes`（新 dataset），腾讯为
  先验主源；`market:breadth`、`market:crypto-top` 亦已接入场景。

- `InvestNavPageProps.seat`：导航页拿得到自己画在哪个席位（`'tab'` / `'main'`）。
  页面栈（D-18）只画在右侧栏 tab 里，子插件据此决定离开本页时走整页还是走窗口级
  浮层；缺席按 `tab` 看待。
- **添加交易所 API Key 的卡片显示当前出口 IP**：申请 Key 时要填的 IP 白名单直接
  取自宿主探测（可复制）。IPv4 与 IPv6 **分族各探一次、分开列出**：只问一个「我的
  IP」服务时，双栈主机由那个服务决定返回哪一族（常见结果是一个 IPv6），而交易所
  白名单多半只收 IPv4。探测跟着卡片的出站代理选择走 —— `global` 走 GET，`none` /
  `custom` 走 POST（专用代理地址不落 query string）；`custom` 未填地址时不探测、
  不显示直连 IP。连接/编辑弹窗复用同一块。

- **dataset 数据面（0.4.0 的新公开契约）**：一份**命名、参数化**的 JSON 数据。
  - 契约在 `src/shared/invest/dataset.ts`：`DatasetProvider`
    （`id/title/description?/params?/read/subscribe?/classifyError?/control?/
    minIntervalMs?/cacheTtlMs?/maxBytes?`）、`DatasetEvent`（`data/asOf/stale?`）、
    `DatasetInfo`。id 是 `<plugin>:<local>`（两段小写）；参数先规范化（键序无关、
    根必须是普通对象、≤2048 字节、≤8 层），非法参数是拒绝而不是截断。
  - 注册面在 `ctx.invest`：`provideDataset` / `provideDatasets` / `datasets()`，
    `features` 新增 `datasets`。同 id 重复注册整批拒绝（all-or-nothing），disposer
    带身份检查；撤销会通知宿主停掉该 id 的活跃上游。
  - 读路径（`host/invest/datasets/read.ts`）：**5s 地板**（`DATASET_FLOOR_MS`，
    `control: true` 为 0）、同键单飞、读缓存按 TTL、8s 超时、单份载荷上限
    （默认 512 KiB，超限是失败不截断）。
  - 推送面（`host/invest/datasets/hub.ts`）：页面唯一 WS（`/dsh-invest/market`）
    新增 `kind: 'dataset'` 帧；上游有 `subscribe` 时用上游推送，没有时由宿主按地板
    轮询 —— 页面看到的始终是推送，前端不轮询。`refresh` 让宿主重读一次。
  - 浏览器面（`src/client/data-api.ts`）：`ctx.invest.data` 只有
    `subscribe / refresh / peek / status`，**没有 `read`**。store 负责同 key 一个
    上游、refcount、全零后 1s 宽限、页面隐藏时摘订阅但保留旧值。加一次性 `read`
    会让「等推送」与「自己拉一次」分叉，轮询会以第二种形态长回来。
  - 诊断：`GET /dsh-invest/datasets`（目录投影）与 `GET /dsh-invest/datasets/:id`
    （读一份，参数走 query）；`/health` 里带 dataset 计数。
- **`ctx.invest.homeDir`**：宿主解析好的 DSH home（`$DSH_HOME` 或 `~/.dsh`）。子插件
  要落自己的文件时取它，不要各自再读一遍环境变量（那会在宿主显式配置时读到另一个值）。
- **`profile` 改成合并式 section**：同一 section 的多个 provider 原本是回退链
  （取第一个成功的），现在 `profile` 例外 —— 各 provider 的段落**拼接**成一份
  文档（同 id 段落后者丢弃，warnings 全部保留），主来源仍取优先级最高的那个。
  这样「东财 F10 + 巨潮互动问答」能同时出现在简况里，而不必为一类数据开一个新
  section。`news` / `announcements` 是**流**（有时间序与游标）、`depth` 是**快照**，
  都不合并。

- **详情新增 `announcements` section（公告）**：`DETAIL_SECTIONS` 从三个变四个
  （`news` / `announcements` / `profile` / `depth`），`DetailProvider.announcements?`
  与 `DetailFacet.announcements?` 与 `news` 同形状（`NewsFeed`），但**各自一条
  provider 回退链**。理由：同一 section 的多个 provider 是回退而不是合并（取第一个
  成功的），把公告塞进 `news` 只会挤掉个股新闻。
  - 面板：个股模板多一个「公告」tab（`core:announcements`），加密/指数/ETF 模板不变；
  - 缓存 TTL 5 分钟、轮询 5 分钟；`detail.read` 的 `section` 枚举与路由放宽到四个。

- **标的详情基建**：详情从页面组件升级成「常驻实例 + 模板 + 插槽 + 工厂」。
  - 5 个内置模板（股票/ETF/指数/加密现货/加密永续）+ `default`/`dock`，8 类插槽，
    模板判定链与 tab 持久化；
  - 全局 `ctx.invest.instrumentDetail`：`create()` / `open()` / `close()`，浮层
    关闭只隐藏，隐藏时停详情 WS 与 K 线 live bar；
  - 自选宽窄共用一个实例，Vela dock 迁到 `variant:'dock'`（tab 条 portal 到 header）；
  - 自选旧 `registerDetailTab` 自动桥接到核心 tab；
  - `GET /catalog/symbol` 只读路由；腾讯/ Binance/CCXT 的 catalog type 归一成
    `ASSET_CLASSES`，指数/ETF/永续走对模板；
  - 资产页持仓可点击打开详情。

- **目录按源过滤与名称**：`/catalog/search` 新增 `venues` 源子集（资产类别 tab 用它
  把分页范围缩到一类源，而不是在已加载的几百行里筛）；索引 schema 升到 2，旧库重建
  一次才能拿到行里的名称。
- **标的显示名**：湖的 `instrument.json` 增加 `name`；`feed.symbols` 用它当
  description，`catalog.caps.names` 声明「目录行带名字」，有湖的源在湖只有代码时
  改走目录切面。自选行情的 `name` 也从标的目录读（1.5s 上限，超时先显示 ticker），
  不再把 ticker 当名字。
- **目录预热失败明细**：`/catalog/status` 的 `warming.failures` 给出失败过的源与
  原因（同一个源成功一次就移除），界面据此提示并重试。

- **详情图历史深度与设置浮层**：向左拖到已加载历史边缘时按 480 根加深（上限
  20,000），provider 现在把 Vela 的 `from/to/limit` 原样交给宿主；Vela 设置对话框
  通过 `dialogHost` 挂到 body 固定层，不再被固定高度 stage 的 overflow 或页面
  header 裁掉；host 复制 Vela 的 `--vela-*` 主题变量（并给宿主 token fallback），
  对话框面板不再透明；顶栏齿轮 action 绑定到本图，避免多图同时挂载时开在别的图上。
- **详情图画线工具默认收起**：构造 workspace 时关掉共享画线栏，用 Vela 的
  `chart.drawings.showToolbar(false)` 与 `ctx.topbar.setVisible('undo-redo', false)`
  默认收起左侧画线栏和顶栏撤销/重做；右上角新增「画线工具」action（铅笔图标），
  点击通过同样两个 API 一起显示/收起，不用 CSS 显隐，也不销毁工具栏状态。
- **图表页画线工具默认收起**：VelaWorkspace 不再创建共享画线栏
  （`drawingToolbar: false`），默认用 `chart.drawings.showToolbar(false)` 与
  `workspace.context().topbar.setVisible('undo-redo', false)` 收起；右上角同样有
  「画线工具」action（铅笔图标），点击一起切换，不用 CSS 显隐。多 cell 时画线栏
  只跟随 active cell，切换时释放旧 cell 的左侧 gutter。
- **自选分组的管理元数据**：`WatchlistGroup` 增加可选的 `description`（一句话）
  与 `views`（`YYYY-MM-DD` → 当天选中次数）。它们是用户意图的一部分，随
  `watchlist.json` 持久化，不另起数据库；自选插件据此做管理页与按浏览天数排序。
- **详情页图表换成单 cell VelaWorkspace**：顶栏隐藏 symbol/layout，保留 Vela 自己的
  周期条；只把 venue 支持的周期交给它并全部 pin 成 chips。详情图不再走 chart.json，
  状态（指标/画线/图表设置/可视窗口/周期）按 `venue:ticker` 存
  `<workspace>/.dsh/invest/detail-chart.sqlite`。新增 `detail.chart.screenshot /
  get_state / set_timeframe / set_symbol` 客户端动作；不接交易面板、布局对话框和
  插件贡献槽。详情页 header 下滑后第二行显示最新价+涨跌幅，tab 条吸附，tab 内容
  支持横向 swipe；图表是随视口宽高夹取的固定高度，不占满整页。
- **日志与遥测**：host / 浏览器半统一走宿主的 `ctx.logger`（服务缺席时退回 console）；
  host 日志与结构化事件落 `$DSH_HOME/invest/logs/{host,telemetry}-<pid>.jsonl`
  （8 MiB + 一份 `.1`，0600），浏览器 `warn/error` 经 `/client-log` 落
  `<workspace>/.dsh/invest/client.log`（5 MiB + `.1`）。新增只读
  `GET /telemetry`、`/health.observability`，以及冻结服务 `ctx.investTelemetry`
  （`logger/event/snapshot/flush`）。配置新增非 volatile 的
  `logLevel` / `telemetry` / `otlpEndpoint`（默认 `info` / `local` / 空；OTLP 默认关，
  没有 `ctx.otel` 时自动降级本地）。脱敏、截断、保留与失败纪律见
  `docs/architecture/20-observability.md`。

### Changed

- **manual tick 也折叠**：clock 在 busy 时不再丢弃 manual 请求，与
  `schedule` / `bar` 一样只留一个 pending，`coalesced.cause` 因此允许 `manual`；
  丢一次「人点了下单」比多跑一个 tick 昂贵。
- **`inject` 的 claim 边界**：与 `next-step` 相同，但提交后不唤醒 loop。

### Fixed

- 升级后交易所连接「重新探测」报 `connection credentials are missing`、重试无效：
  0.4.0 之前密钥在工作区 `.dsh/invest/credentials.json` 里，迁移只删了读路径、
  没有搬数据。现在新凭据域**为空**时，刷新按 `exchange:<连接 id>` 把旧文件里的
  字段一次性写进 provider 的凭据存储；新存储已有值时绝不覆盖。错误文案也本地化了。
- 构建预检 `scripts/build.mjs` 的 `cssTemplateBody` 用 `lastIndexOf` 找 CSS 模板
  结尾；文件尾部新增的 `` `${CSS}\n${...}` `` 注入模板也会以 `` `; `` 结尾，于是
  后半段代码被算进 CSS，误报 4 个游离反引号。改成从模板起点找第一个 `` `; ``。
- 冷启动第一拍被名录刷新卡住（「点开始下载后一直 queued」）：可交易目录改成**只读
  缓存索引**，索引还没落盘时这一拍不收窄，不再在规划里 await 一次上游
  `listInstruments()`（ccxt 一百多个市场会串行排在调度前）。
- 停机与在途落盘重叠：`lake.stop()` 现在先等正在跑的那一拍收尾再关缓存/放写锁，
  否则路由 fire-and-forget 踢的那一拍可能写在下个实例已经接手的盘上。
- 执行会话的 live 跟随只更新 `activity`：连接之后追加的事件没有进
  title / clock / turns / 成交与持仓，`history.totalEvents` 也停住。现在 live patch
  同时投影到全量日志，窗口内的 `activity` 不变。
- 新建的 JSONL 会话点开就退：启动器关闭后先读回 `session.jsonl` 投影再打开，
  页面栈与局部视图都认这条会话；左栏面板/没有页面栈时退回局部视图而不是无反应。

## [0.3.0] - 2026-11-16

### Added

- **Vela 升级到 0.10.8,图表界面跟随宿主语言**：`@luxalgo/vela` 从 0.8.4 升到
  0.10.8（组件套件拆成它自带的 `@luxalgo/vela-ui` 0.4.2）。Vela 从 0.9 起把菜单、
  设置对话框、内置指标、画线工具、图例、范围条、日期与无障碍文案都做成语言包；
  本插件现在把宿主的语言 id 映射成 `zh-Hans` / `en` 传给 workspace 的 `locale`，
  并在宿主切语言时调 `setLocale()` 原地重绘（不重建图、不重跑指标、保留缩放与
  画线）。Vela 需要简体中文包，所以首次建图前用 `registerLocale()` 注册
  `@luxalgo/vela/locales/zh-Hans`。我们交给 Vela chrome 长期持有的文案（顶栏
  动作、侧栏标题、图例动作）改用 `msg()` + 自定义中文消息包，换语言时由 Vela
  自己重渲染；面板内部在打开时求值的文案仍走现有的双语 `copy()`，重新打开即
  新语言。主图、标的详情 K 线、Run 页权益曲线三个 Vela 入口都接同一条语言面。
- **标的详情页中间接入 Vela K 线**：详情页新增 15m / 1h / 4h / 日 / 周周期条与
  Vela 蜡烛图（含成交量）。bars 由宿主 `/router/history`（或插件直连 provider）按
  `venue:ticker` 取 240 根，以离线 `data` 建静态图；Vela 仍在第一次真的画图时才
  动态 import。切换标的/周期重建图，涨跌色沿用自选的 CN/INTL 配色，宿主明暗切换
  只换主题不重建。周期条右侧接入 Vela 的原生指标目录（SMA/EMA/BOLL/RSI/MACD…，
  默认带一条 MA20）与图表设置对话框（Canvas / Scales and lines / Symbol）；
  设置对话框挂在带 Vela 主题变量的 fixed 宿主上，窄屏走 mobile 全屏呈现。
- **详情 K 线背景与轴槽对齐**：主题底色同时写进 Vela 的 `layout.background`
  （Canvas → Background），右轴/底部时间轴与网格共用同一底色；Canvas margins
  从默认 10%/10 根缩到 0，网格贴到轴边；分栏拖动/整页切换用
  `chart.resize()` 重新量画布，避免右边/底部停在旧尺寸。
- **详情 K 线实时化并复用图表实例**：K 线通过一个 Vela `DataProvider` 接数据：
  历史走宿主 bars 接口，形成中的 bar 走页面唯一的 `sharedMarketStream`（Router
  那条 WebSocket，与图表页同一条连接）。切标的/周期只 `setMarket`，不再销毁重建
  Vela —— 指标、设置、缩放都保留，切换不闪。详情页去掉单独的「来源 · 更新时间 ·
  刷新」行（盘口/资讯/简况本来就走共享 detail WS 实时推送）。深色主题识别同时看
  body/html 的 `data-ds-dark-theme`、`data-theme` 与 `dark` class。
- **标的目录索引（`/dsh-invest/catalog/*`）**：新增 `cache/dsh-invest/catalog.sqlite`
  （全局、可丢的缓存），把各 venue 的 `/symbols` 结果按 `venue/market/ticker` 落行；
  `GET /catalog/search` 一次查询跨源目录，`GET /catalog/status` 返回索引与预热进度，
  `POST /catalog/warm` 按需把一批 venue 排进后台预热队列（并发 4、24h 跳过已新鲜的源）。
  自选添加弹窗改为优先走这条路径，不再由浏览器对 90+ 个源逐个发 `/symbols`。
  湖索引只有 symbol 时，crypto 的 `BTCUSDT` 会按计价后缀拆出 base/quote，保证与
  `BTC / USDT` 的源聚合；股票/ETF/外汇不拆。

- **标的详情页（核心自带）**：新增 `InstrumentDetailPage`，通过 `ctx.invest.instrumentDetail`
  暴露给子插件。窄档是整页：header 左右滑动切标的、右上角搜索，盘口/资讯/简况的
  tab 条在滚动时吸附在 header 下沿；宽档只换一个类，供自选主表放在右侧分栏。
  数据面复用 `DetailApi` / `DetailStream` 与既有的三段渲染器，不改 `/detail` 契约。
- **固定到左侧栏（新偏好，默认开）**：偏好卡片里新增一个开关（宿主原语 `Switch`），
  同一张卡片的枚举偏好也从原生 `<select>` 换成宿主原语下拉(`Menu` + `Button`)。
  打开时注册 DSH **原生**的一对席位 —— `sidebar.panellist` 左栏入口与配对的
  `main` 全局面板（与「自动化任务」同一条路径），点开在中列整页渲染同一套投资
  工作台；关掉则两席一起撤，右侧栏 tab 不受影响。全局面板没有会话 prop，请求头
  借用最后**在屏**的会话（`sidebarRight.mounted` 记住的最后一个非空值）去解析
  工作区；主列是它自己时，页面间导航只切路径、不去开右侧栏 tab，`ui.ensure`
  也直接按「面板已开」回包（那一刻宿主的 `openTab` 没有会话面）。两个入口用
  同一个图标，偏好在线改动立即生效。

- **凭据改为 provider 自己读写（复用 DSH 官方凭据域）**：删除工作区的
  `credentials.json`。执行器与交易所适配器新增 `credentials?: ProviderCredentials`
  （`read` / `write` / `remove` / `describe`），核心只在创建/修改/删除账户时把值
  转交给 provider；下单、快照、探测都由执行器自己读。核心提供
  `ctx.invest.credentialStore({ scope, fields, idOf })`：默认实现把记录写进
  `ctx.credentials`（`~/.dsh/.credentials.yaml`），字段的 `env` 作为默认值，环境
  变量只兜底、不覆盖用户保存的值；服务缺席时只读启动环境、写操作明确失败。
  `CredentialField` / `ExchangeCredentialField` 新增 `env`。
- **provider 配置面**：`ctx.invest.provideProviderConfig({ id, label, fields, read,
  write })` 注册字段与后端实现；`GET/POST /dsh-invest/provider-config[/:id]`
  提供安全投影（secret 只给 `configured` / `source` / `masked`），agent 侧新增
  `provider.list` / `provider.configure`。客户端设置里的「提供商配置」页与「交易所」
  页合并：上面是 provider 选择器 + 协议表单，下面是已配置列表（默认折叠、分页，
  只画已配置项）与交易所连接。provider 可通过 `ctx.invest.providerConfigPanels`
  注册自定义面板；secret 永不回显，留空表示不改。
- **CCXT 全部交易所的 provider 配置**：curated 之后发现到的每个交易所都会补注册
  一个 `ccxt-<exchange>` 配置；选择器带搜索，已配置的排前面，几百个交易所也不会
  一次渲染成几百张卡。

- **自选条目记录 provider 与市场键**：`WatchlistItem` / `WatchlistAddition` 新增可选
  `provider`（行情来源 id）与 `market`（规范市场键，如 `spot` / `linear-usdt`），
  由添加时从数据源目录带出并落进 `watchlist.json`。`/data/:venue/symbols` 的行也
  恢复输出 `market`（此前投影出的市场轴在 wire 上被剥掉），`watchlist.list` /
  `watchlist.add` 同步透传这两个字段。读取行情时优先用条目记下的身份，多市场 venue
  不必再从 ticker 猜市场；旧文档没有这两个字段时仍按 `instrumentId` 前缀兜底。
  同时修掉标的目录落盘缓存读回时丢掉 `market` 的问题（缓存 schema 升到 2，旧文件
  当作没有并让上游重写），否则「第一次读上游有市场轴、第二次读缓存就没有」。
- **一级导航组（图表 / 自选 / 策略）**：投资 tab 里新增常驻导航，页面从「一个页面
  一个 tab」改为「一个投资 tab + 三个一级页面」，点导航即切页，不再开出第二个
  DSH tab。宽面板（>720px，含全屏侧栏）固定在左上角、竖排、图标在上文字在下；
  窄面板与矮面板（手机横屏）翻成底部横排、每项均分宽度。布局跟随面板自身尺寸，
  不用视口断点。导航组通过新增的 `ctx.invest.nav` 注册面开放给插件：条目带
  `{ id, title, icon, order, component }`，`id` 同时是 `ui.ensure` 的路径；
  自选页由 `dsh-invest-watchlist` 注册，核心注册图表与策略。
- **自定义导航（长按）**：长按任意一级导航按钮（桌面也支持右键 / Shift+F10）打开
  自定义弹窗，列出全部页面卡片（图标 / 标题 / 说明 / 勾选 / 拖拽手柄），可勾选显隐、
  拖动排序；宽面板从左侧滑出 left sheet，窄面板从底部滑出 bottom sheet。整份偏好存
  在浏览器 `localStorage`（键 `dsh-invest:nav:v1`，与图表布局同层；全局一份，不按
  工作区分片），读写失败/隐私模式按默认顺序显示并禁用保存；插件只注册默认顺序与
  文案，用户的选择优先，全部隐藏时 fail open 到全部显示。
- **图表页适配手机**：Vela 改用 `layoutMode: 'auto'` —— 容器 <640px 或粗指针
  <920px 时切成 mobile chrome（底栏替代 topbar、选择器全屏、菜单变 bottom
  drawer），布局/回放入口留在底栏，截图/面板/样式收进「更多」。图表标签条在
  ≤520px 收成图标并抬到 40px 触控目标；标签关闭/新建、底部交易面板、布局弹层
  与标签菜单同步适配触摸与窄栏。桌面（>640px 且精确指针）的 topbar 与文字标签不变。
- **标的详情侧栏面板**：Vela 右侧新增「标的详情」，标题位置是 `资讯 / 简况 / 盘口`
  三个 tab；新增宿主数据面 `ctx.investDetails` 与
  `GET /dsh-invest/detail/:venue/:ticker/:section`。盘口由腾讯 provider 供，
  资讯/F10 由东财 provider 供；面板跟随 Vela 当前涨跌色，tab 选择持久化到
  `chart.json` 的 `extensions.dshInvest.detail.activeTab`。数据改为宿主
  `/dsh-invest/detail/ws` 自动推送：REST 源 5 分钟一轮，上游 WS 源（Binance 盘口）
  直接订阅；面板不再有刷新按钮/更新时间，来源与时间收进 `?` tooltip。
- **恢复名录刷新**：`driver.bars.listInstruments()` 重新有生产调用方（`instruments-refresh.ts`，
  6 小时 TTL）：启动时刷一次、之后每 6 小时一轮，按 `instrumentId` 合并 `instruments.index.json`
  （同一交易所的 spot/usdm 不互相覆盖），只读实例完全跳过。旧 `sync.ts` 下线时把唯一的
  `instrument.json` / 索引写入口一起带走了，新湖的 `/lake/markets` 因此一直是 0 个标的。
  `/lake/markets` 在索引里没有该市场时改问上游一次（只读兜底），不再把整个市场藏起来。
- **图表恢复 Vela 的时段/日历/能力/图标**（方案 A：补宿主契约，不恢复浏览器直连）：
  `Venue` 可声明 `clock`（时区 + 多段时段 + 假期）、`clockOf(ticker)`（多市场源，如长桥）、
  `symbolIcon`（`{ticker}` / `{base}` 模板）、`requiresApiKey`、`capabilitiesFor(ticker)`。
  `/sources` 投影这些元数据、双语 `displayName` 与能力；`/data/:venue/symbol` 返回按标的
  解析的时钟与能力，新增 `/data/:venue/calendar` 返回开市窗口；
  `bars` 与浏览器推送接受可选 `session`（regular / extended），内存缓存、单飞、湖与 WS
  多路复用键都按 session 分开。**落盘布局不变**：非 regular 的读不读盘也不写盘。
  2026 年假期表：A 股（沪深交易所 2025-12-22 安排）、美股（NYSE 2026）、港股
  （HKEX CT/075/25）、新加坡（MOM 2026）；每年 12 月更新一次。
- **宿主动作注册表服务化**：`apply` 现在把宿主侧的 `investActions` 注册表通过
  `provideInvestActions` 提供给子插件（与 `investSources` / `investExecutors` 同一条
  纪律：`ctx.provide` 缺席或已被提供时只告警、不抛）。子插件用
  `import type { InvestAction } from 'dsh-invest'` 声明动作，注册后由唯一的
  `invest_action` 工具经 `list_actions` 在运行期发现；`ActionRegistry` / `InvestAction` /
  `InvestActionInfo` / `ActionRunContext` / `ActionResult` / `ActionErrorCode`
  已从主入口导出。首个消费者是 `dsh-invest-watchlist` 的 `watchlist.*`。
- **详情进动作面**：新增 `detail.read`（`news` / `profile` / `depth`，按 provider
  优先级回退；简况先给段落目录，传 `sectionIds` 读正文）与 `detail.providers`
  （谁覆盖这只标的、为什么 `not-covered`）。数据仍由 `ctx.investDetails` 的 provider
  提供，核心只做选源/缓存/错误归一；不新增 market 知识。
- **`list_actions` 的完整性与窄化**：动作数已过百，按普通结果 4000 字符渲染会把后半张
  清单（设置/图表/回测/下载/详情）静默截掉。清单现在有自己的字符预算，并新增
  `args.query`（按动作名/标题过滤）；找能力不必再靠猜 `list_actions` 的结果顺序。

### Changed (breaking)

- **行情湖旧同步路径下线：订阅文件与持久回填队列退役。**
  - `subscriptions.json` 在启动时折成 follow Intent（`*` 保留为 `selector{kind:'all'}`，
    清单落成 `selector{kind:'list'}`，`since` 变成 `target.from`），随后改名为
    `subscriptions.json.migrated`；`_meta/backfill.queue.json` 直接丢弃（未完成窗口由
    Intent 调度器按覆盖重算，已下载数据不受影响）。
  - `PUT /lake/subscriptions` → `410 subscriptions-retired`（用 `POST /lake/subscriptions`
    建 follow Intent）；`GET /lake/subscriptions` 改为返回 follow Intent 列表。
  - `POST /lake/backfill` 保留为兼容别名：折成 `latest` Intent 并回 `202 {intentId}`；
    `POST /lake/backfill/cancel`、`POST /lake/pause`、`POST /lake/resume` → `410`
    （改用 Intent / 标的级接口）。这些旧写接口现在也过只读门（409）。
  - `createLakeReader(...).ensure(..., { backfill: true })` 的 `LakeReadResult.jobId`
    从队列号 `number` 变成 Intent id `string`；同一条序列只保留一条 read 侧 Intent。
  - `/lake/markets` 与 `/lake/status` 的 health 改由事实重算：`pendingJobs` 只数未完成的
    一次性 Intent（follow 与已完成的都不算），`lastClosedBar` 取最晚的周期，
    `lastError` 报驱动给的可读原因，`rateLimitedUntil` 恒 `null`（调度器退避不落盘）。
- **自选 host 服务改名：`ctx.investWatchlist` → `ctx.investWatchlists`**，与
  `investSources` / `investExecutors` 等注册面统一用复数。子插件里
  `ctx.inject([...])` 的依赖名与 `injected.get(...)` 的字符串要同步改名；漏改**不报错**，
  而是注入永远不满足——四个 `watchlist_*` 工具与动态分组路由静默消失
  （`dsh-invest-watchlist` 已同步）。

### Changed

- **Run 详情页在非活动状态下变成只读**：右上角的 `开始交易` 不再由界面发
  start/resume，也不再是禁用态——点击复制一段连接提示词，由当前 Agent 接管这条 Run
  （与「未连接」事实上的点击同一个动作，已停止的 Run 也一样）。非运行中的 Run 不再画
  `全部平仓` 等交易动作按钮（它们原来只是禁用，给人「点一下说不定行」的错觉）。
  `run.start` / `run.resume` 动作与 host 路由都还在：Agent 与 e2e 的种子数据继续用它们。
- **偏好对话框适配手机**：窄容器（≤560px）里把「左侧页签 + 右侧内容」改成移动端设置页的
  两级结构 —— 先分区列表，点进去是分区内容，页面栏给「返回」；卡片正文因此拿回整宽
  （原先 342px 的卡片里侧栏占 148px，说明文字被折成竖条）。触屏上输入框字号提到 16px
  （避免 iOS Safari 聚焦时放大整页，横屏 720px 宽时同样生效）、触控目标提到 40px；
  桌面版布局与尺寸不变。
- **行情落盘缓存改用 SQLite（`node:sqlite`）**：`<workspace>/.dsh/invest/cache/bars.sqlite`
  行存，追加不再重写整份 20 000 行（本机实测约 18ms → 0.7ms）。体积约 3.5×、
  整份读与 `marks` 略慢。旧版留下的 `<source>/<SYMBOL>/*.parquet` 不再使用，
  可手动删除；新库会从上游重新填充。

### Fixed

- **图表页底部交易面板的 6px 白带与 1px 溢出**：画布与面板之间不再留
  `.dsh-invest-chart-root` 的 `gap`（接缝只由面板自己的 `border-top` 提供，状态行的下留白
  改由它自己承担）。面板与表头改成 `box-sizing: border-box`，声明的高度就是量到的高度——以前
  `height: 295` 实际占 296，`aria-valuenow`、拖动起点与 localStorage 里的记忆值都差 1px；
  收起时表头还比栏高 1px，把侧栏 body 撑出 1px 滚动。收起高度改由表头决定（`height: auto`），
  不再手写 36/48 两个魔数。

### Removed

- **交易工作区右上角的「会话已挂载」徽标**已完全移除（连同它的圆点与样式）。策略是否挂在
  当前会话上仍可在策略管理/表格的 Session 列读到，Header 不再重复一遍。
- **Run 详情页右上角的「对账」按钮**已移除。`run.reconcile` 动作与 host 路由都还在；
  界面入口只在「状态未知订单」那条告警上保留，启动前的对账照旧由 runtime 自己做。

## [0.2.0] - 2026-11-02

### Changed (breaking)

- **核心收敛为微内核:Binance 实现整体搬到 `dsh-invest-provider-binance`。**
  公开 K 线 venue、WebSocket 推送描述、交易执行器、交易所适配器与行情湖驱动
  不再由核心持有;核心只保留四张注册表(`investSources` / `investExecutors` /
  `investExchanges` / `investLakeVenues`)与契约。
  **升级注意**:只装 `dsh-invest` 时,`BINANCE`、Binance 交易账户与
  `binance:usdm` 湖驱动都不存在 —— 需要同时装
  `dsh-invest-provider-binance`。
- **`activeProvider` 退役:没有全局「当前数据源」。** 端点由标的自己携带
  (`BINANCE:BTCUSDT` / `binance:BTCUSDT`)。删除的内容:
  - 设置字段 `activeProvider` 与 `normalizeActive`(旧 `settings.json` 里的该字段
    被忽略,不会让设置加载失败);
  - 设置页每行的「设为当前」按钮与 `data-active` 标记;
  - 保存设置时「把当前 ticker 折成目标源写法」并 `setSymbol` 的行为
    (`tickerForProvider` / `providerSymbol` / `direct:` 前缀一并删除);
  - 设置字段 `direct` 与设置页的「浏览器直连」分区(浏览器直连 provider 改由
    数据源插件的 `ctx.invest.charts` 注册,设置里不再有开关);
  - `ExchangeSourceSettings.symbolHint`(切源折 ticker 的最后一个消费者随之上移);
  - `source.configure` 的 `active` 参数;
  - 自选裸 ticker(`BTCUSDT`)的读取期补 venue:现在直接报
    「instrumentId 不合法(应写成 venue:ticker)」;写入路径本来就绑定 venue。
  **盯盘**:行情 venue 改为账户执行器声明或 Run 绑定的数据源
  (`provenance.providerId`);两者都没有的 Run 跳过订阅并告警 —— 创建 paper Run
  时请在策略里绑定数据源,或给账户用会声明 venue 的执行器。
  **为什么**:所有写入路径本来就绑定 venue;全局默认值每次猜错都是静默的(换源后
  裸 `BTCUSDT` 指向另一个交易所),还会让保存设置变成切换图表标的的副作用。
- **核心不再自带任何交易所。** Coinbase / Hyperliquid 的宿主 venue、Hyperliquid 的
  WS 推送、浏览器直连 provider 全部搬到 `dsh-invest-provider-ccxt`(用 ccxt 的
  `fetchOHLCV` 供数)。`BUILTIN_PROVIDERS` / `BUILTIN_SOURCES` / `VENUES` /
  `VENUE_STREAMS` 现在都是空表;**升级注意**:只装 `dsh-invest` 时没有任何行情源,
  需要装 `dsh-invest-provider-ccxt`(并安装 `ccxt`)才有 Coinbase / Hyperliquid /
  OKX / Bybit / Kraken。
- **湖同步按 `marketType` 过滤名录**:一个 `BarSource` 可以同时服务 spot/perp
  (`BarRequest.marketType` 决定取哪类);之前名录整份塞进每个 `(venue, marketType)`
  键,会让现货符号出现在永续序列里。
- **代理测试目标不再指向交易所**:`testProxyConnection` 改用两个通用公开端点
  (`gstatic` / GitHub),核心不再知道任何交易所域名。
- **策略向导重新认识插件源**:微内核之后 `InvestSettings` 里不再有 binance/hyperliquid
  等内置源,向导第 3 步只读设置会显示「没有数据源」。现在并读 `/sources`,把
  binance / tencent / ccxt 等插件公开源一起列出;读不到时退回设置源,不阻塞建策略。
- **`Venue` 新增 SDK 接缝**:`request`/`parse` 变为可选;`bars(query, ports)` /
  `symbols(ports)` 让 ccxt 这类有状态客户端也能接入,出站面仍由核心提供。
  同一条接缝新增可选 `classifyError(error)`：SDK 源可以把异常折成
  `rate-limited` / `not-covered`,核心保留这个分类而不是一律 `upstream-error`。
- **`ExecutorRegistry` 新增 `registerFactory`**:执行器按工作区拿 `ExecutorScope`
  (root + 按连接解析的 `egress` + now),插件不再需要知道代理设置怎么读。
- **客户端新增 `ctx.invest.charts` 注册面**:浏览器直连 provider 与周期表改由
  数据源插件注册(能力名 `chartProvider`);核心不再 import Vela 的任何交易所
  provider(`BinanceProvider` / `CoinbaseProvider` / `HyperliquidProvider`)。

### Fixed

- **图表外观配置不再把宿主主题钉死**:`renderer.getConfig()` 会把主题颜色解析成具体
  值,亮色时期写下的完整配置在深色宿主里恢复时,会把背景/文字/网格/边框/分隔线
  全部盖回亮色 —— 而设置面板的 Theme 行仍显示 dark(它读的是宿主表面色)。现在
  `chart.json` 的读写边界(workspace 状态、根文档 `config`、`getWorkspaceState()`)
  会摘掉「逐字等于内置调色板」的主题快照(`src/client/chart/config-theme.ts`),让
  这些字段回到 Vela 的「继承主题」;非调色板值的用户定制原样保留。

### Changed

- **期货行情 venue 按账户选**:盯盘不再用全局 `activeProvider` 给永续账户订阅现货
  代码;执行器是 `binancefutures` 时用 `binancefutures` 写行情缓存，MUUSDT/
  SPCXUSDT 这类持仓才会有 parquet，权益曲线直接用现有行情缓存。
- **仓位不变的采样只更新最后一帧**:同一段持仓最多两帧，后续更新
  `Cash/总资产/仓位 mark`，不追加新行；行情 parquet 没覆盖的标的回退到
  最后一次持仓快照的 mark。
- **账户市值曲线改为轻量 SVG**:x 轴按整齐时间间隔对齐（短 Run 显示秒，不再重复
  `HH:mm`），y 轴按权益范围裁剪并用紧凑金额，去掉品种水印/重复当前价标签；
  曲线仍由 host 采样，不在前端拿成交重放。
- **position.csv 不再因行情/现金变化追加行**:同一段持仓最多两帧，后续只更新最后
  一帧的 `Cash/总资产`；仓位没变时曲线用持仓 + 行情重算。`runEquity` 在最新
  台账之后用最新 mark 补当前点，不依赖最后一次写盘时间。
- **期货权益口径修正**:`position.csv` 的 `Cash` 改为**可用现金**(钱包余额 -
  保证金),`Cash + 保证金 + 浮盈` 与账户权益/KPI 一致;之前把已含保证金的钱包
  余额又加一次保证金,总资产偏高。新增 `现金口径=可用` 列区分旧文件,旧头
  读入时自动把保证金从 Cash 扣掉;Run 曲线、`runEquity`、`position.csv` 三处
  统一按此口径计算。
- **切 session 首屏立即可读**:每个 agent session 缓存自己的 workspace;切回时
  不等 `useSession` 更新,直接用该 session 的路径/工作区发请求。`load` 带上
  会话+工作区依赖,旧会话的迟到响应丢弃,同身份并发请求合并。
- **按 agent session 记住投资策略路径**:策略列表/详情/Run 详情从 sessionStorage
  改存 localStorage,客户端重启后仍能恢复;切换 session 时先清掉上一份状态再读,
  不会短暂显示上一个会话的列表。会话/工作区晚到、tab 重新可见/聚焦都会立即重读,
  同身份的并发 load 合并,旧会话的迟到响应不会覆盖新会话。
- **撤单在 Run 里可见**:`transaction.csv` 的订单状态会折回 synthetic intent 的
  `status`,Run 的订单历史/日志显示「已撤销」;`order-closed` 记录带上 intent,
  撤单发生时刻那一行不再只有 clientOrderId。`已确认未成交` 与 `已撤销` 分开,
  避免把人工确认未成交误显示成撤单。
- **投资策略 tab 记住路径**:策略列表/详情/Run 详情按会话存进 sessionStorage,
  关掉侧栏 tab 再打开会回到上次的页面,不再退回列表。
- **position.csv 合并重复帧**:同一账本连续采样最多保留两帧;第三帧相同只把
  第二帧的时间推到最新,历史文件里的重复段也会在下次写入时合并。
- **权益回填后视口跟着扩展**:回填更早的点时,如果视口原来框住的是「当时的最老
  点」,重新用 ALL 框住新历史,不再只停在最近 500 点。
- **Run 台账改为人读 CSV**:`positions.jsonl` → `position.csv`(每个采样时刻的持仓行 +
  Cash 行),`transactions.jsonl` → `transaction.csv`(一行一笔订单,状态变化重写该行)。
  `transaction.csv` 在你给的 16 列之外扩展出 `委托编号`/`账户编号`/`交易所订单号`/
  `只减仓`/`退出计划`/`成交时间`,机器恢复需要的字段不再另存旁路文件。
- **旧台账已迁移**:工作区里的旧 `positions.jsonl` / `transactions.jsonl` 已一次性转成
  `position.csv` / `transaction.csv` 并删除;新代码不再读旧格式。
- **CSV 数值列全精度**:现金/市值/浮盈/保证金/总资产/成交额/平仓盈亏/手续费等
  数值按 double 的最短可回读表示写入,不做 2/4 位舍入;读回来是同一个数,去重
  不再因舍入误判。
- **权益不落盘**:`position.csv` 的 `总资产` 只给人复核;Run 页的权益曲线用
  `cash + Σ(现货市值)` / `cash + Σ(保证金 + 浮盈)` 恢复,价格优先取行情缓存的历史序列,缺失才回退
  快照价。
- **Run 页通知改走宿主 Toast**:复制提示词/路径、下单提交、对账/停止/开始结果等
  瞬时通知不再在页面里占一行,而是用宿主 `Toast` 浮层;错误仍保留页内可重试告警。
- **KPI 文字按含义着色**:权益相对启动资金、盈亏/今日盈亏、收益率、回撤与相对峰值
  染绿/红;图标与第三行同色,标签保持灰色;敞口/成交数保持中性。
- **账户市值曲线先回填历史再跟随最新**:`GET /runs/:id/equity` 支持 `before` / `limit`
  分页,页面先从 `position.csv` 一页页回填更早的持仓快照并重算权益,再每 5 秒读最新页;
  视口贴着右端时自动平移跟随,用户拖到中间时不抢视口。
- **账户市值卡片标出初始资金与回本线**:权益图新增两条参考横线(初始资金、初始资金
  + 已付手续费),右上角新增「自适应」按钮把视口拉回第一个采样点到最新点;标题下方
  给出两条线的文字图例。
- **决策流聚合成交与 agent 理由**:`trade.place` / HTTP 下单新增可选 `exitPlan`;
  决策卡显示 agent 写的 `basis`(开仓理由)与 `exitPlan`(退出计划)、开仓/平仓角色、
  成交进度条、`已成交 / 委托`、成交均价、手续费与这笔决策的盈亏。系统 `order.fill`
  信号按 `clientOrderId` 聚合进 intent 决策,不再单独成帖;部分成交显示真实百分比。
- **Run 详情页的身份卡与 KPI 改版**:左侧大字母块垂直居中,右侧依次是名称/状态/执行
  方式、启动时间、账户/引擎/风控/Agent 四枚带图标的事实;目录路径不再出现在身份卡
  (只在 Files 卡画一次)。控制组只留「对账」和「停止/开始交易」:停止带图标、红色
  实底且比对账大一号,未运行时换成绿色;暂停与熔断开关从界面移除。
- **Run 详情页的 KPI 聚合为四张三行卡**:图标 + 标签 / 数值 / 同源附加信息(权益↔
  启动资金、盈亏↔收益率、今日↔手续费、敞口↔持仓市值;回测为期末权益/盈亏/最大
  回撤/成交数)。
- **Files 卡的文件名可直接在侧栏打开**:点击文件名经 sidebar 宿主打开对应文件;路径
  右边新增「复制路径」与「在文件树中打开」两个图标按钮。

- **指标引擎注册面改名**（子插件需要同步）:服务 `investEngines` → `investIndicatorEngines`;
  契约类型 `InvestEngine` → `IndicatorEngine`、`EngineInfo` → `IndicatorEngineInfo`、
  `EngineCapabilities` → `IndicatorEngineCapabilities`;执行体 I/O `EngineBar/Plot/Marker/
  Warning/Output` → `Indicator*`;broker 清单里的 `engines` 字段改为 `indicatorEngines`。
  为什么叫指标引擎而不是因子引擎:这个注册面的输入是**单标的 bars**、输出是等长序列,
  横截面（因子）要的是面板（标的 × 时间）,是另一个契约 —— 见
  `docs/architecture/18-domain-relations.md` §5。

### Removed

- 覆盖率门整条移除：`coverage` 脚本、vitest 的 `thresholds`、`@vitest/coverage-v8` 依赖与 CI 的那一步全部删除。行为测试改由 `pnpm run test` 承担（`check:all` 与 CI 里都是这一条），所以「测试照跑，只是不再报覆盖率」。

### Added

- Agent 发起的 `human-approval`（以及插件规则返回 `ask`）订单改为在风控判定之后请求审批：优先走宿主 `ctx.userQuestions`（`ask_user_question` 同一面板），没有 answerer 时回退 `ctx.approval`；HTTP/UI 下单仍走待审批队列。`trade.place` 本身仍然没有 `approval` 参数。
- 创建策略的风控步骤改为**单选一个风控规则**(`/trading/risk-rules`),硬上限与规则自己的字段放进 `Strategy.riskRuleConfig`;账户不再携带 limits。内置完全权限/人类审批都执行这份 limits,插件可注册自动审查等自定义规则。策略引用的规则在启动时缺失会以 `risk-rule-missing` 拒绝,并由界面弹窗让用户显式选择是否降级为人类审批。
- **交易页的真实数据落地**(按 `docs/trading/ui.md`):
  - **策略详情的文件表**改为读 `GET /dsh-invest/trading/portfolios/:id/files` 的真实
    目录清单:`strategy.md` 的字节与 mtime、`runs/` 的条数与最新 mtime;带加载/空/
    失败重试三态,旧 host 没有这条路由时退回两条已知项。About 的 Updated 也改用
    `strategy.md` 的真实 mtime。
  - **Run 页持仓的「全部平仓」**:二次确认后对每个持仓提交一笔只减仓市价单
    (多头卖出、空头买回,`reduceOnly`);human-approval 模式下排队而不是声称已成交,
    部分失败仍保留已提交订单的手动标记与「你」的决策帖。
  - **图表底部交易面板**的金额/数量改用统一格式化,订单方向与状态、触发器 kind/
    方向、journal 类型走字典;未知协议值原样保留,不再把 `open` 之类当成默认值。
  - **「Session attached」徽标**只在策略 attach 到**当前**会话时显示。
- **交易页不再预填编出来的数值**:
  - 手动下单抽屉的标的来自账户白名单或当前持仓,限价来自真实标记价;读不到就留空并
    禁用提交(不再预填 `BTC/USDT` / `0.01` / `60000`)。
  - 触发器表单的标的同样来自账户/持仓,阈值不留假值;管理工作区的 Run 名与 slug
    不再预填常量,slug 随名字生成。
  - 新建 paper 账户的初始资金变成可见、可改的输入;testnet/live 账户不再继承纸面
    那套 10 万上限与 `BTC/USDT` 白名单,改用保守默认(白名单为空 = 谁也不许)。

- **Binance 永续合约(USDⓈ-M)**:
  - **数据源 `binancefutures`**:走 `/fapi/v1/klines`(响应与现货同形状,单页上限
    1500),预设/baseUrl/代理/图表周期与 ticker 折算都接进现有设置与 HostFeed。
    id 不带连字符是硬约束:Vela 的标的解析只认 `[A-Za-z0-9_.]` 的 provider 段,
    `BINANCE-FUTURES:BTCUSDT` 会被整串当成 ticker。
  - **交易账户执行器 `binancefutures`**:签名/凭据/精度与现货共用
    `src/host/trading/binance-rest.ts`。支持限价/市价、`reduceOnly`、多空双向持仓
    (有符号 qty)、`cumQuote`/`avgPrice` 成交额、`/fapi/v2/account` 的钱包余额与
    保证金权益、探活/对账/撤单;未成交仍撤余量并报 `binance-order-not-filled`。
    凭据前缀与现货分开(`BINANCE_FUTURES[_TESTNET]`),但账户存储的凭据优先。
  - 执行器的 `snapshot` 新增可选 `equity`:衍生品账户的权益不能由
    `cash + Σ notional` 推出(仓位是敞口,不是买下的资产),运行时优先生效。
  - 刻意不做:杠杆/保证金模式切换、一键全平、资金费率与强平价展示、双向持仓
    (`positionSide`)—— 核心契约今天表达不了这些,塞进去只会是半套。
- **数据源偏好对话框**(图表页第一行的齿轮)—— 代理 / 金融数据 / 关于三个 tab:
  - **代理**:只作用于 host 侧出站的 HTTP 代理(`http://`,可带 Basic 凭据;SOCKS 明确不支持)。
    host 半自己实现 CONNECT 隧道(`src/host/feed/proxy.ts`),不为一条 GET 引入
    `https-proxy-agent`;`createFetchJsonFor` 是唯一的传输选择点,行情与更新检查共用。
  - **金融数据**:列出内置(可改名称/baseUrl/启用)与自定义数据源;支持增删自定义源、
    「设为当前」,并保存后把图表切到 `<PROVIDER>:<当前 ticker>`。
    自定义源走一条通用契约:`GET <urlTemplate>`(占位符 `{ticker}` `{timeframe}`
    `{from}` `{to}` `{limit}`),响应为 `[time, open, high, low, close, volume]` 数组
    或 `{ bars: [...] }`,time 为 epoch 毫秒。
  - **关于**:版本(构建时从 package.json 注入 `__PLUGIN_VERSION__`)、构建时间、
    许可证/作者/官网/GitHub/更新日志/问题反馈,以及「检查更新」
    (`GET /dsh-invest/update-check`,读 GitHub latest release,读不到再退到 tags,
    **失败折成可读结果而不是抛错**)。
- **设置持久化**:`<workspace>/.dsh/invest/settings.json`(工作区按会话解析,与 `chart.json`
  同一套),临时文件 → fsync → rename 的原子写;读失败/损坏回出厂值,从不抛错。
  纯模型在 `src/shared/settings.ts`(`normalizeSettings` 逐字段兜底、`activeProvider`
  必须是已启用的源、自定义 id 有形状与数量上界)。
- **`GET|PUT /dsh-invest/settings`**:loopback 门 + 1 MB body 上限 + 写入前规整;
  `PUT` 返回**宿主规整后**的那份,界面以它为准。
- **行情按设置重建**:`createVenues` 把 settings 折成 venue 集合(内置 baseUrl 覆盖、
  通用 provider),`HostFeed` 仍是原来的 LRU + 单飞;`src/host/settings/runtime.ts`
  按工作区缓存实例并用设置签名判断重建,所以改代理/接口**不用重启宿主**。
- **客户端 Vela provider 表**:`createVelaProviders(ids)` 接受自定义 provider id,
  `ChartController.ensureProviders` 支持页面打开后设置才到时补注册(注册本身会解开
  「provider 还没到」的挂起加载)。
- 100% 语句/行覆盖;新增用例覆盖设置规整、原子读写、代理隧道(本机 CONNECT 代理 +
  TLS 自签夹具)、通用 provider、更新检查、对话框三个 tab、图表保存/失败/降级路径。

### Added

- **把 client 半真的挂进宿主**(`src/client/index.ts`)—— 在此之前窗口层只是"写好了、测过了",
  但**没有任何东西会渲染它**:
  - **`ctx.invest` 服务面**:`ctx.provide('invest', …)` 把工作空间服务交给子插件。
    提供不出去**不阻塞本插件**(界面照常,只是没有子插件能挂上来),所以它不抛、只报一句 ——
    一个 `provide` 失败就把整个 tab 干掉是不成比例的。为此在 `ClientCtx` 上补了可选的 `provide`。
  - **窗口层挂进 `shell.overlay`**:宿主唯一的**帧级浮层**(`position: absolute; inset: 0;
    z-index: 20; pointer-events: none`)。席位 id `dsh-invest.windows` 带命名空间前缀 ——
    那一席是**列表槽**,别的插件(例如 dsh-git 的提示条)也往上放东西。
  - **作用域分工写清楚了**:这一层画的是**全局**窗口(跨会话常驻的盯盘类);
    会话作用域的窗口由会话作用域的承载面画(右侧栏 tab 正文,那里有 `sessionId`)——
    同一个组件、两个作用域,不是两套渲染。
  - 六条新用例覆盖:服务面交出的**就是**那个对象(替身没有回读 `provide` 的访问器,
    所以在提供的那一刻记下来)、`provide` 缺席/被拒都只报警不抛、席位 id 与 name、
    **组件工厂体真的能跑**(渲染出 `data-dsh-invest-window-layer="global"`)、
    二次挂载守卫、以及子插件的坏订阅者只被隔离并记一句而不冒到宿主。

- **窗口层**(`src/client/invest/window-layer.tsx`,真 React + jsdom 覆盖):把工作空间里的
  窗口画出来,并处理拖动与缩放。
  - 既有实现为此返工过三处,最后固化成**四段**模式,缺一段就退化:
    **ref + 直写 DOM**(否则每帧 `setState` ⇒ 每帧重渲染所有窗口)→
    **每帧一次**(否则每次指针移动写一次 DOM) → **松手提交**(否则拖动期间每帧一次全工作台通知)→
    **abort 路径**(否则拖拽状态永久卡住,窗口停在半路且没提交)。
  - **拖动用 window 级监听,不在元素上 capture** —— 在容器上 capture 会重定向派生的 click
    并杀死窗口内部的按钮(既有实现注释里逐字记下的一条)。
  - **量不到帧就不夹**:帧尺寸来自本层自己的 `clientWidth/Height`,量到 0 时若照样夹取,
    每个窗口都会被甩到角上。
  - **最小化 = 收成一条标题栏,而不是消失** —— 没有任务栏时消失就再也拿不回来
    (实际任务栏是 U-09 的待决项)。
  - **每个窗口一个错误边界**:一个子插件的渲染异常只弄坏它自己那一格。
  - 调度器是**必填 prop**(与 `frame-batch.ts` 同一条理由:默认值会把"每帧最多写一次"
    这条性质从单元测试里搬走)。
- **注册表变化现在会让快照换新**(`service.ts`)。这是写窗口层时被测试逼出来的一个**真缺口**:
  注销一个窗口类型原本**不会**通知状态订阅者,于是那个窗口会一直按旧描述符渲染,
  或者停在旧内容上而用户不知道发生了什么。既有实现为此专门给 memo 加了 `registryVersion`;
  这里并进快照的 `version` —— 少一个需要被记住的字段。

### Fixed

- **标题栏上的关闭按钮会顺便开始一次拖动**(由新用例 `点标题栏上的关闭按钮不会顺便把窗口拖走` 抓到)。
  事件从按钮冒泡到标题栏,move 拖动照常启动 —— 表现是"点关闭时窗口先动了一下"。
  修法是让标题栏上的交互元素**自己吃掉 `pointerdown`**;这与"别在容器上 capture"是同一个坑的两面。

- **窗口管理器的几何数学**(`src/client/invest/geometry.ts`,纯函数、零 DOM、100% 覆盖):
  - `clampToFrame` —— **帧坐标**(不是视口)夹取,规则是"装得下就整个留在框内;
    装不下至少保住 `KEEP_ON_SCREEN = 48` 像素"(标题栏能拖回来 + 右下角缩放点能改回来)。
    这条来自既有实现的真机事故:窗口挂到屏幕底边外,连自己的缩放角都看不见。
    比帧还大的窗口**不被压窄** —— 压窄会改掉用户的布局意图。
  - `resizeWindow` —— 八个把手落在**四条规则**上(把手名字含 `w`/`e`/`n`/`s` 就动那一侧),
    而不是八份会互相漂移的代码。缩到最小尺寸时**保持对侧不动**,否则到达下限那一刻
    窗口会整体跳一下。位移语义是"跟着指针走"(北/西把手的正位移是缩小)。
  - `cascadeGeometry` —— 级联偏移**循环**(第 20 个窗口不该被推到框外)。
  - `service.ts` 不再自己算级联:布局数学归 `geometry.ts`,服务只决定**什么时候**用它。
- **每帧批处理**(`src/client/frame-batch.ts`,100% 覆盖):把高频 `pointermove` 压成
  "每帧最多写一次 DOM"。这是既有实现返工三处(分隔线、面板高度、中列跟踪)后固化下来的
  模式里的那一段。三个方法的语义各不相同且都容易写错:
  `schedule` **覆盖**待提交值(连调十次只提交最后一次);`flush` **立刻**提交并取消已排的帧
  (否则松手后窗口会再挪一下);`cancel` **丢掉且不提交**(中断路径上"用户想要的最后位置"
  根本不存在)。调度器**必须注入、没有默认值** —— 默认值会让"每帧一次"这条性质只能在
  真浏览器里被验证,而它是这个模块存在的全部理由。

- **核心的 client 半:插件宿主**(`src/client/invest/**`)—— 在此之前它**是 0 行**:
  - `scope.ts` —— 作用域(会话 / 全局)与稳定键。单独成模块是为了让 `types.ts` 保持
    **纯类型**(可以整体排除出覆盖率),而这里的一切都被测到。
  - `types.ts` —— 子插件契约的类型面:窗口类型 / widget / 数据视图三种描述符,
    以及 `WindowComponentProps` / `DataViewProps` 等 props 形状。
  - `service.ts` —— 三个注册表(复用 `shared/registry.ts`:同 id 抛错、disposer 身份检查、
    通知逐 listener 隔离)+ 每个作用域一份窗口状态。四条纪律:
    ① **窗口"显示哪个标的"是派生值,不是字段**(`displayedInstrument`)——把标的复制进每个
    窗口会让"点哪只票所有图跟着走"失效,而没有 `link` 开关又会让"这一格钉死"做不到;
    ② **快照对象只在变更时换新**(否则 `useSyncExternalStore` 会无限重渲染);
    ③ **无操作不提交**(重复聚焦已置顶的窗口、把活动标的设成同一个值,都不自增版本 ——
    否则一次点击会让整个工作台重渲染);
    ④ 描述符可声明 `requires`,由核心在注册时兜底拒绝 —— 在 `features` 探测之外的第二道防护。
  - 联动位的语义按 `useWidgetSymbol` 的行为实现:
    `link ? 活动标的 : 自己绑定的 ?? 活动标的`。
  - `InstrumentScope` 从 host 服务层**上提到契约层**(`shared/market/coverage.ts`):
    两半都要用它(host 选源、client 构造 `DataRequest`)。

- **服务层**(`src/host/service/market-data.ts`):选源 → 缓存 → 调用 → **校验回声** → 回填。
  四条不变量,每条对应一类**不会报错的错误**:
  - **失败是返回值,不是异常** —— provider 抛出的任何东西(含**同步**抛出)都折成
    `upstream-error` 的 `DataResult`。一个写坏的 provider 不该把服务打穿,否则
    "某一只票取不到数"会变成"整个工作台白屏"。
  - **失败不进缓存** —— 缓存失败等于把一次临时故障固化成一小时的错误,用户点"重试"
    时打不到上游(表现是"重试按钮是假的")。
  - **缓存键必须含 `asOf` 与区间** —— 不含 `asOf` 会让一次回测读到另一代数据(只在
    数据被修订后才显形);不含区间会让"最近 5 根"与"最近 250 根"互相覆盖。
  - **上游结果必须回声正确** —— 标的或频率对不上就是 provider 实现有误,那类错误不报错、
    只是数字属于另一只票;在这里拦下,并且**不缓存**。
  另加单飞(in-flight 共享):清理用 `.then` 而不是 `.finally` —— `then` 的回调**总在
  微任务里**跑,所以即使 provider 同步抛错、`work` 一上来就落定,清理也发生在
  `inFlight.set` **之后**;用 `finally` 会留下一条永不消失的在飞记录,后续同样的请求
  永远拿到那个旧结果(单飞最经典的坑,有专门的用例钉住)。
- **provider 注册表**(`src/host/providers/registry.ts`):`register` / `list` / `descriptors` /
  `plan`(给声明)/ **`select`(给可调用的运行时对象)** / `subscribe`。
  分成 `plan` 与 `select` 而不是让调用方自己按 id 二次查找:那次查找会多出一个
  "理论上不可达"的分支 —— 要么覆盖率永远到不了,要么它真的可达(那就说明选源与查找
  用了两份不同的判据)。为此在契约层抽出 `providerCovers` 与 `notCoveredError`
  (后者的理由是:"没有源"有两个产地,两处给出不同文案会让用户以为是两个问题)。
- **`describeError` 抽成 `src/shared/errors.ts`** —— 它此前被复制了四份,而"四份各自
  维护的 `instanceof Error` 判断"迟早会有一份忘了处理非 `Error` 抛出,表现是日志里
  一串 `undefined`,而那正好是最需要看清原因的时刻。

- **数据源层**(`src/host/providers/**`)与**双半共享的注册表原语**(`src/shared/registry.ts`):
  - `types.ts` —— provider 的运行期契约。它**不直接 `fetch` / 读文件**,而是拿到一个
    `ProviderPorts`(核心递进来的 IO)。这不是洁癖:红线"子插件不许绕过服务面自己取数"
    因此从文档变成了**类型约束** —— 拿不到 `fetch` 就没法绕过;顺带超时/限量/路径围栏
    这些义务只需在核心侧实施一次,而不是每个 provider 各写一遍(各写一遍总会有人忘)。
  - `csv.ts` —— 用户自建 CSV 的**严格**解析器:未知列**报错不忽略**(否则"我明明写了
    amount 却一直是空的"会被归咎于界面);不支持**半套** CSV 引号转义(那比不支持更糟,
    会让人以为这是通用 CSV 读器);`eventTime` 只接受 epoch 毫秒或 UTC 的
    `YYYY-MM-DD`/ISO-8601(接受本地时间会让同一份文件在不同机器上解析出不同的历史);
    行序无关(结果按时间升序,因为 `SeriesResult` 就是这么承诺的);重复时刻报错。
  - `user-file.ts` —— 第一种载体(C 类数据源)。**一个实例 = 一个标的 + 一个频率**,
    每次读取都重新读文件(文件是用户随时会改的东西,"改完界面没反应"是最难解释的问题;
    实际缓存属于服务层的 as-of + revision)。
  - `registry.ts` —— 通用注册表,把 better-sidebar 用真实事故换来的三条纪律固化成
    不可能写错的原语:同 id 重复注册**必须抛**(静默覆盖会让两个注册方都以为成功了);
    disposer 做**身份检查**(否则旧实例的清理会删掉新实例);通知**逐个 listener 隔离**
    (一个坏订阅者抛错曾把整个侧栏换成一条错误条)。
- **契约层补一个关键维度:标的身**。`DataNeed` 现在带 `instrumentId`,
  `ProviderDescriptor` 可声明 `instruments`,选源时据此过滤。修的是一个**不报错的错误**:
  一份用户手写的 CSV 描述符若不声明"我只服务这一只票",同一个文件就会去回答**任何**
  标的的查询 —— 数字看着都对,只是属于另一只票。
- **新增失败码 `malformed-source`**:数据源本身坏了(CSV 少一列、日期写不成日期)。
  与 `upstream-error` **刻意分开** —— 它重试一万次也一样,要等人去改文件;合成一个码的
  后果是界面给出一个永远点不好的"重试"按钮,而那正是这份分类存在的理由。

- **存储门面 `InvestStore`**(`src/host/storage/store.ts` + `face.ts`):打开 domain、
  读写四张表、把状态如实回报出来。三条纪律都来自既有实现的真实事故:
  - **打开失败不抛**,降级为内存态(数据仍可读可写,只是"重启后会丢"—— 而这句话
    必须**说得出来**);
  - **状态是三个字段不是一个是非**:`storageError`(打开/读失败)、`lastWriteError`
    (打开成功但写不进去)、`persistent`(两个失败面合一)。合并成一个 `error` 的后果是
    health 撒谎:"打得开"被当成"存得住";
  - **每个写方法返回 `PersistOutcome`** 而不是 `void`:`persisted` 与 `changed` 分开
    (删一个不存在的键是 `changed: false, persisted: true`),于是调用点能区分
    "写成功了"与"写失败了"—— 而路由层正好需要区分(磁盘满时不能回 `ok:true`)。
  写失败**不回滚内存**:本次运行里数据仍在,下一次写自然重试;代价由 `PersistOutcome`
  如实暴露。读走内存镜像但**仍过一遍校验器**(另一个版本写的记录不许静默放过)。
  关闭时把状态改回 `unavailable` 并记下原因 —— 否则调用点会拿到
  `persisted: false, error: null` 这种无法排查的组合。
- **接进 `apply`**:存储走**独立的**一条可选注入(`ctx.inject(['storageDomain'])`),
  与 `webServer` 那条互不牵连:存储断了路由照常服务,反之亦然。
  `/dsh-invest/health` 新增 `storage` 字段(三态自己表达区别,消费方不需要
  "字段在不在"这种分支)。打开是异步的而 inject 回调是同步的,所以**不等它** ——
  等它会把整条激活链变成一个会 pending 的异步边界,而"打开失败"本来就是一条正常路径。
- **两个替身宿主说了假话,一并修好**:`scripts/verify.mjs` 与 `tests/host/handler.spec.ts`
  的 `ctx.inject` 原本**无条件**跑回调,而 cordis 的语义是**依赖齐了才跑**。
  第二条可选注入加进来时它立刻暴露(把 storage 那条 effect 也挂了,于是"抛错的 disposer
  不再是清理链里的第一个",一条断言悄悄失效)。修好之后替身才开始真的走"服务缺席"这条路。

- **数据基础架构第 ② 层:存储声明与校验**(`src/host/storage/**`,纯逻辑、无宿主服务、100% 覆盖):
  - `validate.ts` —— 极小的校验器组合子(`str` / `num` / `int` / `bool` / `epoch` / `oneOf` /
    `optionalOf` / `listOf` / `record`)+ 结构化深比较。**不引入 zod**:宿主对记录 schema 的
    唯一交互是 `valueSchema.parse(raw)`,所以需要的运行期面只有一个 `parse` —— 这与
    本仓库既有的"结构化重述 + 使用点再证形状"是同一条教条(风险与边界写进 COMPATIBILITY.md §7.9)。
    两个细节:`record` **不把 `undefined` 写进结果**(可选字段"缺席"必须保持缺席,
    否则"解析一遍"会改变对象形状);错误消息**带字段名**(那个消息的读者只有排查的人)。
  - `shape.ts` —— 宿主 `DomainSpec` / `DomainTableSpec` 的结构化重述 + 我们自己的
    `defineInvestDomain`(比宿主更严:至少一张表、**每张表必须声明 probe**)。
    外加 `selfCheckDomain` / `assertDomainSpec`:用 probe 做校验器往返比对,
    在**模块加载期**抓"TS 接口加了字段、校验器忘了加"这类**静默丢数据**
    (dsh-git 用一段悔过注释换来的教训)。
  - `records.ts` —— 四类用户数据:`watchlist`(自选)、`fills`(成交流水)、
    `holdings`(持仓)、`providers`(数据源配置)。**`holdings` 是从 `fills` 物化出来的缓存,
    不是独立真相** —— 因为 storage domain 没有跨表事务,"改一笔成交"与"改一行持仓"之间
    必然有一个可能崩溃的窗口;把持仓定义成派生物,那个窗口就退化成"缓存略旧"(重算即自愈),
    而不是"账实不符"。金额类记录一律带 `currency`;`credentialsRef` 是**引用**不是凭据。
  - `domains.ts` —— 一个 domain(`dsh_invest`)、四张表、`layout: 'per-record'`、**没有 `global`**
    (偏好归 `Config`,顺带绕开宿主"global schema 必须拒绝 null"的哨兵陷阱)。
    记录键一律经 `toRecordKey` **单射编码**成 `[0-9a-f]`:把非法字符直接替换不是单射,
    `a@b` 与 `a-b` 会撞进同一个键,而撞键的表现是**两条记录互相覆盖**。

- **数据基础架构第 ① 层:契约层**(`src/shared/market/**`,纯函数、零宿主依赖、100% 覆盖):
  - `ids.ts` —— **`Instrument` ≠ `Listing`**:身份是内部生成的稳定 id,代码只是挂牌上的
    一个字段(代码会复用、会变更、A+H 两地不同、期货合约会到期)。`listingAt` 按期时点
    查挂牌,区间半开。`AssetClass` 是**封闭**集合,因为类别决定归一化规则;
  - `time.ts` —— 频率(大小写敏感:`1m` ≠ `1M`)+ **`AsOf` 必填**(`latest` / `at(t)`):
    全局开关的表现是"忘了传就默认读最新",而那个默认值在回测里恰好最坏。
    月/季/年**不给**固定毫秒数(依赖日历,乘法会让时间窗月末偏移一格);
  - `result.ts` —— **失败是返回值,不是异常**:`DataResult` 带机器可读 code,`retryable`
    由 code 推导(`not-covered` / `no-provider` 刻意不可重试 —— 自动重试只会把实际故障
    埋进日志)。`requestKey` 不含 as-of 就是最隐蔽的一类错误,所以它必填且字段先排序;
  - `coverage.ts` —— **「全覆盖」的可执行形式**:`cellCovers` 要求市场/品种相等、
    频率与字段**全包含**(少一个字段就不是这次读取的数据源);`planProvider` 把
    "没有源"变成一条 `not-covered` 说明,而不是 `undefined` 或抛错。新增一个市场 =
    新增一格能力,而不是修改任何分支;
  - `series.ts` —— wire 契约(纯类型,与实现面分开存放)。**`Bar` 上刻意没有
    `knowledgeTime`**:一个响应要么整份来自同一代数据、要么整份不算数,知识时间放在
    信封上(`asOf` + `revision`)。
  - `vitest.config.ts` 把 `src/shared/market/series.ts` 加进覆盖率排除(纯类型,无可插桩面)。

### Changed

- **仓库改为 npm workspaces，核心包搬到 `packages/dsh-invest`（M0）**：
  - 包名、`dsh` 清单、`cordis.patch.yml`、`locale` 命名空间、host 路由前缀**全部不变** ——
    这几个身份一起构成"已装用户能不能升级"，搬目录不许碰它们；
  - 根目录只剩 workspace 清单、锁文件、仓库级文档（`AGENTS.md` / `COMPATIBILITY.md` /
    `CONTRIBUTING.md`）与**转发脚本**；`npm run check:all` 仍然在根目录一条命令跑完整条链；
  - 构建工具链（`scripts/`）**暂不上提**，随包走；等第二个子插件落地时再抽到根并参数化；
  - `verify-plugin.mjs` 的文档断言按归属拆成两组：包内文档（随 `npm pack` 出去）
    与仓库根文档（不进包）—— 这三份文档**没有**被搬进包里凑绿灯；
  - `release.yml` 的版本号真源改读 `packages/dsh-invest/package.json`，
    发布改用 `npm publish -w dsh-invest`（在根上发布会打到 private 的 workspace 根）。
- **架构文档落地**（`docs/architecture/`）：覆盖模型（全市场 / 全生命周期 / 时空全覆盖）、
  仓库与包边界、核心插件双半与服务面、窗口管理器、数据基础架构、子插件契约、
  信任与路线图、工程约定与宿主接缝勘误、决策台账。
  `.gitignore` 不再忽略 `/docs` —— 进不了版本库的设计文档等于不存在。

补齐基础设施缺口：国际化、设置面板、
响应式布局、二次挂载守卫、错误边界、真渲染测试、开发闭环与兼容性决定文档。
**不新增任何投资能力**，界面仍然不发请求。

### Added

- **国际化**：
  - `src/shared/locale.ts` —— 语言 id、双语文本类型与解析，默认语言为英文；
  - `src/shared/stages.ts` 的阶段文案改为**双语**（两种语言都必填，是编译期不变量），
    因为这份模型同时是 HTTP 契约；
  - `src/client/i18nZh.ts` / `i18nEn.ts` —— 界面字典，英文那份以
    `satisfies Record<DictKey, string>` 声明，少翻一条或多留一条废弃 key 都是编译错误；
  - `src/client/viewkit.ts` + `src/client/locale-source.ts` —— 语言面走延迟注入，
    晚到也能让**已经渲染**的面板重渲染；没有语言插件时回退到本地字典（界面出英文），
    而不是显示原始 key；
  - `locale/{zh,en}.json` —— 插件展示元数据（插件管理页读它）；
  - `package.json` 补 `icon` 字段（`icon.svg` 之前随包发布但没被声明，所以插件页没有图标）。
- **设置面板**（`设置 → 插件 → dsh-invest`）：
  - `src/config.ts` —— schemastery `Config`，同时驱动 cordis 的校验与 Plugins 页的表单；
    每个字段 `.volatile()`（在线改不重挂 entry）+ `.loose()`（过期值降级为默认）；
  - `src/shared/prefs.ts` —— 偏好字段名 / 取值集合 / 默认值的运行时单一真源；
  - `src/client/settings.ts` —— 可观察 store，写入走「本地回显 → 受围栏的写 → 被拒则回滚」；
  - 三个偏好：显示产出物、显示常见错误、行密度；
  - 命名空间未被服务时不出现这张卡片（`configForms.whileServed`）。
- **响应式布局**：样式表改为**容器查询**（面板宽度跟随侧栏折叠与拖拽，视口宽度不变），
  窄面板下折行而不是压碎。
- **二次挂载守卫**（`entrySeated`）：client-plugin runner 会为每次注册强制分配新的
  shadowing priority，导致席位注册表自带的同 id 去重在跨挂载时永不生效，每个席位会被
  画两遍。守卫读原始账本，在 `apply` 开头与注入回调**内部**各判一次（后者挡竞态窗口）。
- **错误边界**（`InvestErrorBoundary`）：宿主自己的边界只留空占位，这个边界给出说明与
  可用的重试；正文席位已经接上它。
- **数据态约定**（`AGENTS.md`）与它的第一条活路径：
  - **展示面**（面板）**fail open 到默认值**并把完整界面画出来 —— 为了一个尚未到达的
    偏好把整页压成空白，会让打开过程看起来像坏了；
  - **编辑面**（设置卡片）在 Host 分段到达前**不画值行**，只说「正在读取」——
    把默认值画成"当前设置"是在告诉用户一个尚未读到的答案；
  - 两条都有对应用例钉住（`tests/client/invest-page.spec.tsx`、`tests/client/apply.spec.tsx`）；
  - 行情/持仓的 loading / 空 / 陈旧三态**仍是契约而非代码**，理由见 COMPATIBILITY.md。
- **测试**（vitest，`host` 走 node / `client` 走 jsdom + 真 React 渲染器，共 180+ 用例）：
  - `tests/client/helpers/harness.ts` —— 忠实实现 cordis 语义的替身（挂起注入在服务到达时
    重放、服务替换时重挂依赖它的回调、effect 按 LIFO 清理），以及带原始账本的席位替身；
  - 覆盖服务缺失 / 晚到 / 替换、命名空间未被服务、二次挂载与竞态、错误边界与重试、
    双语切换、偏好开关与回滚；
  - 覆盖率棘轮：语句与行 100%，分支与函数 95%。
- **开发闭环**：`npm run dev:watch`（esbuild 监听，并说明「该重启 dsh」还是「刷新页面」）、
  `dev:web`（重启 dsh web）、`dev:register`（注册到 profile）。
- **文档**：`AGENTS.md`（改动者约定与三层验证链的分工）、`COMPATIBILITY.md`
  （兼容性决定、locale 协议、已接受的限制与覆盖缺口）。

### Changed

- **`npm run verify` 不再假装渲染 React 树**：替身环境只提供 `createElement`/`Component`
  （新增 `Component` 是必需的 —— 产物里的错误边界在模块求值时就 `extends` 它），
  渲染断言全部移到 vitest 那一层。原先「手写调用函数组件」的做法在结构上抓不到钩子、
  reconciliation 与 DOM 相关的问题，属于假绿灯。
- `npm run typecheck` 同时检查 `src` 与 `tests`（新增 `tsconfig.tests.json`）。
- `npm run check:all` 与 CI 增加行为测试 + 覆盖率棘轮。
- `src/shared/stages.ts` 的 `title` / `question` / `artifacts` / `pitfalls` 从字符串改为
  双语对象；`GET /dsh-invest/stages` 的响应因此与语言无关（新增 `locales` 与
  `defaultLocale` 字段）。`GET /dsh-invest/health` 新增 `locales` 与 `prefs`
  （回报**生效**的偏好，便于诊断「设置到底有没有生效」）。
- 样式表的规矩被澄清：**每个顶层选择器都是 `.dsh-invest-*` 类**（扁平命名空间，可断言）。
- `@types/react` / `@types/react-dom` 对齐到 18（与 peer 范围一致，之前是 19）。

### Notes

- **本包仍然不依赖任何 `@deepseek-ai/dsh-*` 包**，因此 harness 的插件兼容预检对它
  **没有意见**，也仍然能在任何 dsh 版本上加载。唯一的 `@deepseek-ai/*` 依赖是
  `schemastery`（设置 schema 必需），而它不在预检审查的那两族 peer 里。
  这是一个**知情的取舍**，理由与「要加门禁时该怎么做」写在
  [COMPATIBILITY.md](../../COMPATIBILITY.md)。
- 刻意**不做**：跳转设置的 DOM 驱动、更新提示、兼容矩阵测试、类型产物、投影单元。
  逐条理由见 COMPATIBILITY.md 的「已接受的限制」。

## [0.1.0] - 2026-10-08

首个版本，**预览版**：目标是确立 npm 包名 `dsh-invest`，并把双半插件的装载链路
打通到可验证的程度，而不是交付投资能力。

### Added

- **host 半**（`lib/index.js`）：
  - 投资全生命周期阶段模型（发现 / 研究 / 交易 / 复盘），
    单一真源在 `src/shared/stages.ts`，两半共享；
  - 只读 HTTP 路由 `GET /dsh-invest/health` 与 `GET /dsh-invest/stages`，
    只允许 loopback（非本机一律 403）。
- **浏览器半**（`lib/client.js`）：
  - 在官方右侧栏注册 `invest` tab（类型 + 正文 + 标题三个席位）；
  - 静态界面：四个阶段卡片，每个阶段给出核心问题、产出物与常见错误；
  - 作用域化样式表（每条规则都套在 `.dsh-invest-root` 之下，不污染宿主）。
- **工程**：
  - `npm run build` —— esbuild 双入口，含四条预构建自检（CSS 游离反引号、
    重复选择器、宿主不存在的主题令牌、TSX 里用了但样式表没有的类名）；
  - `npm run typecheck` —— `tsc --noEmit`。esbuild 不做类型检查，未定义的标识符与
    类型不匹配会一路进产物直到运行时才炸，这条补上那一层；
  - `npm run verify` —— 用替身宿主逐条验证两半的运行时行为（阶段 id 序列、路由
    与访问门、席位注册、正文真的渲染出四个阶段）；
  - `npm run verify:plugin` —— 包可用性（清单自洽、ModuleLoader id == 包名、
    产物外部依赖已声明、`npm pack` 内容完整且不含 sourcemap 与源码）；
  - `npm run check:all` —— 一条命令跑齐上面全部，也是 `prepublishOnly` 与
    CI / Release 用的同一条链。
- **仓库配套**：`.github/workflows/ci.yml`（构建 + 语法 + 类型 + 行为 + 包可用性）、
  `.github/workflows/release.yml`（手动触发，先校验 tag 与版本一致再带 provenance 发布）、
  issue 表单、`.gitattributes`。
- **文档**：`README.md`（中文）、`README.en.md`（英文）、`CONTRIBUTING.md`、
  `THIRD-PARTY-NOTICES.md`、本文件。

### Changed

- 阶段模型从六个收敛为四个：**决策 / 建仓 / 持有合并为「交易」**（`trade`）。
  它们是同一个动作的三个时点（下判断、把判断变成仓位、看着仓位走），拆开会让人以为
  换一个阶段就可以重新决定一次，而「计划外的追高」正是从这种错觉里来的。
  合并后的 `trade` 在一段之内必须同时交代买入理由、失效条件与跟踪清单，
  被合并两段的产出物与常见错误一条都没丢（`npm run verify` 有对应断言）。

### Notes

- 尚未接入行情、持仓与交易记录。
- 不写用户数据、不碰凭据、不执行外部命令。
- `sidebarRightTabs` 走动态 `ctx.inject` 而非静态 `inject`：服务晚到时只少一个 tab，
  不会挡住整条客户端启动链。
- 本包**不打包任何第三方代码**（react 系是 external，由宿主的平台模块表提供），
  理由见 [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md)。


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
