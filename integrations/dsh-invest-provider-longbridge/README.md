# dsh-invest-provider-longbridge

DSH 应用插件:把 **长桥(Longbridge)** 的港股/美股行情、账户与交易接入
[`dsh-invest`](../../packages/dsh-invest) 的微内核。

它和 `dsh-invest-provider-binance` 是同一类东西:核心只保留契约与空注册表,
交易所协议全部落在本包。区别是长桥不止有行情 —— 一个 OpenAPI 凭据同时能读
账户、下单、撤单,所以这里注册的是**五个面**。

## 注册的五个面

注册面只有 `ctx.invest.provideVenues`：host 半注册**一份 manifest**，下面四个切面都挂在
它上面；浏览器半另外登记周期表：

| manifest 切面 | 内容 |
| --- | --- |
| `catalog` | 港股 / 美股**全量静态名单**（HKEX + Nasdaq Trader，约 9.9k 行）+ 新加坡种子 |
| `history` | `longbridge` 港股/美股 K 线(图表 / 自选 / 状态行) |
| `execution` | 交易执行器(下单/查单/撤单/账户快照/挂单/对账/探测) + 交易所适配器(App Key → 账户卡，实盘 / 模拟盘) |
| `detail` | `longbridge:detail` 标的详情:盘口 / 资讯 / 简况(见下) |
| `ctx.invest.charts`(浏览器半) | `LONGBRIDGE` 的周期表(没有浏览器直连 provider) |

装上之后图表里的标的长这样:`LONGBRIDGE:700.HK`、`LONGBRIDGE:AAPL.US`。
代码用长桥自己的 `代码.市场` 写法(`700.HK` / `AAPL.US` / `BRK.B.US`),**必须带
市场后缀** —— 本包不猜 `700` 是港股还是美股。

## 标的目录(`catalog`)

长桥没有公开的全量标的目录端点，所以 `catalog` 是写死的全量名单（HKEX + Nasdaq
Trader，生成在 `src/host/seed.generated.ts`），新加坡仍是 12 条种子。它只决定搜索与
图表选择器里能直接选到哪些标的，K 线能力不受影响 —— `代码.市场` 进来就能取。名单
更新时重新生成那个文件。

## 标的详情(`longbridge:detail`)

面板的三个 tab 在港股/美股/新加坡上从 `not-covered` 变成有数据。`accepts` 只认
`longbridge` venue + `代码.市场` 写法(与 K 线同一套规整),`600519` 这类 A 股代码
交给腾讯/东财。

| 段 | 端点(官方 OpenAPI,已核实) | 给什么 |
| --- | --- | --- |
| 盘口 `depth` | `POST /quote/depth` + `POST /quote/quotes` | 买卖各档(位置序,不补 0)+ 最新价/昨收/今开/最高/最低/成交量/成交额;`timezone` 按市场后缀(HK `Asia/Hong_Kong`、US `America/New_York`、SG `Asia/Singapore`),货币 HKD/USD/SGD,涨跌由最新价与昨收算 |
| 资讯 `news` | `GET /v1/content/{symbol}/news` | 标题/摘要/发布时间/外链(只留 http(s));`source` 是**长桥**(接口不返回媒体名,不冒充) |
| 简况 `profile` | `GET /v1/quote/comp-overview` | 公司概况(全称/上市市场/分类/地址/网址/邮箱/电话/员工数/董事长/总经理/法人/秘书/邮编)+ 发行上市(成立日/上市日/发行价/发行量/审计机构/年度结算日) |

两个纪律:

- **盘口的两个请求并行、各自失败互不拖累**:只有五档没有快照(或反过来)仍然可展示,
  缺的部分用 `note` 说明;两边都失败才整段失败。
- **不给不存在的字段**:这里没有行业字段(上游 `comp-overview` 只给公司分类),所以
  简况里**没有「行业」一行**;美股的基本面/新闻上游按 `symbol` 请求,没有的票返回
  `not-covered` 而不是空表。

## 凭据:行情与详情都优先工作区连接

