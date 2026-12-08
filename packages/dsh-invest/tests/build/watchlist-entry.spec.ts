/**
 * 子插件类型入口的**纯度**判据。
 *
 * `src/client/service.ts` 只允许 type-only 导出(`export type *` / `export interface`)。
 * 它不是风格问题:一个值导出会让 `import { helper } from 'dsh-invest/client/service'`
 * 合法,而那个 helper 会把核心的模块实例带进子插件 —— 两份注册表、两套状态,症状是
 * 「插件注册成功了,界面上什么都没有」。
 */

import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const ENTRY = new URL('../../src/client/service.ts', import.meta.url);

describe('client/service 类型入口', () => {
  it('只有 export type,没有任何运行期导出', async () => {
    const source = await readFile(ENTRY, 'utf8');
    const statements = source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '');

    expect(statements.length).toBeGreaterThan(0);
    for (const line of statements) {
      expect(
        line.startsWith('export type * from ') || line.startsWith('export interface '),
        line,
      ).toBe(true);
    }
  });

  it('导出核心契约里子插件真正要用的那几个模块', async () => {
    const source = await readFile(ENTRY, 'utf8');
    for (const target of [
      './invest/types.ts',
      './invest/watchlist.ts',
      './invest/scope.ts',
      './types.ts',
      '../shared/watchlist.ts',
      '../shared/market/ids.ts',
    ]) {
      expect(source).toContain(`from '${target}'`);
    }
  });
});
