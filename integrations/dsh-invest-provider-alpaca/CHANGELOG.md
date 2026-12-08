# Changelog

## Unreleased

- 新增 Alpaca 原生交易执行器：官方 Paper Trading（testnet）与 live 两个模式，REST 下单/查单/撤单、账户与持仓快照、exchange adapter 探针、私有 `trade_updates` 推送；保留本地 paper。

- 目录改成 `/v2/assets` 全量美股（active `us_equity`），live 失败回落 paper；不再用蓝筹种子。

## 0.1.0

- 新增美股 venue `alpaca`：`1m / 5m / 15m / 30m / 1h / 1d`，不复权。
- 需要 `APCA_API_KEY_ID` + `APCA_API_SECRET_KEY`；免费档走 IEX。


---

📡 Signals: [free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
