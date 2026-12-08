// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 日志约定的静态门禁。
 *
 * 核心的新代码不该再出现裸露的 `console.*` —— 那既不进文件、也不进 `/telemetry`,
 * 更不会脱敏。允许的例外只有**应急出口**:console 后备、样式注入、React 错误边界,
 * 以及浏览器诊断模块自身。
 *
 * 注释里的 `console.warn` 不算违规(文档经常引用它),所以先用一个够用的去注释
 * 步骤再扫描,而不是直接 grep。
 * @module tests/build/logging
 */

import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { describe, expect, test } from 'vitest';

const SRC = new URL('../../src/', import.meta.url).pathname;

/** 允许出现 `console.*` 的文件(相对 `src/`)。 */
const ALLOWED = new Set([
  'shared/log.ts',
  'client/diagnostics.ts',
  'client/components/error-boundary.tsx',
  'client/executor-session-boundary.tsx',
  'client/styles.ts',
]);

/** 递归列出 ts/tsx。 */
async function sources(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await sources(path));
    else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) out.push(path);
  }
  return out;
}

/**
 * 去掉块注释与整行注释。
 *
 * 不做完整的词法分析:这个门禁只需要避免把注释里的示例当成代码。行尾注释只在
 * `//` 前是空白时删除,免得把字符串里的 `https://` 当注释。
 * @param source - 文件内容。
 * @returns 去掉注释后的文本。
 */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|\s)\/\/[^\n]*/g, '$1');
}

describe('核心日志约定', () => {
  test('src 下除应急出口外不再直接调用 console', async () => {
    const violations: string[] = [];
    for (const file of await sources(SRC)) {
      const name = relative(SRC, file).split('\\').join('/');
      if (ALLOWED.has(name)) continue;
      const code = stripComments(await readFile(file, 'utf8'));
      if (/\bconsole\s*\./.test(code)) violations.push(name);
    }
    expect(violations).toEqual([]);
  });
});
