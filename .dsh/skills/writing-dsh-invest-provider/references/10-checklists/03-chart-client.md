# 03 · 图表侧

适用：源不出现在图表里、标的搜不到、周期不对、K 线画不出，以及**你要往图表里加东西**
（14 个接缝、图表 provider）。

先读 `<skill_dir>/references/02-provide-data/bars.md`（数据路径）与
`<skill_dir>/references/03-provide-ui/README.md` §3（接缝）。

## 1 · 源为什么没出现在图表里

- [ ] **P0** `/dsh-invest/sources` 里有这条源，且 **venue 行**的 `id` 存在（source 行与
  venue 行是两个东西，见 `<skill_dir>/references/00-map.md` §6）。
- [ ] **P0** `assetClass` 非 crypto（或 `dynamicScreen: true`）—— 否则选择器不列它。
- [ ] **P0** venue id 只含 `[a-z0-9_.]`：Vela 的 provider 段是 `[A-Za-z0-9_.]+`，
  **`-` 会解析错**，`_` 与 `.` 没问题。
- [ ] **P0** `venue.timeframes` 非空，且是 Vela 拼法（如 `1/5/60/D/W/M`、`10s`；不限于这些）。
- [ ] **P0** `venue.caps` 里 `catalog`/`history` 与实际切面一致（客户端按它决定是否允许
  搜索/取数）。
- [ ] **P1** `venue.clock` 在：没有时钟就是 24×7，休市状态会一直显示「开市」。

## 2 · 标的与周期

- [ ] **P0** 应用里写的是裸 `VENUE:TICKER`（不要自己再造一个 provider key）。
- [ ] **P0** ticker 在 catalog / `accepts` / 向上游请求三处**逐字一致**；路由只 `trim()`，
  不 uppercase。
- [ ] **P0** ticker 做 URL 编码：`/`、`+`、`&`、空格会截断查询串。
- [ ] **P0** 手写 `VENUE:TICKER` 在**没有 catalog** 时也能出图；目录失败不阻塞 bars。
- [ ] **P1** 选择器里 `data-ticker` 是裸 ticker（自动化点击靠它）。
- [ ] **P1** `history.caps.timeframes` 里每个周期都真的能返回数据。

**路由选择**：只有「Vela 周期映射不到」才回落到 `/data/:venue/bars`；**常规与扩展时段都走
`/router/history`**。两条路都要能工作。

**每页多少根**：首次默认 **300**，渐进页 **1000**，Vela 回填会要 10001（客户端夹到 5000）。
所以 `pageSize` 不要写成一个「刚好够一屏」的数。

## 3 · 时间与时段

- [ ] **P0** 日线 `00:00 UTC`；分钟是交易所本地 bar 开盘（含 DST）。见
  `<skill_dir>/references/10-checklists/01-data-source.md` §0.3。
- [ ] **P0** `clock.timezone`/`sessions`/`holidays` 真实；A 股午休两段；美股 09:30–16:00。
- [ ] **P1** `clock.extended` 只在真的存在盘前/盘后 bar 时声明。
- [ ] **P1** 非交易时段的 `limit=2` 可以返回 `[]`；不要为了「看起来有数据」编造最后一根。
- [ ] **P1** 日线的「开市」按整天判断，不要拿 09:30–16:00 的时段轴去比 `00:00 UTC`。

## 4 · 图表接缝（`ctx.invest.chart`）

14 个注册方法，全部返回 disposer；`api.marks` 不是第 15 个（它是实例能力）。

- [ ] **P0** 每个注册都在 `ctx.effect` 里，且 disposer 真的撤销。
- [ ] **P0** 贡献 id 是 `<plugin>:<local>`（两段小写；重复 id 抛错）。
- [ ] **P0** 不 value-import 核心/Vela；行情只经 `api.market`，不要裸 `fetch`。
- [ ] **P0** **`icon` 只是注册一段命名 SVG，不可点击** —— 要按钮用 `action`。
- [ ] **P1** `panel` / `attachment` 的 `mount` 要返回清理函数；关闭/隐藏时停掉定时器。
- [ ] **P1** `layer` 没有 api（纯绘制）；别在它里面取数。
- [ ] **P1** `legendAction.run(api, indicator)` **拿得到 api**；只有 `legendCallout` 是纯数据。
- [ ] **P1** `keybinding` 的 `keys` **没有唯一性检查** —— 自己别和核心的撞（宿主默认值冲突
  会直接抛错）。
- [ ] **P1** `rank` 是纯函数（打开选择器时调用），不许联网。
- [ ] **P1** `state` 的 payload 自己带版本号；核心不提供版本字段。

## 5 · 图表 provider（`ctx.invest.charts`）

- [ ] **P1** 能在 host 侧取数就别用这个面 —— 客户端 provider 是给「数据只在浏览器里」或
  「要覆盖周期表」的。
- [ ] **P0** 裁定是**只登记 `timeframes`、不登记 `create`**（前端不直连）：`create` 有消费者，
  但用了它浏览器就会自己打交易所，代理/缓存/湖/计量全都绕过。
- [ ] **P1** `timeframes` 只是 `/sources` 元数据到达前的兜底，常规路径以 `venue.timeframes`
  为准。
- [ ] **P1** `ChartProviderRegistry` 类型**没有公开导出**：需要时从
  `InvestWorkbenchServiceLike['charts']` 间接取，或自己结构重述。
- [ ] **P1** 同一 id 重复 `register` 抛错；注册放 `ctx.effect`。

## 6 · 画面对不对（人眼这一关）

- [ ] **P0** 真实页面断言一页日线 **> 1 根**（不是只断言 200）。
- [ ] **P1** 截图自己打开看过 —— 元素可见也可能是空的、被裁的、压在遮罩下。
- [ ] **P1** 换周期、换标的、左拖回溯各点一次；只有一页数据时左拖不该看起来「坏了」。
- [ ] **P1** 失败状态有可断言的文本（不是永远转圈）。

## 7 · 症状速查

| 症状 | 先查 |
|---|---|
| 源不在选择器里 | §1 的 `assetClass` / id 含 `-` / `/sources` 里没有 venue 行 |
| 搜不到标的 | catalog 没注册或只拉了一页（`<skill_dir>/references/10-checklists/01-data-source.md` §6） |
| 点了画不出 | 目录 ticker 与 `accepts` 不一致；或 `history` 的周期不匹配 |
| 只有一根 K 线 | `<skill_dir>/references/10-checklists/01-data-source.md` §0.1 空页被当错误 |
| 左拖没历史 | `<skill_dir>/references/10-checklists/01-data-source.md` §0.2 没取尾 |
| 日期差一天 | `<skill_dir>/references/10-checklists/01-data-source.md` §0.3 日线用了本地零点 |
| 最后一根冻住 | 没有 `stream` 时要返回形成中的 bar（`<skill_dir>/references/02-provide-data/bars.md` §8） |
| 面板画了两遍 | 缺 `entrySeated`（`<skill_dir>/references/10-checklists/07-client-plugin.md` §1） |
| 面板/按钮的图标空白 | `panel.icon` / `action.icon` 要是 Vela 的图标 id（先 `chart.icon` 注册） |
| 浏览器面板自己打起了交易所 | 注册了 `create`；只该登记 `timeframes`（§5） |


---

📡 Signals: [free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
