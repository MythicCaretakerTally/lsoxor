// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import {
  settingsValueKeys,
  validateSettingsSection,
} from '../../../src/shared/chart-contributions/settings.ts';

const valid = {
  title: 'Display',
  rows: [
    { kind: 'toggle', key: 'show', label: 'Show', defval: true, colors: [{ key: 'color', label: 'Color', defval: '#fff' }] },
    { kind: 'number', key: 'period', label: 'Period', defval: 14, min: 1, max: 200 },
    { kind: 'select', key: 'mode', label: 'Mode', defval: 'a', options: ['a', ['b', 'B']] },
    { kind: 'header', label: 'More' },
    { kind: 'row', label: 'Pair', toggle: { key: 'pair', defval: false }, controls: [{ kind: 'number', key: 'pairN', label: 'N', defval: 1 }] },
    { kind: 'range', label: 'Window', minKey: 'winMin', maxKey: 'winMax', defval: 0 },
    { kind: 'number', key: 'gated', label: 'Gated', defval: 1, when: { key: 'show', equals: true } },
  ],
} as const;

describe('图表类型设置行 DSL', () => {
  it('合法的一段原样返回', () => {
    expect(validateSettingsSection(valid)).toEqual(valid);
  });

  it('重复 key 整段拒绝', () => {
    expect(validateSettingsSection({
      title: 'x',
      rows: [
        { kind: 'number', key: 'a', label: 'A', defval: 1 },
        { kind: 'number', key: 'a', label: 'B', defval: 2 },
      ],
    })).toBeUndefined();
  });

  it('defval 与控件类型不符整段拒绝', () => {
    expect(validateSettingsSection({
      title: 'x', rows: [{ kind: 'number', key: 'a', label: 'A', defval: 'nope' }],
    })).toBeUndefined();
    expect(validateSettingsSection({
      title: 'x', rows: [{ kind: 'toggle', key: 'a', label: 'A', defval: true, colors: [{ key: 'c', label: 'C', defval: 3 }] }],
    })).toBeUndefined();
  });

  it('when 引用了不存在的 key 整段拒绝', () => {
    expect(validateSettingsSection({
      title: 'x', rows: [{ kind: 'number', key: 'a', label: 'A', defval: 1, when: { key: 'missing', equals: true } }],
    })).toBeUndefined();
  });

  it('value key 枚举：heading/header 不产生 key', () => {
    const keys = settingsValueKeys(valid as never);
    expect(keys.map((k) => k.key)).toEqual(['show', 'color', 'period', 'mode', 'pair', 'pairN', 'winMin', 'winMax', 'gated']);
    expect(keys.find((k) => k.key === 'show')?.type).toBe('boolean');
    expect(keys.find((k) => k.key === 'mode')?.type).toBe('string');
  });
});
