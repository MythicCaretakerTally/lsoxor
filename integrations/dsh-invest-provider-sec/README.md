# dsh-invest-provider-sec

把 **SEC EDGAR 的美股申报与 XBRL 指标**注册进核心 `dsh-invest` 的数据面。

装上它，美股标的的详情面板会多出两段，宿主还会多出一个可订阅的 dataset：

```text
标的详情:  资讯 | 公告 | 简况 | 盘口
                      ↑      ↑
               SEC 申报   SEC 公司概况（与东财 F10 合并）
dataset:  sec:xbrl   （按公司 + 概念读 XBRL 原始数值）
```

卸掉它，公告 tab 显示空态、简况里少一段 —— 不会报错，也不影响其它 tab。

## 提供什么

| 面 | 内容 |
|---|---|
| venue | `sec`（`markets: []` 的 detail-only manifest，投影成 `sec:detail`） |
| section | `announcements`（申报列表 + 原文链接）、`profile`（公司概况） |
| dataset | `sec:xbrl`（一个 XBRL concept 的原始点序列） |
| 认领 | venue 白名单：`fmp` / `fmp-1d` / `yahoo.us` / `polygon` / `twelvedata` / `alpaca` / `tiingo` |
| 不覆盖 | A 股 / 港股 / 加密；内部人交易（Form 4 明细）与 13F |

## 端点

| 用途 | 端点 |
|---|---|
| ticker → CIK | `https://www.sec.gov/files/company_tickers.json`（约 796 KB） |
| 申报索引 | `https://data.sec.gov/submissions/CIK{cik10}.json`（约 165 KB / 1008 条 recent） |
| 单指标 XBRL | `https://data.sec.gov/api/xbrl/companyconcept/CIK{cik10}/{taxonomy}/{concept}.json` |
| 申报原文 | `https://www.sec.gov/Archives/edgar/data/{cik}/{accession 去横线}/{primaryDocument}` |

申报原文的 `{cik}` 用**去前导零**的形式（`320193`）：补零的地址 SEC 会 301。

## UA 是硬要求

所有出站请求都带同一条 UA：

```text
dsh-invest-provider-sec/0.1 (support@dsh-invest.com)
```

SEC 的公平访问策略要求 UA 里带**联系方式**。实测：UA 带 URL（`+https://github.com/…`）
会被回 **403**，带邮箱才 200。所以别往这条 UA 后面加链接 —— 加了就是全站 403。
三个端点共用 `REQUEST_HEADERS`，只有一处字面量。

## `announcements`：只读 `filings.recent`

submissions 响应的 `filings.recent` 是**列式数组**：`accessionNumber` / `filingDate` /
`form` / `primaryDocument` / `primaryDocDescription` / `items` / `isXBRL` 各一个等长数组，
按**数组下标**对齐。三个必需列长度不一致就是上游形状变了，折 `upstream-error`，
不悄悄截断。

- 每条 → `NewsItem`：`id = accessionNumber`、`title = form · primaryDocDescription`
  （描述为空只留 form）、`publishedAt = filingDate`（UTC 零点）、`kind: 'announcement'`、
  `source: 'SEC EDGAR'`、`url` 是原文归档（`primaryDocument` 可能带 `xsl…/` 前缀，原样拼）。
- **游标是数字偏移**：`cursor` 缺省 0；返回后 `nextCursor = offset + limit`，只有确实
  还有更多才给。`limit` 缺省 20、上限 100。
- **只取 `filings.recent`**：更早的申报在 `filings.files` 分片文件里，v1 不翻。AAPL 的
  recent 有 1008 条（最远到 2015 年），足够面板用。
- 没找到 ticker → `not-covered`（不发 submissions 请求）。

## `profile`：与东财 F10 合并

`profile` 在核心是**合并**语义：多个 provider 的段落拼成一份文档。所以本包贡献的
「公司概况」facts 段会**追加在东财 F10 之后**，不挤掉它；priority 设成 120（东财 100）
就是这个意思。

