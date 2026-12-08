// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 执行会话界面的文案门禁：**产品文案只允许住在字典/文案表里**。
 *
 * 判据沿用 DSH 的 `verify-client-ui-i18n`(0.2.2-rc.3)那条判据——注释可以随便写中文,
 * 但代码里的字符串字面量与 JSX 文本一旦出现汉字,就说明有人绕过了 `t()`。这类
 * 回归不会被行为用例抓住(中文仍然“画得出来”),只会在换语言时露馅,所以用静态
 * 扫描而不是渲染断言。
 *
 * 范围只覆盖核心自己拥有的执行会话面:三块展示包 + 核心页壳。provider 注册的卡片
 * (Binance 既有实现)自带双语副本,不在本门禁里——它不归核心的字典所有。
 *
 * 为什么借 esbuild 而不是 grep/AST:仓库装的 TypeScript 7 只暴露 `version` 与新的
 * project API,没有 `createSourceFile`;而 esbuild 已在构建链里。用它做一次
 * TS/TSX → JS 的 transform,注释会被丢掉、JSX 文本会变成字符串参数,剩下的
 * 字符串就是“代码里真实写下的文案”。
 * @module tests/build/executor-ui-i18n
 */

import { readdir, readFile } from 'node:fs/promises';
import { basename, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transformSync } from 'esbuild';
import { describe, expect, test } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../..', import.meta.url));

/** 整棵目录都要扫的三块展示层。 */
const SOURCE_ROOTS = [
  'packages/client/dsh-invest-executor-session-ui/src',
  'packages/client/dsh-invest-executor-ticket/src',
  'packages/client/dsh-invest-executor-action-ui/src',
];

/** 执行会话页壳（核心自有文案）。 */
const CORE_FILES = [
  'packages/dsh-invest/src/client/executor-session-page.tsx',
  'packages/dsh-invest/src/client/executor-session.tsx',
  'packages/dsh-invest/src/client/pages/executor-session-page.tsx',
  'packages/dsh-invest/src/client/executor-session-api.ts',
  'packages/dsh-invest/src/client/executor-depth.ts',
];

/**
 * 允许拥有中文的文件。
 *
 * `i18nZh.ts` / `i18nEn.ts` 是字典本身；`trajectory-copy.ts` 是轨迹视图的双语
 * 文案表；`styles.ts` 是 CSS（注释里有中文，值里没有 UI 文案）；`session-export.ts`
 * 的汉字是 CSV 列头（沿用旧 `transaction.csv` / `position.csv` 的数据契约，不是界面文案）。
 * 其余文件一律只能通过 `t()` 取文案。
 */
const COPY_OWNERS = new Set(['i18nZh.ts', 'i18nEn.ts', 'trajectory-copy.ts', 'styles.ts', 'session-export.ts']);

/** 至少扫到这么多文件；发现范围意外收窄时直接失败，而不是空转通过。 */
const MINIMUM_FILES = 20;

/** 一个汉字（含扩展 A）就算「这是文案」。 */
const HAN = /[\u3400-\u9fff\uf900-\ufaff]/u;

/** 字符串字面量（含单/双引号与模板串）。 */
const STRING = /'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/gu;

async function* walk(dir: string): AsyncGenerator<string> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else if ((entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) && !entry.name.endsWith('.d.ts')) yield path;
  }
}

interface Violation {
  readonly file: string;
  readonly line: number;
  readonly text: string;
}

function compact(value: string): string {
  const text = value.replace(/\s+/gu, ' ').trim();
  return text.length <= 60 ? text : `${text.slice(0, 57)}...`;
}

/**
 * 找出一个文件里的中文文案字面量。
 * @param file - 仓库相对路径（诊断用）。
 * @param sourceText - 文件内容。
 * @returns 按源码顺序的违规项。
 */
export function findCopy(file: string, sourceText: string): Violation[] {
  const { code } = transformSync(sourceText, {
    loader: file.endsWith('.tsx') ? 'tsx' : 'ts',
    format: 'esm',
    charset: 'utf8',
  });
  const found: Violation[] = [];
  const seen = new Set<string>();
  for (const match of code.matchAll(STRING)) {
    const text = match[0].slice(1, -1);
    if (!HAN.test(text) || seen.has(text)) continue;
    seen.add(text);
    // 位置用**原始源码**里的同一段文本反查：transform 会重排/删注释，transformed
    // 行号不能直接当诊断用。找不到时退到第 1 行，文本本身仍足以定位。
    const index = sourceText.indexOf(text);
    const line = index < 0 ? 1 : sourceText.slice(0, index).split('\n').length;
    found.push({ file, line, text: compact(text) });
  }
  return found;
}

async function scannedFiles(): Promise<string[]> {
  const files: string[] = [];
  for (const root of SOURCE_ROOTS) {
    for await (const file of walk(join(ROOT, root))) files.push(relative(ROOT, file).split('\\').join('/'));
  }
  files.push(...CORE_FILES);
  return files.filter((file) => !COPY_OWNERS.has(basename(file))).sort();
}

describe('执行会话界面的文案门禁', () => {
  test('能识别字符串与 JSX 文本，忽略注释', () => {
    const source = [
      '// 这是注释，不算文案',
      "const a = '这是字符串';",
      'const b = <div title="这是属性">这是 JSX 文本</div>;',
    ].join('\n');
    expect(findCopy('demo.tsx', source).map((one) => one.text)).toEqual(['这是字符串', '这是属性', '这是 JSX 文本']);
    expect(findCopy('demo.tsx', '// 只有中文注释\nconst ok = true;\n')).toEqual([]);
  });

  test('除字典/文案表外，源码里没有中文 UI 字面量', async () => {
    const files = await scannedFiles();
    expect(files.length).toBeGreaterThanOrEqual(MINIMUM_FILES);
    const violations: Violation[] = [];
    for (const file of files) violations.push(...findCopy(file, await readFile(join(ROOT, file), 'utf8')));
    expect(violations, violations.map((one) => `${one.file}:${one.line} ${one.text}`).join('\n')).toEqual([]);
  });
});
