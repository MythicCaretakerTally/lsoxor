# Changelog

## Unreleased

- **新增 `chinamoney:shibor`**：最新一期 SHIBOR（8 个期限 + 较上一交易日的基点变动）。
  上游是官网静态 JSON `data/shibor/shibor.json`；历史只能在页面上导出 xlsx，本包不接。

- **新增 `chinamoney:ccpr`**：人民币汇率中间价（最新一期）。上游是官网静态 JSON
  `data/fx/ccpr.json`，25 个币种，没有历史入口。`price` 是「1 外币兑人民币」（日元行是
  100 日元），`changeBp` 取 `bpDouble`（带符号基点）；`---` 与 `isShow=false` 跳过、不写 0。
  此前 repo 里只有 ECB 的欧元参考汇率与 infoway 的外汇，没有人民币官方中间价。

## 0.1.0

- 首个版本：一个 dataset —— `chinamoney:repo-fixing`。
- 上游是中国货币网数据栏目按日发布的静态 CSV（`frr-chrt.csv` / `fdr-chrt.csv`），
  UTF-8、无鉴权、无表头，一行一个交易日。
- 参数 `kind`（FR / FDR，缺省 FR）与 `limit`（缺省 250、上限 2000）；
  载荷按日期升序，`limit` 取最近的 N 个交易日。
- 字段数、占位列、利率空值 / 非数值、日期重复都折成 `upstream-error`：
  上游格式变了要报错，不能错列。


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
