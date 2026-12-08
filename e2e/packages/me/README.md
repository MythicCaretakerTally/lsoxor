# me —— 「我的」收口页与二级页

回答的问题：**从「我的」点开一个条目，二级页的页头是不是同一套？** 四个内置
二级页（关于、诊断、自动化任务、事件提醒）都走核心 `PageHeader`：图标返回键、
同一个标题类、同一套 sticky 与底色；深色主题下页头不再白底浅字。

| 文件 | 用户轨迹 | 钉住什么 | 截图（`testInfo.outputPath`） |
|---|---|---|---|
| `01-page-header.spec.ts` | 打开投资 → 一级导航「我的」→ 依次点四个条目 | 每页都有 `.dsh-invest-page-header`、`.dsh-invest-page-back` 里的 SVG 图标、标题与列表行同名；没有自绘页头；header 计算位置是 sticky；事件提醒页有「新建事件提醒」 | `me-list.png`、`me-about.png`、`me-diagnostics.png`、`me-schedule.png`、`me-event-alerts.png` |
| 同上 | 用路由替身让 `update-check` 返回 `dsh-invest-workbench` | 关于页 hero 优先显示 workbench 名称与已装版本 | `me-workbench-hero.png` |
| 同上 | 深色主题下再走一遍 | 页头底色 = 页面栈底色，且不是白色；标题色不等于底色 | `me-dark-about.png`、`me-dark-schedule.png`、`me-dark-event-alerts.png` |
| 同上 | 390px 窄屏打开事件提醒 | 页头不横向溢出；返回键与「新建事件提醒」都在视口内 | `me-phone-event-alerts.png` |
| `02-token-plan.spec.ts` | 桌面与 390px 各走一遍：未登录进 Token Plan → 登录弹窗（网页注册链接、密码可见性）→ 登录 → 余额/模型数 → 打开宿主模型选择器 | 条目先显示「登录后可用模型」，登录后显示余额与 3 个模型；宿主选择器里出现 `dsh-invest Token Plan` 组与 `deepseek-v4-pro`；插件里没有注册表单，网页注册链接指向 `/sign-up`；390px 下条目状态 `nowrap + ellipsis` 且单行、详情页无横向溢出、登录弹窗在视口内、输入框 16px | `token-plan-login-dialog.png`、`token-plan-desktop.png`、`token-plan-models.png`、`token-plan-mobile-list.png`、`token-plan-mobile-list-signed-in.png`、`token-plan-mobile-dialog.png`、`token-plan-mobile-detail.png` |
| 同上 | 用 mock 控制端点把站点切成需要 Turnstile，刷新后提交登录 | 弹窗显示「等待浏览器完成人机验证」；打开 mock 挑战页回跳本机后自动登录，余额、模型与掩码 key 都在 | `token-plan-turnstile-form.png`、`token-plan-turnstile.png`、`token-plan-turnstile-done.png` |
| `03-list-layout.spec.ts` | 打开「我的」；再在 390px 深色下打开一次 | 列表分成两段：插件条目（Token Plan / 自动化任务 / 事件提醒 / 价格预警）在上、自带条目（设置 / 更新与关于 / 诊断与日志）在下；两段之间的可见空白 ≥20px；窄屏仍分开且不横向溢出 | `me-groups.png`、`me-groups-phone.png` |

## 跑

```bash
DSH_E2E_PATH=e2e/packages/me pnpm run e2e        # 第一次/改过 src
DSH_E2E_PATH=e2e/packages/me pnpm run e2e:run    # 已构建过
```
