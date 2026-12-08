# dsh-invest-provider-chinamoney

把**中国外汇交易中心（中国货币网）的资金面与汇率数据**注册进核心 `dsh-invest` 的数据面。

装上它，宿主多出两个可订阅的 dataset：

```text
dataset:  chinamoney:repo-fixing     FR（全市场）/ FDR（银银间）回购定盘利率，一天一行、三个期限
dataset:  chinamoney:ccpr            人民币汇率中间价，最新一期、25 个币种
dataset:  chinamoney:shibor          上海银行间同业拆放利率，最新一期、8 个期限
```

卸掉它，依赖它的卡片显示 `dataset-missing`，其它界面不受影响。

## 中间价（`chinamoney:ccpr`）

上游是官网 `data/fx/ccpr.json` 的静态文件：一天一份、覆盖 25 个币种，**没有历史查询入口**。
载荷是 `{ date, time, rows }`，每行 `{ code, pair, name, price, changeBp? }` ——
`price` 是「1 外币兑人民币」（日元那行是 100 日元），`changeBp` 取上游的带符号基点变动
`bpDouble`。价格写成 `---` 或 `isShow=false` 的币种跳过，不写成 0。没有参数。

## SHIBOR（`chinamoney:shibor`）

上游是官网 `data/shibor/shibor.json` 的静态文件：一天一份、8 个期限（O/N–1Y），
没有历史查询入口（历史只能在页面上导出 xlsx，本包不接）。载荷 `{ date, time, rows }`，
每行 `{ term, ratePct, changeBp? }` —— `changeBp` 取上游 `shibIdUpDownNum`（带符号基点）。
没有参数。

## 它接什么

中国货币网「数据」栏目按日发布的**静态 CSV**（不是 API，也不是网页抓取）：

| 口径 | 地址 |
|---|---|
| FR（全市场回购定盘利率） | `https://www.chinamoney.com.cn/r/cms/www/chinamoney/data/currency/frr-chrt.csv` |
| FDR（银银间回购定盘利率） | `https://www.chinamoney.com.cn/r/cms/www/chinamoney/data/currency/fdr-chrt.csv` |

- UTF-8、无表头、**一行一个交易日**，共 **9 个字段**：日期 + 5 个恒为空列 + FR001 / FR007 / FR014。
  实测 2026-12-04：`2026-12-04,,,,,,1.27,1.3,1.33`。
- 文件按**日期降序**排列；行尾是 `CRLF`，首行是一个空行（解析时跳过）。
- 单位 **%**。实测 FR 748 行（2023-12-04 至 2026-12-04，约 3 年）、FDR 249 行
  （2025-12-04 至 2026-12-04，约 1 年），两批都没有空值或重复日期。
- 请求带 `Referer: https://www.chinamoney.com.cn/chinese/bkfrr/`（栏目页），
  文件就挂在这个栏目下。

## 参数

| 参数 | 必填 | 说明 |
|---|---|---|
| `kind` | 否 | `FR`（全市场，缺省）/ `FDR`（银银间）。大小写不敏感；其它值是 `bad-args`。 |
| `limit` | 否 | 最近几个交易日，1–2000，缺省 250。正好是 FDR 一年的行数。 |

## 载荷

```json
{
  "kind": "FR",
  "rows": [
    { "date": "2026-12-03", "r001": 1.28, "r007": 1.32, "r014": 1.33 },
    { "date": "2026-12-04", "r001": 1.27, "r007": 1.3, "r014": 1.33 }
  ]
}
```

- `rows` 按日期**升序**；`limit` 取的是最近的 N 个交易日（从文件尾部截）。
- 三个期限的键是 `r001` / `r007` / `r014`；上游没有表头，列序就是
  第 7 / 8 / 9 列。
- 数值不四舍五入：FDR 实测有 `1.3745` 这样的四位小数。

## 校验与失败分类

上游是机器生成的文件，**形状变化必须报错**，不能按原列序硬解：

| 情形 | 码 |
|---|---|
| 参数不合法（`kind` / `limit`） | `bad-args` |
| 字段数不是 9、第 2–6 列有值、利率为空或非数值、日期形状不对、日期重复 | `upstream-error` |
| 响应体不是 CSV 文本、没有数据行、5xx | `upstream-error` |
| 上游 429 | `rate-limited` |

整行为空（上游首行就是空行）跳过，不算错误。

## 限流与许可

- 轮询下限与读缓存都是 **6 小时**（日频数据一天只更新一次）。
- 一次读取只打一个文件（约 8–23 KB），没有批量回填。
- 上游是官网公开数据栏目直链、无鉴权；本包按需读取、界面标注来源、不转载原始文件。

## 与图表的关系

这里只有**按日的横截面序列**。把某个期限画成 K 线需要周期轴，属于 venue 的 history 面；
本包不注册 venue（判据见调研文档 §5.9 与 §12）。
