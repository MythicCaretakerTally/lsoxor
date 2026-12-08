# dsh-invest-provider-hkex

把**香港交易所（港交所）每日市场统计里的跨市场表**注册进核心 `dsh-invest` 的数据面。

装上它，宿主多出两个可订阅的 dataset（**读同一个日度文件**）：

```text
dataset:  hkex:northbound    某交易日沪深股通的成交额 / 笔数 / ETF 成交额 + 十大成交活跃股（人民币）
dataset:  hkex:southbound    某交易日港股通（沪/深）的成交额与买/卖分项 / 笔数 / ETF 成交额 + 十大活跃股（港元）
```

两张表**不能合并**：北向是人民币、南向是港元，且南向汇总多了买入/卖出分项。

卸掉它，依赖它的卡片显示 `dataset-missing`，其它界面不受影响。

## 它接什么

港交所「每日市場統計 / Historical Daily」页面按日发布的**静态文件**（不是 API，也不是网页抓取）：

```text
https://www.hkex.com.hk/chi/csm/DailyStat/data_tab_daily_YYYYMMDDc.js
```

- 响应**不是 JSON**：文件是 JS 字面量 `tabData = [ ... ];`（前面偶有 BOM，末尾没有分号）。
  本包剥掉 `tabData = ` 外壳后按 JSON 解析。
- 一天的文件里有四个市场块：`SSE Northbound` / `SSE Southbound` / `SZSE Northbound` /
  `SZSE Southbound`。北向两块给 `hkex:northbound`、南向两块给 `hkex:southbound`；
  `market` 保留上游原文，不翻译。
- 每个块两张表：
  - **成交汇总**（`tradingTable`）：北向是 `Total Turnover` / `Total Trade Count` / `DQB` /
    `ETF Turnover`；南向是 `Total Turnover` / `Buy Turnover` / `Sell Turnover` /
    `Total Trade Count` / `Buy Trade Count` / `Sell Trade Count` / `ETF Turnover`。
    上游把这张表**竖着**存（一行一格），单位是**百万元**（北向人民币、南向港元）。
  - **十大成交活跃股**（`top10Table`）：北向四列（`Rank` / `Stock Code` / `Stock Name` /
    `Total Turnover`），南向六列（多 `Buy Turnover` / `Sell Turnover`）。这张表是
    **绝对金额**，不乘 100 万。
- **非交易日**有两种表现：周末与部分假日直接 404（响应体是一页 HTML）；另一些假日文件
  **存在但 `tradingDay` 是 0、整表写 `-`**。两种都折成「这一天没有数据」，继续往回找，
  而不是 `upstream-error`。

## 参数

| 参数 | 必填 | 说明 |
|---|---|---|
| `date` | 否 | 交易日 `YYYY-MM-DD`。**不给就从北京时间今天往回找 5 天**，载荷里的 `date` 是实际那天。 |

只填 `date` 是因为上游一天只有一个文件；分页、`limit` 都没有意义。

## 载荷

```json
{
  "date": "2026-12-03",
  "markets": [
    { "market": "SSE Northbound", "turnover": 101104590000, "tradeCount": 5257273,
      "etfTurnover": 2257510000 },
    { "market": "SZSE Northbound", "turnover": 107724280000, "tradeCount": 5750441,
      "etfTurnover": 1889520000 }
  ],
  "topActive": [
    { "market": "SSE Northbound", "rank": 1, "code": "600519",
      "name": "貴州茅台", "turnover": 2319146737 }
  ]
}
```

- `turnover` / `etfTurnover` / `quotaBalance` 单位统一是**人民币元**。
  上游 `tradingTable` 的 `Total Turnover` / `ETF Turnover` / `DQB` 是**人民币百万元**，
  解析时已乘 100 万；`top10Table` 的 `Total Turnover` 上游就是元。
- 上游 `DQB` 在额度余额高于 30% 时不再披露，写 `999,999,999` 占位。**占位不进载荷**：
  这种日子 `quotaBalance` 键不出现；只有真的披露了余额才有这个键。
- `topActive` 的 `code` / `name` 是上游原文：深市代码可能不补零（`2281`），
  名称可能带上市代号后缀（`小米集團－Ｗ`）。**不要**把它们当 6 位代码或简体名用。
- 缺失的键**不出现**（不是 `null`），所以「0」与「没有」不会混。
- `markets` 当天上游有两条；没发布的通道不会出现。`topActive` 最多 20 行（两个通道各 10 名），
  假日与无数据时是空数组。

## 失败分类

| 情形 | 码 |
|---|---|
| `date` 不是合法的 `YYYY-MM-DD` | `bad-args` |
| 要求的日期没有文件 / 假日文件 / 往回找 5 天都没有 | `not-covered` |
| 上游 429 | `rate-limited` |
| 5xx / `tabData` 外壳或 JSON 解析不了 / 表头变了 / 行形状不对 / 文件里的交易日与请求不符 | `upstream-error` |

**表头变了必须报错，不能按原列序硬解**：错一列的表现是「把 ETF 成交额画成成交笔数」而不会报错。

## 限流与许可

- 每个 dataset 的轮询下限与读缓存都是 **6 小时**（日频数据一天只更新一次）。
- 一次冷读最多 6 个文件（今天 + 往回 5 天），命中即停；正常一天只读 1 个。
- 港交所没有针对该文件的专门授权条款，只有站点通用版权声明；本包按需读取、界面标注来源、
  不转载原始文件。

## 与图表的关系

这里只有**横截面**。单只标的的 K 线属于 venue 的 history 面；本包不注册 venue。
同花顺的盘中北向分钟序列（`ths:northbound`）与本包不是一回事：那个是盘中估算，
这里是交易所收市后发布的权威日度口径。
