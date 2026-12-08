/**
 * dsh-invest-provider-infoway 的双入口构建。
 *
 * host 半:node 20 ESM,零运行期依赖(核心与 schemastery 都是 peer)。
 * client 半:宿主的 `__ModuleLoader__` CJS factory,只带设置页;React 与
 * `@deepseek-ai/*` 由宿主解析,不打进产物。
 *
 * 自检拦的都是「esbuild 会通过、装进宿主才炸/静默失效」的错误:运行期 import 核心、
 * 核心被打进来、包名/清单漂移、sourcemap 混进 npm 包、某个面没被打包。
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

/*
 * 上游标记：每个数据面至少一个，写域名 + 接口名 + 上游字段名。
 * 少一个面时构建会成功、装上会静默少数据 —— 这是唯一能发现它的闸。
 */
const HOST_MARKERS = [
  'data.infoway.io',
  'v2/batch_kline',
  'basic/symbols',
  'batch_depth',
  'klineType',
  'klineNum',
  'respList',
  'INFOWAY_API_KEY',
  'STOCK_US',
  'CRYPTO',
  'METAL',
  'paper-limit-not-crossed',
  'infoway-paper-state-corrupt',
  'settleCurrency',
  'requestIntervalMs',
  'catalogTtlMinutes',
];

/** 客户端产物必须带的字符串:席位名、设置服务、凭据路由与表单文案。 */
const CLIENT_MARKERS = [
  'plugins.bundle.config',
  'configForms',
  '/dsh-invest/provider-config/',
  'Request interval',
  'INFOWAY_API_KEY',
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
  // 核心只能是类型依赖；schemastery 是 Config 的运行时依赖，由宿主解析。
  external: ['dsh-invest', '@deepseek-ai/*'],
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
if (pkg.name !== 'dsh-invest-provider-infoway') {
  problems.push(`包名是 ${pkg.name},不是 dsh-invest-provider-infoway`);
}
if (pkg.dsh?.client?.platform !== 'web') problems.push('清单没有声明 dsh.client.platform = web');
if (pkg.exports?.['./client'] !== './lib/client.js') problems.push('exports["./client"] 没有指向 lib/client.js');
if ((pkg.files ?? []).some((one) => one.endsWith('.map'))) {
  problems.push('package.json 的 files 里出现了 *.map —— sourcemap 不该进 npm 包');
}

// 核心只能是类型依赖:产物里不该出现运行期的 dsh-invest(含副作用 import)。
const CORE_IMPORT = /(?:from\s+|require\(\s*|import\s+)["']dsh-invest(?:\/[^"']*)?["']/;
for (const [file, text] of [['lib/index.js', indexJs], ['lib/client.js', clientJs]]) {
  if (CORE_IMPORT.test(text.replaceAll('dsh-invest/identity', ''))) {
    problems.push(`${file} 运行期 import 了核心 —— 只允许 \`import type\`（身份子路径除外）。`);
  }
  for (const marker of ['ROUTE_PREFIX', 'createInvestHandler', 'LIFECYCLE_STAGES', 'dsh-invest-root', 'dsh-invest.windows']) {
    if (text.includes(marker)) problems.push(`${file} 里出现了核心源码标记「${marker}」`);
  }
}

for (const marker of HOST_MARKERS) {
  if (!indexJs.includes(marker)) problems.push(`lib/index.js 里没有「${marker}」—— 某个面没被打包。`);
}
for (const marker of CLIENT_MARKERS) {
  if (!clientJs.includes(marker)) problems.push(`lib/client.js 里没有「${marker}」—— 设置页没被打包。`);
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
