# onboarding —— 首次引导的真实页面故事

回答的问题：**一个干净的 `DSH_HOME` 里，第一次打开投资面板的人，真的会被引导吗？**

只用本地引导状态（`$DSH_HOME/invest/onboarding.json`），不需要公网与凭据。
故事通过 `rm onboarding.json` 回到「没引导过」——宿主每次读 `/onboarding` 都重读文件，
所以下一张页面刷新即生效。

| 文件 | 入口 | 钉住什么 |
|---|---|---|
| `01-first-run.spec.ts` | 右侧栏 tab（`openChart`） | tab 在 1440 只有 ~670（窄档）：首开是页面栈整页；市场可选；header 返回后刷新不再弹；390 仍是整页；「开始引导」进模板卡，点卡后要么预填 composer，要么给可复制兜底 |
| `02-left-panel-first-run.spec.ts` | 左栏 `sidebar.panellist` 的「投资」 | 中间整页 >720（宽档）时仍是 Modal 首跑弹窗；`pinToSidebar` 默认入口能看到引导；Esc 关掉后刷新再进不再弹 |
| `03-mobile-pager.spec.ts` | 右侧栏 tab（390px，`hasTouch`） | 窄档是页面栈整页（不是弹窗）：三步分页、正文上下滚动、320/横屏/平板无横向溢出 |

两个入口都要有：`01` 走 tab 席（1440 下仍是窄档 → 整页），`02` 走左栏全局面板席（中间整页，宽档 → 弹窗）。
2026-11-23 之前只有 tab 席自动弹，默认入口实际看不到引导；`02` 是那条回归的钉子。
2026-11-25 起窄档不再出 Modal，而是 `onboarding` 页面栈整页。

注意：宿主的「Get started」门与投资插件的欢迎弹窗是两个模态，`02` 只关前者
（`dismissHostGates`），不要复用 `passModalGates` —— 它会把被测的欢迎弹窗一并关掉。
