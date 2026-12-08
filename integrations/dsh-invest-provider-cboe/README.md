# dsh-invest-provider-cboe

把 **Cboe Global Markets（芝加哥期权交易所）的波动率指数日线**注册进核心 `dsh-invest`。

装上它，宿主多出一个行情源和一个 dataset：

```text
venue:    cboe        （日线；静态目录只有六个指数，图表里写 cboe:VIX / cboe:SKEW …）
dataset:  cboe:vix    （VIX / VVIX / SKEW 的最新收盘与 1 / 5 / 20 个交易日变化）
```

卸掉它，图表里就没有 `Cboe` 这个源，依赖 `cboe:vix` 的卡片显示 `dataset-missing`，
其它界面不受影响。

## 发布方与数据性质

- **Cboe 是这些指数的管理人**：VIX / VIX9D / VIX1D / VIX3M / VVIX / SKEW 都由 Cboe
  自己计算、自己发布。这里读的是**首发源**，不是聚合站或转载。
- 数据是**指数日线 OHLC（日终）**，不是期货、不是期权报价、不是实时行情。
  VIX 从 1990 起，VVIX 从 2006 起，SKEW 从 1990 起，VIX3M / VIX9D / VIX1D 各自更晚；
  起点由上游文件决定，本包不裁。
- 指数没有成交量，`volume` 恒为 `0`。

## 它接什么

| 面 | 上游 |
|---|---|
| `cboe` venue | `https://cdn-api.cboe.com/api/global/us_indices/daily_prices/{SYMBOL}_History.csv` |
| `cboe:vix` | 同一批 CSV 的 VIX / VVIX / SKEW 三份 |

**为什么直接写 `cdn-api.cboe.com`**：`cdn.cboe.com` 的同路径会先回 **307** 重定向。
用最终主机省掉那一跳——重定向本身会变成新的可用性前提，而且多一跳就多一次
可能被中间层拦下的机会。

支持（且只支持）六个代码，其它代码在路由阶段就是 `not-covered`：

```text
VIX  VIX9D  VIX1D  VIX3M  VVIX  SKEW
```

六个文件 2026-11-28 实测都是 200，大小 57 KB（VIX1D）到 475 KB（VIX）。

### 静态目录

Cboe 没有目录端点，所以 `catalog` 切面是**白名单种子**：正好上面六个指数，中文名取自
`INDEX_LABEL`。它只让这六个代码出现在搜索 / 图表选择器里，不冒充全市场，也不发请求。

### 不接什么

- **不接 `delayed_quotes`**：Cboe 的延迟报价端点被 Cloudflare 挡（403），
  而且本包只承诺日线，接一个会过期的「实时」报价面比没有更糟。
- **不接 VX 期货曲线**：同类端点同样 403，且期货曲线属于期货面，不是指数的数据。
- **不声明分钟线**：上游只有日终收盘价。声明一个没有数据的周期会让图表以为
  「这个源支持 1 分钟，只是今天没有」。

## 两种 CSV 形状

上游口径不统一（2026-11-28 实测）：

| 文件 | 表头 |
|---|---|
| VIX / VIX9D / VIX1D / VIX3M | `DATE,OPEN,HIGH,LOW,CLOSE` |
| VVIX / SKEW | `DATE,<SYMBOL>`（只有收盘价） |

解析器按表头自己认。只有收盘价的文件把 open / high / low 都填成收盘价——
造一个假的日内振幅比留空更糟：那等于凭空多给出一个不存在的区间。

日期是 `MM/DD/YYYY`，按分量构造成 **`00:00 UTC`**（所有市场的日线口径），
并做往返校验（`02/30/2020` 不会被静默滚到三月）。

## 分页与错误

上游一份 CSV 就是全量历史（VIX 约 9.3 千行，远大于单页 5000），所以分页在本地做：

1. 解析 → 升序；
2. 按 `eventTime` 去重，保留**最后**一条；
3. 裁到 `[from, to]` 闭区间；
4. 还多于 `limit` 时取**尾部** `limit` 根（离 `to` 最近的那一页）。

取头部会让图表第二页什么都没加；忽略 `to` 会让「往左拖」永远停在一页上。
窗口里一根都没有是**合法的一页**（`{ bars: [] }`），不是错误——1970 年、假期、
翻到文件头之前都会这样。

| 情况 | 折成 |
|---|---|
| 404（某个指数没有文件） | `not-covered` |
| 429 | `rate-limited` |
| 其它非 2xx / HTML 错误页 / 表头变了 | `upstream-error` |
| 200 但窗口内没有交易日 | 空页（不抛） |

## `cboe:vix` 载荷

```json
{
  "asOfDate": "2026-11-27",
  "indices": [
    { "symbol": "VIX",  "label": "Cboe Volatility Index", "close": 23.81, "change1d": -2.99, "change5d": -12.08, "change20d": 4.39 },
    { "symbol": "VVIX", "label": "Cboe VVIX Index",        "close": 107.84, "change1d": -7.54, "change5d": -19.26, "change20d": 9.83 },
    { "symbol": "SKEW", "label": "Cboe SKEW Index",        "close": 145.9,  "change1d": 3.84,  "change5d": 5.04,   "change20d": -5.13 }
  ]
}
```

- `changeNd` 是相对 **N 个交易日前收盘**的**绝对差值**（指数点），不是百分比。
  序列不够长就省略该字段（VVIX 从 2006 起，但一个较短的窗口仍然可能没有 20 日前数据）。
- `asOfDate` 取三份文件里最新的交易日；每个指数用它自己最后一行。
- 只读三个文件：VIX 覆盖波动率水平，VVIX 覆盖「波动率的波动率」，SKEW 覆盖尾部偏度；
  六个都拉只是四倍流量。
- 轮询下限与读缓存都是 **1 小时**（日终数据，一小时一读足够）。
- 载荷里的 `label` 用英文原名，因为 dataset 是语言中立的。

## 验证

```bash
pnpm --filter dsh-invest-provider-cboe exec vitest run tests/conformance.spec.ts
pnpm --filter dsh-invest-provider-cboe run check:all
```

2026-11-28 的真实读取：

- VIX 日线 **9326 根**（每页 5000 / 4326，翻了两页）；
- `2020-03-16` 收盘 **82.69**（`82.690000`），与上游一致；
- `cboe:vix` 的 VIX 收盘 **23.81**，与 `VIX_History.csv` 尾行 `11/27/2026,…,23.810000` 一致。

## 与核心的许可边界

核心 `dsh-invest` 是 MIT，本包也是 MIT。`dsh-invest` 只作为 `peerDependencies` 引用，
不随本包分发；本包零运行期依赖。

`VIX`、`VVIX`、`SKEW`、`Cboe` 是 Cboe Global Markets 的商标。本包只是引用这些名字来
标识数据，与 Cboe 没有隶属、代理或背书关系。上游没有 SLA；请低频读取，不要抓取后再分发。
