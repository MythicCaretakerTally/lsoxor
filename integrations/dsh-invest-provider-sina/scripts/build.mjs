/**
 * dsh-invest-provider-sina 的 host 单入口构建。
 *
 * 本包没有浏览器半:产物只有 `lib/index.js`,由宿主进程加载。
 * 自检拦的都是「esbuild 会通过、装进宿主才炸/静默失效」的错误:
 * 运行期 import 核心、核心被打进来、包名/清单漂移、sourcemap 混进 npm 包、
 * 全球行情面没被打包。
 */
import { build } from 'esbuild';
import { mkdir, readFile, rm } from 'node:fs/promises';
import {
  CLIENT_EXTERNAL,
  CLIENT_FOOTER,
  clientBanner,
} from '../../../packages/dsh-invest/scripts/esbuild-config.mjs';

const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const CLIENT_BANNER = clientBanner(pkg.name);

await rm(new URL('../lib', import.meta.url), { recursive: true, force: true });
await mkdir(new URL('../lib', import.meta.url), { recursive: true });

await build({
  absWorkingDir: new URL('..', import.meta.url).pathname,
  entryPoints: ['src/index.ts'],
  outfile: 'lib/index.js',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  sourcemap: true,
  // 核心只能是类型依赖:运行时由宿主提供,不能打进来(会变成第二份注册表)。
  // `dsh-invest/identity` 是契约允许的纯值入口,同样留在外部。
  external: ['dsh-invest', 'dsh-invest/identity'],
  charset: 'utf8',
});

await build({
  absWorkingDir: new URL('..', import.meta.url).pathname,
  entryPoints: ['src/client/index.ts'],
  outfile: 'lib/client.js',
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: ['es2022'],
  jsx: 'automatic',
  external: [...CLIENT_EXTERNAL, 'dsh-invest/client'],
  mainFields: ['browser', 'module', 'main'],
  sourcemap: true,
  charset: 'utf8',
  banner: { js: CLIENT_BANNER },
  footer: { js: CLIENT_FOOTER },
});

const indexJs = await readFile(new URL('../lib/index.js', import.meta.url), 'utf8');
const clientJs = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8');
const problems = [];

if (indexJs.trim() === '') problems.push('lib/index.js 为空');
if (clientJs.trim() === '') problems.push('lib/client.js 为空');
if (pkg.name !== 'dsh-invest-provider-sina') {
  problems.push(`包名是 ${pkg.name},不是 dsh-invest-provider-sina`);
}
if ((pkg.files ?? []).some((one) => one.endsWith('.map'))) {
  problems.push('package.json 的 files 里出现了 *.map —— sourcemap 不该进 npm 包');
}

// 核心只能是类型依赖:产物里不该出现运行期的 dsh-invest(含副作用 import)。
const CORE_IMPORT = /(?:from\s+|require\(\s*|import\s+)["']dsh-invest(?:\/[^"']*)?["']/;
if (CORE_IMPORT.test(indexJs.replaceAll('dsh-invest/identity', ''))
  || CORE_IMPORT.test(clientJs.replaceAll('dsh-invest/identity', ''))) {
  problems.push('lib/ 运行期 import 了核心 —— 只允许 `import type`（身份子路径除外）。');
}

// 核心被打进来的证据(说明符会随 bundle 消失,所以查运行期字符串)。
for (const marker of ['ROUTE_PREFIX', 'createInvestHandler', 'LIFECYCLE_STAGES', 'dsh-invest-root']) {
  if (indexJs.includes(marker)) problems.push(`lib/index.js 里出现了核心源码标记「${marker}」`);
}

// 入口必须真的带上了全球行情面;否则构建成功、卡片仍然一片空。
for (const marker of [
  'https://hq.sinajs.cn/list=',
  'sina:global',
  'b_KOSPI',
  'hf_OIL',
  '新浪',
]) {
  if (!indexJs.includes(marker)) problems.push(`lib/index.js 里没有「${marker}」—— 行情面没被打包。`);
}

if (!clientJs.includes('sina:range')) problems.push('lib/client.js 里没有 sina:range —— 组合列没被打包。');

if (problems.length > 0) {
  console.warn(`${pkg.name}: 产物自检失败:`);
  for (const problem of problems) console.warn(`  ${problem}`);
  process.exitCode = 1;
} else {
  const hostSize = `${Math.round(Buffer.byteLength(indexJs) / 1024)}KB`;
  const clientSize = `${Math.round(Buffer.byteLength(clientJs) / 1024)}KB`;
  console.log(`${pkg.name}: lib/index.js (${hostSize}) + lib/client.js (${clientSize}) 构建完成。`);
}
