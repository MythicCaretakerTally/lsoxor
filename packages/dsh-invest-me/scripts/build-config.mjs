/**
 * dsh-invest-me 的三份 esbuild 配置(与执行分离,测试可读)。
 *
 * externals 与 factory 外壳来自核心构建配置,不复制:宿主平台的种子模块表只有一份。
 * 本包**不** value-import 核心(`dsh-invest` 仍标 external 只是保险)。
 *
 * @module dsh-invest-me/scripts/build-config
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

/** host 半:node 20 ESM;本包没有 host 能力,只留一个可挂的空 apply。 */
export const HOST_BUILD = {
  entryPoints: ['src/index.ts'],
  outfile: 'lib/index.js',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  sourcemap: true,
  external: ['dsh-invest', '@deepseek-ai/*'],
  charset: 'utf8',
};

/**
 * 条目契约的**值入口**:下游插件直接 `import { ME_ITEMS_SLOT, meEntry } from
 * 'dsh-invest-me/entries'`。只带常量与一个打标签的工厂,不碰 React 运行期。
 */
export const ENTRIES_BUILD = {
  entryPoints: ['src/entries.ts'],
  outfile: 'lib/entries.js',
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: ['es2022'],
  charset: 'utf8',
};

const BUILD_STAMP = new Date().toISOString();

/** 浏览器半:CJS factory。 */
export const CLIENT_BUILD = {
  entryPoints: ['src/client/index.tsx'],
  outfile: 'lib/client.js',
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: ['es2022'],
  jsx: 'automatic',
  external: [...CLIENT_EXTERNAL, 'dsh-invest/client'],
  mainFields: ['browser', 'module', 'main'],
  charset: 'utf8',
  sourcemap: true,
  banner: { js: CLIENT_BANNER },
  footer: { js: CLIENT_FOOTER },
  define: {
    __ME_VERSION__: JSON.stringify(pkg.version),
    __ME_BUILD__: JSON.stringify(BUILD_STAMP),
  },
};
