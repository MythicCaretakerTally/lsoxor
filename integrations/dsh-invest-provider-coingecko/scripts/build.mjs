/**
 * dsh-invest-provider-coingecko 的 host 单入口构建。
 *
 * 本包没有浏览器半:产物只有 `lib/index.js`,由宿主进程加载。
 * 自检拦的都是「esbuild 会通过、装进宿主才炸/静默失效」的错误:
 * 运行期 import 核心、核心被打进来、包名/清单漂移、sourcemap 混进 npm 包、
 * 某个数据面没被打包。
 */
import { build } from 'esbuild';
import { mkdir, readFile, rm } from 'node:fs/promises';

const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));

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

const indexJs = await readFile(new URL('../lib/index.js', import.meta.url), 'utf8');
const problems = [];

if (indexJs.trim() === '') problems.push('lib/index.js 为空');
if (pkg.name !== 'dsh-invest-provider-coingecko') {
  problems.push(`包名是 ${pkg.name},不是 dsh-invest-provider-coingecko`);
}
if ((pkg.files ?? []).some((one) => one.endsWith('.map'))) {
  problems.push('package.json 的 files 里出现了 *.map —— sourcemap 不该进 npm 包');
}

// 核心只能是类型依赖:产物里不该出现运行期的 dsh-invest(含副作用 import)。
const CORE_IMPORT = /(?:from\s+|require\(\s*|import\s+)["']dsh-invest(?:\/[^"']*)?["']/;
if (CORE_IMPORT.test(indexJs)) {
  problems.push('lib/index.js 运行期 import 了核心 —— 只允许 `import type`。');
}

// 核心被打进来的证据(说明符会随 bundle 消失,所以查运行期字符串)。
for (const marker of ['ROUTE_PREFIX', 'createInvestHandler', 'LIFECYCLE_STAGES', 'dsh-invest-root']) {
  if (indexJs.includes(marker)) problems.push(`lib/index.js 里出现了核心源码标记「${marker}」`);
}

// Config 的运行时依赖必须**留在外部**:打进来会把 schemastery 复制一份。
if (!/from\s*["']@deepseek-ai\/schemastery["']/.test(indexJs)) {
  problems.push('lib/index.js 没有把 @deepseek-ai/schemastery 留成外部 import —— Config 会拿到另一份 schema 库。');
}

// 入口必须真的带上了搜索/资料两跳、市值榜、Key 头与默认引用名;否则构建成功、装上没数据。
for (const marker of [
  'api.coingecko.com',
  '/api/v3/search',
  '/api/v3/coins',
  '/api/v3/coins/markets',
  'market_cap_desc',
  'market_cap_rank',
  'localization=false',
  'x-cg-demo-api-key',
  'COINGECKO_API_KEY',
  'coin-description',
  'coin-market',
  'coin-links',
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
