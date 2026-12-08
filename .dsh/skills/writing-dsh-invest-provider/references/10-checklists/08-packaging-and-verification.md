# 08 · 打包、装进 DSH 与验证

适用：每个包，交付前。这里回答「用户装得上吗、我怎么证明」。

背景与模板见 `<skill_dir>/references/04-package.md` 与
`<skill_dir>/templates/README.md`。

## 1 · 包清单

- [ ] **P0** 包名 `dsh-invest-provider-<slug>`；`name`、`cordis.patch.yml` 行的 `id` 与
  `name` 三者一致。
- [ ] **P0** `exports["."] = "./lib/index.js"`；有浏览器半时同时有 `"./client"` 与
  `dsh.client.platform = "web"`。
- [ ] **P0** `dsh.bundle.patch = "./cordis.patch.yml"`。
- [ ] **P0** `files` 含 `lib/index.js`、`cordis.patch.yml`、`locale/*.json`、
  README/CHANGELOG/LICENSE/THIRD-PARTY-NOTICES；不含 `*.map`/`src`/`tests`/`scripts`。
- [ ] **P0** 默认**没有运行期 `dependencies`**（真有上游 SDK / `xlsx` 才写，并改
  `verify-pack` 的断言，见 `<skill_dir>/references/04-package.md` §2/§6）；核心只在
  `peerDependencies` 里用 semver 范围。
- [ ] **P0** **有 `scripts/verify-pack.mjs`，并且 `check:all` 里有一环 `verify:pack`**。
  没有它等于放弃「用户装到的内容对不对」这道闸。
- [ ] **P1** `engines.node` 与核心一致；`publishConfig`、`repository`、`keywords` 按现有包
  复制。
- [ ] **P1** `locale/{zh,en}.json` 有插件页标题/说明；缺了会回退包名。

## 2 · 构建与类型

- [ ] **P0** `scripts/build.mjs` 用 esbuild → `lib/index.js`，`external` 含 `dsh-invest`、
  `dsh-invest/identity` 与 `@deepseek-ai/*`。
- [ ] **P0** 构建自检至少拦：运行期 `import 'dsh-invest…'`（`identity` 子路径例外，判前先
  剥掉）、核心被打进来、包名漂移、`*.map` 进 `files`、**关键上游 marker 没被打包**
  （域名 + 关键路径 + 上游字段名）。
- [ ] **P0** `tsconfig.json`：`types: []`、`allowImportingTsExtensions`、
  `verbatimModuleSyntax`、`noUncheckedIndexedAccess`、`strict`、`noEmit`；**不需要**指到核心
  源码的 paths —— 类型从已安装的 `dsh-invest` 解析。
- [ ] **P0** `vitest.config.ts` 不需要 alias：`identity` 与 `testing` 是已发布的值入口。
- [ ] **P0** 所有核心 import 都是 `import type`（唯二例外：`identity` 与 `testing`）。
- [ ] **P1** `tsconfig.tests.json` 加 `types: ["node"]`；vitest `environment: 'node'`。
- [ ] **P1** pnpm 默认不跑依赖安装脚本；`pnpm approve-builds` 允许 esbuild，否则 `build`
  会失败。

## 3 · 装进 DSH

- [ ] **P0** `pnpm install` 能解析已发布的 `dsh-invest`；没有 `workspace:` 残留。
- [ ] **P0** `dsh plugin --profile web add .`（本地）或 `add <包名>`（npm）成功；重启 DSH 后
  `dsh --profile web --dump-config` 里能看到这个包。
- [ ] **P0** `manifest.plugin` 写了包名：`/provider-status` 按它归属。
- [ ] **P0** 没有把包目录注册成技能目录或另一个不存在的路径。
- [ ] **P1** 插件页的分组行由核心静态目录维护；外部包没有分组行是正常限制，不是安装失败。

## 4 · 测试层

- [ ] **P0** `tests/conformance.spec.ts`：`describeVenue` 的 12 条检查全绿（按模板填写的
  循环）。
- [ ] **P0** `tests/index.spec.ts`：apply 注册/撤销；假 ctx 不抛。
- [ ] **P0** 切面测试：列序、时区（日线 UTC / 分钟 DST）、空页、分页 tail、limit 夹紧、
  错误分类、目录分页与去重；有 `quote` 时再测「未覆盖的 id 进 `missing`，不抛整批」。
- [ ] **P1** 湖（如有）：空页、未收盘不入湖、日历、限速以驱动为准。
- [ ] **P1** 客户端半（如有）：`entrySeated` 去重、`visible === false` 停轮询。
- [ ] **P0** 所有网络用 stub `fetchJson`；测试不联网、不读真实凭据。

## 5 · 真实页面层

- [ ] **P0** 装进 profile 后，打开投资面板：目录非空 → 在选择器里点中 → 真的发出
  `/router/history`（或 `/data/:venue/bars`）→ HTTP 200。
- [ ] **P0** **一页日线 > 1 根**。只断言 200 会放过「1 根 K 线」；只有确实只有一根的源才
  关掉这条断言。
- [ ] **P0** 选一只**短历史/新上市**的标的跑一次，确认回溯到上市前会干净停止（不 502、
  不是 1 根）。
- [ ] **P1** 非交易时段跑一次，确认不会「永远转圈」；必要时截图为证。
- [ ] **P1** 亲眼看本次运行/截图的 PNG；跑通 ≠ 画对。
- [ ] **P1** 看自动化报告里的 **skip 数**：目录取不到是 skip 不是 fail，故事全 skip 的
  「绿」什么也没证明。

## 6 · 命令

```bash
# 1) 一致性套件（不用接宿主）
pnpm exec vitest run tests/conformance.spec.ts

# 2) 包内「完成」的判据
pnpm run check:all
#   = build → typecheck → node --check lib/index.js → verify:pack → vitest
#   有客户端半的包在 node --check 之后多一环 verify

# 3) 迭代时只跑自己那部分（不要跑全量 test）
pnpm exec vitest run tests/facets.spec.ts

# 4) 装进 profile 后重启 DSH（host 改动必须重启；浏览器半刷新页面即可）
dsh plugin --profile web add .
```

- 改了 `src/` 只跑旧 `lib/` 的页面测的是旧产物；先 `pnpm run build` 再装/刷新。
- tarball 验证：`pnpm pack` 后在干净 profile 里装 `.tgz`，确认「别人装得上」。

## 7 · 文档与发布

- [ ] **P1** `README.md` 写清：源、覆盖市场、周期、复权、凭据（如需，含「哪些面收不到
  工作区凭据」）、限速、已知限制。
- [ ] **P1** `CHANGELOG.md` 写「用户能感知的行为」而不是文件清单。
- [ ] **P1** `THIRD-PARTY-NOTICES.md` 列上游数据来源/许可/ToS；公开端点写清「借用」。
- [ ] **P1** 许可证与包一致（provider 默认 MIT）。
- [ ] **P1** 发 npm 后按 [发布](https://docs.dsh-invest.com/publishing) 的通道与安装步骤验证。


---

📡 daily picks: [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
