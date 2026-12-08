# 贡献指南

谢谢你愿意花时间。这个仓库不大，但有几条约定不写下来就会被踩反 —— 先扫一遍，能省下一轮来回。

> 深水区在 [AGENTS.md](./AGENTS.md)：三层验证链的分工、服务注入的判据、数据态约定，以及
> i18n / 设置 / 样式的铁律。这篇讲四件事：**从这里怎么跑起来、改完怎么证明没坏、怎么提交、怎么发布**。

## 🚀 五分钟跑起来

**环境**

- **Node** `^22.19.0 || >=24.0.0`（与宿主 DSH 的声明一致）
- **pnpm** `11.8.0` —— 根 `package.json` 的 `packageManager` 钉住了它，`corepack enable` 之后 `pnpm -v` 应当就是它
- 端到端还要：`dsh` 在 PATH（`npm i -g @deepseek-ai/dsh@next`）、本机有 Chrome、能访问 Binance 公共行情

**跑起来**

```bash
pnpm install          # 只在这个仓库根装一次（pnpm workspace，isolated linker）
pnpm run build        # 核心包产物 lib/（host + client 两半）
pnpm run dev:watch    # 监听两半；每次重建都会说明「该重启 dsh」还是「刷新页面」
pnpm run dev:register # 把 packages/dsh-invest 注册进 profile（默认 web，可用 DSH_PROFILE 覆盖）
pnpm run dev:web      # 重启 dsh web（先杀旧实例），打印带 token 的 URL
```

**host 半改了必须重启 dsh**（Node 模块不参与页面刷新）；只有浏览器半改了，刷新页面即可。
`dev:watch` 每次重建都会把这句话再说一遍，因为这是唯一会触发重建的地方。

## ✅ 改完跑什么

五条闸门回答五个不同的问题，**不要把它们合成一条**：

| 命令 | 回答什么 | 什么时候跑 |
|---|---|---|
| `pnpm run typecheck` | 类型对不对 | 总是 —— esbuild **不做**类型检查，类型错会一路进产物 |
| `pnpm run test` | 行为对不对（jsdom + 真 React） | 改了逻辑、组件、服务时序 |
| `pnpm run verify` | 产物**接对**没有（替身宿主跑 `lib/**`） | 改了路由、席位 key、跨包形状 |
| `pnpm run verify:plugin` | 用户**装得上**吗（`pnpm pack` 清单） | 改了 `package.json`、`files`、入口 |
| `pnpm run build` | 会不会**静默破相**（五条预构建自检） | 改了样式、类名、主题令牌 |

**改一个小功能时只跑相关的那部分，不必每次全量**：

```bash
pnpm --filter dsh-invest exec vitest run tests/client/apply.spec.tsx   # 单个文件
pnpm --filter dsh-invest exec vitest run -t "服务到达时序"              # 按用例名筛
```

提交前在仓库根跑 `pnpm run check:all` —— 先 lint / duplication，再 pine 构建 → 核心全链路 → 各子包。
源码卫生另有手动触发的 `.github/workflows/lint.yml` 单独跑这两条（`ci.yml` 刻意不跑那一族）。

> ⚠️ 根目录直接 `npx vitest` 会去 registry 现装一个：pnpm 的 isolated linker 让根**看不到** vitest，
> 跑的不是这个仓库的测试。请用 `pnpm --filter <包> exec vitest`。

**闸门红了就修，别往断言里加例外。** 某个断言确实不再成立时，改它的同时写清*为什么现在不再成立*，
而不是把期望值直接改成实际值。`verify:plugin` 第一版就在这里栽过：它把打包清单里的路径拿去和
`package.json` 的 `./x` 比，报出「包里缺 `./cordis.patch.yml`」这种**假缺陷** —— 而假缺陷比没有检查更糟，
它会教人下次直接忽略这条闸门。

## 🗺️ 代码在哪

仓库分三类包：核心 `packages/dsh-invest`、应用子插件 `packages/dsh-invest-*` 与数据源 / 交易所
接入 `integrations/dsh-invest-provider-*`。核心是**双半插件**：
`src/index.ts` 是 host 半（路由、行情、存储、订单门、执行器），`src/client/index.ts` 是浏览器半（窗口、图表、工作台）。

| 路径（相对 `packages/dsh-invest`） | 是什么 |
|---|---|
| `src/index.ts` | host 半入口：`/dsh-invest/*` 路由 + `apply` |
| `src/host/` | 存储、行情 feed、交易（订单门 / 执行器 / 日志）、图表库、设置、回测 |
| `src/client/` | 窗口层、图表、交易工作台、设置卡片、i18n、样式 |
| `src/shared/` | 双半共享的契约与纯模型（动作、行情、交易、图表文档） |
| `scripts/build.mjs` | 双入口构建 + 五条预构建自检 + 产物自检 |
| `scripts/verify.mjs` | 两半**产物**的行为验证（替身宿主，刻意不装 React 渲染器） |
| `scripts/verify-plugin.mjs` | 包**可用性**验证（清单 / 契约 / 外部依赖 / 打包内容） |
| `tests/` | vitest：host、client、shared 三组；测试一律 import `src/**`，不需要先构建 |
| `e2e/` | Playwright：在**真的 DSH 页面**里点出来的用户故事 |

