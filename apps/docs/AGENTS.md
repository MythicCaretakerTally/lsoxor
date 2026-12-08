# AGENTS — apps/docs

给后续 agent 的写作与维护规则。仓库级约定见根目录 `AGENTS.md`。

## 内容是一层

所有页面直接在 `content/` 下，**不建子目录、不建 tab、不建二级路由**。左侧栏是手写的七组（开始 / 工作台 / 数据 / 扩展 / 工程 / 参考 / 关于），顺序在 `blume.config.ts` 的 `navigation.sidebar`；`index.mdx` 是首页，也是快速开始。

内容只按读者分两类，不按目录分：

- 用户向：`index` / `workspace` / `data-sources` / `charts` / `watchlist` / `trading` / `automation` / `faq` / `privacy` / `compliance`。只写「装什么、点什么、看到什么、出错怎么办」。
- 开发者向：`extend` / `provider-*` / `chart-provider` / `page-tabs` / `testing` / `publishing`。必须能照着做：契约、字段、可复制命令、预期输出；provider 页保持五段：`## 目标` / `## 要改哪些文件` / `## 契约` / `## 失败与重试` / `## 验证`。

`internal`（superpowers、mvp 设计稿）不在本站范围。

## 截图

`e2e/docs/` 每篇 md 一个截图 spec，编号与 `content/_screenshots/NN-slug.png` 对应；正文用 `./_screenshots/NN-slug.png` 引用。宽屏用基名，另外两档是 `--medium.png` / `--narrow.png`（首页、图表、自选、策略、一级导航），正文用 `<Columns cols={2}>` 并排展示。改页面文案时不要重命名编号；重拍跑：

```bash
DSH_E2E_PATH=e2e/docs pnpm run e2e:run
```

截图是文档资产，会提交；不要手改图片内容。生成页里的 `<Frame>` 由 `gen-reference.mjs` 注入，手改会被覆盖。

首页两篇（`index` / `page-tabs`）的截图依赖东财卡片，本机不可达时先跳过，等源恢复后重拍。

## 生成文件不要手改

`content/` 根目录的这五个文件由 `scripts/gen-reference.mjs` 生成：

```text
venues.mdx
provider-manifest-fields.mdx
actions.mdx
http-routes.mdx
config.mdx
```

改它们的唯一方式是改脚本或脚本读的源码，然后重新生成。

## 一条事实只有一个归属

同一个事实只在一页写全，别处链接过去。例如 `VenueManifest` 的完整字段只在 `provider-manifest-fields`，`provider-manifest` 只讲怎么用并链接过去。

不要从 `docs/` 迁移内容；`docs/` 是内部设计库，不参与站点构建。

## 写作

- 中文正文；代码、命令、配置、字段名用英文。
- 不写营销话术，不写「本文档将介绍……」这类前言，不写实现说明式注释。
- frontmatter 必须有 `title` / `description`；正文不要再用 H1 重复标题。
- 站内链接用相对路径（`./data-sources`、`./provider-manifest`），不要写绝对 URL。
- 不配 i18n，不做英文路由。
- 不配 redirects；旧 URL 不做兼容跳转。

## 改完必须跑

```bash
pnpm --filter dsh-invest-docs gen:reference
pnpm --filter dsh-invest-docs check:screenshots
pnpm --filter dsh-invest-docs validate
pnpm --filter dsh-invest-docs build
```

改了生成逻辑或源码依赖时，再跑：

```bash
pnpm --filter dsh-invest-docs check:reference
```

`validate` 会抓坏链；`build` 会抓 MDX 语法。`check:screenshots` 核对 spec / 页面 / 图片三方对齐（每张基图恰好被一篇页面引用，不能有孤儿图或变体缺基图）。

`gen:reference` 会导入 provider 的 manifest；manifest 的运行期依赖（如 `dsh-invest-shared`）从各包的 `lib/` 解析。干净 checkout 先跑 `pnpm run build:all`。

## 不要动

- 不要动 `docs/`。
- 不要在 `apps/docs` 建第二份 lockfile；依赖只加 `blume`，版本精确。
- 不要手改五个生成文件。
- 不要为了站点改根 `package.json`、`pnpm-workspace.yaml` 或 `check:all`。
