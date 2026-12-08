# platform —— 跨平台烟测

这个套件在三个平台的矩阵里都跑，回答「投资面板在桌面系统上都能打开、工作区
路径按当前平台处理」。

| 故事 | 平台 | 断言 |
|---|---|---|
| **US-117 跨平台投资面板与工作区**（`01-invest-panel.spec.ts`） | Linux / macOS / Windows | 工作区是当前平台的绝对路径；投资面板打开、一级导航齐全 |
| **US-116 Windows 盘符工作区的执行会话**（`02-windows-paths.win.spec.ts`） | 只在 Windows | 盘符工作区下新建 paper 执行会话，`session.sqlite` 落在该工作区 |

其它完整套件（`packages/`、`integrations/`）默认只在 Linux 跑；逐套件确认在
macOS / Windows 上也稳定后，再到 [`.github/workflows/e2e.yml`](../../.github/workflows/e2e.yml)
的 `SUITES` 里把它的 `platforms` 加上去。
