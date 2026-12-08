# dsh-invest-provider-gfex

把**广州期货交易所（广期所）的期货与商品期权日行情**注册进核心 `dsh-invest` 的数据面。

装上它，宿主多出两个可订阅的 dataset：

```text
dataset:  gfex:futures-daily    某交易日的全部期货合约（开高低收 / 结算 / 成交 / 持仓）
dataset:  gfex:option-daily     同一交易日的全部商品期权合约（含 Delta / 隐含波动率）
```

卸掉它，依赖它们的卡片显示 `dataset-missing`，其它界面不受影响。

## 它接什么

广期所官网「数据」栏目「大宗商品统计」页背后的日行情接口（不是网页抓取）：

```text
POST http://www.gfex.com.cn/u/interfacesWebTiDayQuotes/loadList
Referer: http://www.gfex.com.cn/gfex/rihq/hqsj_tjsj.shtml
body:    trade_date=YYYYMMDD&trade_type=0   # 0 = 期货，1 = 期权
```

- 响应是 JSON：`{"code":"0","msg":"接口访问成功！","param":{...},"data":[{...}]}`。
- **必须带那个 `Referer`**：不带它接口不回数据。
- `data` 一行一个合约，末尾按品种给一行「{品种}小计」，全市场再给一行「总计」；这两类
  行不进载荷。
- 上游行里**没有交易日字段**，日期只出现在 `param` 回显里 —— 所以回显与请求不一致时
  本包报 `upstream-error`，而不是把某一天的表当成另一天。
- **非交易日只回合计行（或空表）**：本包返回空 `rows`，不往回找最近一个交易日。
- 价格字段的 `0` 是「当天没有成交」，载荷里折成 `null`。
- 成交量字段原文是 `volumn`（拼写如此）；成交额单位万元。

## 参数

两个 dataset 共用：

| 参数 | 必填 | 说明 |
|---|---|---|
| `date` | 否 | 交易日 `YYYY-MM-DD`。**不给就是北京时间今天**；非交易日返回空表，载荷里的 `date` 就是这一天。 |

## 载荷

```json
{
  "date": "2026-12-04",
  "total": 54,
  "rows": [
    { "symbol": "ps2701", "product": "ps", "deliveryMonth": "2701",
      "open": 33100, "high": 33350, "low": 32635, "close": 32900,
      "settle": 32940, "prevSettle": 33445,
      "volume": 29486, "openInterest": 60481, "openInterestChange": -2404,
      "turnover": 2914110225 }
  ]
}
```

- `symbol` 是 **品种代码 + 交割年月**（`ps2612`）；品种代码来自上游 `varietyOrder`，是小写。
- `settle` / `prevSettle` 来自上游 `clearPrice` / `lastClear`。
- `turnover` 是**元**（上游是万元，解析时已乘 10000）；`volume` / `openInterest` 是**手**。
- 价格为 `null` 表示当天没有成交（上游写 0）；成交量 / 持仓量的 0 是真实的 0。

期权行多四个键：`underlying`（`ps2701`）、`right`（`call` / `put`）、`strike`、`delta`。

```json
{ "symbol": "ps2701-C-30500", "product": "ps", "underlying": "ps2701",
  "right": "call", "strike": 30500, "open": 2430, "high": 2498, "low": 2270,
  "close": 2383, "settle": 2444, "prevSettle": 2960, "volume": 52,
  "openInterest": 75, "openInterestChange": 5, "turnover": 367962, "delta": 0.988996 }
```

`impliedVolatility` **不是每天都给**：2026-12-04 的响应里只有 `delta`，那天载荷里也就
没有这个键。上游给了才出现。

## 失败分类

| 情形 | 码 |
|---|---|
| `date` 不是合法的 `YYYY-MM-DD` | `bad-args` |
| 上游 429 | `rate-limited` |
| 5xx / `code` 不是 `"0"` / `param` 回显与请求不符 / 合约行缺 `delivMonth` 或数值列不再是数字 | `upstream-error` |

**回显与字段形状都必须校验**：上游行里没有日期，看错一天等于把别人的行情画成今天的；
`delivMonth` 改名时若不报错，整张表会被当成「非交易日」。

## 限流与许可

- 每个 dataset 的轮询下限与读缓存都是 **6 小时**（日频数据一天只更新一次）。
- 一次冷读就是一次 POST；没有批量回填，也没有分页。
- 单份载荷上限 1.86 MiB：一个交易日的商品期权全表实测约 1.4 MB（2026-12-04：5030 个
  合约），超过 512 KiB 的缺省值。
- 交易所只有通用版权声明；本包按需读取、界面标注来源、不转载原始数据。

## 未接的面

广期所的**会员持仓排名**没有公开接口，本包不做。单个合约的连续 K 线需要 `expiry` 与
周期轴，属于 venue 的 history 面，本包不注册 venue。
