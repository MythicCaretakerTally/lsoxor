# Changelog

## Unreleased

- 新增 `twelvedata.fx` 外汇 venue：`/forex_pairs` 全量货币对（约 1399 对），`1m / 5m / 15m / 30m / 1h / 1d`，契约 ticker 统一成 `EURUSD`。
- Key 解析接入 `ctx.invest.credentials`：目录与 K 线现在都能读到工作区 `.env` 与官方凭据域，不再只看启动环境。

- 目录改成 `/stocks` 全量美股普通股；不再用蓝筹种子。

## 0.1.0

- 新增美股 venue `twelvedata`：`1m / 5m / 15m / 30m / 1h / 1d`，不复权。
- 需要 `TWELVEDATA_API_KEY`；包内令牌闸按免费 Basic 8 credits/分钟。


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
