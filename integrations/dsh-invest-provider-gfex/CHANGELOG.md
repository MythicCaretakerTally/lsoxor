# Changelog

## 0.1.0

- 首个版本：两个 dataset —— `gfex:futures-daily`、`gfex:option-daily`。
- 上游是广期所官网「数据」栏目的日行情接口（`POST /u/interfacesWebTiDayQuotes/loadList`），
  JSON、无鉴权，但必须带 `Referer`。
- 上游行里没有交易日：`param` 回显与请求不符时抛错，不把别的日期的表当成这天。
- `小计` / `总计` 行不进载荷；非交易日返回空表，不往回找最近交易日。
- 价格为 0 折成 `null`（上游用 0 表示没有成交）；成交额从万元换算成元。
- 期权行带 `delta`；`impliedVolatility` 上游给了才出现。


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
