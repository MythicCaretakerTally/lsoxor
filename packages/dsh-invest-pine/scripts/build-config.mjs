/**
 * dsh-invest-pine 的两份 esbuild 配置(与执行分离)。
 *
 * 为什么单独成模块:`tests/build/config.spec.ts` 要直接断言 pine 的 client external
 * 里**确实带 `dsh-invest`**。如果配置留在 `build.mjs` 里,import 它会执行一次完整
 * 构建 —— 测试就成了构建的副作用,而且「配置写错」与「构建坏了」两种失败分不开。
 *
 * externals 与 factory 外壳来自**核心的构建配置**,不在这里复制一份:宿主平台的
 * 种子模块表只有一份,复制出来的列表迟早会与核心漂移。banner 的包名仍是**本包**的
 * —— Desktop 校验 loader id 与各自包名一致。
 * @module dsh-invest-pine/scripts/build-config
 */
import { readFile } from 'node:fs/promises';
import {
  CLIENT_EXTERNAL,
  CLIENT_FOOTER,
  clientBanner,
} from '../../dsh-invest/scripts/esbuild-config.mjs';

/** 本包清单(banner id 与 files 自检都要用)。 */
export const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));

export { CLIENT_EXTERNAL, CLIENT_FOOTER };

/** 浏览器半的 banner:包名必须是本包,否则 Desktop 拒绝加载。 */
export const CLIENT_BANNER = clientBanner(pkg.name);

/** host 半:node 20 ESM;pinets 由 peer 提供,核心只有类型 import。 */
export const HOST_BUILD = {
  entryPoints: ['src/index.ts'],
  outfile: 'lib/index.js',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  sourcemap: true,
  external: ['dsh-invest', 'pinets'],
  charset: 'utf8',
};

/**
 * 浏览器半:CJS factory。
 *
 * `@deepseek-ai/*` 与 react 是宿主种子模块(列表从核心配置来);`dsh-invest` 是
 * 本包的 peer,浏览器端由宿主 loader 从 profile 解析。其余三个 Vela/pinets 包
 * 刻意**不** external —— 不打包就等于装上了跑不起来。
 */
export const CLIENT_BUILD = {
  entryPoints: ['src/client/index.ts'],
  outfile: 'lib/client.js',
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: ['es2022'],
  external: [...CLIENT_EXTERNAL, 'dsh-invest/client'],
  mainFields: ['browser', 'module', 'main'],
  charset: 'utf8',
  sourcemap: true,
  banner: { js: CLIENT_BANNER },
  footer: { js: CLIENT_FOOTER },
};
