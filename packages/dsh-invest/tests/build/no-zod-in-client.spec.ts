// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 客户端产物不得包含 zod。
 *
 * 这是 D-54 的一条硬边界：schema 只在宿主与 provider 进程里跑，线上传的是
 * `z.toJSONSchema` 的产物。源码级门禁比「看包体积」更早、更准：一旦有人在
 * `src/client/**` 或 `src/shared/**` 里 value-import 了 zod，客户端 bundle 就会
 * 多出一份运行时，而这件事在构建日志里看不出来。
 *
 * `import type` 是允许的：类型擦除后不留任何运行时代码。
 * @module tests/build/no-zod-in-client
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const ROOT = fileURLToPath(new URL('../../src', import.meta.url));

/** 递归列出目录下的 .ts/.tsx。 */
function sources(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sources(path));
    else if (entry.isFile() && (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx'))) out.push(path);
  }
  return out;
}

/** 运行时导入 zod 的写法（`import type` 不算）。 */
const RUNTIME_IMPORT = /(?:^|\n)\s*import\s+(?!type\b)[^;\n]*from\s*['"]zod['"]/;
const REQUIRE = /\brequire\(\s*['"]zod['"]\s*\)/;
const DYNAMIC = /\bimport\(\s*['"]zod['"]\s*\)/;

describe('客户端与 shared 不得运行时依赖 zod', () => {
  test('src/client 与 src/shared 里没有 value-import', () => {
    const offenders: string[] = [];
    for (const dir of ['client', 'shared']) {
      for (const file of sources(join(ROOT, dir))) {
        const text = readFileSync(file, 'utf8');
        if (RUNTIME_IMPORT.test(text) || REQUIRE.test(text) || DYNAMIC.test(text)) offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });
});
