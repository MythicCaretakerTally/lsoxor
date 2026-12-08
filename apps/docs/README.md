# dsh-invest-docs

`dsh-invest` 的公开文档站，Blume + Astro 静态构建，产物推到 `docs` 分支由 GitHub Pages 发布。

## 本地命令

```bash
pnpm --filter dsh-invest-docs dev          # 热更新
pnpm --filter dsh-invest-docs build        # 构建到 apps/docs/dist
pnpm --filter dsh-invest-docs validate     # 站内链接、锚点、资源检查
pnpm --filter dsh-invest-docs audit        # 构建产物的 SEO / 健康检查
pnpm --filter dsh-invest-docs gen:reference
pnpm --filter dsh-invest-docs check:reference
```

`blume` 是唯一直接依赖，版本精确锁在 `2.2.7`。不要在这里建第二份 lockfile；workspace 根目录的 `pnpm-lock.yaml` 是唯一锁文件。

`gen:reference` 会导入 provider 的 manifest；manifest 的运行期依赖（如 `dsh-invest-shared`）从各包的 `lib/` 解析。干净 checkout 先跑 `pnpm run build:all`；`docs` workflow 也是先构建再检查 reference。

## 目录

```text
apps/docs/
  blume.config.ts        标题、content、deployment
  content/
    index.mdx            快速开始；站点首页就是这一页
    workspace.mdx        用户向：工作台总览（首页、行情、资产、策略、我的）
    data-sources.mdx     用户向：数据源
    charts.mdx           用户向：图表
    watchlist.mdx        用户向：自选
    trading.mdx          用户向：交易
    automation.mdx       用户向：触发器、事件提醒、价格预警与定时任务
    faq.mdx              用户向：常见问题
    extend.mdx           开发者向：扩展点
    provider-*.mdx       开发者向：各切面
    chart-provider.mdx   开发者向：图表接缝
    page-tabs.mdx        开发者向：页面 / tab
    testing.mdx          开发者向：测试
    publishing.mdx       开发者向：发布
    venues.mdx           生成：Venue 清单
    provider-manifest-fields.mdx 生成：VenueManifest 字段
    actions.mdx          生成：动作清单
    http-routes.mdx      生成：HTTP 路由
    config.mdx           生成：配置字段
  scripts/gen-reference.mjs
  dist/                  构建产物（gitignore）
```

站点是**一层**：没有 `guide` / `develop` / `reference` 文件夹，没有 tab，没有二级路由，也没有 redirects。首页 `/` 直接渲染 `content/index.mdx`（快速开始）。左侧栏是手写的七组：开始 / 工作台 / 数据 / 扩展 / 工程 / 参考 / 关于，配置在 `blume.config.ts` 的 `navigation.sidebar`。

下方五个 `.mdx` 在 `content/` 根目录，由 `gen-reference.mjs` 生成，页首带生成标记，**不要手改**：

```text
venues.mdx
provider-manifest-fields.mdx
actions.mdx
http-routes.mdx
config.mdx
```

## 截图

`e2e/docs/` 每篇 md 一个 spec，文件编号与 `content/_screenshots/` 下的图一致。图同时写进本次 e2e 产物和内容目录，正文用相对路径引用：

```mdx
<Frame caption="...">
  ![...](./content/_screenshots/03-charts.png)
</Frame>
```

重新生成：

```bash
pnpm run e2e                                      # 先构建，再跑
DSH_E2E_PATH=e2e/docs pnpm run e2e:run            # 已构建过，只重跑截图
```

需要 `dsh` 在 PATH、本机 Chrome、公网行情。截图是文档资产，会提交进仓库；普通 e2e 证据仍只落在 `artifacts/`。

宽屏用基名，响应式页面另有两档 `--medium.png`（1024px）/ `--narrow.png`（390px），正文用 `<Columns cols={2}>` 并排展示。`check:screenshots` 核对 spec / 页面 / 图片三方对齐，CI 在构建前跑它和 `validate`。

## 部署参数

| 变量 | 默认 | 作用 |
| --- | --- | --- |
| `DOCS_SITE` | `https://LinXueyuanStdio.github.io/dsh-invest` | canonical / sitemap / OG 的 origin；带 base 时会自动剥掉 |
| `DOCS_BASE` | `/dsh-invest` | 站点挂载路径；GitHub Pages 项目站需要它 |

仓库使用自定义域名 `docs.dsh-invest.com`，所以 `.github/workflows/docs.yml` 在构建步骤显式设了 `DOCS_SITE: https://docs.dsh-invest.com` 与 `DOCS_BASE: /`；本地不设这两个变量时仍用上面的默认值。

换自定义域名时设 `DOCS_BASE=/`，并在 `apps/docs/public/CNAME` 写域名。

## GitHub Pages

首次需要在仓库 **Settings → Pages** 做一次：

- Source: **Deploy from a branch**
- Branch: **`docs`** / **`(root)`**

`.github/workflows/docs.yml` 在 `main` 上构建，把 `apps/docs/dist` 推到 `docs` 分支。`enable_jekyll: false` 会写 `.nojekyll`，否则 `_astro/` 会被 Pages 忽略；`force_orphan: true` 让 `docs` 分支每次只有一个构建提交。

## 生成表与过期检查

```bash
pnpm --filter dsh-invest-docs gen:reference
pnpm --filter dsh-invest-docs check:reference
```

`check:reference` 先重新生成，再对五个生成文件跑 `git diff --exit-code`；有一行差异就失败。CI 在构建前跑它，所以源改了但没重新生成会被拦下。

生成器从这些真源读：

| 页面 | 真源 |
| --- | --- |
| `venues.mdx` | `integrations/*/src/**/manifest.ts` 的 manifest 工厂 + `provideVenue(s)` 调用 |
| `provider-manifest-fields.mdx` | `VenueManifest` 接口 |
| `actions.mdx` | `InvestAction` 对象字面量（含模板注册） |
| `http-routes.mdx` | `src/generated/http-route-index.ts` |
| `config.mdx` | `config.ts` 的 `Config` + `prefs.ts` 等常量 |

输出必须确定性：不写时间戳、不写 commit。源解析失败时非零退出并打印文件与原因。

## 加一页

1. 直接在 `content/` 下新建 `.mdx`，frontmatter 写 `title` / `description`，正文不要再写 H1。
2. 把路由加进 `blume.config.ts` 的 `navigation.sidebar` 对应组（顺序即侧栏顺序）。
3. 跑 `pnpm --filter dsh-invest-docs validate` 和 `build`。

新增生成表要改 `gen-reference.mjs`，不要手写生成文件。

## 待办

- 站点是单语中文，界面 chrome（搜索、翻页、复制按钮等）当前跟随 Blume 默认英文。Blume 的中文 UI 包挂在 `i18n` 配置下，而本站刻意不配 i18n 路由；等官方提供单语 UI 语言开关再接入。
