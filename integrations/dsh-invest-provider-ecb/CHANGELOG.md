# Changelog

## Unreleased

- 新增 `ecb.fx` venue：把 ECB 每日欧元参考汇率接成可画图的标的（目录 + 日线，
  周/月由日线聚合）。目录是静态货币对白名单，交叉盘由两条欧元序列相除得到。
  这样外汇页签在没配任何 Key 时也有可选标的。

## 0.1.0

- **已知**：`ecb:hicp` 的 `ICP` 数据流已被上游停用（最新观测 2025-12），切换新 HICP flow 的跟进见 ROADMAP §10。
- 首个版本：注册三个 dataset `ecb:yield-curve` / `ecb:policy-rate` / `ecb:hicp`
  （ECB Data API，`?format=csvdata`）。
- 载荷统一成 `{ readings: [{ id, label, unit: 'percent', points: [{date, value}] }] }`：
  日频 `YYYY-MM-DD`、月频 `YYYY-MM`，值就是百分数（`3.3053` = 3.3053%）。
- `limit` 落到上游的 `lastNObservations`：不带它时 10Y 日频回整段历史（约 5 MB），
  而 dataset 载荷上限是 512 KiB。参数语义是「区间内最新的 N 个观测」。
- `FM` 的 FREQ 用 `B`（工作日）：写成 `F` 上游回 404，是这一族最常见的踩坑。
- 只取 `TIME_PERIOD` / `OBS_VALUE` 两列，且按引号拆字段 —— 上游 `TITLE_COMPL` /
  `OBS_COM` 里带逗号，`split(',')` 会让后面的列错位。
- 0 字节响应是合法的空序列（上游对「这段区间没有观测」就回空体），不是错误；
  缺列或日期形状变了才是 `upstream-error`。


---

📡 daily picks: [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
