/**
 * `dsh-invest-shared` 的编译:把 SheetJS Community Edition 从 ESM 入口
 * 裁进 `lib/index.js`。`xlsx` 只在 devDependencies,发布清单没有运行期依赖,
 * 因此用户的 pnpm 11 不会遇到它被拒绝的 URL 子依赖。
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
  charset: 'utf8',
});

const indexJs = await readFile(new URL('../lib/index.js', import.meta.url), 'utf8');
const problems = [];

if (indexJs.trim() === '') problems.push('lib/index.js 为空');
if (pkg.name !== 'dsh-invest-shared') problems.push(`包名是 ${pkg.name}`);
if ((pkg.files ?? []).some((one) => one.endsWith('.map'))) {
  problems.push('package.json 的 files 里出现了 *.map');
}
if (/(?:from\s+|require\(\s*|import\s+)["']xlsx["']/u.test(indexJs)) {
  problems.push('lib/index.js 还 import 了 xlsx —— 解析器没被打包进来');
}
if (!indexJs.includes('SheetJS')) problems.push('lib/index.js 里没有 SheetJS 标记（解析器没打进产物）');
if (!/\bexport\s*\{/u.test(indexJs)) problems.push('lib/index.js 没有导出 read/utils/SSF');

if (problems.length > 0) {
  console.warn(`${pkg.name}: 产物自检失败:`);
  for (const problem of problems) console.warn(`  ${problem}`);
  process.exitCode = 1;
} else {
  const size = `${Math.round(Buffer.byteLength(indexJs) / 1024)}KB`;
  console.log(`${pkg.name}: lib/index.js (${size}) 构建完成;SheetJS 已打进产物,无运行期依赖。`);
}
