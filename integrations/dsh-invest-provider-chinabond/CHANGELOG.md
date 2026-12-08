# Changelog

## 0.1.0

- 首个版本：一个 dataset —— `chinabond:yield-curve`。
- 上游是中央结算公司官网「历史数据」页的公开查询结果（HTML 表格，UTF-8，无鉴权）。
- 一次读 `ycqx` 拿国债 / 商业银行 AAA / 中短期票据 AAA 三条曲线，也可按 `curve` 单取一条。
- 窗口限制在 365 天（日期差）内；超出在请求前折成 `bad-args`。
- 表头逐列校验；行日期必须落在请求区间内；同一 `(date, curve)` 重复是 `upstream-error`。
- 空表就是空 `rows`：中债不公布交易日历，整天缺失无法判定，不报错。


---

📡 daily picks: [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
