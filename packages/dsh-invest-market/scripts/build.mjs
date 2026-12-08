/**
 * 双入口构建 + 产物自检。
 *
 * 自检拦的都是「esbuild 会通过、装进宿主才炸/静默失效」的错误:loader id 与包名
 * 不一致、核心被打进来、sourcemap 混进 npm 包、运行时引用外部 CDN、页面 id 漂移。
 */
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { mkdir, readFile, rm } from 'node:fs/promises';
import {
  CLIENT_BANNER,
  CLIENT_BUILD,
  CLIENT_CHUNK_BANNER,
  CLIENT_CHUNK_BUILD,
  CLIENT_CHUNK_FILE,
  CLIENT_FOOTER,
  SCENES_BUILD,
  HOST_BUILD,
  pkg,
} from './build-config.mjs';

await rm('lib', { recursive: true, force: true });
await mkdir('lib', { recursive: true });

await build(HOST_BUILD);
/*
 * chunk 先建，父 bundle 再带着它的内容摘要建：父 bundle 的内容哈希决定
 * `/plugins/??...&rev=`，chunk 的 URL 跟着同一个 rev 走。只改 chunk 时若父
 * bundle 不变，浏览器会拿 `?rev=` 相同的旧缓存。
 */
await build(CLIENT_CHUNK_BUILD);
const chunkJs = await readFile(`lib/${CLIENT_CHUNK_FILE}`, 'utf8');
const chunkRev = createHash('sha1').update(chunkJs).digest('hex').slice(0, 12);
await build({
  ...CLIENT_BUILD,
  define: { __MARKET_CHUNK_REV__: JSON.stringify(chunkRev) },
});
await build(SCENES_BUILD);

const problems = [];
const indexJs = await readFile('lib/index.js', 'utf8');
const clientJs = await readFile('lib/client.js', 'utf8');
const scenesJs = await readFile('lib/shared/scenes.js', 'utf8');
const bothJs = `${clientJs}\n${chunkJs}`;

if (indexJs.trim() === '') problems.push('lib/index.js 为空');
if (clientJs.trim() === '') problems.push('lib/client.js 为空');
if (chunkJs.trim() === '') problems.push(`lib/${CLIENT_CHUNK_FILE} 为空`);
if (scenesJs.trim() === '') problems.push('lib/shared/scenes.js 为空');
if (scenesJs.includes('react')) problems.push('lib/shared/scenes.js 引用了 React(场景契约应无 UI 依赖)');

if (!clientJs.startsWith(CLIENT_BANNER)) {
  problems.push(`lib/client.js 的 banner id 与包名(${pkg.name})不一致 —— Desktop 会拒绝加载。`);
}
if (!clientJs.includes(CLIENT_FOOTER.trim())) {
  problems.push('lib/client.js 缺少收尾的 factory footer。');
}
if (!chunkJs.startsWith(CLIENT_CHUNK_BANNER)) {
  problems.push(`lib/${CLIENT_CHUNK_FILE} 的 banner 与包名/chunk 名不一致 —— 宿主不会登记这个 chunk。`);
}
if (!chunkJs.includes(CLIENT_FOOTER.trim())) {
  problems.push(`lib/${CLIENT_CHUNK_FILE} 缺少收尾的 factory footer。`);
}
if (!clientJs.includes(CLIENT_CHUNK_FILE) || !clientJs.includes('.async(')) {
  problems.push(`lib/client.js 没有走 require.async 引用 ${CLIENT_CHUNK_FILE} —— 按需加载不会发生。`);
}
if ((pkg.files ?? []).some((one) => one.endsWith('.map'))) {
  problems.push('package.json 的 files 里出现了 *.map —— sourcemap 不该进 npm 包。');
}

// 核心只允许 import type，外加外部化的 `dsh-invest/client`（symbol search 面板）。
const CORE_IMPORT = /(?:from\s+|require\(\s*|import\s+)["']dsh-invest(?:\/(?!client["'])[^"']*)?["']/;
for (const [file, text] of [['lib/index.js', indexJs], ['lib/client.js', clientJs], [`lib/${CLIENT_CHUNK_FILE}`, chunkJs]]) {
  if (CORE_IMPORT.test(text)) problems.push(`${file} 运行期 import 了核心 —— 只允许 \`import type\`。`);
}

// 核心浏览器半被打进来的证据(说明符会随 bundle 消失,所以查运行期字符串)。
for (const marker of ['dsh-invest.windows', 'dsh-invest-root', 'chart.status.loading']) {
  if (bothJs.includes(marker)) {
    problems.push(`客户端产物里出现了核心浏览器半标记「${marker}」—— 核心被打进来了。`);
  }
}

// 入口/页面 id 与 dataset / 场景 id 必须在产物里:改错一个字的表现是「装了但没有这一项」。
for (const marker of ['market', 'dsh-invest-market', 'market:global', 'market:a-share-indices', 'eastmoney:a-share-movers']) {
  if (!bothJs.includes(marker)) problems.push(`客户端产物里没有「${marker}」`);
}

// 运行时零 CDN:不引用外部脚本/样式 URL。
if (/https?:\/\/[^"'\s]+\.(?:js|css)/.test(bothJs)) {
  problems.push('客户端产物里出现了外部脚本/样式 URL(运行时零 CDN)。');
}

if (problems.length > 0) {
  console.warn(`${pkg.name}: 产物自检失败:`);
  for (const problem of problems) console.warn(`  ${problem}`);
  process.exitCode = 1;
} else {
  const size = (text) => `${Math.round(Buffer.byteLength(text) / 1024)}KB`;
  console.log(
    `${pkg.name}: lib/index.js (${size(indexJs)}) + lib/client.js (${size(clientJs)})`
    + ` + lib/${CLIENT_CHUNK_FILE} (${size(chunkJs)}, rev ${chunkRev}) 构建完成;`
    + ` client build id = ${pkg.name}`,
  );
}
