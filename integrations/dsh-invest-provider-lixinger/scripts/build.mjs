/**
 * dsh-invest-provider-lixinger 的 host 单入口构建。
 *
 * 本包没有浏览器半:产物只有 `lib/index.js`,由宿主进程加载。
 * 自检拦的都是「esbuild 会通过、装进宿主才炸/静默失效」的错误:
 * 运行期 import 核心、核心被打进来、包名/清单漂移、sourcemap 混进 npm 包、
 * 某个数据面没被打包。
 */
import { build } from 'esbuild';
import { mkdir, readFile, rm } from 'node:fs/promises';

const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));

/*
 * 上游标记:每个数据面至少一个,写域名 + 关键路径 + 上游字段名。
 * 少一个面时构建会成功、装上会静默少数据 —— 这是唯一能发现它的闸。
 */
const MARKERS = [
  'open.lixinger.com',
  '/api/cn/index/tracking-fund',
  '/api/cn/index/fundamental',
  '/api/cn/index/constituents',
  '/api/cn/company/fundamental',
  '/api/cn/company/fs',
  '/api/cn/company/profile',
  '/api/cn/company/dividend',
  '/api/cn/company/equity-change',
  '/api/cn/company/pledge',
  '/api/cn/company/announcement',
  '/api/cn/index',
  '/api/cn/index/candlestick',
  '/api/cn/fund/net-value',
  '/api/cn/fund/dividend',
  'netValue',
  'total_return',
  'stockCode',
  'metricsList',
  'LIXINGER_TOKEN',
];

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
  // 核心与 DSH 官方包都是宿主提供的:打进来会得到第二份注册表或第二个 schemastery。
  external: ['dsh-invest', '@deepseek-ai/*'],
  charset: 'utf8',
});

const indexJs = await readFile(new URL('../lib/index.js', import.meta.url), 'utf8');
const problems = [];

if (indexJs.trim() === '') problems.push('lib/index.js 为空');
if (pkg.name !== 'dsh-invest-provider-lixinger') {
  problems.push(`包名是 ${pkg.name},不是 dsh-invest-provider-lixinger`);
}
if ((pkg.files ?? []).some((one) => one.endsWith('.map'))) {
  problems.push('package.json 的 files 里出现了 *.map —— sourcemap 不该进 npm 包');
}

// 核心只能是类型依赖:产物里不该出现运行期的 dsh-invest(含副作用 import)。
const CORE_IMPORT = /(?:from\s+|require\(\s*|import\s+)["']dsh-invest(?:\/[^"']*)?["']/;
if (CORE_IMPORT.test(indexJs)) {
  problems.push('lib/index.js 运行期 import 了核心 —— 只允许 `import type`（例外：identity / testing）。');
}

// 核心被打进来的证据(说明符会随 bundle 消失,所以查运行期字符串)。
for (const marker of ['ROUTE_PREFIX', 'createInvestHandler', 'LIFECYCLE_STAGES', 'dsh-invest-root']) {
  if (indexJs.includes(marker)) problems.push(`lib/index.js 里出现了核心源码标记「${marker}」`);
}

for (const marker of MARKERS) {
  if (!indexJs.includes(marker)) problems.push(`lib/index.js 里没有「${marker}」—— 某个面没被打包。`);
}

if (problems.length > 0) {
  console.warn(`${pkg.name}: 产物自检失败:`);
  for (const problem of problems) console.warn(`  ${problem}`);
  process.exitCode = 1;
} else {
  const size = `${Math.round(Buffer.byteLength(indexJs) / 1024)}KB`;
  console.log(`${pkg.name}: lib/index.js (${size}) 构建完成;零运行期依赖。`);
}
