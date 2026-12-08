# Changelog

## Unreleased

- 目录改成 `/v3/reference/tickers` 全量美股（游标翻页、令牌闸）；不再用蓝筹种子。

## 0.1.0

- 新增美股 venue `polygon`：`1m / 5m / 15m / 30m / 1h / 1d`，不复权。
- 需要 `POLYGON_API_KEY`；包内令牌闸按免费档 5 次/分钟。
