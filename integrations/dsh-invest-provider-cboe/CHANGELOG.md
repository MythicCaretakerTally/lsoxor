# Changelog

## Unreleased

- 新增静态 `catalog` 切面：直接从 `SYMBOLS` / `INDEX_LABEL` 生成六个指数，让
  `cboe:VIX` 等代码进入标的搜索与图表选择器。上游没有目录端点，这是白名单种子
  而不是全市场。

## 0.1.0

- 首个版本：注册 history-only venue `cboe`（指数日线）与 dataset `cboe:vix`（最新截面）。
- 上游是 `cdn-api.cboe.com` 的静态 CSV；用最终主机，避开 `cdn.cboe.com` 的 307。
- 只接 VIX / VIX9D / VIX1D / VIX3M / VVIX / SKEW 六个已探活的指数，其余 `not-covered`。
- 只声明日线：上游只有日终 OHLC，没有分钟序列。
- 认两种表头：VIX 一族是 `DATE,OPEN,HIGH,LOW,CLOSE`，VVIX / SKEW 只有 `DATE,<SYMBOL>`
  （四个价格都取收盘价，不编造日内振幅）。
- 分页在本地做：升序 → 去重留最后 → 裁 `[from, to]` → 取尾部 `limit` 根。
- `cboe:vix` 只读三份文件，给最新收盘与 1 / 5 / 20 个交易日的绝对变化；1 小时下限。


---

📡 Signals: [free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
