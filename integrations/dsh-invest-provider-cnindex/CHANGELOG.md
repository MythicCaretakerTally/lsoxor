# Changelog

## 0.6.3 - 2026-12-14

- **xlsx 改由共享包提供**：SheetJS 0.20.3 移到 devDependencies，运行期改为依赖
  `dsh-invest-shared`（其中已编译进解析器）；发布清单里不再有 pnpm 11 会拒绝的
  URL 子依赖（`ERR_PNPM_EXOTIC_SUBDEP`）。

- `cnindex:index-valuation` 的载荷改成行情页 `market:index-valuation` 的归一形状
  （`market: 'cn'` + 官方专有字段），并注册为这个场景的免凭据候选；无 Token 时
  估值卡由官方文件兜底。

## 0.1.0 - 2026-11-20

- 首个版本：`cnindex:csi-constituents` / `cnindex:cni-constituents` /
  `cnindex:index-valuation`。读取中证 BIFF8 xls 与国证 OOXML xlsx 官方文件；
  结构不认时返回 `upstream-error`，不截断成部分名单。
