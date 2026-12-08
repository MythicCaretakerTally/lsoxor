# dsh-invest-provider-coingecko

把 **CoinGecko** 的币种资料与市值榜注册进核心 `dsh-invest`。

装上它,加密标的（`BINANCE:BTCUSDT` / `BINANCE:BTC/USDT` / `OKX:ETHUSDT` …）的
**简况** tab 会多出:

```text
币种概况    名称 / 代码 / 市值排名 / 创世日期 / 分类
币种简介    CoinGecko 的 description.en(纯文本,去 HTML)
市场行情    最新价 USD / 24h涨跌 / 市值 / 24h成交额 / 流通量 / 总量
相关链接    官网 / 区块链浏览器(只保留 http(s))
```

行情页「加密货币」分类还会多一张 **市值榜 dataset `coingecko:top-coins`**
(按市值降序的前 N 个币)。

provider 的 id 是 **`coingecko:detail`**(核心按 `<manifest.id>:detail` 投影),
`priority` 40,只实现 `profile`。

## 安装

```bash
pnpm add dsh-invest-provider-coingecko
```

然后把下面的 patch 插进 profile(包内 `cordis.patch.yml` 就是它,`dsh.bundle.patch`
已声明):

```yaml
- insert:
    - id: dsh-invest-provider-coingecko
      name: dsh-invest-provider-coingecko
```

本包只有 **host** 半:不带浏览器界面,不注册 tab,也不需要 React。

## 不提供什么(先说清楚)

| tab | 本包 | 原因 |
|---|---|---|
| `profile` | ✅ | 币种概况 / 简介 / 行情 / 链接 |
| `news` | ❌ | CoinGecko 的 News 端点是 **PRO**;公开 API 不返回新闻。本包不抓页面、不伪造、不拿公告冒充新闻 |
| `depth` | ❌ | 盘口是交易所的事,币种资料里没有五档。加密盘口由 Binance / CCXT provider 提供 |

这些 tab 对加密标的显示空态是**正确结果**,不是故障。

## 市值榜 dataset

`coingecko:top-coins` 是**数据集**(不是 venue),没有标的与周期轴:

| 项 | 值 |
|---|---|
| 参数 | `{ limit }`,1–50 的整数,缺省 12 |
| 载荷 | `{ rows: TopCoinRow[] }`:id / symbol / name / rank / price / changePct24h,可选 marketCap / volume24h |
| 轮询间隔 / 读缓存 | 30s / 30s |
| 载荷上限 | 512 KiB |
| 上游 | `GET /api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=<limit>&page=1&price_change_percentage=24h` |

行级容错:缺 `id` / `symbol` / `name`,或价格 / 24h 涨跌幅不是有限数的行会被丢弃;
`market_cap_rank` 缺失时用**本次响应里的序号**。响应不是数组是 `upstream-error`,
空数组是合法空态。Key 仍然可选,有则进 `x-cg-demo-api-key` 请求头,URL 里没有。

## 接受的标的

`accepts` 只认**加密交易对**,并在请求前把交易对归一成币种代码:

| 输入 | 归一化 | 说明 |
|---|---|---|
| `BTCUSDT` | `BTC` | 去掉报价后缀 |
| `BTC/USDT` | `BTC` | 斜杠取前段 |
| `BINANCE:BTCUSDT` | `BTC` | 去掉 venue 前缀 |
| `1000SHIBUSDT` | `SHIB` | 去掉 `1000` 合约乘数 |
| `1MBABYDOGEUSDT` | `BABYDOGE` | 去掉 `1M` 合约乘数 |
| `BTCFDUSD` / `ETHBTC` / `BTCEUR` | `BTC` / `ETH` / `BTC` | 报价后缀按长度优先 |
| `AAPL` / `700.HK` / `600519` | — | **拒绝**:没有交易对标记 / 是股票、港股、A 股代码 |

已知加密 venue(`binance` / `binancefutures` / `binance-testnet` / `coinbase` /
`hyperliquid` / `okx` / `bybit` / `kraken`)上的交易对直接认;CCXT 长尾 venue 只在
ticker **显式写成交易对**(`BTC/USDT`、`BINANCE:BTCUSDT`、`1000SHIB`)时认,所以
不会把股票代码当成币。连字符(`BRK-B`)不算显式交易对标记 —— 它同样是股票代码的
分隔符;已知加密 venue 上的 `BTC-USDT` 仍然认。

