/**
 * dsh-invest-provider-fmp 的双入口构建。
 *
 * host 半构建 `lib/index.js`，client 半构建 `lib/client.js`。
 * 自检拦的都是「esbuild 会通过、装进宿主才炸/静默失效」的错误:
 * 运行期 import 核心、核心被打进来、包名/清单漂移、sourcemap 混进 npm 包、
 * 某个数据面没被打包。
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
  // schemastery 由宿主解析(与 watchlist 的 host 半同一个理由):它是 Config 的
  // 运行时依赖,但装进包的会是一份与宿主不同版本的 schema 库。
  external: ['dsh-invest', '@deepseek-ai/*'],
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
if (clientJs.trim() === '') problems.push('lib/client.js 为空');
if (!clientJs.startsWith(CLIENT_BANNER)) problems.push('lib/client.js 的 banner id 与包名不一致 —— Desktop 会拒绝加载。');
if (!clientJs.includes(CLIENT_FOOTER.trim())) problems.push('lib/client.js 缺少收尾的 factory footer。');
if (pkg.dsh?.client?.platform !== 'web') problems.push('清单没有声明 dsh.client.platform = web');
if (!clientJs.includes('data-executor-ui')) problems.push('lib/client.js 里没有执行器界面 —— 提供方界面没被打包。');

if (indexJs.trim() === '') problems.push('lib/index.js 为空');
if (pkg.name !== 'dsh-invest-provider-fmp') {
  problems.push(`包名是 ${pkg.name},不是 dsh-invest-provider-fmp`);
}
if ((pkg.files ?? []).some((one) => one.endsWith('.map'))) {
  problems.push('package.json 的 files 里出现了 *.map —— sourcemap 不该进 npm 包');
}

// 核心只能是类型依赖:产物里不该出现运行期的 dsh-invest(含副作用 import)。
// `dsh-invest/identity` 是契约允许的值导入(纯函数),与 binance 的判据一致。
const CORE_IMPORT = /(?:from\s+|require\(\s*|import\s+)["']dsh-invest(?:\/[^"']*)?["']/;
if (CORE_IMPORT.test(indexJs.replaceAll('dsh-invest/identity', ''))) {
  problems.push('lib/index.js 运行期 import 了核心 —— 只允许 `import type`(身份子路径除外)。');
}

// 核心被打进来的证据(说明符会随 bundle 消失,所以查运行期字符串)。
for (const marker of ['ROUTE_PREFIX', 'createInvestHandler', 'LIFECYCLE_STAGES', 'dsh-invest-root']) {
  if (indexJs.includes(marker)) problems.push(`lib/index.js 里出现了核心源码标记「${marker}」`);
}

// Config 的运行时依赖必须**留在外部**:打进来会把 schemastery 复制一份。
if (!/from\s*["']@deepseek-ai\/schemastery["']/.test(indexJs)) {
  problems.push('lib/index.js 没有把 @deepseek-ai/schemastery 留成外部 import —— Config 会拿到另一份 schema 库。');
}

// 入口必须真的带上了两个数据面;否则构建成功、装上没数据/搜不到/湖里没有。
for (const marker of [
  'financialmodelingprep.com',
  '/historical-price-eod/full',
  '/historical-chart',
  '/most-actives',
  '/stock-list',
  'apikey',
  'FMP_API_KEY',
]) {
  if (!indexJs.includes(marker)) problems.push(`lib/index.js 里没有「${marker}」—— 某个面没被打包。`);
}

if (problems.length > 0) {
  console.warn(`${pkg.name}: 产物自检失败:`);
  for (const problem of problems) console.warn(`  ${problem}`);
  process.exitCode = 1;
} else {
  const size = `${Math.round(Buffer.byteLength(indexJs) / 1024)}KB`;
  console.log(`${pkg.name}: lib/index.js (${size}) 构建完成;运行期只依赖宿主的 schemastery。`);
}
