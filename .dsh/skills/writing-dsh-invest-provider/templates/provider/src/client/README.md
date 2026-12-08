# `src/client/`：提供界面的样例

这个文件夹默认**不参与构建**，也不进 typecheck（`tsconfig.json` 的 include 只覆盖
`src/**/*.ts`）。它是四个片段的样例：

| 文件 | 演示什么 | 对应指南 |
|---|---|---|
| `index.tsx` | 浏览器半入口：动态注入 + 三处首页注册 + 详情 tab | [页面与 tab](https://docs.dsh-invest.com/page-tabs) |
| `home-tab.tsx` | 首页 tab：`invest.data` 订阅、四态、`active` 门控 | 技能 writing-dsh-invest-provider 的首页分册 |
| `home-card.tsx` | 首页卡片的组件与详情（**不取数**） | 技能 writing-dsh-invest-provider 的首页分册 |
| `detail-tab.tsx` | 标的详情 tab：注册、`when`、`ctx.market` | [页面与 tab](https://docs.dsh-invest.com/page-tabs) |

## 启用它的四步

**1) `tsconfig.json`**

```jsonc
{
  "compilerOptions": {
    "jsx": "react-jsx",
    "lib": ["ES2022", "DOM"]
  },
  "include": ["src/**/*.ts", "src/**/*.tsx"]
}
```

`DOM` 是必需的：客户端半会用到 `setTimeout` / `IntersectionObserver` / `document`，
而基础 tsconfig 只给 ES2022。

类型从已安装的 `dsh-invest` / `dsh-invest-home` 解析；不需要把 paths 指到核心源码。

**2) `package.json`**

- `exports` 加 `"./client": "./lib/client.js"`；
- `files` 加 `"lib/client.js"`（不加时本地能跑、装到用户机器上什么也没有）；
- `dsh.client.platform = "web"`；可选 `dsh.client.inject = ["dsh-invest", "dsh-invest-home"]`
  （信息性：影响 factory 预取与 HMR 摘要，不是服务注入）；
- `peerDependencies` 加 `react` / `react-dom`（`^18`）与 `dsh-invest-home`；
- `devDependencies` 加 `react` / `react-dom` / `@types/react` / `@types/react-dom` /
  `dsh-invest-home`；
- `scripts.verify:pack` 不变，但要按第 4 步加两条断言。

**3) `scripts/build.mjs` 加第二个入口**

```js
/*
 * 浏览器半是 CJS factory：宿主 __ModuleLoader__ 按 banner 里的包名登记它，
 * Desktop 还会核对这个名字，写错一个字符就是整份客户端插件静默不注册。
 */
const CLIENT_EXTERNAL = [
  'react', 'react-dom', 'react-dom/*', 'react/jsx-runtime', '@deepseek-ai/*',
];
const CLIENT_BANNER = [
  `window.__ModuleLoader__.load({ id: ${JSON.stringify(pkg.name)}, factory: (require) => {`,
  'var module = { exports: {} };',
  'var exports = module.exports;',
].join('\n');
const CLIENT_FOOTER = '\nreturn module.exports;\n}});';

await build({
  absWorkingDir: new URL('..', import.meta.url).pathname,
  entryPoints: ['src/client/index.tsx'],
  outfile: 'lib/client.js',
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: ['es2022'],
  jsx: 'automatic',
  // `dsh-invest/client` 是宿主模块表里的运行期外部模块；只外部化这一个子路径，
  // 不要把整包标 external（identity 这类纯函数子路径在浏览器里没有模块行可查）。
  external: [...CLIENT_EXTERNAL, 'dsh-invest/client', 'dsh-invest-home/client'],
  mainFields: ['browser', 'module', 'main'],
  sourcemap: true,
  charset: 'utf8',
  banner: { js: CLIENT_BANNER },
  footer: { js: CLIENT_FOOTER },
});
```

并在自检里加三条：`lib/client.js` 非空、以 `CLIENT_BANNER` 开头、含 `CLIENT_FOOTER`。
`package.json` 的 `files` 不要收 `*.map`：sourcemap 只留在构建目录。

**4) `scripts/verify-pack.mjs` 加两条**

```js
check(pkg.exports?.['./client'] === './lib/client.js', 'exports["./client"] 指向浏览器产物');
check(pkg.dsh?.client?.platform === 'web', 'dsh.client.platform = web');
```

## 删掉不用的

- 不要首页卡片：删 `home-card.tsx` 与 `index.tsx` 里对应的两段注册。
- 不要详情 tab：删 `detail-tab.tsx` 与 `index.tsx` 里的 `registerAcmeDetailTab`。
- 只做一个 tab：保留 `index.tsx` 的最小骨架即可。

**别把 `src/client` 留在包里却不接线**：复制的包会多发一份源码、多一份维护负担，而用户
看不到任何界面。要么按上面四步接通，要么删掉。

## 验证

```bash
pnpm run check:all   # build + typecheck + verify:pack + test
```

界面本身必须走真实页面：把包装进 DSH profile，重启宿主 → 刷新页面 → 打开投资面板 →
首页 tab/卡片 → 详情页 tab → 断言真实文本与数字 → 截图自己看过。