| 面 | 凭据从哪里来 | 为什么 |
| --- | --- | --- |
| 行情(K 线 / 自选报价) | **工作区连接凭据**(`history.fetch` 的 `q.credentials`)→ 读不到才回退**环境变量** | manifest 声明了 `requiresApiKey: true`,宿主按工作区解出交易所连接凭据并透传;环境变量只作显式/测试兜底(构造时注入 `env`,生产缺省仍是 `process.env` 的最后一级)。 |
| 标的详情(盘口/资讯/简况) | 与行情同一组:先 `ports.credentials`(核心把工作区凭据同时放进 `DetailQuery` 与 `DetailPorts`),读不到才回退**环境变量** | 详情切面原样保留 `DetailPorts.credentials` 再交给 provider,凭据才能一路到 `x-api-signature`。 |
| 账户 / 交易 | 设置 → 交易所连接里填凭据(core 的 secret store) | 执行器由 core 按账户注入密钥(`ExecutorScope` / `credentialsOf`),这是它的正常路径。 |

两种认证方式都支持:

**Legacy API Key**(User Center → application credential 的三项):

```bash
export LONGBRIDGE_APP_KEY=...
export LONGBRIDGE_APP_SECRET=...
export LONGBRIDGE_ACCESS_TOKEN=...
```

**OAuth 2.0**(官方 CLI `longbridge auth login` 或 Agent Auth Code 换到的 token;
发给网关的是 `Authorization: Bearer <token>`,不再做 HMAC 签名):

```bash
export LONGBRIDGE_OAUTH_TOKEN=...    # 不要自带 Bearer,插件会加
export LONGBRIDGE_CLIENT_ID=...      # OAuth client id,作 X-Api-Key
```

设置页连接里的字段与之一一对应:`App Key / Client ID`、`App Secret`(OAuth 模式
留空)、`Access Token`(OAuth token 必须以 `Bearer ` 开头;Legacy token 直接填)。
**OAuth token 是按 scope 授权的**:行情 scope 的 token 在 `/v1/asset/account` 上会
回 `403308 Target API's scope is not in authorized scopes`,账户/交易要在授权页勾上
对应 scope。

然后图表/自选就能取港股美股 K 线,账户与下单用设置页的交易所连接。行情/详情
**优先**用这份工作区凭据,读不到才回退环境变量;两处可以是同一组值,但需要各填
一次。环境变量在宿主进程启动时读取,改完要**重启 dsh**(Node 半不参与页面刷新)。
行情/详情在「工作区连接凭据」与「环境变量」都没有时的报错会原样出现在图表状态
行里(`长桥 OpenAPI 凭据未配置:…`),不会静默坐在转圈上。

> OAuth token 会过期;当前插件不自动 refresh(没有把 refresh token 写盘)。过期后
> 重新 `longbridge auth login`,把新 token 填回环境变量/设置页即可。

可选的覆盖:

| 变量 | 作用 |
| --- | --- |
| `DSH_INVEST_LONGBRIDGE_BASE` / `LONGBRIDGE_HTTP_URL` | 网关 origin(默认 `https://openapi.longbridge.com`) |
| `LONGBRIDGE_REGION=cn` | 用 `https://openapi.longbridge.cn` |
| `LONGPORT_APP_KEY` / `LONGPORT_APP_SECRET` / `LONGPORT_ACCESS_TOKEN` | 官方 SDK 的旧变量名,作为兜底 |
| `LONGPORT_OAUTH_TOKEN` / `LONGPORT_CLIENT_ID` | 同上,OAuth 的旧变量名兜底 |

## 实盘与模拟盘

实盘和模拟盘共用 HTTP 路径。请在交易所连接中分别保存对应账户的凭据。
交易凭据按模式与连接隔离，旧连接升级后需重新填写，交易和私有流不再回退行情环境变量。

