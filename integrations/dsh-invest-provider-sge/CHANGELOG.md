# Changelog

## 0.1.0

- 首个版本：一个 dataset —— `sge:spot`（上海黄金交易所金 / 银现货日线）。
- 上游是官网图表页的公开 JSON 端点（`POST /graph/Dailyhq`，表单 `instid=`，必须带 `Referer`），无鉴权。
- 响应列序是 `[date, open, close, low, high]`，不是 OHLC；载荷按 `{ date, open, high, low, close }` 输出，
  按日期升序。
- 无成交日上游整行为 0，剔除；代码不存在时同样回全 0，剔除后是空表。
- `limit` 取最近 N 个交易日（缺省 250，范围 1–2000）。
- 单位按合约族声明：金 / 铂元/克，白银（`Ag…`）元/千克。实测少数日子 close 落在 low/high 之外，原样保留。
