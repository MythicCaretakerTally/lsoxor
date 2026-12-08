# dsh-invest-provider-infoway

把 [Infoway](https://docs.infoway.io/en-docs/getting-started/quickstart) 的全球多市场行情接进 dsh-invest。

一个 API Key 覆盖九个市场,每个市场是一个独立 venue(图表里选它、搜它的目录、看它的 K 线):

| venue | 市场 | ticker 示例 | 上游业务段 | 周期 |
|---|---|---|---|---|
| `infoway.us` | 美股(含指数) | `AAPL.US`、`.DJI.US` | `stock` | 分钟～月线 |
| `infoway.hk` | 港股 | `00700.HK` | `stock` | 分钟～月线 |
| `infoway.cn` | A 股(含指数) | `600519.SH`、`000001.SZ` | `stock` | 分钟～月线 |
| `infoway.jp` | 日股 | `7203.JP` | `japan` | 分钟～月线 |
| `infoway.in` | 印股 | `INFY.IN` | `india` | 分钟～月线 |
| `infoway.kr` | 韩股 | `005930.KS` | `korea` | 分钟～月线 |
| `infoway.tw` | 台股 | `2330.TW` | `taiwan` | 分钟～月线 |
| `infoway.crypto` | 加密现货 + 永续 | `BTCUSDT`、`BTCUSDT.P`、`BTCUSDC.P` | `crypto` | 分钟～月线 |
| `infoway.fx` | 外汇/贵金属 | `EURUSD`、`XAUUSD`、`ZINCSPOT` | `common` | 分钟～日线 |

每个 venue 有四个切面。

| 切面 | 内容 |
|---|---|
| `catalog` | 整个市场的标的目录(带中文名;指数标成 `index`),内存缓存 6 小时 |
| `history` | `POST /{business}/v2/batch_kline`,单产品单页最多 500 根,未复权 |
| `stream` | 轮询 [Infoway 盘口](https://docs.infoway.io/rest-api/http-endpoints/get-depth) `GET /{business}/batch_depth/{codes}`，买卖各最多五档，沿用源站的毫秒时间戳 |
| `execution` | **本地模拟盘**（`paper`）按盘口估算排队，不接真实下单 |

## 执行面:本地模拟盘

Infoway 是数据源,**没有下单 API**。所以执行面只声明 `paper`:**不声明凭据、不挂
exchange adapter** —— 没有任何交易所连接可连,注册期校验也允许「投影出的执行器全是
paper」的切面不带 adapter。

| | |
|---|---|
| 执行器 id | `paper:infoway.us:stock`、`paper:infoway.crypto:spot`、`paper:infoway.fx:fx` … |
| 记账币 | 跟随 venue:`USD` / `HKD` / `CNY` / `JPY` / `INR` / `KRW` / `TWD` / `USDT` |
| 撮合 | 市价单逐档成交，深度不足时拒单。限价单仅按可见的对手盘成交，余额继续排队。快照无法还原逐笔成交和真实排队位置 |
| A 股 | `infoway.cn` 单独走 A 股规则:100 股一手、T+1、涨跌停(主板 10%/创业板科创板 20%/北交所 30%)、佣金最低 5 元、卖出印花税、过户费 |
| 挂单 | 九个市场的在线模拟盘均支持本地挂单、部分成交和撤单。买单冻结资金，卖单冻结持仓，撤单释放未成交部分 |
| 账户 | 现金、只做多;A 股按整手,其他股票按整股(`1` 股步长),加密按 `1e-6` 步长。加密仅模拟 USDT 计价现货，外汇和贵金属仅模拟 USD 计价对，不做跨币种折算 |
| 手续费 | A 股按佣金/印花税/过户费;其余股票/外汇 `0`;加密 `10 bps`(taker) |
| 结算 | A 股执行 `T+1` 卖出限制。其他股票只标注交收天数，不模拟卖出等待期。外汇与加密为现金模型 |
| 永续 | `infoway.crypto` 的 `linear-usdt` / `linear-usdc` **不注册执行器** —— 这里没有保证金、资金费与强平模型,挂一个 perp 执行器会假装有 |

在线盘口缺失、过期或断流时，模拟盘拒绝市价单，已排队委托等待有效快照。
回放只读冻结窗口的 K 线，独立运行且没有宿主行情端口时使用本包日线。两者都不会订阅实时盘口。

账本按 Executor Session 记(现金 / 持仓 / 已实现盈亏 / 手续费 / 挂单 / 已消耗深度),通过
`readState` / `restoreState` 交给核心写进该 Executor Session 的 `checkpoint.json`;
坏状态会**抛错**,不会静默清空一本可能有仓位的账。

## 插件设置

「设置 → 插件 → Infoway」的详情页直接给设置(浏览器半 `plugins.bundle.config`):

| 设置 | 默认 | 说明 |
|---|---|---|
| API Key | 未配置 | 密码框,写官方凭据域(与「投资 → 设置 → 数据源」同一后端);留空保存表示不改 |
| 凭据引用名 | `INFOWAY_API_KEY` | 值仍由凭据域 / `.env` / 启动环境持有 |
| 请求间隔(毫秒) | `120` | 免费档设 `1100` 可完全避开 429;付费档保持 120 |
| 目录缓存(分钟) | `360` | `0` 表示每次打开都重新拉目录 |

后三项同时也是 host 半的 `Config` schema(`cordis.patch.yml` 的 `config:` 可设同样三个字段)。
**API Key 不进 Config**(明文进 profile 不合适),只进凭据域。读设置发生在每次请求,
所以改完不用重启;只有 `Config` 的字段名/类型改动才需要重新加载插件。

## 为什么一个市场一个 venue

身份里的市场键 `marketKey('stock')` 在同一个 manifest 里只能出现一次,而七个股票市场
是七套独立的上游业务路径与时钟。拆成九个 venue 之后,每个 venue 恰好一个市场、一个
时钟、一份目录;图表的选择器里也能明确看出「这是哪一国/哪个市场」。

## 凭据

只需要一个 API Key,引用名 **`INFOWAY_API_KEY`**。三条来源,越具体越优先:

1. 工作区凭据(宿主按工作区解析,只发给 `history.fetch` 与详情读取);
2. 官方凭据域(`ctx.invest.credentials`,它自己会退到项目 `.env`、主目录 `.env` 与启动环境);
3. 启动环境(`process.env.INFOWAY_API_KEY`)。

下面两种写法都行,且**改完下一次请求就生效**(不用重启):

```bash
# 1) .env(仓库根或主目录)
INFOWAY_API_KEY=你的key

# 2) 导出环境变量
export INFOWAY_API_KEY=你的key
```

```
3) 「投资设置 → 数据源 → Infoway」里填 —— 写进 DSH 官方凭据域
```

Key 只进请求头 `apiKey`:**不进 URL、不进日志、不进错误消息、不进界面**
(设置页只显示「已配置」与掩码)。

> ⚠️ 目录与详情的契约里没有 `q.credentials` 参数,所以它们只能走第 2/3 条来源。
> 「只在某个工作区的连接记录里填了 Key」这种部署,目录与盘口会显示未配置 —— 这是宿主
> 契约的限制,不是本包的选择。

## 请求频率与退避

Infoway 的 HTTP 额度是**按 Key、所有接口共用一个每秒次数**(免费档 `apiNumPerSec: 1`)。

本包的做法:

- 九个 venue 共用**一个上游客户端、一条串行队列**;
- 请求之间的基线间隔 120 ms(付费档几乎不受影响);
- 撞到 `429` 时把间隔抬到至少 **1 秒**(最多 5 秒)并重试,最多 3 次;
- 间隔抬高后不会自己降回来 —— 免费档本来就只有 1 次/秒,降回去只会继续 429。

所以第一次打开一份新目录时可能看到一次约 1 秒的等待,之后目录走 6 小时缓存。

## 时间戳口径(实现里最容易错的一条)

上游的日/周/月 `t` 是**市场当地的日界**:

| 市场 | 上游日线 `t` | 本包换算出的 `eventTime` |
|---|---|---|
| 美股 | `05:00Z`(纽约零点) | 当天 `00:00 UTC` |
| A 股 / 港股 | 前一天 `16:00Z`(上海/香港零点) | 交易日 `00:00 UTC` |
| 日股 / 韩股 | 前一天 `15:00Z` | 交易日 `00:00 UTC` |
| 加密 / 外汇 | `00:00Z` | 当天 `00:00 UTC` |

契约要求**所有市场**的日线都是交易日 `00:00 UTC`(核心的日界、自选的「上一交易日」都
按 UTC 对齐)。所以不能直接拿 `t` 当日线时间戳(A 股会整体早一天),也不能「加 8 小时」
(纽约夏令时会差一小时);本包按市场时区把 `t` 读成当地日历日,再从分量构造 UTC 零点。
周线是周一 `00:00 UTC`,月线是当月 1 日 `00:00 UTC`。

分钟/小时 K 的 `t` 是 bar 开始的绝对时刻,原样保留。

## 单位口径(跟着上游)

| 字段 | 来源 | 单位 |
|---|---|---|
| `open/high/low/close` | `o/h/l/c` | 计价货币 |
| `volume` | `v` | 股票:股;加密:基础币;外汇:上游给的数量 |
| `amount` | `vw` | **成交额**(上游文档逐字写着它「不是均价 / VWAP」) |

缺失的 `v` / `vw` 保持 `undefined`,不补 0;`0` 是合法值。

## 已知限制

- **未复权**:上游不提供复权参数,本包的 `history.caps.adjust` 只声明 `['none']`。
- **外汇没有周/月线**:上游在周/月边界会同时给出 Sunday 22:00 UTC(市场开盘)与
  Monday 00:00 两根重叠的 bar,两根都自称是那一周,成交量各是半周。采信哪一根要靠猜,
  所以这两个周期不声明(声明了就是「点了报错」)。日线及以下正常。
- **能源/期货未接**:上游的 `ENERGY`(`NGAS` / `UKOIL` / `WTI`)与 `FUTURES`(带月份码,
  如 `CLF2027`)是另外两张列表、另一套身份(期货要到期日),本版不声明;外汇 venue 只合并
  了与它同形的 `METAL` 列表(黄金/白银/铜/铂/钯/锌,都是六到八位字母)。
- **没有真实交易**:执行面只有 `paper`;Infoway 不提供下单、账户或持仓 API。模拟盘也不会
  变成实盘 —— 要实盘请用券商 provider(Binance / CCXT / 长桥)。
- **没有快照 / 推送 / 湖**:
  - 快照:上游没有横截面快照端点(`batch_trade` 是逐标的的),按标的轮询会立刻撞上
    每秒 1 次的额度;
  - 推送:WebSocket 是另一个协议面,本版没接;图表按 3 秒轮询拿形成中的那根;
  - 湖:能回填,但免费档的分钟历史只有约半年,回填的收益不值一个新驱动。
- **免费档只开放部分标的**:上游对不在套餐里的标的回 `ret=514 No permission`;超出套餐
  历史范围的分钟线回 `ret=513`。两者都被折成 `not-covered` 并带一句可操作说明,不会
  静默画空图。
- **港/日/印/韩/台没有内置休市日清单**:那些假期每年由当地交易所公布,写一份猜的清单
  会让「今天开不开市」画错阴影。周末仍按默认休市处理;美股与 A 股有完整清单。
- **目录失败不拖垮 K 线**:手写 `infoway.us:AAPL.US` 照样能画;目录失败只让搜索缺失。

## 测试

```bash
pnpm --filter dsh-invest-provider-infoway run check:all
```

- `tests/conformance.spec.ts`:九份 manifest 过 `describeVenue` 的一致性套件;
- `tests/history.spec.ts`:尾页、两页 tiling、日/周/月时间戳换算、空页、去重、单位;
- `tests/catalog.spec.ts`:行映射、加密三市场切分、缓存与失败降级;
- `tests/detail.spec.ts`:盘口解析与失败映射;
- `tests/execution.spec.ts`:模拟盘撮合(市价/限价/拒单)、账户数学、降级与 checkpoint 往返;
- `tests/detail-doc.spec.ts`:插件详情页的 `meta.detail` 路径、文档内容与打包清单;
- `tests/http.spec.ts`:429 退避、业务码映射、串行队列、Key 的位置;
- `tests/index.spec.ts`:注册与撤销。

插件详情页(设置 → 插件 → Infoway)的正文在 `docs/DETAIL.md` / `docs/DETAIL.zh.md`,
由 `locale/*.json` 的 `meta.detail` 指过去;两份文档随 tarball 发布。

真实宿主另有两条 e2e:
- `e2e/integrations/dsh-invest-provider-infoway/ui/14-infoway-plugin-page.spec.ts`:「设置 → 插件 → Infoway」的详情页
  渲染出 `docs/DETAIL*.md` 的正文与三个外链;
- `e2e/packages/executor-session/16-infoway-executor.spec.ts`:装进 DSH 后 `/dsh-invest/trading/executors`
  里必须有九个 `paper:infoway.*`,且永续不注册。

真实网络的手工冒烟(需要 `INFOWAY_API_KEY`):`.tmp/infoway-smoke.mjs` 是一次性脚本,
不进版本库。
