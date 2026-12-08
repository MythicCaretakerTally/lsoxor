// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';

import { projectFields, renderJson, renderText } from '../src/render.ts';

// ── projectFields ────────────────────────────────────────────────────────

it('--fields 在两种模式里都生效', () => {
  expect(projectFields([{ a: 1, b: 2 }], ['b'])).toEqual([{ b: 2 }]);
  expect(projectFields({ a: 1, b: 2 }, ['a'])).toEqual({ a: 1 });
});

it('projectFields 只留指定键，缺的不补，键序跟着 fields', () => {
  expect(projectFields({ a: 1, b: 2, c: 3 }, ['c', 'a', 'missing'])).toEqual({ c: 3, a: 1 });
  expect(projectFields({ a: 1 }, [])).toEqual({});
  const reordered = projectFields({ a: 1, b: 2 }, ['b', 'a']) as Record<string, unknown>;
  expect(Object.keys(reordered)).toEqual(['b', 'a']);
});

it('projectFields 对数组逐个元素投影，非记录元素原样保留', () => {
  expect(projectFields([{ a: 1, b: 2 }, { b: 3 }, 'x', null, 4], ['b'])).toEqual([
    { b: 2 },
    { b: 3 },
    'x',
    null,
    4,
  ]);
});

it('projectFields 只投影顶层，嵌套对象不被裁', () => {
  expect(projectFields([{ a: { b: 1 }, c: 2 }], ['a'])).toEqual([{ a: { b: 1 } }]);
});

it('projectFields 对非记录值原样返回，且不修改输入', () => {
  expect(projectFields('x', ['a'])).toBe('x');
  expect(projectFields(null, ['a'])).toBeNull();
  expect(projectFields(3, ['a'])).toBe(3);

  const input = { a: 1, b: 2 };
  expect(projectFields(input, ['a'])).toEqual({ a: 1 });
  expect(input).toEqual({ a: 1, b: 2 });
});

it('projectFields 的投影结果在两种渲染模式里都生效', () => {
  const projected = projectFields([{ a: 1, b: 2 }], ['b']);
  expect(renderText(projected)).toBe('b\n2');
  expect(renderJson(projected)).toBe('[\n  {\n    "b": 2\n  }\n]');
});

// ── renderJson ───────────────────────────────────────────────────────────

it('renderJson 是两空格缩进的 JSON，无尾随换行', () => {
  expect(renderJson({ id: 'a', nested: { list: [1, 2] } })).toBe(
    '{\n  "id": "a",\n  "nested": {\n    "list": [\n      1,\n      2\n    ]\n  }\n}',
  );
  expect(renderJson(null)).toBe('null');
});

it('renderJson 把 undefined 落成 JSON 的 null，不把非字符串交给 stdout', () => {
  expect(renderJson(undefined)).toBe('null');
});

// ── renderText：对象 ─────────────────────────────────────────────────────

it('对象按 key: value 渲染，值按最长键对齐', () => {
  expect(renderText({ id: 'a1', name: 'demo' })).toBe('id:   a1\nname: demo');
});

it('嵌套对象缩进 2 格，内层键各自对齐', () => {
  expect(renderText({ id: 'a1', meta: { venue: 'x', tf: '1d' } })).toBe(
    'id:   a1\nmeta:\n  venue: x\n  tf:    1d',
  );
});

it('嵌套可以再嵌一层，每层都缩进 2 格', () => {
  expect(renderText({ a: { b: { c: 1 } } })).toBe('a:\n  b:\n    c: 1');
});

it('顶层标量给出它的字符串形式', () => {
  expect(renderText('hi')).toBe('hi');
  expect(renderText(42)).toBe('42');
  expect(renderText(false)).toBe('false');
});

it('null、undefined 与空容器都有话说', () => {
  expect(renderText(null)).toBe('(无)');
  expect(renderText(undefined)).toBe('(无)');
  expect(renderText([])).toBe('(空)');
  expect(renderText({})).toBe('(空)');
});

// ── renderText：数组 ─────────────────────────────────────────────────────

it('对象数组渲染成表，列按首次出现排序', () => {
  expect(renderText([{ id: 'a', n: 1 }, { id: 'b', n: 2 }])).toBe(
    'id  n\na   1\nb   2',
  );
});

it('表头是各对象键的并集，缺的格子留空', () => {
  expect(renderText([{ id: 'a', n: 1 }, { id: 'b', extra: true }])).toBe(
    'id  n  extra\na   1\nb      true',
  );
});

it('数字列右对齐', () => {
  expect(renderText([{ id: 'a', qty: 1 }, { id: 'b', qty: 22 }])).toBe(
    'id  qty\na     1\nb    22',
  );
});

it('超过 40 字符的格子截成 39 字符加省略号', () => {
  const lines = renderText([{ id: 'a', note: 'x'.repeat(41) }]).split('\n');
  expect(lines[0]).toBe('id  note');
  expect(lines[1]).toBe(`a   ${'x'.repeat(39)}…`);
  expect(lines[1]).toHaveLength(4 + 40);
});

it('恰好 40 字符的格子不截断', () => {
  const exact = 'y'.repeat(40);
  expect(renderText([{ note: exact }])).toBe(`note\n${exact}`);
});

it('格子里的换行转义成一行，表的行数不漂移', () => {
  const text = renderText([{ note: 'a\nb' }, { note: 'c' }]);
  expect(text).toBe('note\na\\nb\nc');
  expect(text.split('\n')).toHaveLength(3);
});

it('格子里的 \\r 与 \\t 同样转义', () => {
  expect(renderText([{ note: 'a\tb\rc' }])).toBe('note\na\\tb\\rc');
});

it('标量数组一行一个，null 与空数组有话说', () => {
  expect(renderText([1, 2])).toBe('1\n2');
  expect(renderText(['a', true, null])).toBe('a\ntrue\n(无)');
  expect(renderText(null)).toBe('(无)');
  expect(renderText([])).toBe('(空)');
});

// ── 共同约束 ─────────────────────────────────────────────────────────────

it('渲染结果不带尾随换行（换行留给调用方）', () => {
  const samples: unknown[] = [
    [{ id: 'a', n: 1 }],
    [{ id: 'a', n: 1 }, { id: 'b', extra: true }],
    { id: 'a', meta: { b: 1 } },
    [1, 2],
    ['a', true, null],
    'x',
    0,
    false,
    null,
    [],
    {},
  ];
  for (const sample of samples) {
    expect(renderText(sample).endsWith('\n')).toBe(false);
  }
  expect(renderJson({ a: 1 }).endsWith('\n')).toBe(false);
});

it('输出里没有 ANSI 转义', () => {
  const outputs = [
    renderText([{ id: 'a', n: 1 }]),
    renderText({ id: 'a', meta: { b: 1 } }),
    renderText([1, 2]),
    renderJson({ id: 'a' }),
  ];
  for (const output of outputs) {
    expect(output).not.toMatch(/\u001b\[/);
  }
});