- `testnet` 仅接受香港或新加坡账户的模拟盘 API Key 与专用 Access Token，并发送 `x-papertrading: true`。
  [长桥官方 FAQ](https://open.longbridge.com/docs/qa/general) 说明 OAuth 和美国地区账户可忽略该请求头，因此本插件拒绝这两种模拟盘配置。
- `live` 需使用实盘凭据。OAuth 仅用于 HTTP，私有推送需要 API Key。
- 请在开发者后台核实 Token 的账户归属。账户查询成功只代表可读，无法证明交易权限。

账户卡的预算/风控仍由核心决定:live 账户默认 `human-approval`,下单要人确认。

## 交易细节

| 核心概念 | 长桥 |
| --- | --- |
| `OrderIntent.type = 'limit'` | `order_type = LO` + `submitted_price` |
| `OrderIntent.type = 'market'` | `order_type = MO`(不提交价格) |
| `OrderIntent.side` | `Buy` / `Sell` |
| `clientOrderId` | `client_request_id`(10 分钟幂等)+ `remark = dsh-invest:<id>` |
| 撤单 | 用 `remark` 反查今天的 `order_id` 再 `DELETE /v1/trade/order`，回查确认撤销后才返回成功 |
| 账户现金 | 多币种账户里取主币种(优先 HKD → USD → CNH → SGD)的 `total_cash` |
| 持仓 | `GET /v1/asset/stock` 的 `stock_info[]`(港股/美股多个 channel 会合并) |
| 持仓标记价 | `POST /quote/quotes` 的 `last_done`;取不到时退回成本价 |

**现金是主币种的一个数**:核心的 `cash` 不是多币种账户,跨币种相加没有汇率依据。
组合页看到的现金因此只是「主币种现金」,不是折算后的总资产。

K 线取的是**不复权、连续交易时段**(`adjust_type=0`、`trade_session=0`):不含
美股盘前/盘后/隔夜,也不做拆股/分红复权。这是数据口径,不是界面开关 —— 需要别的
口径时应在插件里改,而不是让用户在图表上猜。

交易端有 30 次 / 30 秒、相邻 ≥20ms 的节流(长桥官方 SDK 的 `throttle.ts`)。
订单 id 从响应**原文**提取:长桥的 `order_id` 是 int64,`JSON.parse` 会静默截断。

## 刻意不做的事

- **不注册行情湖驱动**。湖的 `BarSource.listInstruments()` 需要全量标的目录,而
  长桥只提供「按市场 + 类别」的可交易列表(例如美股隔夜可交易名单),不是目录。
  拿它播种会让湖看起来有数据、实际只覆盖一小撮标的。
- **不从交易所连接派生数据源卡**。核心的 `ExchangeAdapter.venue(source)` 拿不到
  连接里的 secret(见上),派生出来的源在运行时无法签名 —— 那会是一张永远取不到
  数的卡。行情请用工作区连接凭据(或环境变量兜底)+ 公开 venue。
- **不做浏览器直连**。签名需要 App Secret,不能放进浏览器。

## 安装

```bash
pnpm add dsh-invest-provider-longbridge
```

宿主 loader 读 `dsh.bundle.patch`,把 `cordis.patch.yml` 里的
`dsh-invest-provider-longbridge` 插进 profile:

```yaml
- id: dsh-invest-provider-longbridge
  name: dsh-invest-provider-longbridge
```

## 边界

- **运行期依赖只有 `longbridge`**:签名用 `node:crypto`;行情推送走官方 SDK（构建时外置，
  不把原生 `.node` 打进 bundle）。
- **不 import 核心的运行期代码**:只 `import type`;产物里没有 `dsh-invest`。
- **不持有凭据**:账户密钥由 core 的 secret store 按账户注入;行情/详情凭据**优先**用工作区连接凭据(`HistoryQuery.credentials` / `DetailPorts.credentials`),读不到才回退环境变量。
  本包不写盘、不日志凭据(错误消息里也不回显 key/secret/token)。

## 开发

```bash
pnpm --filter dsh-invest-provider-longbridge test        # vitest,import src/**
pnpm --filter dsh-invest-provider-longbridge build       # lib/index.js + lib/client.js
pnpm --filter dsh-invest-provider-longbridge check:all   # build → typecheck → check → verify:pack → test
```

测试不需要先构建:用例 import `src/**`。`verify:pack` 用 `pnpm pack --dry-run`
检查 tarball。

## License

MIT。协议依据是长桥官方 OpenAPI 文档与 SDK(`longbridge/openapi`,Apache-2.0 OR MIT);
本包不包含其代码,也不代表长桥官方。使用前请自行确认长桥 OpenAPI 的服务条款、
行情授权与交易风险。
