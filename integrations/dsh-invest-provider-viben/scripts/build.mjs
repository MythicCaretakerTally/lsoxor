/**
 * dsh-invest-provider-viben 的双入口构建。
 *
 * host 半:node 20 ESM,运行期依赖 = 宿主 fetch + 图标;云 trace 由
 * `dsh-invest-telemetry` 提供,本包只注入 `ctx.investTrace`。
 * client 半:CJS factory,图标来自 lucide-react;核心与首页都只有类型 import,
 * 运行期必须留在 external 之外 —— 产物里出现它们的运行期 import 就是两份状态。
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
  external: ['dsh-invest', 'dsh-invest-home', '@deepseek-ai/*'],
  charset: 'utf8',
});

await build({
  absWorkingDir: new URL('..', import.meta.url).pathname,
  entryPoints: ['src/client/index.tsx'],
  outfile: 'lib/client.js',
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: ['es2022'],
  jsx: 'automatic',
  external: [...CLIENT_EXTERNAL, 'dsh-invest/client', 'dsh-invest-home/client'],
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
if (pkg.name !== 'dsh-invest-provider-viben') problems.push(`包名是 ${pkg.name},不是 dsh-invest-provider-viben`);
if (pkg.dsh?.client?.platform !== 'web') problems.push('清单没有声明 dsh.client.platform = web');
if ((pkg.files ?? []).some((one) => one.endsWith('.map'))) {
  problems.push('package.json 的 files 里出现了 *.map —— sourcemap 不该进 npm 包');
}

// 核心与首页只允许 import type:产物里出现运行期 import 就是把它们打了两份。
const DEP_IMPORT = /(?:from\s+|require\(\s*|import\s+)["'](?:dsh-invest|dsh-invest-home)(?:\/[^"']*)?["']/;
for (const [file, text] of [['lib/index.js', indexJs], ['lib/client.js', clientJs]]) {
  if (DEP_IMPORT.test(text)) problems.push(`${file} 运行期 import 了核心/首页 —— 只允许 \`import type\`。`);
}

// 核心浏览器半被打进来的证据(说明符随 bundle 消失,所以查运行期字符串)。
for (const marker of ['dsh-invest/client', 'dsh-invest.windows', 'dsh-invest-root', 'chart.status.loading']) {
  for (const [file, text] of [['lib/index.js', indexJs], ['lib/client.js', clientJs]]) {
    if (text.includes(marker)) problems.push(`${file} 里出现了核心浏览器半标记「${marker}」`);
  }
}

// 稳定的对外名字:改错一个字的表现是「装了但首页里没有它」。
// host 只有路由前缀;tab 席位与登录服务是浏览器半才认识的字符串。
for (const marker of ['/dsh-invest-viben']) {
  for (const [file, text] of [['lib/index.js', indexJs], ['lib/client.js', clientJs]]) {
    if (!text.includes(marker)) problems.push(`${file} 里没有稳定标记「${marker}」`);
  }
}
for (const marker of ['dsh-invest-home.tabs', 'investHome']) {
  if (!clientJs.includes(marker)) problems.push(`lib/client.js 里没有稳定标记「${marker}」`);
}
// 运行时零 CDN:不引用外部脚本/样式 URL。
if (/https?:\/\/[^"'\s]+\.(?:js|css)/.test(clientJs)) {
  problems.push('lib/client.js 里出现了外部脚本/样式 URL(运行时零 CDN)。');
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
