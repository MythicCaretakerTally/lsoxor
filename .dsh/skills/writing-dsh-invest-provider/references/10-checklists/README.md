# 10 · 检查清单

写第一行代码之前过一遍，交付之前再过一遍。每条都是 yes/no 问题；
**一条没勾的 P0 是 stop-ship，不是风格建议。**

| 文件 | 适用 | 什么时候用 |
|---|---|---|
| `<skill_dir>/references/10-checklists/01-data-source.md` | history / catalog / lake | 任何 K 线源；「只有一根 K 线」「往左拖没历史」「价格不对」这一族 |
| `<skill_dir>/references/10-checklists/02-manifest-lifecycle.md` | manifest、caps、注册、生命周期 | 新建 venue 或改声明能力 |
| `<skill_dir>/references/10-checklists/03-chart-client.md` | 图表发现、标的、周期、图表贡献 | 源不出现在图表里，或你要往图表里加东西 |
| `<skill_dir>/references/10-checklists/04-detail-quote-stream.md` | 资讯/公告/简况、批量报价、24h 快照、推送（含盘口与私有流） | catalog/history 之外的读面与推送面 |
| `<skill_dir>/references/10-checklists/05-execution.md` | 账户、下单、持仓、模拟盘 | 任何带 `execution` 切面的包 |
| `<skill_dir>/references/10-checklists/06-dataset-and-config.md` | dataset、providerConfig、凭据 | 榜单/资金流、要用户填 Key |
| `<skill_dir>/references/10-checklists/07-client-plugin.md` | 浏览器半：窗口/面板/自选/导航/详情页 | 你要在界面里加东西 |
| `<skill_dir>/references/10-checklists/08-packaging-and-verification.md` | 包、装进 DSH、测试、真实页面、发布 | 每一个包，提交前 |

## 怎么用

1. 先读 `<skill_dir>/references/00-map.md`（有哪些面）与 `<skill_dir>/references/01-decide.md`（选哪个面）；
   两个大场景直接进 `<skill_dir>/references/02-provide-data/README.md` /
   `<skill_dir>/references/03-provide-ui/README.md`。
2. 挑对应分类的文件。
3. 从上往下走。**P0 项先写测试**（配方通常就在条目里）——没有测试的清单项只是意见。
4. 跑 `<skill_dir>/references/10-checklists/08-packaging-and-verification.md` 里的命令。
5. code review 时用同一份清单，每条标注证据（测试名或真实页面截图）。

## 严重度

- **P0** —— 数据丢失、图表显示错误数据、源永远不出现、凭据泄漏、真单失控。停下。
- **P1** —— 某个功能静默降级（没有回填、没有时段底纹、目录少几行）。发版前修。
- **P2** —— 打磨 / 诊断。可以留作后续。

## 六条横切不变量

每一类都重复它们，因为它们咬人的地方不一样：

1. **空页是页，不是错误** —— 除非你能证明标的不存在。
2. **一页是离 `to` 最近的 bar** —— 不是窗口的头。
3. **日线是 `00:00 UTC`**（所有市场）；分钟是交易所本地 bar 开盘转 epoch ms。
4. **`limit` 是单页量，已被夹到 `pageSize`** —— 它不是总历史。
5. **没有第二条数据路径 / 缓存 / 状态** —— 出站口与宿主缓存是唯一的。
6. **200 不是证据** —— 真实页面里断言数据量：bar 数量与时间跨度、盘口档数、自选行里真的有价。
