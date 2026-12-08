/**
 * 产出资产包对下游插件的类型面。
 *
 * 与首页同一条理由:esbuild 不发 `.d.ts`,而 `exports["./client/service"].types`
 * 必须指向一个真实文件。只声明入口 `src/client/service.ts`,依赖的模块由 tsc 顺着
 * import 一起 emit。
 *
 * tsc 会原样保留 `.ts` 后缀,而声明文件里的 `.ts` specifier 对没开
 * `allowImportingTsExtensions` 的消费者不可解析 —— 这里统一改成 `.js`。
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
