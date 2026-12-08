# Changelog

## Unreleased

- **`sina:option-chain` 支持点名月份与全月份**：新增 `month`（`YYYY-MM` 或 `all`，
  缺省仍是近月）。每行带 `month`，载荷新增 `months`；`all` 取前 8 个月 —— 每多一个月
  是 3 次上游请求。上游没有的月份折 `not-covered`，写法不对折 `bad-args`。

- **新增 `sina:adjust-factor`**：个股 / 基金的 qfq / hfq 因子序列。个股是比例因子
  （qfq 除、hfq 乘），基金是份额折算 + 分红；载荷用 `mode` 区分，混杂口径直接折
  `upstream-error` 而不猜。上游文件不是合法 JSON（`var x={…}` + base64 注释），本包
  按字节取回并截到配平处。北交所没有因子文件（404 → `not-covered`）。

- 新增 `sina.futures` 的 `catalog` 切面：把 `src/shared/futures.ts` 里的连续合约
  列成标的搜索的行，商品归「大宗商品」、股指/国债归「期货」。目录不联网，ticker
  就是 history 认的那个 id。
- **`sina.futures` 的 ticker 补开高低与昨收**：内盘商品与中金所股指按各自列序取
  `open/high/low/prevClose`；外盘只补 `prevClose`（开高低列序不可靠）。
- 新增 `sina.futures` venue（只有 `history`）：期货与贵金属的日线。中金所/国内商品走
  `InnerFuturesNewService.getDailyKLine`，外盘走 `GlobalFuturesService.getGlobalFuturesDailyKLine`；
  周/月由日线聚合（桶起点、首开末收、极值、量求和）。映射表在 `src/shared/futures.ts`，
  不含两只场内基金（它们的 K 线归腾讯/东财）。

## 0.1.0

- 首个版本：注册 dataset `sina:global`（上证 / 恒生 / 纳指 / 韩综 / 日经 / 布伦特 / 纽约金）。
- 只接**一个**新浪端点（`hq.sinajs.cn` 的 `list=` 批量报价），且只读数值字段：
  该端点按 GBK 返回，宿主出站口按 UTF-8 解码，中文名必然乱码；标签由界面按 `id` 写。
- 解析以 2026-11-18 的真实响应为 fixture：四种行格式（A 股指数 / 港股美股指数 /
  韩日指数 / 国际期货）分别映射；缺一格的资产进 `unavailable`，全部坏行折
  `upstream-error`。


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
