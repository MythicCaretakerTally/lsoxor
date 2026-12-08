# dsh-invest-provider-sse

把**上交所的场内 ETF 目录与日线**注册进核心 `dsh-invest` 的微内核。

装上它，核心就多出两样东西：

```text
图表:  SSE:510050      (或 SSE:sh510050)
搜索:  沪市 ETF 目录（实测 923 只，按 `type: etf` 归到 Vela 的 ETFs 页签）
```

卸掉它，图表里就没有 `SSE`，ETF 搜索也少这一份目录 —— 不会留下一个
永远空白的价。

## 安装

```bash
pnpm add dsh-invest-provider-sse
```

然后把包内 `cordis.patch.yml` 插进 profile（`dsh.bundle.patch` 已声明）：

```yaml
- insert:
    - id: dsh-invest-provider-sse
      name: dsh-invest-provider-sse
```

## 提供什么

| 面 | 内容 |
|---|---|
| venue | `sse`，路由前缀 `/dsh-invest/data/sse` |
| 周期 | `5m / D / W / M`（5 分钟只有当日，来自 `/v1/sh1/min`；日线来自 `dayk`，周/月由日线聚合） |
| 目录 | `commonQuery.do` 的「ETF 基金列表」，一页 100 条，串行读完 |
| 复权 | 不复权（上游没有复权参数，按原始成交价返回） |
| dataset | `sse:etf-shares`（ETF 份额）；`sse:e-interaction`（上证 e 互动）；`sse:margin-trading`（两融明细）；`sse:dragon-tiger`（每日交易信息 / 沪市龙虎榜） |

`sse:dragon-tiger` 是交易所一手口径的「每日交易信息」：按**上榜原因**分小节，
每行带指标（`偏离值%` / `振幅%` / `换手率%` / `累计偏离值%`）、成交量、成交金额（万元），
再挂买入 / 卖出前五营业部；「连续三个交易日」这类小节多一个 `period`（`12.01-12.03`）。
上游没有 JSON 结构，是**按行排的纯文本**（`fileContents` 字符串数组），解析是行状态机；
非交易日 `isTradeDate=false`，`fileContents` 为 null，折 `not-covered` 后继续往回找。
参数：`date` / `ticker` / `limit`（1–200，缺省 100）。

`sse:margin-trading` 按交易日取上交所全市场两融明细：`date`（缺省从北京时间今天往回
找 5 天）、`ticker`（只看一只）、`limit`（1–100，缺省 50）。全市场视图按**融资余额降序**
截断，载荷里的 `total` 是上游自报的全市场行数（未截断）。服务端把单页压到 2000 行，
本包按 `pageHelp.total` 翻页并核对总数。**融券余额金额**（`rqylje`）上交所经常不披露，
这时是 `null` 而不是 0；非交易日回 `total = 0`，折 `not-covered` 后继续往回找。

**分钟线只有 5 分钟、只有当日**。上游 `dayk` 只提供日线；`/v1/sh1/min` 回当前交易日
的 5 分钟 OHLCV（48 根，09:35–15:00，按 bar 结束标签返回，本包换算成开始时刻）。
没有 1 分钟 OHLC，也没有历史多日的分钟线，所以本包只声明 `5m`，不声明
`1 / 15 / 30 / 60`。

代码写法：裸 6 位（`510050`）或带前缀（`sh510050` / `SH510050`）。只认沪市 ETF
代码段（`51 / 52 / 53 / 55 / 56 / 58` 开头，依据是目录里 923 条代码的实测分布）——
`600519`（沪市股票）、`159915`（深市 ETF）、`501xxx`（沪市 LOF，不在这份 ETF
目录里）都在 `accepts` 里被拒掉，不打上游。

## 数据完整性

- **目录分页**：串行读取，空页 / 短页 / 到达 `total` 才停；`total` 缺席时最多读
  `100 × 100` 条。坏行只丢那一行，分页游标仍按**原始行数**推进（用有效行数判断
  「短页」会提前停，表现是漏页）。
- **K 线列序是 `date, open, high, low, close, volume`** —— 第 3 列是最高价、第 4 列
  是最低价（东财是 `open, close, high, low`，两者不能套用）。用例钉住它。
- **日线时间戳固定为该交易日的 `00:00 UTC`**；周线落在 ISO 周的周一，月线落在
  自然月 1 日，同样是 `00:00 UTC`。
- **周/月聚合规则**：open 取桶内首根、close 取末根、high 取 max、low 取 min、
  volume 求和。规则写在 `src/host/aggregate.ts` 里，用例逐条钉住。
- **窗口裁剪**：上游一次回整段历史（实测 `510050` 5271 根、`end=100000` 被夹到
  `total`），本包按请求的 from/to/limit 裁出最后一段；不裁会把几千根画进「最近
  300 根」的图里。

## 上游的两个事实

- **必须带 `Referer: http://www.sse.com.cn/`**（目录端点不带时回的是包了一层括号的
  `{"success":"false",...}`，不是 JSON；K 线端点不带也能回，但两者同站，统一带）。
- 端点走 `http://`（`query.sse.com.cn` 与 `yunhq.sse.com.cn:32041`）：上交所的公开
  行情接口在明文端口应答，宿主的出站代理也只支持 `http://` 目标。

## 许可

MIT。上游端点是公开接口，没有 SLA；使用前请自行确认服务条款。
