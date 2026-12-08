# Changelog

## 0.1.0

- 首个版本：三个 dataset —— `cffex:futures-daily`、`cffex:option-daily`、`cffex:position-rank`。
- 上游是官网按日发布的静态 CSV（`/fzjy/mrhq/` 与 `/sj/ccpm/`），GBK 编码，无鉴权。
- 期货与期权在**同一个** CSV 里，靠合约代码形状拆分；`小计` 行不进载荷。
- 不填 `date` 时从今天往回找 14 天（含周末/长假），载荷带实际交易日。
- 成交额统一换算成元（上游是万元）；`limit` 截断时用 `total` 交代截断前有多少行。
- 排名一行摊成三个口径（成交量 / 持买单 / 持卖单）：三组第 N 名不是同一个会员。


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
