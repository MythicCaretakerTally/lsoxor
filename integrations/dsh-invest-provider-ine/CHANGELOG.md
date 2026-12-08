# Changelog

## 0.1.0

- 首个版本：三个 dataset —— `ine:futures-daily`、`ine:option-daily`、`ine:position-rank`。
- 上游是官网按日发布的 JSON 文件（与上期所同一套格式、不同主机），无鉴权；
  `report_date` 是交易日真源。
- 上期能源的文件里混着上期所品种，本包按 `bc` / `ec` / `lu` / `nr` / `sc` 白名单保留，
  其余剔除（另一半归 `provider-shfe`），否则两家会重复计数。
- 丢掉汇总行：`PRODUCTID = 总计`、`PRODUCTCLASS = 6`（TAS）、排名里 `RANK` 为 -1 / 0 / 999。
- 成交额统一换算成元（上游是万元）；`limit` 截断时用 `total` 交代截断前有多少行。
- 已知覆盖：上期能源的持仓排名只覆盖部分品种（2026-11-27 的 `pm` 文件里只有 `lu` / `nr`
  等 5 个合约，没有原油 `sc`），载荷如实反映，不做补齐。


---

📡 daily picks: [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
