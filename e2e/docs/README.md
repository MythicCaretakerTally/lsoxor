# docs —— 文档配图

每个 `NN-<slug>.spec.ts` 对应 `apps/docs/content/` 的同名页面，跑一遍真实 DSH 页面，把截图写到：

- 本次运行：`artifacts/e2e/results-<RUN_ID>/docs-.../NN-<slug>.png`
- 文档资产：`apps/docs/content/_screenshots/NN-<slug>.png`

正文用 `./_screenshots/NN-<slug>.png` 引用，Blume 构建时会压成 WebP。编号和页面一一对应，不要重排。

取景：在**全屏**投资面板里拍（右栏默认只占半窗，另一半是空的聊天区），并按界面裁切到
`.dsh-invest-app` / 设置对话框 / 详情面板。图表、自选、策略、首页与一级导航另有
`--medium.png`（1024px）与 `--narrow.png`（390px）两档，正文用 `<Columns cols={2}>` 并排展示。

文档套件的隔离 profile 只装 `dsh-invest-workbench`（用户真实装法），插件页拍的是
workbench 的详情页与组件列表，不是核心包 `dsh-invest` 的详情页。

`apps/docs/scripts/check-screenshots.mjs` 核对 spec / 页面 / 图片三方对齐；首页两篇
（`01` / `15`）的东财卡片源不可达时先 `test.skip`，恢复后去掉跳过即可重拍。

| spec | 页面 | 截什么 |
| --- | --- | --- |
| `01-quickstart` | `index.mdx` | 投资首页 |
| `02-data-sources` | `data-sources.mdx` | 提供商配置与掩码字段 |
| `03-charts` | `charts.mdx` | 图表页 |
| `04-watchlist` | `watchlist.mdx` | 自选表与详情 |
| `05-trading` | `trading.mdx` | 策略页 |
| `06-faq` | `faq.mdx` | 插件页 |
| `07-extend` | `extend.mdx` | 插件页组件 |
| `08-provider-manifest` | `provider-manifest.mdx` | 提供商配置字段 |
| `09-provider-catalog-history` | `provider-catalog-history.mdx` | 标的搜索 |
| `10-provider-snapshot-detail` | `provider-snapshot-detail.mdx` | 标的详情 |
| `11-provider-streams` | `provider-streams.mdx` | 自选实时状态 |
| `12-provider-execution` | `provider-execution.mdx` | 设置 → 交易账户 |
| `13-provider-lake` | `provider-lake.mdx` | Paper trading 数据台账 |
| `14-chart-provider` | `chart-provider.mdx` | 图表顶栏 |
| `15-page-tabs` | `page-tabs.mdx` | 投资导航 |
| `16-testing` | `testing.mdx` | 插件与组件状态 |
| `17-publishing` | `publishing.mdx` | 版本与发布通道 |
| `18-venues` | `venues.mdx` | 提供商列表 |
| `19-provider-manifest-fields` | `provider-manifest-fields.mdx` | provider 字段 |
| `20-actions` | `actions.mdx` | 策略页动作入口 |
| `21-http-routes` | `http-routes.mdx` | 插件页版本与入口 |
| `22-config` | `config.mdx` | 设置 → 通用 |
| `23-workspace` | `workspace.mdx` | 投资首页：一级导航与发现页 |
| `24-automation` | `automation.mdx` | 我的：事件提醒、价格预警与自动化任务入口 |

## 跑

```bash
DSH_E2E_PATH=e2e/docs pnpm run e2e          # 先构建，再跑
DSH_E2E_PATH=e2e/docs pnpm run e2e:run      # 已构建过，只重拍
```

需要 `dsh` 在 PATH、本机 Chrome、公网行情。套件和其它 e2e 一样串行；它会把图写回工作区，这是**文档资产**，不是普通失败证据，所以允许提交。
