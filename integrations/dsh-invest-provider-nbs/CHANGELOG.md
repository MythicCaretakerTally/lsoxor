# Changelog

## Unreleased

- **新增 `nbs:cpi` / `nbs:ppi`**：居民消费价格与工业生产者出厂价格的月度数据，读同一
  「数据发布」列表（两页）。CPI 给全国同比 / 环比 + 城市/农村/食品/非食品/消费品/服务
  + 年初至今平均；PPI 给出厂价与购进价的同比 / 环比 + 年初至今平均。
- 下降折负数、持平为 0；CPI 的同比与环比**分开切段**（同名分项在两段里数值不同）；
  主口径缺任何一个都折 `upstream-error`，不写成 null。
- 列表页常量搬到 `shared/nbs.ts`，三个 dataset 共用（此前放在 `shared/pmi.ts`）。

## 0.1.0

- 首个版本：dataset `nbs:pmi` —— 最新一期制造业 / 非制造业 / 综合 PMI 与大中小型企业分档。
- 上游是国家统计局「数据发布」栏目里的 HTML 文章，无鉴权、无 API。
- 第一页列表没有 PMI 时读 `index_1.html`；两页都没有才报 `upstream-error`。
- 正文的 `（ PMI ）为 49.4%` 会被标签切出空格：先删掉全部空白再匹配。
- 分档兼容统计局用过的三种版式；解析不到留 `null`，三个主指标缺失则报 `upstream-error`。
- 编码先严格 UTF-8、失败再 GBK；拿原始字节自己解。


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
