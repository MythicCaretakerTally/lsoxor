# Changelog

## 0.1.3 - 2026-12-14

- **xlsx 改由共享包提供**：SheetJS 0.20.3 移到 devDependencies，运行期改为依赖
  `dsh-invest-shared`（其中已编译进解析器）；发布清单里不再有 pnpm 11 会拒绝的
  URL 子依赖（`ERR_PNPM_EXOTIC_SUBDEP`）。

## 0.1.0

- 首个版本：东京证券交易所（JPX）的上市名录与日线。
- 目录来自官方「上場銘柄一覧」xlsx（免 Key）；日线来自 J-Quants（需要 `JQUANTS_API_KEY`，免费档延迟 12 周）。
- 上游读按 12.5 秒摊平，429 折成 `rate-limited`。


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
