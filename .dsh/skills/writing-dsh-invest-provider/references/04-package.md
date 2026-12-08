# 04 · 包骨架与装进 DSH

可复制的骨架在 `<skill_dir>/templates/provider`。
这页讲**为什么要那些文件**，以及模板装完之后还差哪几步接线（漏一步的症状都是「装上了，
但像没装」）。

## 1 · 两种形状

```
dsh-invest-provider-<slug>/
├─ package.json          name / exports / dsh.bundle.patch / files / peerDependencies
├─ cordis.patch.yml      一个 insert 行；id === name === 包名
├─ tsconfig.json         类型从已安装的 dsh-invest 解析
├─ tsconfig.tests.json   加 node types
├─ vitest.config.ts      environment: 'node'
├─ scripts/build.mjs     esbuild → lib/index.js + 产物自检
├─ scripts/verify-pack.mjs   pnpm pack --dry-run 核对清单与内容
├─ locale/{zh,en}.json   插件管理页的展示元数据
├─ src/index.ts          host 入口（name / inject / apply）
├─ src/shared/**         descriptor 字面量、manifest、wire 词汇
├─ src/host/**           切面、URL 构造、解析、符号语法
└─ tests/**              conformance + facets + index
```

有浏览器半时再加 `src/client/index.ts`、`lib/client.js` 产物、`exports["./client"]`、
`dsh.client.platform = "web"`，构建脚本改成双入口。接线步骤与可复制的客户端构建配置在
`<skill_dir>/templates/provider/src/client/README.md`。

**目录不是教条**：单入口包可以把 `src/config.ts` 放在 `src/` 根，有浏览器半的包才有
`src/client`；但 `src/{shared,host}` 这条线是有用的：`shared/` 里不许出现 `ctx`、
不许 import `host/`，它是纯数据。

## 2 · `package.json` 逐项

| 键 | 值 | 漏了会怎样 |
|---|---|---|
| `name` | `dsh-invest-provider-<slug>` | 构建自检直接失败 |
| `type` | `"module"` | — |
| `main` / `exports["."]` | `./lib/index.js` | 宿主加载不到 |
| `exports["./locale/*.json"]` | `./locale/*.json` | 插件管理页没有名字 |
| `dsh.bundle.patch` | `./cordis.patch.yml` | 安装时被跳过整包 |
| `dsh.client.platform` | `"web"`（**仅**有客户端半时） | 浏览器半不加载 |
| `files` | `lib/index.js` `cordis.patch.yml` `locale/*.json` README CHANGELOG LICENSE THIRD-PARTY-NOTICES | 用户装到的是不完整包 |
| `peerDependencies.dsh-invest` | `^0.5.0`（semver，不是 `workspace:`） | 装出**第二份核心** = 两份注册表、界面上什么都没有 |
| `dependencies` | **默认不写**；确实要上游 SDK 或二进制解析库（`xlsx`）才写 | 把核心写进这里 = 第二份核心；有运行期依赖还要改 `verify-pack` 的那条断言（见 §6） |
| `devDependencies` | `dsh-invest: ^0.5.0`、typescript、vitest、esbuild、（按需）`@types/node` / schemastery | 类型或测试跑不起来 |

需要 `Config` schema（要在插件管理页出配置表单）时才把
`@deepseek-ai/schemastery` 放进 peerDependencies，并且构建脚本要把它留成外部
（模板里那一行 `external` 注释就是为这个）。不需要就别加。

运行期依赖的现成例子只有少数包（`xlsx` 解析、交易所 SDK、OTel / 图标库）；
其余包一律零运行期依赖；**核心永远不进这里**。

## 3 · tsconfig：两份配置，不复制核心源码

```jsonc
{
  "compilerOptions": {
    "moduleResolution": "bundler",
    "verbatimModuleSyntax": true,
    "types": []
  },
  "include": ["src/**/*.ts"]
}
```

类型来自已安装的 `dsh-invest`：它的 `exports` 已经给每个入口配了 `types`，`tsc` 直接
解析，不需要 paths，也不需要核心源码 checkout。`tsconfig.tests.json` 只做一件事 ——
把 `types` 补上 node（应用代码保持 `types: []`，强制你显式 import）。

`vitest.config.ts` 不需要 alias：`dsh-invest/identity` 与 `dsh-invest/testing` 都是
已发布的值入口，测试里是真实模块加载。**不要**把 paths/alias 指到核心源码——那会在
自己机器上绿、在 CI 与用户机器上红。

## 4 · `cordis.patch.yml`

