/**
 * 产出主入口与 `dsh-invest/testing` 的类型面。
 *
 * 从 `src/index.ts` 与 `src/testing.ts` 两个入口 emit 它们依赖的 `.d.ts`，与
 * esbuild 的产物放在同一个 `lib/` 下：`exports["."].types` 指到 `lib/index.d.ts`，
 * `exports["./testing"].types` 指到 `lib/testing.d.ts`，消费者不需要把核心源码
 * 目录当成类型 ABI。
 *
 * tsc 会原样保留 `.ts` 后缀（`allowImportingTsExtensions`），而声明文件里的
 * `.ts` specifier 对没有开这个选项的消费者是不可解析的 —— 这里统一改成 `.js`，
 * 交给 TypeScript 的 `x.js → x.d.ts` 替换规则。
 */

import { execFileSync } from 'node:child_process';
import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const lib = join(root, 'lib');

/** 删掉上一轮 emit 的声明，避免删源码/改导出后留下悬空类型。 */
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

/** 递归改写声明里的相对 `.ts`/`.tsx` specifier。 */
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
