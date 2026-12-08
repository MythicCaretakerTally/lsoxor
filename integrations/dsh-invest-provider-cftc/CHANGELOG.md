# Changelog

## 0.1.0

- 首个版本：注册 dataset `cftc:cot`（CFTC 持仓报告）。
- 只接三份 futures-only 报表：`legacy`（`6dca-aqww`）、`disaggregated`（`72hh-3qpy`）、
  `tff`（`gpe5-46if`）；合并口径与补充报告不接（与期货本身不是同一份数）。
- 一页只装最新一期：同一市场名跨周会回多期，混在一起会让「本周增减」变成猜时间轴。
- 查询用 `$where` + `$select` 收窄：整周全市场约 1.8 MB，而 dataset 载荷上限 512 KiB。
- 列名映射按上游原文保留拼写错误（`noncomm_postions_spread_all`、`swap__positions_short_all`），
  由 `tests/` 钉住。


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