```yaml
- insert:
    - id: dsh-invest-provider-<slug>
      name: dsh-invest-provider-<slug>
```

形状只允许这一种（`- insert:` / `- id:` / `name:`）。`id === name === 包名`：
两者不同会让「同 id 后写赢」的去重失效。要加 `config:` 得先确认宿主版本支持。

## 5 · 构建自检拦什么

模板的 `scripts/build.mjs` 在 esbuild 之后跑四类断言（每次构建都跑，不是 lint）：

1. **产物非空**；包名与目录一致；`files` 里没有 `*.map`。
2. **没有运行期 import 核心**：正则命中 `from/require/import 'dsh-invest…'` 就失败 ——
   唯一例外是 `dsh-invest/identity`（`marketKey` 等纯函数），判之前先剥掉（模板里那一行）。
3. **核心没被打进来**：查一批核心才会出现的字符串。
4. **上游 marker 都在**：`MARKERS` 数组里每个字符串都必须出现在产物里 ——
   这是唯一能发现「某个数据面没被打包」的闸。写的时候把**域名 + 关键路径 + 上游字段名**
   都放进去（模板里注释给了例子）。

第 4 条是最容易敷衍、也最容易救命的一条：少一个面时构建会成功、装上会静默少数据。

有客户端半、或自检变多的包把这几条搬进 `scripts/verify.mjs`，`build.mjs` 末尾调
`verifyArtifacts()`；`pnpm run verify` 只是重读产物，不重建。

**不要重复核心自己的预构建检查**（游离反引号、重复选择器、类名覆盖、未定义 JSX 标识符、
宿主主题令牌）：它们扫的是核心的样式表与类名，provider 里没有这些东西。

## 6 · `verify-pack.mjs`：别跟着删

它用 `pnpm pack --dry-run --json` 核对「用户真正装到的内容」：清单自洽、核心是 semver
peer、没有运行期 dependencies、包里不含 `src/`/`tests/`/`scripts/`/`*.map`、LICENSE 是全文。
有客户端半时再多两条（`exports["./client"]`、`dsh.client.platform`）。

有真实运行期依赖的包改的是「没有运行期 dependencies」那条断言，不是删脚本：例如只允许
`xlsx` 一个依赖。其余包保持零运行期依赖。

## 7 · 装进 DSH（外部包没有 monorepo 接线）

包目录就是安装单位。DSH profile 用 pnpm 管理，`dsh plugin` 只是转发：

```bash
pnpm install
pnpm approve-builds        # pnpm 默认不跑依赖安装脚本；允许 esbuild

# 本地开发：路径会被链接进 profile
dsh plugin --profile web add .

# 发布到 npm 之后：按包名安装
dsh plugin --profile web add dsh-invest-provider-<slug>
```

装完**必须重启 DSH**（host 半是 Node 模块），再刷新页面。确认装上：

```bash
dsh --profile web --dump-config | grep -E '^\s*- id: dsh-invest'
```

`cordis.patch.yml` 会由 `dsh.bundle.patch` 自动应用；不需要改宿主的任何文件。

`manifest.plugin` 与插件页的分组行是两条链：

- `manifest.plugin` 不写，`/provider-status` 直接跳过这个 venue，插件页那一行于是显示
  「已关闭」、行页写「未注册」——尽管 `/health` 里 venue 数是正的。**必须写**。
- 插件页的源分组行由核心的**静态目录**维护。外部包不在目录里时，数据照常工作，只是
  没有分组行与配置齿轮；想让它出现，需要向上游提交一次目录登记。这不是安装失败。

## 8 · 用模板

```bash
mkdir -p ~/code/dsh-invest-provider-acme
cp -R <skill_dir>/templates/provider/. ~/code/dsh-invest-provider-acme/
cd ~/code/dsh-invest-provider-acme
pnpm install
pnpm approve-builds
grep -rln '__slug__\|__display_\|__MARKER_' . | xargs sed -i '' -e 's/__slug__/acme/g'   # 逐处核对，不要盲替
```

模板里的占位符与「复制后必须改的 6 处」写在
`<skill_dir>/templates/README.md`。`src/host/` 与 `src/client/` 是两种交付的
**样例**（默认不参与构建），按需接通或删掉 —— 见各自目录的 README。模板的
`src/shared/manifest.ts` 已带 `plugin: 'dsh-invest-provider-__slug__'`（改 slug 时与包名一起
替换）；漏了它插件页会显示「已关闭」（§7）。

**改完先跑** `pnpm run check:all`，它会同时验构建、类型、清单与打包四件事。


---

📡 Signals: [free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
