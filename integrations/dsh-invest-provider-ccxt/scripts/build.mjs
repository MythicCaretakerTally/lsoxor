/**
 * dsh-invest-provider-ccxt 的双入口构建。
 *
 * host 半:node 20 ESM;ccxt 随包安装,但仍用变量说明符动态加载,不烘焙进产物。
 * client 半:CJS factory,把 Vela 的 Coinbase / Hyperliquid provider 打进来
 * (核心不再 import 它们;Vela 也不是宿主种子模块)。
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
  external: ['dsh-invest', 'dsh-invest/identity', 'ccxt'],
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
if (!clientJs.startsWith(CLIENT_BANNER)) {
  problems.push(`lib/client.js 的 banner id 与包名(${pkg.name})不一致 —— Desktop 会拒绝加载。`);
}
if (!clientJs.includes(CLIENT_FOOTER.trim())) problems.push('lib/client.js 缺少收尾的 factory footer。');
if (pkg.name !== 'dsh-invest-provider-ccxt') problems.push(`包名是 ${pkg.name},不是 dsh-invest-provider-ccxt`);
if (pkg.dsh?.client?.platform !== 'web') problems.push('清单没有声明 dsh.client.platform = web');
if ((pkg.files ?? []).some((one) => one.endsWith('.map'))) {
  problems.push('package.json 的 files 里出现了 *.map —— sourcemap 不该进 npm 包');
}

const CORE_IMPORT = /(?:from\s+|require\(\s*|import\s+)["']dsh-invest(?:\/[^"']*)?["']/;
for (const [file, text] of [['lib/index.js', indexJs], ['lib/client.js', clientJs]]) {
  if (CORE_IMPORT.test(text.replaceAll('dsh-invest/identity', ''))) problems.push(`${file} 运行期 import 了核心 —— 只允许 \`import type\`（身份子路径除外）。`);
  if (/(?:from\s+|import\s+)["']ccxt["']/.test(text)) {
    problems.push(`${file} 静态 import 了 ccxt —— 必须保持动态加载(变量说明符)`);
  }
}
for (const marker of ['ROUTE_PREFIX', 'createInvestHandler', 'LIFECYCLE_STAGES', 'dsh-invest-root', 'dsh-invest.windows']) {
  for (const [file, text] of [['lib/index.js', indexJs], ['lib/client.js', clientJs]]) {
    if (text.includes(marker)) problems.push(`${file} 里出现了核心源码标记「${marker}」`);
  }
}

for (const marker of ['fetchOHLCV', 'loadMarkets', 'okx', 'kraken', 'coinbase', 'hyperliquid', 'listInstruments', 'weightPerMinute', 'fetchBalance', 'createOrder']) {
  if (!indexJs.includes(marker)) problems.push(`lib/index.js 里没有「${marker}」—— 某个源没被打包。`);
}
for (const marker of ['coinbase', 'hyperliquid']) {
  if (!clientJs.includes(marker)) problems.push(`lib/client.js 里没有「${marker}」—— provider 没被打包。`);
}

if (problems.length > 0) {
  console.warn(`${pkg.name}: 产物自检失败:`);
  for (const problem of problems) console.warn(`  ${problem}`);
  process.exitCode = 1;
} else {
  const size = (text) => `${Math.round(Buffer.byteLength(text) / 1024)}KB`;
  console.log(
    `${pkg.name}: lib/index.js (${size(indexJs)}) + lib/client.js (${size(clientJs)}) 构建完成;`
    + ` client build id = ${pkg.name}`,
  );
}
