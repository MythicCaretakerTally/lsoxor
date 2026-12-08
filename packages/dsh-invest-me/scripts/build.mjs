/**
 * 双入口构建 + 契约值入口 + 产物自检。
 *
 * 自检拦的都是「esbuild 会通过、装进宿主才炸/静默失效」的错误:loader id 与包名
 * 不一致、核心被打进来、sourcemap 混进 npm 包、运行时引用外部 CDN。
 */
import { build } from 'esbuild';
import { mkdir, readFile, rm } from 'node:fs/promises';
import {
  CLIENT_BANNER,
  CLIENT_BUILD,
  CLIENT_FOOTER,
  ENTRIES_BUILD,
  HOST_BUILD,
  pkg,
} from './build-config.mjs';

await rm('lib', { recursive: true, force: true });
await mkdir('lib', { recursive: true });

await build(HOST_BUILD);
await build(CLIENT_BUILD);
await build(ENTRIES_BUILD);

const problems = [];
const indexJs = await readFile('lib/index.js', 'utf8');
const clientJs = await readFile('lib/client.js', 'utf8');
const entriesJs = await readFile('lib/entries.js', 'utf8');

if (indexJs.trim() === '') problems.push('lib/index.js 为空');
if (clientJs.trim() === '') problems.push('lib/client.js 为空');
if (entriesJs.trim() === '') problems.push('lib/entries.js 为空');

if (!clientJs.startsWith(CLIENT_BANNER)) {
  problems.push(`lib/client.js 的 banner id 与包名(${pkg.name})不一致 —— Desktop 会拒绝加载。`);
}
if (!clientJs.includes(CLIENT_FOOTER.trim())) {
  problems.push('lib/client.js 缺少收尾的 factory footer。');
}
if ((pkg.files ?? []).some((one) => one.endsWith('.map'))) {
  problems.push('package.json 的 files 里出现了 *.map —— sourcemap 不该进 npm 包。');
}

// 核心只允许 import type:三份产物里都不该出现运行期的 dsh-invest。
const CORE_IMPORT = /(?:from\s+|require\(\s*|import\s+)["']dsh-invest(?:\/(?!client["'])[^"']*)?["']/;
for (const [file, text] of [['lib/index.js', indexJs], ['lib/client.js', clientJs], ['lib/entries.js', entriesJs]]) {
  if (CORE_IMPORT.test(text)) problems.push(`${file} 运行期 import 了核心 —— 只允许 \`import type\`。`);
}

// 核心浏览器半被打进来的证据(说明符会随 bundle 消失,所以查运行期字符串)。
for (const marker of ['dsh-invest.windows', 'dsh-invest-root', 'chart.status.loading']) {
  if (clientJs.includes(marker)) {
    problems.push(`lib/client.js 里出现了核心浏览器半标记「${marker}」—— 核心被打进来了。`);
  }
}

// 稳定 id 必须在产物里:改错一个字的表现是「装了但没有这一项」。
for (const marker of ['dsh-invest-me.items', 'dsh-invest-me', 'me:about', 'me:diagnostics']) {
  if (!clientJs.includes(marker)) problems.push(`lib/client.js 里没有稳定 id「${marker}」`);
}
for (const marker of ['dsh-invest-me.items', 'dshInvestMeEntry', 'meEntry']) {
  if (!entriesJs.includes(marker)) problems.push(`lib/entries.js 里没有稳定契约「${marker}」`);
}

// 运行时零 CDN:不引用外部脚本/样式 URL。
if (/https?:\/\/[^"'\s]+\.(?:js|css)/.test(clientJs)) {
  problems.push('lib/client.js 里出现了外部脚本/样式 URL(运行时零 CDN)。');
}

if (problems.length > 0) {
  console.warn(`${pkg.name}: 产物自检失败:`);
  for (const problem of problems) console.warn(`  - ${problem}`);
  process.exitCode = 1;
} else {
  const size = (text) => `${Math.round(Buffer.byteLength(text) / 1024)}KB`;
  console.log(
    `${pkg.name}: lib/index.js (${size(indexJs)}) + lib/client.js (${size(clientJs)})`
    + ` + lib/entries.js (${size(entriesJs)}) 构建完成; client build id = ${pkg.name}`,
  );
}
