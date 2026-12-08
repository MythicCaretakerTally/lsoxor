/**
 * 两半的 esbuild 配置与共享标记。
 *
 * 单独成模块是为了让**一次性构建**(`build.mjs`)与**监听构建**(`watch.mjs`)用
 * 同一份配置:如果 watch 复制一份 esbuild 选项,两者迟早会在 banner / external /
 * charset 上分叉,而分叉的表现是「监听构建出来的产物装不上」——最难查的一类问题。
 * @module dsh-invest/scripts/esbuild-config
 */

import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';

/** 包清单(banner id 与日志都要用)。 */
export const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));

/**
 * 构建时间戳:写进 host 注册日志与客户端控制台。
 *
 * 加它的直接原因:host 半不参与热重载 —— 刷新页面只换前端,于是「界面是新的、
 * host 是旧的」极难发现。把时间戳打进两边,一眼就能对照。
 *
 * 为什么不用 `new Date()`:那样**同一个提交**在两台机器上会构建出不同的字节,
 * `release:verify-installed` 于是对着 registry 报「已发布,但内容不同 —— 版本号没升
 * 就改了东西」。那句话在字节确实不同的时候是对的,但在这里它是假的:版本号没动、
 * 代码也没动,只有构建机的钟在动(2026-11-04 的 Release 演练就是这样红的)。
 *
 * 取**提交时间**:同一个提交永远得到同一个字节,而「新旧」这个用途一点没损 ——
 * 换一个提交就换一个时间戳。`SOURCE_DATE_EPOCH` 仍可覆盖(可复现构建的通行约定)。
 */
