/**
 * dsh-invest-schedule 的两份 esbuild 配置。
 *
 * externals 与 factory 外壳来自核心构建配置(不复制):宿主平台的种子模块表
 * 只有一份。host 半把 `@deepseek-ai/*` 留给宿主解析;client 半只留 React 与
 * 宿主包,`lucide-react` 打进产物。
 *
 * @module dsh-invest-schedule/scripts/build-config
 */
import { readFile } from 'node:fs/promises';
import {
  CLIENT_EXTERNAL,
  CLIENT_FOOTER,
  clientBanner,
} from '../../dsh-invest/scripts/esbuild-config.mjs';

/** 本包清单。 */
export const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));

export { CLIENT_EXTERNAL, CLIENT_FOOTER };

/** 浏览器半的 banner:包名必须是本包。 */
export const CLIENT_BANNER = clientBanner(pkg.name);

/** host 半:核心只有类型 import;storage-domain 由宿主的依赖图解析。 */
export const HOST_BUILD = {
  entryPoints: ['src/index.ts'],
  outfile: 'lib/index.js',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  sourcemap: true,
  external: ['dsh-invest', '@deepseek-ai/*', 'zod'],
  charset: 'utf8',
};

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
};
