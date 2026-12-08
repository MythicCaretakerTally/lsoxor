# schedule —— 事件提醒与价格预警

回答的问题:**从「我的」点开事件提醒或价格预警,用户能看清下一次什么时候跑、跑没跑成、命中没有吗?**
事件提醒列表是发车板;点一行压栈进详情页(含执行历史与命中),新建/编辑是另一页。价格预警是独立列表/详情/编辑器,命中靠 mux 推送或轮询进入。

| 文件 | 用户轨迹 | 钉住什么 | 截图（`testInfo.outputPath`） |
|---|---|---|---|
| `01-create-and-inspect.spec.ts` | 空态 → 新建事件提醒 → 详情页立即执行 → 命中并投递到 agent 会话 → 暂停 | 空态有可读出路;执行后历史多一条;命中带目标投递结果与消息 id;暂停后徽章变 Paused | `event-alert-empty.png`、`schedule-board.png`、`schedule-detail.png` |
| `02-dark-and-phone.spec.ts` | 深色建事件提醒 → 详情跑一次 → 面板全屏 → 390px → 回列表 → 从详情进编辑器 | 详情页有执行历史;全屏时内容有宽度上限;390px 下详情/编辑都是独立整页,不横向溢出 | `event-alert-dark-detail.png`、`event-alert-wide.png`、`event-alert-phone-detail.png`、`schedule-phone-board.png`、`schedule-phone-form.png` |
| `03-form-validation.spec.ts` | 事件提醒空白表单保存 → 坏节奏保存 → 取消 | 校验错误留在表单里(`.dsh-invest-schedule-form-error`);事件字段(查询/节奏/回看/来源/关键词/prompt/投递)都在;取消回列表 | `schedule-form-error.png`、`schedule-form-bad-cadence.png` |
| `04-timing-kinds.spec.ts` | 新建事件提醒填节奏/回看/来源/判定/投递 → 保存 → 编辑回填 | 结构化字段保存后回填;详情用可读文案 | `schedule-form-event.png`、`schedule-detail-event.png` |
| `05-price-alert.spec.ts` | 空态 → 新建 `BTCUSDT` 上破 100 → 假行情 101 穿线 → 列表/详情出现命中与 toast → 首页「消息」看到同一条 outbox 消息 → 暂停 | 5 秒内出现「最近触发 101」证明走 mux 推送而不是 10 秒轮询;全局 toast 弹出;outbox 列表行含规则标题与 `BTCUSDT`,未读徽标可见;暂停后详情显示 Paused | `price-alert-empty.png`、`price-alert-picker.png`、`price-alert-list.png`、`price-alert-toast.png`、`outbox-list.png`、`outbox-list-dark.png`、`price-alert-detail.png` |

## 跑

```bash
DSH_E2E_PATH=e2e/packages/schedule pnpm run e2e        # 第一次/改过 src
DSH_E2E_PATH=e2e/packages/schedule pnpm run e2e:run    # 已构建过
```

页面栈切换时宿主会短暂同时挂新旧两棵页面树;套件里的 surface 都取 `.last()`,截图前等
页面退场(约 450ms)。
