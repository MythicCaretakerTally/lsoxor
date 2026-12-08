/**
 * 产出行情页对 provider 作者的场景类型面。
 *
 * `exports["./scenes"].types` 指到 `lib/shared/scenes.d.ts`：场景 id、校验器与载荷
 * 类型（转发自 `client/market-data`）。与 home 的 `build-types` 同一套做法：tsc 顺着
 * import 一起 emit，声明里的 `.ts` specifier 统一改成 `.js`。
 *
 * @module dsh-invest-market/scripts/build-types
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
execFileSync(
  process.execPath,
  [join(root, 'node_modules/typescript/bin/tsc'), '-p', join(root, 'tsconfig.dts.json')],
  { cwd: root, stdio: 'inherit' },
);
await rewrite(lib);
