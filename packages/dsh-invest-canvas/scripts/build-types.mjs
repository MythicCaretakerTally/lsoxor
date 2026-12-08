/**
 * 产出首页对下游插件的类型面。
 *
 * 从两个入口 emit 它们依赖的 `.d.ts`,与 esbuild 的产物放在同一个 `lib/` 下:
 * `exports["."].types` 指到 `lib/index.d.ts`(卡片注册面)、
 * `exports["./client/service"].types` 指到 `lib/client/service.d.ts`(卡片/详情/
 * 搜索/布局的类型契约)。消费者不需要把本包的源码目录当成类型 ABI。
 *
 * 只声明**入口**,依赖的模块(含 `shared/cards` 与 `host/registry`)由 tsc 顺着
 * import 一起 emit —— 所以下游 `import type { HomeCardProps } from
 * 'dsh-invest-home/client/service'` 能一路解析到 `LocalizedText`(核心的根导出),
 * 不需要额外把内部目录写进 `files`。
 *
 * tsc 会原样保留 `.ts`/`.tsx` 后缀(`allowImportingTsExtensions`),而声明文件里
 * 的 `.tsx` specifier 对没有开这个选项的消费者是不可解析的 —— 这里统一改成
 * `.js`,交给 TypeScript 的 `x.js → x.d.ts` 替换规则。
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