## API Key(可选)

CoinGecko 的公共端点**不要求 Key**,但免费额度很低(按 IP 限速,容易 429)。
如果申请了 demo Key,可以三种方式给,优先级从高到低:

| 方式 | 怎么配 | 适合 |
|---|---|---|
| 明文 `apiKey` | 插件配置里的 `apiKey`(`role('secret')`,设置页是密码框) | 没有凭据服务的部署、临时调试 |
| 凭据引用 `apiKeyEnv` | 插件配置里的 `apiKeyEnv`,**默认 `COINGECKO_API_KEY`**;值由宿主 `ctx.credentials` 持有 | 正常用法 |
| 启动环境 | 启动 dsh 的进程里有同名环境变量 | CI / e2e / 容器 |

```bash
# 启动环境
COINGECKO_API_KEY=你的demo key dsh web
```

```yaml
# profile 的 cordis.patch.yml:改引用名(不写值)
- id: dsh-invest-provider-coingecko
  config:
    apiKeyEnv: MY_COINGECKO_KEY
```

四条纪律:

- **Key 只在请求头**:作为 `x-cg-demo-api-key` 发送;URL 会进代理日志、错误消息与
  「最近请求」这类诊断,所以 Key 不进 URL。
- **每次操作解析一次**:改引用名/换 Key 不需要重启插件;值只活在这一次调用里,
  不落字段、不打日志。
- **provider 不读 `process.env`**:`coingeckoDetailProvider()` 的 `auth` 是必填的
  构造参数,单元格测试也必须显式注入;「明文 → 凭据域 → 启动环境」这条兜底链只在
  入口 `apply()` 组装的那个解析器里,环境是**最后一级**。显式注入永远优先于 env。
- **没配 Key 不是错误**:直接走公共端点;解析器不会抛「缺少 Key」。

## 不缓存

provider **不跨请求缓存**:两次读取就是两次上游(面板切 tab 的重复读取由宿主的
详情服务按 TTL 合并)。`asOf` / `updatedAt` 始终是**本次取数时刻**,不会把旧数据
假装成新的。

## 失败分类(面板里看到什么)

| 上游 | 结果 |
|---|---|
| 搜索 200 + `coins: []` | `not-covered` |
| 搜索/资料 404 | `not-covered` |
| 资料 200 但空对象/缺身份字段 | `not-covered`(不编空资料) |
| 401 / 403(Key 无效) | `unavailable`,`retryable` |
| 429 | `rate-limited`,`retryable` |
| 5xx / 网络异常 | `upstream-error`,`retryable` |
| ticker 不是加密对 | `bad-args`,**不打上游** |

`not-covered` 的 `retryable` 缺省为 false;其余可重试。任何一条失败都是结果对象,
不会从 provider 里抛出去。

## 契约

```ts
interface DetailProvider {
  id: 'coingecko:detail';
  label: { zh: 'CoinGecko', en: 'CoinGecko' };
  priority: 40;
  accepts({ venue, ticker }): boolean;
  profile(query, ports): Promise<DetailResult<ProfileDocument>>;
  // 没有 news、没有 depth
}

interface DatasetProvider {
  id: 'coingecko:top-coins';
  minIntervalMs: 30_000;
  cacheTtlMs: 30_000;
  maxBytes: 512 * 1024;
  read(ctx): Promise<{ rows: readonly TopCoinRow[] }>;
}
```

出站只走 `ports.fetchJson`(代理/并发闸/退避/计量都在宿主里),不 import 核心的
运行期代码,也不新增任何网络依赖。

## 开发

```bash
pnpm --filter dsh-invest-provider-coingecko run build
pnpm --filter dsh-invest-provider-coingecko run typecheck
pnpm --filter dsh-invest-provider-coingecko run test
pnpm --filter dsh-invest-provider-coingecko run check:all
```

测试全部用固定 JSON 夹具,不碰网络。

## 已知缺口

- 长尾 CCXT venue 如果只给 `BTCUSDT`(没有斜杠/连字符)而不在已知加密 venue 列表里,
  本包不会认它 —— 运行时发现的交易所 id 无法在编译期穷举。显式交易对写法不受影响。
- CoinGecko 的 `description.en` 是英文;本包不翻译、不拼接其它语言。
- 加密市场 7×24,资料里的行情是「当前快照」,没有交易所级别的数据点时间,所以
  `asOf` 用取数时刻。
