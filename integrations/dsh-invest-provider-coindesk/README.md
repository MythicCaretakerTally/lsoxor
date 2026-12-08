# dsh-invest-provider-coindesk

把 **CoinDesk** 的公开加密资讯注册进核心 `dsh-invest` 的详情面板。

装上它,加密标的的「标的详情 → 资讯」会多一个来源:

```text
BINANCE:BTCUSDT / GATE:BTC/USDT / KRAKEN:ETHUSD
  └─ 资讯: CoinDesk(通用加密新闻)
```

卸掉它,加密标的的资讯仍由 Binance 公告 / The Block 等其它 provider 提供 ——
本包不接管任何行情、不注册 venue、也不写用户数据。

## 安装

```bash
pnpm add dsh-invest-provider-coindesk
```

然后把下面的 patch 插进 profile(包内 `cordis.patch.yml` 就是它,`dsh.bundle.patch`
已声明):

```yaml
- insert:
    - id: dsh-invest-provider-coindesk
      name: dsh-invest-provider-coindesk
```

本包只有 **host** 半:不带浏览器界面,不注册 tab,也不需要 React。

**不需要 API Key、不需要配置。** 上游是一个公开 RSS,出站只走宿主统一的
`FetchJson`(代理、并发闸、退避、计量都在宿主里)。

## 它是什么(以及不是什么)

| 是 | 不是 |
|---|---|
| CoinDesk 的**通用加密市场新闻** | **交易所公告**(上币/维护/空投由 Binance 公告等 provider 提供) |
| 公开 RSS,一个请求取整份 feed | 按标的的新闻 API(CoinDesk 没有这个公开端点) |
| 标题里提到这只币/别名才收录 | 语义相关但标题没提币名的新闻(例如「这家基金买了某山寨币」) |
| 最新一页(约几十条) | 历史归档 / 翻页(没有 `nextCursor`) |

provider 的注册 id 是 **`coindesk:detail`**,`priority: 40` —— 比 Binance(100)先
被问到;CoinDesk 没有命中时返回 `not-covered`,核心继续回退到下一个 provider。

## 认哪些标的

`accepts` 只接受**加密 venue** 上的交易对,并且把三种写法归一成同一个 base:

| 输入 | 归一化 | base |
|---|---|---|
| `BTCUSDT` | `BTCUSDT` | `BTC` |
| `BTC/USDT` | `BTCUSDT` | `BTC` |
| `BTC/USDT:USDT`(ccxt 永续) | `BTCUSDT` | `BTC` |
| `BINANCE:BTCUSDT` | `BTCUSDT` | `BTC` |
| `BINANCE:BTCUSDT` | `BTCUSDT` | `BTC` |
| `BTCFDUSD` | `BTCFDUSD` | `BTC`(长报价后缀优先) |

被拒的例子:`AAPL`(没有计价后缀)、`700.HK`(没有计价后缀)、`BRK.B`、
`600519` / `000001`(六位 A 股代码)、空串。

venue 侧:已知的加密交易所(binance / binancefutures / coinbase / okx / bybit /
kraken / gate / kucoin …)直接认;CCXT 的长尾交易所是运行时发现的开放集合,所以
**未知 id 按候选处理**,但已知的传统市场(tencent / eastmoney / sse / szse /
fmp / longbridge / 期货交易所 …)一律排除。

## 标题匹配

一条 RSS 条目的**标题**只要出现 base 代码或常用别名(不区分大小写、按词边界)
就收录:

| base | 会匹配的写法 |
|---|---|
| `BTC` | `BTC` / `XBT` / `Bitcoin` |
| `ETH` | `ETH` / `Ethereum` / `Ether` |
| `SOL` | `SOL` / `Solana` |
| `XRP` | `XRP` / `Ripple` |
| `DOGE` | `DOGE` / `Dogecoin` |
| `1000SHIB` | `1000SHIB` / `SHIB` / `Shiba Inu` |
| … | 内置约 80 组常用币名 |

别名表是**很小的一份**,不是全量币种名录:没有别名的币只能靠代码匹配。这是
刻意的 —— 猜错名字的代价(把无关新闻挂到一只币上)比漏掉几条更大。

## 返回什么

每条 `NewsItem`:

| 字段 | 取值 |
|---|---|
| `id` | `guid` → 链接 → `时间:标题`(上游没给稳定 id 时的兜底) |
| `title` | RSS 标题(解 CDATA/实体,去标签) |
| `summary` | RSS 描述去 HTML、压空白后**最多 200 字**;没有描述就省略 |
| `source` | `CoinDesk` |
| `publishedAt` | `pubDate` 折 epoch 毫秒;坏日期/缺失用取数时刻 |
| `url` | 仅 `http(s)` 外链;`javascript:` 之类直接省略 |
| `kind` | `news` |

`asOf` = 本次返回条目里**最新**的 `pubDate`;一条都没有时不会走到成功分支。
`limit` 夹在 1–50(缺省 20);`cursor` 被忽略,响应里**没有** `nextCursor`。

## 失败时的行为

| 上游 | 面板里的结果 | 是否重试 |
|---|---|---|
| 200 + 没有任何标题命中 | `not-covered`(核心继续回退到其它源) | 否 |
| 404 | `not-covered` | 否 |
| 429 | `rate-limited` | 是 |
| 5xx / 网络异常 / 非 RSS 响应 | `upstream-error` | 是 |

provider **永不抛错**:所有路径都折成 `DetailResult`。这是详情服务的契约 ——
一个源坏掉不该把整个面板打成错误页。

## 已知限制(不假装有)

- **只看标题**:摘要/正文里提到币名但标题没提的新闻会漏掉;反过来,「Bitcoin
  Cash」这类标题也可能被 `BTC` 的 `Bitcoin` 别名命中。通用新闻源没有按 symbol
  的结构化字段,这个取舍没法在客户端消除。
- **不是交易所公告**:上币、维护、空投要去 Binance 公告等 provider 看。
- **没有翻页**:RSS 只有最新一页;`cursor` 忽略,「加载更多」不会出现。
- **英文标题**:别名表是英文常用名;中文/其它语言的币名不匹配。
- **延迟与可用性**:RSS 的更新频率与缓存由 CoinDesk 决定;429/5xx/网络失败按
  上表折成可重试的说明,不重试到成功为止。
- **只对加密标的**:股票/ETF/期货的资讯不归本包;它们的 `news` 由各自 provider
  或空态回答。

## 许可

MIT。数据来自 CoinDesk 的公开 RSS,本包与 CoinDesk 没有隶属或合作关系;详见
[`THIRD-PARTY-NOTICES.md`](./THIRD-PARTY-NOTICES.md)。
