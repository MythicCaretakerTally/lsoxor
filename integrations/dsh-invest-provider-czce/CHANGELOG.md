# Changelog

## 0.1.0

- 首个版本：三个 dataset —— `czce:futures-daily`、`czce:option-daily`、`czce:position-rank`。
- 上游是官网按日发布的纯文本（`|` 分隔、列宽靠空格），无鉴权；标题行里的日期是交易日真源。
- **编码按字节嗅探**：2026 年的文件是 UTF-8，2017 年的同一路径是 GBK 而响应头写着
  `charset=utf-8` —— 先严格 UTF-8，失败再退 GBK。
- 数值带千分位逗号，`小计` / `合计` / 表头 / 标题行都不是数据。
- 期权比期货多三列：`DELTA` / `隐含波动率` / `行权量`（另外三家只给 Delta）。
- 期权（5000+ 合约）与排名（整表约 7800 行）都超载荷上限，所以 `product` 必填。


---

📡 Signals: [free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
