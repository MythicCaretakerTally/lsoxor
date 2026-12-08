# Changelog

## 0.1.0

- 首个版本：印度国家证券交易所（NSE）的上市名录、日线与收盘快照。
- 目录来自官方名录文件；日线逐日读取全市场收盘文件并按日期缓存；快照取最近一个交易日。
- 免 API Key；上游读按 200 毫秒摊平、最多 4 个并发，429 折成 `rate-limited`。


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
