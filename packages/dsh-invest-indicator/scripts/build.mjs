/**
 * 双入口构建与产物自检。
 *
 * @module dsh-invest-indicator/scripts/build
 */
import { build } from 'esbuild';
import { mkdir, readFile, rm } from 'node:fs/promises';
import {
  CLIENT_BANNER,
  CLIENT_BUILD,
  CLIENT_FOOTER,
  HOST_BUILD,
  pkg,
} from './build-config.mjs';

await rm('lib', { recursive: true, force: true });
await mkdir('lib', { recursive: true });
await build(HOST_BUILD);
await build(CLIENT_BUILD);

const problems = [];
const indexJs = await readFile('lib/index.js', 'utf8');
const clientJs = await readFile('lib/client.js', 'utf8');
if (indexJs.trim() === '') problems.push('lib/index.js 为空');
if (clientJs.trim() === '') problems.push('lib/client.js 为空');
if (!clientJs.startsWith(CLIENT_BANNER)) problems.push(`lib/client.js 的 banner id 与包名(${pkg.name})不一致`);
if (!clientJs.includes(CLIENT_FOOTER.trim())) problems.push('lib/client.js 缺少 factory footer');
if ((pkg.files ?? []).some((one) => one.endsWith('.map'))) problems.push('package.json 的 files 里出现了 *.map');
if (/dsh-invest-root|dsh-invest\.windows|chart\.status\.loading/.test(clientJs)) {
  problems.push('客户端产物里出现了核心浏览器半标记');
}
if (problems.length > 0) {
  console.error(`${pkg.name}: 产物自检失败:`);
  for (const problem of problems) console.error(`  ${problem}`);
  process.exitCode = 1;
} else {
  console.log(`${pkg.name}: lib/index.js + lib/client.js 构建完成;client build id = ${pkg.name}`);
}
