# Changelog

## 0.1.0

- 首个版本：注册两个 dataset。
  - `fed:h15`：美国国债常数到期收益率（H.15），11 个期限任选一个，日频百分数。
  - `fed:sofr`：SOFR / EFFR 隔夜利率（纽约联储），日频百分数。
- 统一载荷 `{ readings: [{ id, label, unit: 'percent', points: [{ date, value }] }] }`，
  一次 read 一条 reading，`points` 升序，空序列回空 `points`（不是错误）。
- H.15 的期限与列的对应从第 1 行描述解析（`at 10-year   constant maturity`），不写死列序；
  `ND` 与空串跳过；`from`/`to` 拼成 `MM/DD/YYYY`，且查询串手拼 —— ISO 日期与 `%2F`
  编码的斜杠都会让上游回 HTTP 200 + 0 字节。
- NY Fed 的 `refRates` 是倒序，翻成升序后取末尾 `limit` 个点；`{ refRates: [] }` 视为空序列。
- H.15 的 0 字节可能是上游抖动（实测遇到一次），读路径空 body 重试一次，避免空载荷被缓存一小时。
- 两个 dataset 都声明 1 小时的 `minIntervalMs` / `cacheTtlMs`，出站带 UA。


---

📡 daily picks: [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
