# Changelog

## 0.5.3 - 2026-12-14

- **xlsx 改由共享包提供**：SheetJS 0.20.3 移到 devDependencies，运行期改为依赖
  `dsh-invest-shared`（其中已编译进解析器）；发布清单里不再有 pnpm 11 会拒绝的
  URL 子依赖（`ERR_PNPM_EXOTIC_SUBDEP`）。

- **新增 `pbc:money-supply`**：最新一期 M2 / M1 / M0 余额（万亿元）与同比。2026 年的
  「统计数据」年份页没有货币供应量栏目，所以走「新闻发布」→《金融统计数据报告》正文，
  按 `广义货币(M2)余额…万亿元，同比…%` 三个固定句式解析；缺一个口径折 `upstream-error`。

## 0.1.0

- 首个版本：`pbc:social-financing`，中国人民银行社会融资规模增量（月度，亿元）。
- 上游是官网「统计数据」栏目按月发布的 Excel 附件，三级跳取数：统计数据首页 → 年份页 →
  社会融资规模专题页 → `.xls` / `.xlsx` 直链；`binary: true` 拿字节后用 `xlsx` 解析。
- 只支持 2021 年起的现行版式；更早年份是旧版式（表头与项目名合并、附历史区），`bad-args`。
- 未发布月份整行丢弃；工作簿底部历史区按年份过滤。
- 处理 Excel 把 `2026.10` 读成浮点 `2026.1` 的月份歧义。


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
