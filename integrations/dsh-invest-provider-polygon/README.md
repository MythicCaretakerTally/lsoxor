# dsh-invest-provider-polygon

Polygon 的美股分钟与日线 K 线。

| venue | 市场 | 标的写法 | 周期 |
|---|---|---|---|
| `polygon` | 美股 | `AAPL` / `BRK.B` | `1m / 5m / 15m / 30m / 1h / 1d` |

## 配置

只要一个 Key：`POLYGON_API_KEY`。解析顺序：工作区凭据（`q.credentials`）→ 启动环境。
本包**没有**插件配置表单。

## 目录

全量美股目录：`/v3/reference/tickers?market=stocks&active=true` 游标翻页。
免费档 5 次/分钟装不下全量（约 12 页），令牌闸会如实报限速；付费 Key 才能读完。

## 限制

- 免费档 **Basic**：5 次/分钟、2 年历史、无实时。包内有一个令牌闸：额度用完时最多等 5 秒，
  之后抛 `rate-limited`。
- 免费档之外的历史窗口返回空页（不是错误）。
- 不复权：请求 `adjusted=false`。
- 只有美股，没有详情/盘口。
- Key 无效或无权限（401/403）会显示为 `not-covered`，文案指向 Key。