`pnpm run e2e` 会建一个**隔离的** `DSH_HOME` 与临时工作区，注册包、起 `dsh web --no-open`，
全程不碰你的 profile。它需要公网与 Chrome，所以不在默认的 `check:all` 里。

## 🧭 提交与 PR

- **一个提交做一件事。** 改动跨了双半两侧时，说清哪一半是主因。
- **不要 `git add -A`**：工作区里可能同时有别人的改动，按路径 `git add` 自己的那几处。
- `lib/` 在 `.gitignore` 里，靠构建产出 —— **不要 `git add -f`** 把产物提交上去。
- 提交信息说清**为什么**，中英文都行；只写「更新 X」等于没写。
- 按 [PR 模板](./.github/PULL_REQUEST_TEMPLATE.md) 填写；PR 里附上 `pnpm run check:all` 的结果，界面改动附一张右侧栏截图。
- 安全漏洞走[私密报告](https://github.com/LinXueyuanStdio/dsh-invest/security/advisories/new)，不要开公开 issue。
- **贡献许可**：提交 PR 即表示你同意该贡献按本仓库的 MIT 许可发布（`packages/dsh-invest-pine` 的改动按 AGPL-3.0-only）。不需要单独签 CLA；如果机构要求，请在 PR 里说明。

## 📦 发布

发到 npm 的是 workspace 里**全部可发布的包** —— 核心、应用子插件、全部 `dsh-invest-provider-*`、
命令行与开箱组合包都在内；具体成员与通道由各包的清单和 `release:order` 决定。**顺序是算出来的。**

一条链五步（`scripts/release.mjs`；判据与用例在 `scripts/release/`，由 `release:test` 钉住）：

| 命令 | 做什么 | 要什么 |
|---|---|---|
| `node scripts/release.mjs order [--channel latest\|next]` | 谁必须先上 registry；清单层面的全部否决项（`workspace:` 协议、`publishConfig.access`、private 包被依赖、安装边成环、通道成员与依赖边） | 只读 checkout |
| `node scripts/release.mjs pack --channel latest\|next` | 按该通道的次序打包进 `dist/npm/<channel>/`，写 `publish-order.txt` 与 `channel.json` | 已构建的 `lib/` 与 CLI 的 `bin/` |
| `node scripts/release.mjs verify-installed --channel latest\|next` | 把该通道的 tarball 装进一次性消费者，并断言别的通道的包没被拉进来 | 网络 |
| `node scripts/release.mjs verify-mirror --channel latest\|next` | 把 tarball 解成 workspace 成员，用 pnpm 从 npmmirror 装一遍，再跑一次 `--frozen-lockfile`（用户更新时 pnpm 会按 `minimumReleaseAge` 校验整份锁文件） | 网络 |
| `node scripts/release.mjs publish --channel latest\|next` | 按次序上传；对着 registry 决定发、跳过还是拒绝 | npm 凭据 |

- **顺序为什么是硬的**：`dsh-invest-workbench` 的 `dependencies` 指着除 `cli` 外的全部组件。它先发，
  用户 `pnpm add` 就会失败 —— 而那个错报在 registry 那一侧，和我们自己的代码无关。
  拓扑排序让组合包必然排在最后。
- **只发一个包**：`order` / `pack` 接受 `--only pkg[,pkg]`，打包目录里就只有这些包，
   后续 `verify-installed` / `verify-mirror` / `publish` 只认目录，照常在它们上面跑。
   Actions 的 `Release` 也有同名输入。`latest` 只在成员里有 `dsh-invest` 时用
   `v<核心版本>` 作 tag；只发非核心包时，有 `dsh-invest-workbench` 就用
   `dsh-invest-workbench-v<版本>`（例如 `dsh-invest-workbench-v1.0.0`），
   否则只能是单个包并用 `<包名>-v<版本>`；这类发布不校验/创建发布说明与 GitHub Release。
- **重跑是安全的**：registry 上已有这个版本、且 tarball 的 sha512 与 `dist.integrity` 相同就跳过；
  不同则**失败**——那说明改了东西没升版本号。发到一半断了，重跑会从断点继续。
- **两条发布通道，名字就是 npm dist-tag**：`latest` 是正式版（不带 tag 的安装拿到的就是它），
  `next` 是候选版。每个包用清单里的 `dsh.releaseChannels` 声明自己发哪条（缺省两条都发，
  例如实验包写 `["next"]`）。`order` 会守住一条硬规则：**一个包的发布通道必须是它全部依赖的
  通道的子集** —— 依赖边是隔离边界，dist-tag 不是（版本范围会跨 tag 解析）。所以正式包里
  一旦有人依赖仅预发布的包，`order --channel latest` 直接失败。
  - `latest`：只收不带预发布后缀的版本号；要求 HEAD 正好打在 `v<核心版本>` 上且在 `main` 上；
    已发布版本不能借发布挂新 tag（换通道必须 `promote`）。
  - `next`：滚动线 —— 版本必须高于 `latest`，已发布但不在 `next` 上的成员**跳过**，
    只发真正变了的包。打包目录按通道分开，`channel.json` 记住成员与被排除的包。
  - 晋升：

  ```bash
  node scripts/release.mjs pack --channel next --out dist/npm/next
  node scripts/release.mjs publish --channel next --from dist/npm/next
  node scripts/release.mjs promote --from dist/npm/next [--only 包名,...]
  ```

  `promote` 拿 `next` 目录里的 tarball 与 registry 的 integrity 对照后搬 tag，不重新打包；
  目录里不在 `next` 上的成员跳过；依赖仍停在 `next` 上时先晋升依赖。`--only` 用来只搬
  一个包（被点名却不在 `next` 上会拒绝）。
- **本机发**：`npm login` 一次（凭据落在 `~/.npmrc`）。`release:publish` 调的是
  `npm publish <tarball>`，所以 PATH 里要有 npm —— 只有 pnpm 不够（`pnpm publish` 会自己
  再打一次包，发出去的就不是验过的那份字节）。
- **镜像校验的 24h 冷静期只卡第三方**：`verify-mirror` 的消费者对 workspace 里的自家包
  （不含 private）设了 `minimumReleaseAgeExclude`；全量发布时它们本来就是本地链接，
  `--only` 子集发布时依赖的组件刚发过，不豁免就会在 24h 内一律失败。第三方依赖照旧按
  默认窗口校验。
- **CI 发**：Actions 手动跑 [`release.yml`](./.github/workflows/release.yml)，选通道（默认 `latest`）。
  它比本地多两件事：完整 `check:all`、`--provenance`（要 `secrets.NPM_TOKEN` 与公开仓库）。
  `latest` 在 CI 里同样要求 tag 与 `package.json` 一致、且 tag 在 `main` 上；`next` 跳过 tag
  校验，也不建 GitHub Release。打包与装一遍都按所选通道走各自的目录。
  **第一次跑把 `dry_run` 打开**，先看它打算发什么。
- **GitHub Release 的正文是手写的**：`latest` 发布前先把
  `.github/release-notes/TEMPLATE.md` 复制成 `.github/release-notes/v<核心版本>.md`，
  写满这次发布 / 亮点 / 破坏性变更 / 升级 / 修复五节（没有内容写「无」）。workflow 在
  `check:all` 之前用 `node scripts/release/notes.mjs check --tag v<版本>` 校验，安装命令、
  包清单与完整变更链接由同目录的脚本渲染，不要手抄版本号。
- **profile 里装的插件不会自动更新**：升级要先卸载再装。

## 🕳️ 会咬人的坑

1. **pnpm 的 isolated linker**：每个包只看得见自己 `package.json` 里声明过的依赖。在某个包里 import
   一个没声明的模块，本机能过、用户机器上会找不到 —— 这是特性，别靠根目录「恰好也有」绕过去。
2. **esbuild 只打包，不做类型检查**，也不检查「接对了没有」。这个项目大多数失效是**静默**的：
   banner id 写错、席位 key 写错、路由形状不对，构建都会通过。所以 `typecheck` 与 `verify` 不能省。
3. **样式作用域是硬约束**：`src/client/styles.ts` 里每个顶层选择器都必须以 `.dsh-invest-*` 开头；
   响应式一律走容器查询（面板宽度跟随侧栏拖拽，视口宽度在这个过程中一动不动）。
4. **主题令牌**只能用宿主真的声明过的名字，`build` 会拿 DSH 安装树逐个核对；路径不是默认值时用
   `DSH_APP_ROOT` 指过去。
5. **注册/安装的目标永远是包目录**，不是仓库根：根没有 `dsh` 元数据，宿主会跳过整个 bundle，
   表现和「没装」一模一样。
6. **`verify` 的替身不装 React 渲染器**，所以渲染断言只能写在 `tests/` 里；写在 `verify` 里会得到
   恒真的假绿灯。

## 📚 还该读什么

- [AGENTS.md](./AGENTS.md) —— 改动者的约定：验证链分工、注入判据、数据态、i18n、设置、样式
- [COMPATIBILITY.md](./COMPATIBILITY.md) —— 兼容性决定、locale 协议、已接受的限制
- [README.md](./README.md) / [README.en.md](./README.en.md) —— 改了功能记得同步
- [`packages/dsh-invest/CHANGELOG.md`](./packages/dsh-invest/CHANGELOG.md) —— 已发布的版本记录


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
