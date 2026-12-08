// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 字面量翻译 key 的门禁：**`t('…')` 里的每个字面量 key 都必须有字典条目**。
 *
 * 背景是一个真实事故：策略列表的「执行会话」按钮从 `trading.strategies.run`
 * 改名成 `trading.strategies.executorSession`，调用点改了、字典没跟，于是界面上
 * 直接显示 `trading.strategies.executorSession`。`Translate` 的 key 是 `string`，
 * 编译器不会拦；行为用例用 identity `t` 时也看不出来（key 恰好等于期望值）。
 *
 * 覆盖范围：核心 `src/client` + 三个 executor 展示包（executor 的 key 在各自的
 * `i18nZh.ts` 里）。只检查**字面量** key；`` t(`a.${b}`) `` 这类动态 key 不在
 * 本门禁的判据里（它的完整性由各处的行为用例负责）。宿主的 `common` 词表
 * （`back` / `retry` / `close`）允许不出现在本仓库字典里。
 *
 * 实现与 `executor-ui-i18n.spec.ts` 同一条理由：仓库装的 TypeScript 7 不提供
 * `createSourceFile`，所以借构建链里的 esbuild 剥掉注释、把 TS/TSX 变成 JS，
 * 再用正则读 `t("…")` / `translate("…")` 调用。
 * @module tests/build/client-i18n-keys
 */

import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';
import { transformSync } from 'esbuild';
import { describe, expect, test } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../..', import.meta.url));

const SOURCE_ROOTS = [
  'packages/dsh-invest/src/client',
  'packages/client/dsh-invest-executor-session-ui/src',
  'packages/client/dsh-invest-executor-ticket/src',
  'packages/client/dsh-invest-executor-action-ui/src',
];

/** 拥有 key 的字典（zh 是 key 集合的真源）。 */
const DICT_FILES = [
  'packages/dsh-invest/src/client/i18nZh.ts',
  'packages/client/dsh-invest-executor-session-ui/src/i18nZh.ts',
  'packages/client/dsh-invest-executor-ticket/src/i18nZh.ts',
  'packages/client/dsh-invest-executor-action-ui/src/i18nZh.ts',
];

/** 宿主 `common` 命名空间里的词：在线由查找链命中，离线由本仓库副本兜底。 */
const COMMON_KEYS = ['back', 'retry', 'close'];

/** 至少扫到这么多文件；范围意外收窄时失败，而不是空转通过。 */
const MINIMUM_FILES = 200;

/** 字典里的 `'key':` 行。 */
const DICT_ENTRY = /^\s*'([^']+)'\s*:/gm;

/** transform 后 esbuild 统一用双引号；两种引号都收，避免漏检。 */
const TRANSLATE_CALL = /\b(?:t|translate)\(\s*(["'])((?:\\.|(?!\1).)*)\1/g;

async function* walk(dir: string): AsyncGenerator<string> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else if ((entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) && !entry.name.endsWith('.d.ts')) yield path;
  }
}

/** 从一份 `i18nZh.ts` 源码里取出 key。 */
export function keysOf(source: string): Set<string> {
  return new Set([...source.matchAll(DICT_ENTRY)].map((match) => match[1]!));
}

/**
 * 找出一段已 transform 的代码里没有字典条目的字面量 key。
 * @param code - JS 源码（注释已剥掉）。
 * @param known - 已知 key 集合。
 * @returns 按出现顺序去重的未知 key。
 */
export function unknownKeys(code: string, known: ReadonlySet<string>): string[] {
  const out = new Set<string>();
  for (const match of code.matchAll(TRANSLATE_CALL)) {
    const key = match[2]!;
    if (!known.has(key) && !COMMON_KEYS.includes(key)) out.add(key);
  }
  return [...out];
}

async function sourceFiles(): Promise<string[]> {
  const files: string[] = [];
  for (const root of SOURCE_ROOTS) {
    for await (const file of walk(join(ROOT, root))) files.push(relative(ROOT, file).split('\\').join('/'));
  }
  return files.sort();
}

async function dictionaryKeys(): Promise<Set<string>> {
  const keys = new Set<string>();
  for (const file of DICT_FILES) for (const key of keysOf(await readFile(join(ROOT, file), 'utf8'))) keys.add(key);
  return keys;
}

describe('字面量翻译 key', () => {
  test('自检：能识别缺失的字面量 key，动态 key 不误报', () => {
    const known = new Set(['a.known']);
    const code = 'const one = t("a.known"); const two = t("a.missing"); const three = t(`a.${x}`);';
    expect(unknownKeys(code, known)).toEqual(['a.missing']);
  });

  test('每个 t()/translate() 的字面量 key 都有字典条目', async () => {
    const files = await sourceFiles();
    expect(files.length).toBeGreaterThanOrEqual(MINIMUM_FILES);
    const known = await dictionaryKeys();
    const violations: string[] = [];
    for (const file of files) {
      const source = await readFile(join(ROOT, file), 'utf8');
      const { code } = transformSync(source, {
        loader: file.endsWith('.tsx') ? 'tsx' : 'ts',
        charset: 'utf8',
        format: 'esm',
      });
      for (const key of unknownKeys(code, known)) violations.push(`${file}: ${key}`);
    }
    expect(violations, violations.join('\n')).toEqual([]);
  });
});
