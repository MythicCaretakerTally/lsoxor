# 模板：一个能跑起来的 provider

`provider/` 是一个替换占位符后**能通过 `pnpm run check:all` 的最小包**：host 单入口、
一份带 history 切面的 manifest、一致性用例，以及构建与打包自检。把它复制到技能目录
之外，改成你的包：

```bash
mkdir -p ~/code/dsh-invest-provider-acme
cp -R <skill_dir>/templates/provider/. ~/code/dsh-invest-provider-acme/
cd ~/code/dsh-invest-provider-acme
pnpm install
pnpm approve-builds   # pnpm 默认不跑依赖的安装脚本；允许 esbuild
```

`dsh-invest` 从 npm 装（模板的 `peerDependencies` / `devDependencies` 都是 `^0.5.0`）；
不需要核心源码 checkout，也没有 workspace 协议。`pnpm approve-builds` 只需做一次：
没有 esbuild 的二进制，`pnpm run build` 会失败。

> 如果你的包放在用 pnpm workspace 管理核心的 monorepo 里，把这两处核心版本换成
> `workspace:^` / `workspace:*`；独立发布到 npm 的包用 semver。两者不要混。

## 1 · 复制后必须改的 6 处

| # | 改什么 | 在哪 |
|---|---|---|
| 1 | `__slug__` → 你的 slug（小写、`[a-z0-9-]`，同时是包名后缀） | 全部文件 |
| 2 | `__display_zh__` / `__display_en__` → 双语展示名 | `locale/*.json`、`src/shared/manifest.ts` |
| 3 | `MARKERS` → **每个数据面至少一个**上游标记（域名 + 关键路径 + 上游字段名） | `scripts/build.mjs` |
| 4 | manifest 的 TODO：market family、`symbols.matches`、`clock`、`pageSize`、真实端点与解析 | `src/shared/manifest.ts` |
| 5 | 删掉 `src/index.guarded.ts`（或删掉 `index.ts` 并把它改名）—— 两个入口只留一个 | `src/` |
| 6 | 删掉不用的样例：`src/host/*`（quote / dataset / scene / home-card）与 `src/client/**` | `src/` |

`src/shared/manifest.ts` 的 `plugin: 'dsh-invest-provider-__slug__'` 跟着 `__slug__` 一起替换，
不用单独改；漏了它，插件页那行会显示「已关闭」（能取数，只是没有归属）。

```bash
# 机械替换（逐处核对 diff，不要盲信）
grep -rln '__slug__\|__display_zh__\|__display_en__\|__MARKER_' . \
  | xargs sed -i '' -e 's/__slug__/acme/g' -e 's/__display_zh__/Acme 行情/g' -e 's/__display_en__/Acme quotes/g'
```

## 2 · 还要自己写四份文件

模板不放它们，因为它们是**每个包自己的事**：

- `LICENSE`（provider 默认 MIT 全文）
- `THIRD-PARTY-NOTICES.md`（上游数据来源、许可、ToS；公开端点要写「借用」）
- `README.md`（源、市场、周期、复权、凭据、限速、已知限制）
- `CHANGELOG.md`（写用户能感知的行为）

`verify-pack.mjs` 会检查 `LICENSE` 与 `README.md`/`CHANGELOG.md`/`THIRD-PARTY-NOTICES.md`
在包里 —— 少了会红。

## 3 · 文件清单与它的判据

