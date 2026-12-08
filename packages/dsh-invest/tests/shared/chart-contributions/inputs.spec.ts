// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { validateInputs } from '../../../src/shared/chart-contributions/inputs.ts';

describe('inputs DSL', () => {
  it('合法数组原样返回', () => {
    const inputs = [
      { key: 'period', title: 'Period', type: 'int' as const, defval: 14 },
      { key: 'show', title: 'Show', type: 'bool' as const, defval: true },
      { key: 'mode', title: 'Mode', type: 'string' as const, defval: 'a', options: ['a', 'b'] },
    ];
    expect(validateInputs(inputs)).toEqual(inputs);
  });

  it('重复 key / defval 与类型不符 / 非对象都拒绝', () => {
    expect(validateInputs([
      { key: 'a', title: 'A', type: 'int', defval: 1 },
      { key: 'a', title: 'B', type: 'int', defval: 2 },
    ])).toBeUndefined();
    expect(validateInputs([{ key: 'a', title: 'A', type: 'bool', defval: 1 }])).toBeUndefined();
    expect(validateInputs([{ key: 'a', title: 'A', type: 'float', defval: 'x' }])).toBeUndefined();
    expect(validateInputs(['a'])).toBeUndefined();
    expect(validateInputs(undefined)).toBeUndefined();
  });
});
