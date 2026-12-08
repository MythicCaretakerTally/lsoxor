# Changelog

## 0.1.0

- 首个版本：注册 detail-only venue `sec`，提供**申报** section
  （`announcements`，`sec:detail`）与**公司概况** section（`profile`）。
- 公告只读 `data.sec.gov/submissions` 的 `filings.recent` 列式数组：`id = accession`、
  标题 `<form> · <primaryDocDescription>`、原文链接指向 EDGAR 归档；游标是数字偏移，
  每页缺省 20、上限 100。更早的申报在 `filings.files` 里，v1 不翻。
- 公司概况取 submissions 顶层字段折成一段 facts（`sec:overview`）+ 一句上市状态；
  走核心 `profile` 的**合并**语义，追加在东财 F10 之后。不做内部人交易 / 13F
  （上游没有聚合视图）。
- 新增 dataset `sec:xbrl`：按 `symbol` + `concept`（+ `taxonomy` / `limit`）读
  `companyconcept`，`date = end`、升序、同 end 留最后、取尾部 `limit` 条；
  季报/年报混合时原样给，不重采样。轮询与读缓存各 1 小时。
- **不接 `companyfacts` 全量**（AAPL 实测 3.86 MB，dataset 载荷上限 512 KiB）；
  `scripts/build.mjs` 有产物自检。
- ticker → CIK 映射表进程内缓存 24h（模块级 Map，不落盘）；共享类代码的
  `BRK.B` / `BRK-B` 两种写法互查。
- 出站 UA 固定带联系邮箱：SEC 对带 URL 的 UA 回 403。


---

📡 Signals: [free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
