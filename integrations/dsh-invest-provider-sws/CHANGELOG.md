# Changelog

## 0.5.3 - 2026-12-14

- **xlsx 改由共享包提供**：SheetJS 0.20.3 移到 devDependencies，运行期改为依赖
  `dsh-invest-shared`（其中已编译进解析器）；发布清单里不再有 pnpm 11 会拒绝的
  URL 子依赖（`ERR_PNPM_EXOTIC_SUBDEP`）。

## 0.1.0 - 2026-12-05

- 首个版本：`sws:industry-history`。
- 上游是申万宏源研究所官网发布的静态 BIFF `.xls`（`StockClassifyUse_stock.xls`），
  约 1.1 MB、实测 12942 行 / 5944 只股票 / 38 个一级行业；无鉴权。
- 每行是「一只股票从计入日期起归入某个三级行业」；派生 `l1Code`（前 2 位 + `0000`）
  与 `l2Code`（前 4 位 + `00`）。
- `asOf` 取该日所属行业（计入日期不晚于 asOf 的最后一条），消除用今天的行业套历史
  的前视偏差；`code` 过滤单只，`limit` 截断时用 `total` 交代截断前有多少行。
- 官方只发代码不发中文名，载荷不编造名称。
- 日期单元格是 Excel 序列号，解析时换算；表头缺列或行不认时报 `upstream-error`，
  空表是合法空载荷。


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