function stampOf() {
  const epoch = Number(process.env.SOURCE_DATE_EPOCH);
  if (Number.isFinite(epoch) && epoch > 0) {
    return new Date(epoch * 1000).toISOString().replace('T', ' ').slice(0, 19);
  }
  try {
    const iso = execFileSync('git', ['log', '-1', '--format=%cI'], {
      cwd: import.meta.dirname, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (iso !== '') return new Date(iso).toISOString().replace('T', ' ').slice(0, 19);
  } catch {
    /* 不在 git 仓库里(打包后的产物、浅克隆):退回当前时间 */
  }
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

export const BUILD_STAMP = stampOf();

/**
 * 注入到两半里的 define。
 *
 * `__PLUGIN_VERSION__` 取 package.json 的版本 —— 关于页与更新检查都以它为「当前版本」,
 * 所以它不能是源码里再抄一遍的字面量(抄一遍就有两个真源)。
 */
export const define = {
  __BUILD_STAMP__: JSON.stringify(BUILD_STAMP),
  __PLUGIN_VERSION__: JSON.stringify(pkg.version),
};

/**
 * browser 半必须保持 external 的模块:由宿主 loader 的 require 解析。
 *
 * ⚠️ 这里**不能**加 `dsh-invest` 或 `dsh-invest-home`。esbuild 的包名 external 会连
 * 子路径一起外部化,而宿主客户端模块表只登记每个包的 `./client` 一个 id ——
 * `dsh-invest/identity` / `dsh-invest-home/card-id` 这类纯函数子路径在浏览器里没有
 * 行可查,留成运行期 require 会让整份插件静默不激活(首页卡片全部显示「卡片组件
 * 未加载」)。纯函数子路径应当被打进产物。浏览器半只外部化已登记的
 * `dsh-invest/client`(模块表把 `/client` 折成包 id)。
 */
export const CLIENT_EXTERNAL = ['react', 'react-dom', 'react-dom/*', 'react/jsx-runtime', '@deepseek-ai/*'];

/**
 * 浏览器半的 banner/footer:把产物包成宿主 __ModuleLoader__ 认的 CJS factory。
 *
 * 包名是**参数**而不是从本包清单读的:子插件(dsh-invest-pine)也走这同一个 factory
 * 外壳,而 Desktop 会校验 ModuleLoader id 与**各自的**包名一致 —— 写错一个字符
 * 就是整份客户端插件静默不注册。
 * @param name - 该包在 package.json 里的 name。
 */
export function clientBanner(name) {
  return [
    `window.__ModuleLoader__.load({ id: ${JSON.stringify(name)}, factory: (require) => {`,
    'var module = { exports: {} };',
    'var exports = module.exports;',
  ].join('\n');
}

/**
 * 包内按需 chunk 的 banner。
 *
 * 与 clientBanner 的差别只有 `chunk` 字段：宿主据此把它登记成
 * `<包名>/<文件名>`，再用 `require.async('./<文件名>')` 按需取回。
 * @param name - 包名（与父 bundle 相同）。
 * @param fileName - `client.<name>.js`。
 */
export function clientChunkBanner(name, fileName) {
  return [
    `window.__ModuleLoader__.load({ id: ${JSON.stringify(name)}, chunk: ${JSON.stringify(fileName)}, factory: (require) => {`,
    'var module = { exports: {} };',
    'var exports = module.exports;',
  ].join('\n');
}

/** banner 的收尾(两个包共用同一份 factory 外壳)。 */
export const CLIENT_FOOTER = '\nreturn module.exports;\n}});';

/** 核心浏览器半的 banner(包名来自本包清单)。 */
export const banner = clientBanner(pkg.name);

/** 兼容旧名:核心构建脚本按 `footer` 引用它。 */
export const footer = CLIENT_FOOTER;

/** host 半:node 20 ESM,只留静态路由与配置 schema。 */
export const HOST_BUILD = {
  entryPoints: ['src/index.ts'],
  outfile: 'lib/index.js',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  sourcemap: true,
  // 宿主提供的服务类型/工具一律不打包(schemastery 由宿主 node_modules 解析)。
  // `ws` 是运行时依赖:它的可选原生 require 不能被 esbuild 解析,标 external 后
  // 由 Node 在加载 lib/index.js 时从本包的 dependencies 里解析。
  external: ['@deepseek-ai/*', 'ws'],
  // 默认(ascii)会把每个中文字符转成 \uXXXX 转义:产物更大、日志里读不出中文,
  // 而且产物自检按字面找阶段名会找不到。UTF-8 是这两半都安全的选择。
  charset: 'utf8',
  define,
};

/** 一致性套件入口：给 provider 测试用的纯函数，不打进 host/client 产物。 */
export const TESTING_BUILD = {
  entryPoints: ['src/testing.ts'],
  outfile: 'lib/testing.js',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  sourcemap: true,
  external: ['@deepseek-ai/*', 'ws'],
  charset: 'utf8',
  define,
};

/** 身份纯值入口：provider 唯一允许的 value-import。 */
export const IDENTITY_BUILD = {
  entryPoints: ['src/identity.ts'],
  outfile: 'lib/identity.js',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  sourcemap: true,
  external: ['@deepseek-ai/*'],
  charset: 'utf8',
  define,
};

/** 浏览器半:CJS factory,react 与 @deepseek-ai/* 由宿主模块表解析。 */
export const CLIENT_BUILD = {
  entryPoints: ['src/client/index.ts'],
  outfile: 'lib/client.js',
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: ['es2022'],
  jsx: 'automatic',
  // react / react-dom / react/jsx-runtime 是浏览器半的**平台种子模块**
  // (DSH 自己的客户端产物里就有 require("react-dom")),必须标 external。
  // @deepseek-ai/* 同理:由宿主 loader 的模块表解析。
  external: CLIENT_EXTERNAL,
  // 必须优先 CJS 入口:react 系在浏览器端由宿主以 CJS 形态种子化。
  mainFields: ['browser', 'module', 'main'],
  charset: 'utf8',
  define,
  /*
   * 只压空白，不改标识符、不做语义改写。
   *
   * 这一半是**每次页面加载都要解析**的：宿主把 client.js 当模块脚本执行，
   * 7.3MB 的产物里约 2MB 是缩进与换行。量出来的结果是 7.3MB → 5.3MB、
   * gzip 1.57MB → 1.26MB，而 sourcemap 仍把每个位置映射回 TS。
   *
   * 口径与宿主自己的客户端预设一致：
   * DSH 的客户端构建预设（`tsdown.client.ts`）的
   * `minify: { compress: false, mangle: false }` —— 压缩文本，但标识符保持
   * 可读（排障时它们是产物里唯一的锚点）。所以这里刻意**不**开
   * `minifyIdentifiers` / `minifySyntax`。
   */
  minifyWhitespace: true,
  banner: { js: banner },
  footer: { js: footer },
  /*
   * 浏览器半也带 sourcemap,而且它不只是一个本地文件:DSH 的 client-modules
   * 原生支持客户端 sourcemap(它会读 `${clientPath}.map` 并把 sourceMappingURL
   * 追加到产物上;文件不存在时视为可选、不报错)。所以浏览器 devtools 能直接
   * 看到我们的 TS 源码。
   *
   * ⚠️ map 不进 npm 包:package.json 的 files 是显式清单,里面没有 *.map。
   */
  sourcemap: true,
};
