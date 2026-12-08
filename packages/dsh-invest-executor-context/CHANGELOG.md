# Changelog

## [Unreleased]

### Changed

- 交易动态不再单独注册页签；它的权益构成/持仓/待处理通过 `registerExecutorTradeSection` 挂进内置「交易详情」。
- 插件只注册一个「上下文」页签；原「动作」页内容迁移到该页，并新增「调用概览」KPI 卡。

### Removed

- 移除「上下文」页签的「上下文事件」卡片。
- 移除内置「交易详情」里由本插件追加的「交易流」。

### Added

- 「动作」页签改为卡片仪表盘：Compose、invest_action 目录、数据统计、耗时统计、
  动作事件五张卡；卡片头带 Lucide 图标，卡片内列表紧凑可展开。
- 数据统计卡：执行器可用性、调用结果、动作构成三组环形图（中心总数 + 图例联动）。
- 耗时统计卡：按动作聚合的环形图（总耗时降序，尾部合并「其他动作」），中心总耗时，图例带占比/次数/平均。
- 动作事件卡：直接列最近的 `invest_action` 调用；去掉「就绪页面」表头/底部说明，筛选移到卡片右上。
- 耗时卡：按动作聚合，支持总耗时/平均/次数/名称排序；hover 联动目录与动作事件；点击环段/图例筛动作事件；浮动 tooltip。
- 页头时间范围（全部/30 分钟/5 分钟）；动作事件按滚动位置虚拟化，支持方向键/PageUp/Home/End 与 roving tabindex。
- 卡片复制/清除筛选；每卡 loading/failed/retry 与形状骨架；环形图稳定配色、readiness 饼/图例同 key、tooltip role/aria 与实测边界避让。
- 上下文页签改用完整窗口实现（滚动锚点、测量、焦点恢复）；新增调用趋势卡、KPI delta/tooltip/点击筛选、事件搜索与按天分组、复制反馈/JSON 导出、清除全部筛选。
- 目录支持名称/调用次数/执行侧排序、命中/总数、Escape 清空、行内调用次数与反向筛选动作事件。
- 耗时卡补 16 桶时间轴，显示调用在时间上的分布。
- 调用行在动作名后带脱敏、限长的参数摘要；卡片统一 `max-height: 560px`，卡体内部滚动。
- 「动作」页签：Compose 动作按 executor 分组、`invest_action` 目录与完整定义；
  痕迹每 5 秒轮询，只留脱敏、限长的参数摘要。
- 宿主两条只读路由 `/dsh-invest/action-catalog` 与 `/dsh-invest/action-traces`；
  目录与 agent 的 `list_actions` / `view_action` 同源，痕迹是容量 200 的进程内环。

## [0.1.0] - 2026-11-22

### Added

- 首个版本:执行会话的「交易动态」页签。通过 `dsh-invest-executor-ui` 的
  `registerExecutorSessionTab` 注入,不改核心、不占宿主席位。
- 仪表盘:状态条(会话状态 / 时钟 / 读到序号 / 执行器健康)、权益与盈亏 KPI、
  权益构成条、持仓卡、待处理(审批 / 挂单 / 对账)与一条按天分组的交易流。
- 交易流由 `session.jsonl` 的 `activity` 事件投影;没有事件流时回退到收件箱、
  委托与成交。账户筛选与核心一致(空选择 = 全部),审批从不按账户过滤。
- 双语字典(zh / en),跟随宿主的 `ctx.locale`;语言服务缺席时用本包英文回退。


---

📡 Signals: [free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