| 文件 | 判据 |
|---|---|
| `package.json` | 核心是 semver 范围的 peer（`^0.5.0`，不是 `workspace:`）；无运行期 `dependencies`；`files` 不含 `*.map`/`src`/`tests`/`scripts` |
| `cordis.patch.yml` | `id` === `name` === 包名；形状只有 `- insert:` / `- id:` / `name:` |
| `tsconfig.json` | 类型从已安装的 `dsh-invest` 解析；`types: []`；`verbatimModuleSyntax` |
| `tsconfig.tests.json` | 只补 `types: ["node"]` |
| `vitest.config.ts` | node 环境；`dsh-invest/identity` 与 `dsh-invest/testing` 是允许值导入的入口 |
| `scripts/build.mjs` | 四类自检：产物非空/包名/`.map`、无运行期核心 import（`identity` 除外）、核心标记没被打进来、`MARKERS` 全在 |
| `scripts/verify-pack.mjs` | `pnpm pack --dry-run` 核对清单与包内容 |
| `locale/{zh,en}.json` | `{ meta: { title, description } }` |
| `src/index.ts` | `name` / `inject = ['invest']` / `apply` 里 `ctx.effect(provideVenues)` |
| `src/index.guarded.ts` | 同上 + logger 探测 + 注册失败降级（二选一） |
| `src/shared/manifest.ts` | `plugin` 归属 + 一个真能跑的 history 切面：取尾分页、空页合法、日线 `00:00 UTC` |
| `tests/conformance.spec.ts` | `describeVenue` 的 12 条检查 |
| `src/host/` | **数据交付的样例**（quote / dataset / scene / home-card）；默认不参与构建，会过 typecheck |
| `src/client/` | **界面交付的样例**（首页 tab/卡片、详情 tab）；默认既不打进产物也不 typecheck，启用步骤见 `src/client/README.md` |

**模板刻意不含**：catalog、snapshot、detail、stream、lake、execution、providerConfig、
执行会话页签、图表贡献。每一个都是「按需加」，一次给你一个八切面的空壳只会诱导你声明
没实现的能力。规则在各分册里。执行会话页签是**核心私有面**，外部包注册不了；需要时只能向上游
提交贡献，或用一级页面/工作台窗口展示自己的视图。

## 4 · 装进 DSH（外部包没有 monorepo 接线）

包目录就是安装单位。DSH profile 用 pnpm 管理，`dsh plugin` 只是转发：

```bash
# 本地开发：路径会被链接进 profile
dsh plugin --profile web add ./dsh-invest-provider-acme

# 发布到 npm 之后：按包名安装
dsh plugin --profile web add dsh-invest-provider-acme
```

装完**必须重启 DSH**（host 半是 Node 模块），再刷新页面。确认装上：

```bash
dsh --profile web --dump-config | grep -E '^\s*- id: dsh-invest'
```

`cordis.patch.yml` 会由 `dsh.bundle.patch` 自动应用；不需要改宿主的任何文件。
插件页的源分组行由核心的静态目录维护：外部包不在目录里时，数据照常工作，只是没有
分组行与配置齿轮。`manifest.plugin` 仍然要写，`/provider-status` 按它归属。

要 e2e 或真实页面验收：打开投资面板 → 图表/自选/详情页 → 断言真实数据并截图。
写法见 `<skill_dir>/references/08-testing.md` §4。

## 5 · 验证顺序

```bash
pnpm exec vitest run tests/conformance.spec.ts   # 1) 一致性套件，不接宿主
pnpm run check:all                               # 2) 构建 → 类型 → 清单 → 打包 → 测试
dsh plugin --profile web add .                   # 3) 装进 profile 后重启 DSH
```

第 1 步会先校验 venue id：`__slug__` 里含下划线，不替换成合法 slug 时**会红**，这是
故意的。`check:all` 里的 `MARKERS` 同理：没换成真实上游标记前不通过。

只有第 1、2 步全绿，第 3 步的页面才有意义。**只断言 HTTP 200 不算验收**：
`1 根 K 线`、空盘口、自选一行价格都没有，都会返回 200。

## 6 · 一个提醒

模板里的 `src/shared/manifest.ts`、`src/host/*` 与 `src/client/*` 都是**占位实现**。
它存在的意义是让包先跑通，不是让你只改字符串就发布。发布前把
`<skill_dir>/references/02-provide-data/venue-manifest.md` §5 的校验清单和
`<skill_dir>/references/10-checklists/01-data-source.md`
逐条过一遍。
