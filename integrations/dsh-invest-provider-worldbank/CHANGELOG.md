# Changelog

## 0.6.3 - 2026-12-14

- **xlsx 改由共享包提供**：SheetJS 0.20.3 移到 devDependencies，运行期改为依赖
  `dsh-invest-shared`（其中已编译进解析器）；发布清单里不再有 pnpm 11 会拒绝的
  URL 子依赖（`ERR_PNPM_EXOTIC_SUBDEP`）。

## 0.1.0

- 首个版本：注册一个 dataset `worldbank:commodities`（World Bank Pink Sheet 商品月度价）。
- 载荷 `{ readings: [{ id, label, unit, points: [{ date: 'YYYY-MM', value }] }] }`，
  `points` 升序，空匹配回空数组（不是错误）。
- 两个页签：`prices` = 名义美元价格（`unit: 'usd'`，缺省），`indices` = 2010=100 指数
  （`unit: 'index'`）；参数 `group` / `commodity` / `from` / `to` / `limit`。
- 上游是 multi-sheet xlsx：先 GET 月度价页面用正则找 `CMO-Historical-Data-Monthly.xlsx`
  的版本化链接，找不到回退常量；`port.fetchJson({ binary: true })` 拿字节后用 SheetJS 解析。
  表头/数据分界由第一个月份单元格定位，不写死行号。
- 一次 read 最多 12 条 readings、每次只下载一次 xlsx；`minIntervalMs` / `cacheTtlMs` 都是
  6 小时（月频）。
- `…` / `...` / 空单元格视为该月没有报价，跳过不补 0；`**` 脚注（预报序列）只去星号。
- 错误映射：参数错 → `bad-args`；429 → `rate-limited`；5xx / xlsx 解析失败 / 页签或表头
  形状变化 → `upstream-error`。


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
