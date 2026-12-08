# Changelog

## 0.1.0

- 首个版本：注册 venue `fortytwo`（42.space 事件结果代币），四个只读切面：
  `catalog`（活跃市场 × outcome）+ `history`（USDT 价格 K 线：`1s/10s/1m/3m/30m/2h/6h/12h/1d`）+
  `quote`（按市场批量当前价格，一批最多 50 个 token）+ `detail`（问题、全部结果、价格、payout、结算时间）。
- 上游是 `https://rest.ft.42.space` 的公开只读 REST API（Alpha），免认证；出站只带一个 UA。
- 不接交易：REST 只读，mint / redeem / claim 在 BNB Chain 的合约上。
- 价格按 USDT 结果代币价格原样交付；不把它当概率、不夹进 0–1、不要求价格和为 1。
- 历史窗口按 `limit` 根切，规避上游「窗口过大时抽稀」的行为；时间从秒转毫秒。
- 标的为 `<marketAddress>.<tokenId>`；token id 去前导零，地址折小写。


---

📡 daily picks: [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
