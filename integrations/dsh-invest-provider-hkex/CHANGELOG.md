# Changelog

## Unreleased

- **新增 `hkex:southbound`**：与 `hkex:northbound` 读同一个日度文件，取里面两块
  `* Southbound`。汇总表比北向多买入/卖出分项与笔数，单位是**港元**（上游百万元）；
  十大活跃股是绝对金额、六列（多买/卖两列）。两张表不合并 —— 币种与分项都不同。

## 0.1.0

- 首个版本：一个 dataset —— `hkex:northbound`。
- 上游是港交所官网按日发布的静态文件（`/chi/csm/DailyStat/data_tab_daily_YYYYMMDDc.js`），
  内容是 `tabData = [ ... ]` 的 **JS 字面量**，不是 JSON；本包剥壳后按 JSON 解析。
- 只取 `* Northbound`（沪股通 / 深股通）两块；`market` 保留上游原文。
- 非交易日的两种表现（404 的 HTML、`tradingDay = 0` 的占位文件）都折成「没有数据」，
  继续往回找，最多 5 个自然日。
- 成交额统一换算成元（上游汇总表是百万元，活跃股表是元）。
- `DQB` 的 `999,999,999` 占位（额度余额高于 30%、不再披露）不进载荷。
