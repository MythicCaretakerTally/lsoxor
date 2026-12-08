/**
 * dsh-invest-provider-tencent-finance 的双入口构建。
 *
 * host 半：node 20 ESM，只注册 venue / dataset / 首页卡片元数据。
 * client 半：CJS factory（宿主的 `__ModuleLoader__`），只画「成交趋势」「全球机会」两张卡与详情。
 * 核心与首页都只有类型 import，运行期必须留在 external 之外 —— 产物里出现它们的
 * 运行期 import 就是两份状态；自检见 `scripts/verify.mjs`。
 */
import { build } from 'esbuild';
import { mkdir, readFile, rm } from 'node:fs/promises';
import {
  CLIENT_EXTERNAL,
  CLIENT_FOOTER,
  clientBanner,
} from '../../../packages/dsh-invest/scripts/esbuild-config.mjs';
import { verifyArtifacts } from './verify.mjs';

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
  // `dsh-invest/identity` 是唯一允许的运行期值导入（marketKey 等纯函数）。
  external: ['dsh-invest', 'dsh-invest/identity', '@deepseek-ai/*'],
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
  external: [...CLIENT_EXTERNAL, 'dsh-invest/client'],
  mainFields: ['browser', 'module', 'main'],
  sourcemap: true,
  charset: 'utf8',
  banner: { js: CLIENT_BANNER },
  footer: { js: CLIENT_FOOTER },
});

const ok = await verifyArtifacts();
if (!ok) process.exitCode = 1;