事实段 id 是 `sec:overview`，只取 submissions 的顶层字段：`name`、`cik`、
`sicDescription`、`tickers`、`exchanges`、`fiscalYearEnd`、`stateOfIncorporation`、
`category`。外加上市状态一句（text 段，`tickers` 与 `exchanges` 都为空时省略）。

**不做内部人交易 / 13F**：submissions 只给 Form 4 的索引，没有聚合好的持仓视图。
详见 `docs/provider/ROADMAP.md` §4.7 坑 ③。

## `sec:xbrl`

| 参数 | 必填 | 说明 |
|---|---|---|
| `symbol` | 是 | 美股 ticker，如 `AAPL`、`BRK.B` |
| `concept` | 是 | XBRL 概念，如 `NetIncomeLoss`、`Revenues` |
| `taxonomy` | 否 | 缺省 `us-gaap`（也可 `ifrs-full` / `dei`） |
| `limit` | 否 | 1–2000，缺省 40，取**尾部最新** N 个点 |

载荷：

```json
{
  "symbol": "AAPL",
  "cik": "0000320193",
  "tag": "NetIncomeLoss",
  "label": "Net Income (Loss) Attributable to Parent",
  "unit": "USD",
  "points": [{ "date": "2026-09-26", "value": 132175000000 }]
}
```

- `units` 里选第一个可用单位，优先 `USD` → `shares` → `USD-per-shares`，再退回上游
  第一个数组。
- `date = end`；按日期升序，同一 `end` 只留**上游顺序里最后出现**的那条（后续申报
  覆盖早期口径），最后取尾部 `limit` 条。
- 季报 / 年报混合时**原样给、不重采样**：把 10-K 的全年值与 10-Q 的单季值拼成一条
  曲线是另一种数据，取数层不该替调用方决定。

### 为什么不用 `companyfacts`

`companyfacts` 一次返回公司**全部** taxonomy 与全部概念（AAPL 实测 **3.86 MB**）。
我们的 `fetchJson` 把整个响应读进内存，而 dataset 载荷上限是 **512 KiB** —— 全量端点
既慢又必然超限。`companyconcept` 单个概念只要 51 KB（`NetIncomeLoss`）/ 2.2 KB
（`Revenues`）。`scripts/build.mjs` 里有一条自检：产物出现 `companyfacts` 就判失败。

### ticker → CIK 缓存

`company_tickers.json` 约 796 KB，只在**模块级 Map** 里缓存 24h（不落盘），并发读共用
一次请求；拉取失败不写缓存。缓存的映射表过期且刷新失败时退回旧副本 —— 它是静态清单。

SEC 的共享类代码用连字符（`BRK-B`），图表/用户习惯写点（`BRK.B`），所以查表时两种写法
互查一次。

## 失败语义

| 情况 | `announcements` / `profile` | `sec:xbrl` |
|---|---|---|
| ticker 不在映射表 | `not-covered` | `not-covered` |
| 映射表读失败 | `upstream-error`（可重试） | `upstream-error` |
| 404 / 410 | `not-covered` | `not-covered`（公司或概念不存在） |
| 429 | `rate-limited` | `rate-limited` |
| 5xx / 形状不符 | `upstream-error` | `upstream-error` |
| 参数错 | 不适用 | `bad-args`（核心折成 `bad-request`） |

详情侧所有失败都折成结果对象、不抛异常：一个 tab 失败不该让面板整块变成重试卡。

## 数据完整性

- 不下载申报正文、不解析 XBRL 文档；面板给标题 + 表单类型 + 原文链接。
- `publishedAt` 用 `filingDate`（申报日）而不是 `reportDate`（报告期结束日）。
- 缺日期或日期的行直接丢弃，不编时间。

## 安装

```bash
pnpm add dsh-invest-provider-sec
```

它是独立插件：装进 profile 后由宿主加载，不需要浏览器半。

## 许可

MIT。上游端点是公开接口，没有 SLA；使用前请遵守 SEC 的
[Web Site Privacy and Security Policy](https://www.sec.gov/privacy) 与公平访问要求
（每秒不超过 10 次请求）。
