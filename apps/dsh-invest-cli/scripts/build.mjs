/**
 * 单入口构建 + 三条产物自检。
 *
 * 自检拦的都是「esbuild 会通过、装到用户机器上才炸或悄悄多出依赖」的错误:
 * - 丢了 shebang:tarball 里的 bin 直接执行会报 SyntaxError;
 * - 核心从 `import type` 漏成运行期 import:装 CLI 就得拖上整个核心;
 * - 出现 `node:` 之外的裸 import:零运行期依赖的前提就没了(用户机器上没这个模块)。
 */
import { build } from 'esbuild';
import { chmod, mkdir, readFile } from 'node:fs/promises';

const OUT = 'bin/dsh-invest.js';

await mkdir('bin', { recursive: true });
await build({
  entryPoints: ['src/main.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outfile: OUT,
  banner: { js: '#!/usr/bin/env node' },
  /*
   * 核心只该以 `import type` 出现(打包时擦除)。把它(含子路径)标成 external,
   * 是为了让**值 import 漏进来时它留在产物里**、被下面的自检抓住 —— 否则
   * esbuild 会静默把整个核心(甚至浏览器半)打进 bin,自检反而看不见。
   * 顺带:CLI 构建不依赖核心先构建。
   */
  external: ['dsh-invest', 'dsh-invest/*'],
});
await chmod(OUT, 0o755);

const text = await readFile(OUT, 'utf8');

/**
 * 产物里所有静态/动态 import 与 require 的说明符。
 * 逐个匹配比「全文搜 dsh-invest」准:后者会被字符串字面量误伤。
 */
function importSpecifiers(source) {
  const patterns = [
    /\bfrom\s*["']([^"']+)["']/g,
    /\bimport\s*["']([^"']+)["']/g,
    /\bimport\s*\(\s*["']([^"']+)["']/g,
    /\brequire\s*\(\s*["']([^"']+)["']/g,
  ];
  const found = [];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) found.push(match[1]);
  }
  return found;
}

const problems = [];
if (!text.startsWith('#!/usr/bin/env node')) {
  problems.push('产物没有以 shebang 开头 —— bin 直接执行会失败。');
}

const specifiers = importSpecifiers(text);

// 核心只允许 import type(打包时擦除),产物里不该有它的说明符。
if (specifiers.includes('dsh-invest')) {
  problems.push('产物运行期 import 了 dsh-invest —— 只允许 `import type`(打包时应被擦除)。');
}

const foreign = [...new Set(specifiers.filter((one) => !one.startsWith('node:') && one !== 'dsh-invest'))];
if (foreign.length > 0) {
  problems.push(`产物里有 node: 之外的裸 import:${foreign.join(', ')} —— 零运行期依赖被破坏。`);
}

if (problems.length > 0) {
  console.warn('dsh-invest-cli: 产物自检失败:');
  for (const problem of problems) console.warn(`  ${problem}`);
  process.exitCode = 1;
} else {
  const size = `${Math.round(Buffer.byteLength(text) / 1024)}KB`;
  console.log(`dsh-invest-cli: ${OUT} (${size}) 构建完成;shebang 就位,运行期 import 只有 node: 内置。`);
}
