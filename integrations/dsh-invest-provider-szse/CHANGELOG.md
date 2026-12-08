# Changelog

## [Unreleased]

- **新增 `szse:trading-calendar`**：深交所官网 `monthList` 的整月交易日历，逐日
  `isOpen`（`jybz=1` 开市）。参数 `month`（`YYYY-MM`，缺省北京时间当月）。
  空 `data` = 该月尚未公布（`not-covered`）；行数少于当月天数不报错，用 `complete`
  标出。此前 A 股日历只有 `tencent` 的 `holidays.json` + 人工跑脚本，2027 年官方发布后
  无需再跑脚本也能读。

- **湖日历补齐 1990–2023 的沪深休市日（由指数日线反推），周末从 1990 生成到 2030**：全历史回填不会再在
  1990 年代以来的国庆/春节窗口上对每个标的取一次空页；湖驱动与 `lake.caps.calendars`
  都显式提供这份日历。

## Unreleased

- **目录抓取容错**：`429` / `5xx` / 网络超时按退避重试（默认每页两次）；后续页
  重试用尽后返回已抓到的部分并 `warn`（首页仍显式失败）。`4xx`（除 429）与解析
  错误不重试、不降级。

## 0.2.0 - 2026-11-16

- 增加 `locale/en.json` 与 `locale/zh.json`:插件页「包含的组件」里这一行的开关标题与
  说明改成可读文案(缺元数据时 DSH 会回退成包名)。

- 声明 A 股交易时钟（`Asia/Shanghai`，09:30–11:30 / 13:00–15:00）；并声明 2026 年沪深交易所休市日。


## 0.1.0

- 首个版本：注册 venue `szse`（深交所 ETF）。
- 目录：深交所「ETF列表」（`CATALOGID=1945`），77 页 / 约 770 只串行读完，
  按 `type: etf` 上报；单元格 HTML 取代码与简称，坏行只丢那一行。
- K 线：深交所 `getHistoryData`（`cycleType=32` 日线），时间戳为该交易日
  `00:00 UTC`；周/月由日线按 ISO 周 / 自然月聚合。
- 形状不对的 ticker（沪市股票/ETF、深市 LOF）在请求前折成 `not-covered`，不打上游。
- 没有分钟线、没有 WebSocket 推送：`timeframes` 只声明 `D/W/M`。


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
