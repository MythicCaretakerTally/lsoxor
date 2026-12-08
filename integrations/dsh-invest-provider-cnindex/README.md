# dsh-invest-provider-cnindex

把**中证/国证官方指数成分与估值**注册成核心的 dataset：

| dataset | 内容 |
|---|---|
| `cnindex:csi-constituents` | 中证官方 `cons.xls` + `closeweight.xls`，含权重 |
| `cnindex:cni-constituents` | 国证 `download-history`，含权重 |
| `cnindex:index-valuation` | 中证 `indicator.xls`，PE1/PE2 与股息率1/2 |

## 为什么是 dataset

成分与估值是「一份官方文件 = 一个快照」，没有标的轴也没有周期；它们不是 venue
的 history 面。行情页的「成分股」tab 按指数代码订阅，失败时回退到东财/交易所等
来源。

## 文件格式

- 中证：BIFF8 `.xls`；`cons` 与 `closeweight` 是两份文件，按成分代码合并权重。
- 国证：OOXML `.xlsx`（文件后缀是 `.xls`，内容按 ZIP 头判断）。
- 两者都用 SheetJS `xlsx`（0.20.3，由 `dsh-invest-shared` 提供）在 host 半解析；
  本包不打包解析器。

## 失败语义

- 404/410 → `not-covered`（这个指数不在该家覆盖范围，让 tab 回退）
- 429 → `rate-limited`
- 文件在但表头/字段变了 → `upstream-error`（绝不截断成“部分成分”）
- 空表 → 合法空表

## 缓存

`minIntervalMs = 1h`，`cacheTtlMs = 6h`；官方文件是日/月末快照，不参与行情轮询。

## 许可

MIT。SheetJS 许可见 `THIRD-PARTY-NOTICES.md`。
