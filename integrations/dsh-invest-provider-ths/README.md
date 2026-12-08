# dsh-invest-provider-ths

把**同花顺人气热榜**（含题材归因）注册进核心 `dsh-invest` 的发现页数据面。

装上它，宿主多出四个可订阅的 dataset：

```text
dataset:  ths:hot-list     （排名 / 人气值 / 涨跌幅 / 排名变化 / 题材归因 / 概念标签）
dataset:  ths:northbound   （沪股通 / 深股通分钟累计净买入）
dataset:  ths:limit-up     （涨停池 + 封板率 / 炸板 / 跌停）
dataset:  ths:hot-reason   （当日强势股 + 人工题材归因）
```

卸掉它，依赖它的卡片显示 `dataset-missing`，其它界面不受影响。

## 它接什么、不接什么

**接**：`dq.10jqka.com.cn` 人气热榜（UTF-8 JSON）、`data.hexin.cn` 北向分钟、
`data.10jqka.com.cn` 涨停揭秘，以及 `zx.10jqka.com.cn` 的强势股题材归因 ——
最后这个是 **GBK**：本包按 `binary: true` 取回字节、自己 `TextDecoder('gbk')` 解码。
用 UTF-8 读它不会报错，只会把名称与归因变成一屏乱码。

**不接**：同花顺的 K 线、一致预期、F10 —— 它们是 GBK HTML 页面，行与列只能靠表头猜，
不属于愿意背的技术债（要接先确认表头稳定）。

`ths:hot-reason` 与人气榜不是一个端点：它按**交易日**取「当天走强的票」，`reason`
是同花顺编辑部写的题材标签（如「华为昇腾+AI算力+算力服务」），东财没有这个口径。

## 载荷

```json
{
  "period": "hour",
  "items": [
    {
      "ticker": "002242", "name": "九阳股份", "rank": 1,
      "heat": 2186051, "changePct": -9.9937, "rankChange": 0,
      "reason": "此前涨幅较大+小家电板块下跌+机器人概念板块下跌",
      "concepts": ["绿色电力", "净水概念"], "tag": "2天1板", "market": "sz"
    }
  ]
}
```

| 字段 | 来源 | 说明 |
|---|---|---|
| `ticker` / `name` | `code` / `name` | 6 位代码，沪京不补前缀 |
| `rank` | `order` | 1 起 |
| `heat` | `rate` | 上游是字符串小数，这里转成数 |
| `changePct` | `rise_and_fall` | 百分数（`-9.9937` = −9.99%） |
| `rankChange` | `hot_rank_chg` | 正数 = 排名上升 |
| `reason` | `analyse_title` | 题材归因标题（可能缺席） |
| `concepts` | `tag.concept_tag` | 概念标签（可能为空） |
| `tag` | `tag.popularity_tag` | 连板/热度标签（如「3天2板」「持续上榜」） |
| `market` | `market` | 17 → `sh`，33 → `sz`，其它值不猜 |

## 北向资金（`ths:northbound`）

`data.hexin.cn/market/hsgtApi/method/dayChart/`，返回 `time` / `hgt` / `sgt` 三条数组。
载荷按**通道**组织，每条自带点数：

```json
{
  "slots": 262,
  "channels": {
    "hgt": { "points": [{ "time": "09:30", "value": 1.45 }], "partial": false },
    "sgt": { "points": [{ "time": "09:30", "value": 364.81 }], "partial": true }
  }
}
```

⚠️ **单位口径未核实**：实测里 `hgt` 围绕 0 波动（像当日净流入），`sgt` 从 364.81 起
（更像余额）。载荷只透传数值，不替它们命名口径；在用之前先拿官方口径对一遍，
目前只适合看**同一通道的相对变化**。

⚠️ **`partial: true` 是上游的覆盖率，不是我们的取舍**：2024-08 收紧盘中披露后，
深股通只回开盘后很短的一段（2026-11-18 实测 35 个点，沪股通 262 个）。消费者必须
按各通道自己的点数画，**不能把两条末尾对齐**；两条都缺席（盘前/非交易日）是两个
空序列，不是错误。

## 涨停揭秘（`ths:limit-up`）

`data.10jqka.com.cn/dataapi/limit_up/limit_up_pool`。载荷是**池子 + 情绪**：

```json
{
  "date": "2026-11-18",
  "tradeStatus": "已收盘",
  "stats": {
    "limitUp":   { "today": { "count": 40, "attempted": 64, "rate": 0.625, "opened": 24 }, "yesterday": { } },
    "limitDown": { "today": { "count": 39, "attempted": 48, "rate": 0.8125, "opened": 9 } }
  },
  "items": [
    { "ticker": "002463", "name": "沪电股份", "price": 80.19, "changePct": 10,
      "boardType": "换手板", "streak": "首板", "reason": "PCB+高速交换机+回购增持",
      "sealAmount": 62596314, "firstSealAt": "13:30:15", "lastSealAt": "14:50:09",
      "breakTimes": 3, "resealed": true, "marketType": "HS" }
  ]
}
```

三个单位坑（都按上游原样保留，不做「顺手换算」）：

| 字段 | 上游 | 这里的处理 |
|---|---|---|
| `firstSealAt` / `lastSealAt` | **秒**级时间戳字符串 | 转北京时间 `HH:MM:SS` |
| `sealAmount` / `floatCap` | 元（`order_amount` / `currency_value`） | 原样，不折亿元 |
| `stats.*.rate` | 0–1 的封板率 | 原样，**不乘 100** |

`stats` 是判断情绪的唯一来源，所以**计数块缺失就折 `upstream-error`**，不返回半个池子；
`info: []`（当日没有涨停）是合法的空 `items`。

## 参数

| 参数 | 取值 | 缺省 |
|---|---|---|
| `limit` | 1–100 的整数 | 50 |
| `period` | `hour` / `day` | `hour` |

## 失败语义

| 情况 | 结果 |
|---|---|
| `status_code != 0` 或 `stock_list` 缺失 | `upstream-error`（**不**当空表） |
| 空 `stock_list` | `items: []`（确实没有） |
| HTTP 非 2xx / 网络失败 | `upstream-error` |
| `limit` 越界、`period` 非枚举 | `bad-args` |

## 数据完整性

- 缺代码 / 名称 / 排名的行**跳过**（榜单里缺一格不该整表失败），其余行保持上游顺序；
- 可选字段缺席时**省略键**，不补 0；
- 题字归因是上游（含 AI 生成）的表述，本包只透传，不做投资建议。

## 安装

```bash
pnpm add dsh-invest-provider-ths
```

## 许可

MIT。上游端点是公开接口，没有 SLA；使用前请自行确认服务条款。
