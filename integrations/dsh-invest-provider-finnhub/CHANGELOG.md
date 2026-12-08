# Changelog

## 0.2.0

- venue 扩到三个：`finnhub`（美股）、`finnhub.forex`、`finnhub.crypto`。
- dataset 扩到 107 个，覆盖 Finnhub 的 117 个 REST 端点；新增
  `finnhub.download_filing` 动作与三个 venue 的 `trades` 推送。
- 新增 `Config.plan`（free / basic / premium）与按档位的令牌闸。
- 新增 `tests/endpoints.spec.ts`：覆盖表与已注册 dataset 一一对应。

## 0.1.0

- 新增美股 venue `finnhub`：全量目录、分钟 / 日线（周 / 月由日线聚合）、批量报价、
  个股新闻与公司简况。
- 新增四个 dataset：`finnhub:earnings-surprises`、`finnhub:recommendation`、
  `finnhub:insider-transactions`、`finnhub:company-metrics`。
- 需要 `FINNHUB_API_KEY`；包内令牌闸按免费档 60 次/分钟。K 线需要付费档。


---

📡 daily picks: [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
