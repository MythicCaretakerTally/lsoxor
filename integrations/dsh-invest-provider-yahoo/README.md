# dsh-invest-provider-yahoo

Yahoo Finance 的分钟与日线 K 线，免 Key；另带一份静态全量目录供选择器搜索。

| venue | 市场 | 标的写法 | 时钟 |
|---|---|---|---|
| `yahoo.us` | 美股 | `AAPL` / `BRK-B` | America/New_York |
| `yahoo.hk` | 港股 | `0700.HK`（4 位） | Asia/Hong_Kong |
| `yahoo.cn` | A 股 | `600519.SS` / `000001.SZ` | Asia/Shanghai |
| `yahoo.jp` | 日股 | `7203.JP` / `7203.T` | Asia/Tokyo |
| `yahoo.kr` | 韩股 | `005930.KS` / `005930.KQ` | Asia/Seoul |
| `yahoo.tw` | 台股 | `2330.TW` / `6488.TWO` | Asia/Taipei |
| `yahoo.in` | 印度股 | `INFY.IN` / `INFY.NS` / `500325.BO` | Asia/Kolkata |
| `yahoo.index` | 美股指数 | `^GSPC` / `^DJI` / `^IXIC` | America/New_York |
| `yahoo.index.world` | 全球指数 | `N225.JP` / `HSI.HK` / `FTSE.UK` / `GDAXI.DE` / `FCHI.FR` | 后缀分派（JP / HK / UK / DE / FR / US） |

周期：`1m / 5m / 15m / 30m / 1h / 1d`。不复权。

同时接受仓库其它源的写法：`hk00700` → `0700.HK`，`sh600519` → `600519.SS`，
`sz000001` → `000001.SZ`，`7203.JP` → `7203.T`，`INFY.IN` → `INFY.NS`。

## 目录

上游没有可用的目录端点，选择器里的候选来自写死的名单：美股/港股/A 股来自
`src/host/seed.generated.ts`（7061 / 2824 / 5224 行），日股/韩股/台股/印度股各先给
5 只蓝筹；美股指数与全球指数也各有一份静态种子（`^GSPC`；`N225.JP` / `HSI.HK` 等）。
目录只影响
「能搜到哪些标的」，不影响行情：手写 `VENUE:TICKER` 仍可访问名单之外的标的。名单
更新时重新生成该文件。

全球指数 ticker 必须带地区后缀，后缀同时决定交易时段；Yahoo 符号里的 `^` 由本包
补上（`HSCEI.HK` 映射到 Yahoo 的 `^HSCE`）。

## 限制

- **非官方接口**：`query1.finance.yahoo.com/v8/finance/chart` 没有公开文档与 SLA，按 IP 限流；请求必须带浏览器 UA（不带实测直接 429）。使用前请自行确认其条款。
- **保留期**：`1m` 约 7 天，`5m–1h` 约 60 天，日线不限。超出保留期的窗口返回空页，不会报错。
- **没有详情/盘口**：只有 K 线切面，没有详情页数据与盘口。
- **不支持北交所**（`920xxx` 会得到 `not-covered`）。
- **港股/日股/韩股/台股/印度股没有本地假期表**：只按周末休市，假期当天时钟仍显示开市。
- 数据可能有延迟，不适合高频决策。
