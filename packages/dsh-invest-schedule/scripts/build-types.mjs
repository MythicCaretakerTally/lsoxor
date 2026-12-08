/**
 * 产出两个入口的 `.d.ts`,与 esbuild 的产物放在同一个 `lib/` 下:
 * `exports["."].types` → `lib/index.d.ts`,
 * `exports["./client/service"].types` → `lib/client/service.d.ts`。
 *
 * 只声明入口,依赖模块由 tsc 顺着 import 一起 emit。tsc 原样保留 `.ts`/`.tsx`
 * 后缀,而声明文件里的 `.tsx` specifier 对没开 `allowImportingTsExtensions` 的
 * 消费者不可解析,所以这里统一改成 `.js`,交给 `x.js → x.d.ts` 替换规则。
 */
import { execFileSync } from 'node:child_process';
import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const lib = join(root, 'lib');

async function clean(dir) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) await clean(path);
    else if (entry.name.endsWith('.d.ts')) await rm(path);
  }
}

async function rewrite(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) await rewrite(path);
    if (!entry.name.endsWith('.d.ts')) continue;
    const source = await readFile(path, 'utf8');
    const next = source
      .replace(/(from\s+['"])(\.{1,2}\/[^'"]+)\.tsx?(['"])/g, '$1$2.js$3')
      .replace(/(import\(\s*['"])(\.{1,2}\/[^'"]+)\.tsx?(['"])/g, '$1$2.js$3');
    if (next !== source) await writeFile(path, next);
  }
}

await clean(lib);
execFileSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '-p', join(root, 'tsconfig.dts.json')], {
  cwd: root,
  stdio: 'inherit',
});
await rewrite(lib);
