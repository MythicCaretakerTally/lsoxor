# Changelog

## 0.1.0

- 首个版本：注册 dataset `openfigi:map`（OpenFIGI 证券标识映射）。
- 参数 `idType`（`TICKER` / `ISIN` / `CUSIP` / `SEDOL` / `FIGI`，缺省 `TICKER`）、
  `idValue`（必填，1–32 字符，转大写）、`exchCode`（可选，1–8 位）、`limit`
  （1–30，缺省 10，只在本地截断）。
- 对外类型翻成上游 wire 值：`ISIN` → `ID_ISIN`、`CUSIP` → `ID_CUSIP`、
  `SEDOL` → `ID_SEDOL`、`FIGI` → `ID_BB_GLOBAL`（上游只认这五个）。
- 上游写着 `error`、实测挂在 `warning` 键上的 `No identifier found.` 都折成空
  `matches`，不是错误；空批 `[]` 同理。
- 错误映射：参数错 `bad-args`、上游 400（请求体不是数组）`bad-args`、429
  `rate-limited`、5xx / 坏形状 / 逐项报错 `upstream-error`。
- 轮询下限与读缓存都是 1 小时（免 Key 配额 25 次/分）；一次 read 只发一个查询。
- 载荷只投影 FIGI / 名称 / ticker / 交易所 / 证券类型 / 板块（+ 可选描述），
  `compositeFIGI` / `shareClassFIGI` / `securityType2` 刻意不收。


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
