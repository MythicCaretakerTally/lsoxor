# dsh-invest-provider-theblock

把 **The Block** 的加密资讯注册进核心 `dsh-invest` 的「标的详情」面板。

装上它，加密标的的资讯 tab 会多出一个 provider：

```text
标的详情 · 资讯
  theblock:detail  ← 这一条
  binance:detail   ← 已有的交易所公告(回退)
```

它没有图表行情、没有自选、没有行情湖，也不提供简况/盘口。**不需要 API Key，
没有配置项**。

## 它是什么 / 不是什么

**是**：一份**全站加密新闻 RSS**（`https://www.theblock.co/rss.xml`）的读取器。
拉取当前频道，用标题过滤出与某只币相关的条目。

**不是**：

- **不是按币种/按交易对的 API**。The Block 的 RSS 没有币种字段，也没有
  `?symbol=BTC` 这种参数；本包只能对**最近几十条**全站新闻做标题匹配。
- **不是完整新闻库**。RSS 窗口之外的文章不会出现；没有翻页，`cursor` 被忽略，
  响应里也没有 `nextCursor`。
- **不是行情/盘口/公司资料源**。`profile` 与 `depth` 都没有实现；面板对这两个
  tab 显示空态或其它 provider 的内容，这是预期。

所以「这个币最近没有新闻」在本包里是一个**真实的可能**：如果当前 RSS 里没有
标题命中，provider 返回 `not-covered`，核心会继续问下一个 provider（例如 Binance
公告）。这正是我们想要的行为：空数组会把回退机会吞掉，而 `not-covered` 不会。

## 安装

```bash
pnpm add dsh-invest-provider-theblock
```

然后把下面的 patch 插进 profile（包内 `cordis.patch.yml` 就是它，`dsh.bundle.patch`
已声明）：

```yaml
- insert:
    - id: dsh-invest-provider-theblock
      name: dsh-invest-provider-theblock
```

本包只有 **host** 半：不带浏览器界面，不注册 tab，也不需要 React。

## 认哪些标的

只有**加密 venue** 上的**加密交易对**才会交给本 provider；A 股、美股、港股一律
不认。

| 输入 | 归一化 | 说明 |
|---|---|---|
| `BTCUSDT` | `BTCUSDT` | Binance 连写 |
| `BTC/USDT` | `BTCUSDT` | CCXT 统一写法 |
| `BTC-USDT` | `BTCUSDT` | 另一种 CCXT 写法 |
| `BINANCE:BTCUSDT` | `BTCUSDT` | 冒号前是 venue，去掉后按上面处理 |
| `600519` / `000001` | — | 6 位 A 股，拒绝 |
| `000001.SZ` / `700.HK` | — | 带点的代码，拒绝 |
| `AAPL` | — | 没有加密报价后缀，拒绝 |

venue 判据在 `src/shared/descriptor.ts` 与 `src/host/symbol.ts` 里：

- 已知加密场所在 `CRYPTO_VENUES`（Binance 系列、Coinbase、Hyperliquid、OKX、
  Bybit、Kraken、Gate 等）；
- 已知传统市场在 `NON_CRYPTO_VENUES`（腾讯、东财、FMP、长桥、交易所股票/期货等），
  直接拒绝；
- **未知 id 按「可能是长尾 CCXT 交易所」处理**——ccxt 的 100+ 个 venue 是运行时
  发现的，不可能在这里穷举。第二道判据仍是 ticker 形状：`AAPL`、`600519`
  在 `cryptoPairOf` 里就会被拒，所以未知 venue 不会把股票代码认成币。

匹配规则：

- base 资产由交易对去掉报价后缀得到（`BTCUSDT` → `BTC`）；
- 标题按 base 代码**或全名别名**匹配（`BTC` / `Bitcoin`、`ETH` / `Ethereum` /
  `Ether`、`SOL` / `Solana`、`XRP` / `Ripple` …）；
- 大小写不敏感，按词边界（`BTCUSDT` 不会命中 `BTC`，`abtc` 不会命中 `BTC`，
  `suit` 不会命中 `Sui`）；
- **只看标题**，不看正文/描述。

## 面板里看到什么

| section | 端点 | 面板里看到什么 |
|---|---|---|
| `news` | `https://www.theblock.co/rss.xml` | 标题、`The Block`、发布时间、≤200 字摘要、`http(s)` 外链 |

`limit` 收进 **1–50**（缺省 20），按 `publishedAt` 倒序截断；`cursor` 被忽略，
没有 `nextCursor`。`asOf` 是返回条目里最新的 `pubDate`，条目没有可用时间时回退
到取数时刻。

`id` 优先用 RSS 的 `guid`，没有就退到 `url`，再退到「时间 + 标题」；同一次响应里
重复的 id 只留第一条。

摘要会：

1. 拆掉 CDATA 壳；
2. 丢掉整段 `<script>` / `<style>`；
3. 去掉 HTML 标签（标签换成空格，避免单词粘连）；
4. 解码 XML/HTML 实体（`&amp;`、`&#8217;`、`&hellip;`、`&nbsp;` …）；
5. 折叠空白，按 Unicode 码点截到 200 字。

外链只保留 `http(s)`：`javascript:` / `data:` 之类的链接不会进入 `NewsItem.url`。

## 失败怎么读

| 上游 | 面板里的结果 |
|---|---|
| 200 + RSS，标题有匹配 | `ok`，`asOf` = 最新 `pubDate` |
| 200 + RSS，但标题没有匹配 | `not-covered`（**让核心继续问下一个 provider**） |
| 200 + 不是 RSS / 不是文本 | `upstream-error`，可重试 |
| 404 / 410 | `not-covered` |
| 429 | `rate-limited`，可重试 |
| 5xx / 网络异常 | `upstream-error`，可重试 |

所有失败都是结果对象，**不抛**到面板；出站只走 `ports.fetchJson`（代理、并发闸、
退避、计量都在宿主里）。

## 契约

```ts
interface DetailProvider {
  id: 'theblock:detail';
  label: { zh: 'The Block', en: 'The Block' };
  priority: 45;
  accepts({ venue, ticker }): boolean;
  news(query, ports): Promise<DetailResult<NewsFeed>>;
  // 没有 profile / depth
}
```

注册走核心的服务面，**不 value-import 核心**（核心只在 `peerDependencies`）：

```ts
ctx.effect(() => ctx.invest.provideVenue(theblockManifest()), 'theblock:detail');
```

manifest 是 detail-only 的（`markets` 为空），`detail` 切面提供 `news`。

注册包在 `ctx.effect` 里，卸载插件时会撤销；服务缺席、形状不符、同 id 已注册都
只告警，不把宿主启动链拖下去。

## 开发

```bash
pnpm --filter dsh-invest-provider-theblock run check:all   # build → typecheck → check → verify:pack → test
```

测试全部用固定 XML 夹具（`tests/fixtures/theblock-rss.xml`），不碰网络。

## 许可

MIT。数据来自 The Block 的公开 RSS；使用前请自行确认其服务条款。本包与 The Block
没有隶属或合作关系。详见 `THIRD-PARTY-NOTICES.md`。
