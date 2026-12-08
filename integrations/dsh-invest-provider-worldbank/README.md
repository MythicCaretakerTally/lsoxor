# dsh-invest-provider-worldbank

把 **World Bank 的商品价格（Pink Sheet，CMO-Historical-Data-Monthly）** 注册进核心
`dsh-invest` 的数据面。

装上它，宿主多出一个可订阅的 dataset：

```text
dataset:  worldbank:commodities    （商品月度价 / 2010=100 指数，1960 至今）
```

卸掉它，依赖它的卡片显示 `dataset-missing`，其它界面不受影响。

## 发布方与数据性质

- **World Bank 是发布方**：Pink Sheet（Commodity Markets Outlook 的月度价格附件）由
  World Bank 的 Prospects Group 发布，不是交易所、也不是行情商。
- **价格汇编自市场报价**：原油、金属、化肥、农产品各品种的价格由 World Bank 从
  市场报价（交易所结算价、拍卖价、评估机构报价等）汇编成统一的月度序列 —— 它是
  **官方统计口径的参考价**，不是某个交易所的行情，也不等于任何合约的收盘价。
- **月度**：`1960-01` 起，每月更新一次文件。它不是 K 线，能上图的地方只有 dataset 的
  sparkline；做交易序列请用 venue 的 history 面。
- **两个页签，两种口径**：
  - `Monthly Prices`：**名义美元**价格（`$ / bbl`、`$ / mt`、`$ / kg`、`$ / troy oz` …），
    没有实际价格（不变价）序列。
  - `Monthly Indices`：**2010=100** 的指数（总指数、能源、非能源、农业、化肥、金属…），
    同样只按名义美元计算。
- 上游页签还有 `Description`（逐品种的报价口径与来源）、`Index Weights`（指数权重）与
  `Mismatch Details`（发布方的对账明细）；本包只读前两个页签，其余保持原样不动。

## 参数

| 参数 | 必填 | 说明 |
|---|---|---|
| `sheet` | 否 | `prices`（名义美元价格，缺省）或 `indices`（2010=100 指数）。 |
| `group` | 否 | `energy`（缺省）/ `metals` / `agriculture` / `fertilizers` / `all`。 |
| `commodity` | 否 | 品种名子串，大小写不敏感：`Brent`、`gold`、`Urea`。对 `indices` 匹配指数名。 |
| `from` | 否 | 起始月 `YYYY-MM`（含端点）。 |
| `to` | 否 | 结束月 `YYYY-MM`（含端点）。 |
| `limit` | 否 | **每个品种**保留最新多少个月度点，1–2000，缺省 600。 |

- `limit` 是逐品种的尾部窗口：默认 600 会把 1960 年代截掉，要整段历史用 `limit=2000`。
- 一次 read 最多 **12 条 readings**：组内序列多于 12 时按上游列序取前 12 条。
  因此 `group=all` 在 `indices` 页签上只回前 12 个指数（四个分组要分开读），在
  `prices` 页签上回前 12 个品种；要看某个横截面就配 `commodity` 或按 `group` 细分。

## 载荷

```json
{
  "readings": [
    {
      "id": "Crude oil, Brent",
      "label": "Crude oil, Brent",
      "unit": "usd",
      "points": [
        { "date": "1960-01", "value": 1.6 },
        { "date": "2026-10", "value": 125 }
      ]
    }
  ]
}
```

- `id` / `label` 用上游列名（去掉表头里的脚注星号，如 `Coal, South African **` → `Coal, South African`），
  可直接回表核对。
- `unit`：`prices` 页签恒为 `usd`；`indices` 页签恒为 `index`。
- `points` 升序（旧 → 新）；`…` / `...` / 空单元格 = 该月没有报价，**跳过**，绝不当 0。
- 空匹配是 `{ "readings": [] }`，不是错误。

## 缓存与限流

- 免 Key，公开文件。`minIntervalMs` 与 `cacheTtlMs` 都是 **6 小时**（上游每月更新一次，
  文件 ~0.6 MB）。
- 一次 read 只下载一次 xlsx：链接逐次读取（页面改版会换 doc hash），解析、组筛、时间
  裁剪与 `limit` 全在内存里做。
