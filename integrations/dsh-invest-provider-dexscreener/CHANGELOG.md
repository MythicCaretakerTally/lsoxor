# Changelog

## 0.1.0

- 首个版本：注册 dataset `dexscreener:pairs`（DexScreener 跨链 DEX 交易对搜索）。
- 参数 `q`（必填，1–64 字符，白名单）+ `limit`（1–30，缺省 10）；`limit` 只在本地截断，
  上游搜索接口一次固定回最多 30 对。
- `priceUsd` 从字符串转 number，转不出有限数的对跳过；可选字段（24h 涨跌 / 成交额 /
  流动性 / FDV / 链接）缺失时不出键。
- 载荷按 `liquidityUsd` 降序，缺流动性排最后；空结果是 `{ query, pairs: [] }`。
- 错误映射：参数错 `bad-args`、429 `rate-limited`、5xx / 坏形状 / 出站失败 `upstream-error`。
- 轮询下限与读缓存都是 30 秒；UA 带包名与仓库地址。
- 端点非官方（社区 API），稳定性风险写在 README。


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
