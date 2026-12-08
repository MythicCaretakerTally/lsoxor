# Changelog

## 0.1.0

- 首个版本：注册 dataset `forex-factory:calendar`（Forex Factory 本周财经日历）。
- 参数：`impact`（`all` / `low` / `medium` / `high`，忽略大小写）、`country`（三位代码或
  `all`）、`limit`（1–200，缺省 100）。
- 载荷按 `date` 升序；`weekOf` 取导出覆盖的第一天（上游没有周标识，也没有周参数）。
- 上游重复下载回 429：`minIntervalMs` 与 `cacheTtlMs` 都是 15 分钟，包内另做 15 分钟
  TTL + 单飞的整份响应缓存（URL 不带参数，一份响应服务所有参数组合）。
- `impact` 保留上游原文：本周导出里除 Low / Medium / High 外还有 `Holiday`；
  `impact` 参数只过滤前三档，`all` 才带出 `Holiday`。
- `forecast` / `previous` 是上游文本，空串折成缺字段。


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
