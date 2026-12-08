# Changelog

## Unreleased

- 新增 `tiingo.fx` 外汇 venue：`/tiingo/fx` 的 290 个 ISO 货币对，`5m / 1h / 1d`；`us100usd` 这类指数/商品行按 base/quote 过滤。

- 目录改成官方 `supported_tickers.zip` 全量美股；不再用蓝筹种子。
- `TIINGO_API_KEY` 改走宿主凭据接缝（`ctx.invest.credentials`）：工作区 `.env`、
  启动环境、官方凭据域都能生效；此前只读 `q.credentials`（默认装配不填）与进程环境。

## 0.1.0

- 新增美股 venue `tiingo`：`1m / 5m / 15m / 30m / 1h / 1d`，不复权。
- 需要 `TIINGO_API_KEY`；包内令牌闸按免费档 50 次/小时。


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
