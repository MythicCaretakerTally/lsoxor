/**
 * 主入口类型面的静态契约。
 *
 * 这一面坏掉的症状与运行期无关：宿主与子插件 `import type { Venue } from 'dsh-invest'`
 * 时 TypeScript 找不到声明，报错却发生在**消费者**仓库里。所以这里钉住清单与
 * build-types 的输入，真实的 emit 由 `build:types` + `verify:plugin` 验。
 */
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const pkg = JSON.parse(
  await readFile(new URL('../../package.json', import.meta.url), 'utf8'),
) as { exports: Record<string, unknown>; files?: string[] };
const dts = JSON.parse(
  await readFile(new URL('../../tsconfig.dts.json', import.meta.url), 'utf8'),
) as { include?: string[] };

describe('exports["."]', () => {
  it('同时给出 types / import / default，且 types 是 lib/index.d.ts', () => {
    expect(pkg.exports['.']).toEqual({
      types: './lib/index.d.ts',
      import: './lib/index.js',
      default: './lib/index.js',
    });
  });

  it('testing 仍然带 types（与主入口同一个 emit 流程）', () => {
    expect(pkg.exports['./testing']).toMatchObject({
      types: './lib/testing.d.ts',
      import: './lib/testing.js',
      default: './lib/testing.js',
    });
  });
});

describe('build-types 的输入', () => {
  it('同时 emit 主入口与 testing 的声明', () => {
    expect(dts.include).toEqual(expect.arrayContaining(['src/index.ts', 'src/testing.ts']));
  });

  it('files 白名单收得下生成的 .d.ts', () => {
    expect(pkg.files).toContain('lib/**/*.d.ts');
  });
});