- 429 → `rate-limited`；5xx / xlsx 解析失败 / 表头形状变了 / 回退常量也下载不到 →
  `upstream-error`；参数错 → `bad-request`（核心折叠 `bad-args`）。
- 出站一律走宿主 `port.fetchJson`（代理、超时归核心），本包只补 `user-agent`。

## 上游的坑（都写在测试里）

- **xlsx 的地址是版本化的**：`thedocs.worldbank.org/en/doc/<hash>-0050012026/related/…`，
  hash 随每次改版变化。所以先 GET 月度价页面用正则找 `CMO-Historical-Data-Monthly.xlsx`
  的绝对链接，找不到/页面读不到才回退常量（常量记录的是 2026-11-28 的版本）。
- **multi-sheet + 说明行**：`Monthly Prices` 前 6 行是标题/说明/表头（第 5 行品种、第 6 行
  单位），`Monthly Indices` 前 9 行是标题 + 阶梯式分组表头。行数会变，所以表头/数据的
  分界由**第一个月份单元格**（`1960M01`）定位，不写死行号。
- **`Monthly Prices` 没有分组列**：品种按「能源 → 饮料/食品/原料 → 化肥 → 金属」的顺序
  排列，块名只写在 `Description` 页签的小标题里。分组因此由本包维护一张关键词表
  （`src/host/datasets.ts` 的 `PRICE_GROUPS`）；上游新增/改名的品种可能暂时没有归属，
  只在 `group=all` 下出现 —— 发现新品种没归组时补关键词，不要按列号猜。
- **`Monthly Indices` 的分组表头是阶梯式的**（父标签在左上、叶标签在右下，还带合并
  单元格）：本包取每列最下面一个表头文本当序列名。`Non-energy` 是「非能源」总指数，
  不是能源组；`Other Raw Mat.` 是上游的缩写，不是 `Other Raw Materials`。
- **缺值有四种写法**：数字、`…`（U+2026）、`...`（三个点，化肥早期的列）、空单元格。
  历史上的列很可能整段是 `…`（如 WTI 的 1960 年代、Coal, South African 的早期），
  所以同一次 read 里各品种的点数可以不同 —— 这是上游的覆盖差异，不是丢数据。
- **`**` 是预报序列**：表头里的 `**` 表示 World Bank 把预报值也放在这一列（如
  `Coal, South African **`、`Beef **`），本包只去掉星号，值原样返回。
- **最新月份可能是未完成月**：文件在每月初更新（2026-11-03 版的最新完整月是 2026-10），
  不要假设 `to` 一定落在已有观测上；区间内没有观测时该品种回空 `points`。
- **`prices` 页签里有 1 列是 2010=100 指数**（`Natural gas index`，单位行写 `(2010=100)`）。
  按载荷契约，`prices` 页签的 `unit` 恒为 `usd`；读到这一列请按列名判断，不要当美元价。

## 引用要求

上游数据由 World Bank 以 **CC BY 4.0** 发布（[Data Access and Licensing](https://datacatalog.worldbank.org/public-licenses)、
[Terms of use for Datasets](https://www.worldbank.org/en/about/legal/terms-of-use-for-datasets)）。
CC BY 4.0 要求**署名**并**说明是否改动**；请在用到这些数据的地方带上：

> Source: World Bank Commodity Price Data (The Pink Sheet), World Bank.
> Retrieved via dsh-invest-provider-worldbank; filtered by group/commodity/month, no values altered.

中文场景可以写「数据来源：World Bank Commodity Price Data（The Pink Sheet），经
dsh-invest 按组/品种/月份筛选，未改动数值」。本包只做筛选与折算（月份字符串化），
不重新分发原始文件。

## 与核心的许可边界

核心 `dsh-invest` 是 MIT，本包也是 MIT。`dsh-invest` 只作为 `peerDependencies` 引用，
不随本包分发。唯一运行期依赖是 `dsh-invest-shared`（内含编译后的 SheetJS 0.20.3，
Apache-2.0）；本包不打包解析器，见 `THIRD-PARTY-NOTICES.md`。
