# Changelog

## 0.1.0

- 首个版本：注册两个 dataset —— `blockchain-com:stats`（链上统计快照）与
  `blockchain-com:chart`（五个图表的按日序列），都来自 `api.blockchain.info`，免 Key。
- `stats` 的 `mempoolSize` 由 `charts/mempool-size` 的最后一点补齐；那条补丁失败只省略
  该键，不影响统计本体。
- `timespan=1month` 上游回 404（`1months` 才是 200），对外保留 `1month` 这个名字、
  请求时换成上游认的写法；`tests/` 钉住这条映射。
- 不换算任何单位：`hashRate` 是上游 `hash_rate` 原值（实测口径 GH/s）、`totalBtc` 是
  上游 `totalbc` 原值（聪），图表单位取上游 `unit` 原文。
- 错误分类：参数错 `bad-args`、429 `rate-limited`、`chart` 404/坏形状 `not-covered`、
  5xx `upstream-error`、空 `values` 合法空序列。
- 轮询下限与缓存 TTL：`stats` 5 分钟、`chart` 1 小时。


---

📡 daily picks: [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
