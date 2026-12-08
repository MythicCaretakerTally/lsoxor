# Changelog

## 0.1.0

- 首个版本：注册四个 dataset `bis:policy-rate` / `bis:credit-gap` / `bis:house-price` /
  `bis:reer`（BIS 政策利率、信贷/GDP 缺口、住宅价格指数、实际有效汇率）。
- 统一端点 `stats.bis.org/api/v1/data/{flow}/{key}/all?format=csv`；`lastNObservations` 显式给，
  否则上游回整段历史。
- 一个 key 下的多条序列按序列拆成 `readings`：信贷/GDP 的比率 / HP 趋势 / 缺口，房价的
  实际 / 名义指数；`readings[].id` 是上游 series key，可直接核对。
- 日频 1 小时、月/季频 6 小时的轮询下限。404（flow 改名或区域不覆盖）折 `not-covered`，
  429 折 `rate-limited`，5xx / 坏形状折 `upstream-error`。
- 旧 flow 名 `WS_CRD` / `WS_HP` / `WS_REER` 已是 404，不用。


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
