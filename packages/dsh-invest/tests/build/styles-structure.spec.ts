// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 样式表结构门禁:括号平衡、没有「丢了选择器」的裸声明块。
 *
 * 2026-11 的旧下载页清理误删了 180 行选择器、留下它们的声明体:浏览器不报错,
 * 只是从出错处开始把后面的规则整条丢掉 —— header 高度、弹窗两列都静默失效,
 * 直到有人量像素才发现。产物层的检查(类名覆盖)看不见这种伤,这里按 CSS 的
 * 结构判据兜住:声明只能出现在**样式规则**里,块必须闭合。
 *
 * @module tests/build/styles-structure
 */

import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

/** 从 styles.ts 的模板里取出 CSS 原文。 */
function styleText(): string {
  const source = readFileSync(new URL('../../src/client/styles.ts', import.meta.url), 'utf8');
  const mark = 'const CSS = `';
  const start = source.indexOf(mark) + mark.length;
  const end = source.indexOf('`;', start);
  expect(start).toBeGreaterThan(mark.length);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
}

interface Violation {
  readonly kind: 'stray-close' | 'declaration-outside-rule' | 'unbalanced';
  readonly at: number;
  readonly text: string;
}

/**
 * 扫一遍 CSS,报告结构问题。
 *
 * 判据只有两条:遇到 `;` 时栈顶必须是样式规则(否则就是一条没有选择器的裸声明);
 * `}` 必须有对应的 `{`。`@import` 这类自带分号的 at-rule 不算违规。
 * @param css - 样式表原文(可含注释)。
 * @returns 违规清单;空数组即通过。
 */
export function scanCss(css: string): Violation[] {
  const violations: Violation[] = [];
  const stack: { kind: 'rule' | 'at'; prelude: string }[] = [];
  let prelude = '';
  let i = 0;
  const push = (kind: 'rule' | 'at', at: number, text: string): void => {
    stack.push({ kind, prelude: text });
  };
  while (i < css.length) {
    const ch = css[i]!;
    if (ch === '/' && css[i + 1] === '*') {
      const close = css.indexOf('*/', i + 2);
      i = close < 0 ? css.length : close + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < css.length && css[j] !== ch) j += css[j] === '\\' ? 2 : 1;
      prelude += '""';
      i = j + 1;
      continue;
    }
    if (ch === '{') {
      const text = prelude.trim();
      push(text.startsWith('@') ? 'at' : 'rule', i, text);
      prelude = '';
      i += 1;
      continue;
    }
    if (ch === ';') {
      const text = prelude.trim();
      const top = stack.at(-1);
      const isAtStatement = text.startsWith('@');
      const looksLikeDeclaration = /^[-\w]+\s*:/.test(text);
      if (!isAtStatement && looksLikeDeclaration && (top === undefined || top.kind === 'at')) {
        violations.push({ kind: 'declaration-outside-rule', at: i, text: text.slice(0, 80) });
      }
      prelude = '';
      i += 1;
      continue;
    }
    if (ch === '}') {
      if (stack.length === 0) violations.push({ kind: 'stray-close', at: i, text: prelude.trim().slice(0, 80) });
      else stack.pop();
      prelude = '';
      i += 1;
      continue;
    }
    prelude += ch;
    i += 1;
  }
  if (stack.length > 0) {
    violations.push({ kind: 'unbalanced', at: css.length, text: `${stack.length} unclosed block(s)` });
  }
  return violations;
}

describe('样式表结构', () => {
  test('没有缺选择器的裸声明块,也没有多余的 }', () => {
    const violations = scanCss(styleText());
    expect(violations).toEqual([]);
  });

  test('反向夹具:丢了选择器的声明块会被判据抓住', () => {
    const broken = `
.vela-panel-header {
  padding: 3px;
}

  padding: 7px 8px;
}

.dsh-invest-next {
  color: red;
}
`;
    const violations = scanCss(broken);
    expect(violations.map((one) => one.kind)).toEqual([
      'declaration-outside-rule',
      'stray-close',
    ]);
  });
});
