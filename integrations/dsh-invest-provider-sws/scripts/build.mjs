/**
 * dsh-invest-provider-sws 的 host 单入口构建。
 *
 * 本包没有浏览器半；产物只有 `lib/index.js`。SheetJS 解析器由运行期依赖
 * `dsh-invest-shared` 提供(它把 `xlsx` 编译在自己的产物里),本包不重复打。
 *
 * 自检拦的都是「esbuild 会通过、装进宿主才炸/静默失效」的错误：运行期 import 核心、
 * 核心被打进来、包名/清单漂移、sourcemap 混进 npm 包、某个数据面没被打包。
 */
import { build } from 'esbuild';
import { mkdir, readFile, rm } from 'node:fs/promises';

const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));

/*
 * 上游标记：域名 + 关键路径 + 上游字段名。
 * 少一个面时构建会成功、装上会静默少数据 —— 这是唯一能发现它的闸。
 */
const MARKERS = [
  'https://www.swsresearch.com',
  '/swindex/pdf/SwClass2021/StockClassifyUse_stock.xls',
  'sws:industry-history',
  '股票代码',
  '计入日期',
  '行业代码',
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
  external: ['dsh-invest', 'dsh-invest-shared'],
  charset: 'utf8',
});

const indexJs = await readFile(new URL('../lib/index.js', import.meta.url), 'utf8');
const problems = [];

if (indexJs.trim() === '') problems.push('lib/index.js 为空');
if (pkg.name !== 'dsh-invest-provider-sws') problems.push(`包名是 ${pkg.name}`);
if ((pkg.files ?? []).some((one) => one.endsWith('.map'))) {
  problems.push('package.json 的 files 里出现了 *.map');
}

// 核心只能是类型依赖:产物里不该出现运行期的 dsh-invest(含副作用 import)。
const CORE_IMPORT = /(?:from\s+|require\(\s*|import\s+)["']dsh-invest(?:\/[^"']*)?["']/;
if (CORE_IMPORT.test(indexJs)) problems.push('lib/index.js 运行期 import 了核心');

// 核心被打进来的证据(说明符会随 bundle 消失,所以查运行期字符串)。
for (const marker of ['ROUTE_PREFIX', 'createInvestHandler', 'LIFECYCLE_STAGES', 'dsh-invest-root']) {
  if (indexJs.includes(marker)) problems.push(`lib/index.js 里出现了核心源码标记「${marker}」`);
}

for (const marker of MARKERS) {
  if (!indexJs.includes(marker)) problems.push(`lib/index.js 里没有「${marker}」—— 某个面没被打包。`);
}
if (!indexJs.includes('dsh-invest-shared')) problems.push('lib/index.js 里没有 dsh-invest-shared（解析器没接上）');

if (problems.length > 0) {
  console.warn(`${pkg.name}: 产物自检失败:`);
  for (const problem of problems) console.warn(`  ${problem}`);
  process.exitCode = 1;
} else {
  const size = `${Math.round(Buffer.byteLength(indexJs) / 1024)}KB`;
  console.log(`${pkg.name}: lib/index.js (${size}) 构建完成;解析器由 dsh-invest-shared 提供,运行期只依赖宿主的注册面 + 共享包。`);
}
