# Changelog

## 0.1.0

- 首个版本：三个 dataset —— `shfe:futures-daily`、`shfe:option-daily`、`shfe:position-rank`。
- 上游是官网按日发布的 JSON 文件，无鉴权；`report_date` 是交易日真源。
- 上期所文件里混着上期能源（`bc` / `ec` / `lu` / `nr` / `sc`）的行，本包按品种白名单剔除，
  否则会与 `provider-ine` 重复计数。
- 丢掉三类汇总行：`PRODUCTID = 总计`、`PRODUCTCLASS = 6`（TAS）、排名里 `RANK` 为 -1 / 0 / 999。
- 期权一天 5000+ 个合约（整表约 1.5 MB），所以 `product` 必填。
- 成交额统一换算成元（上游是万元）；`limit` 截断时用 `total` 交代截断前有多少行。


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
