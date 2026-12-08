/**
 * 入口配置 schema 与偏好解析。
 */

import { describe, expect, it } from 'vitest';
import z from '@deepseek-ai/schemastery';
import {
  Config,
  DEFAULT_PREFS,
  PREF_FIELDS,
  currentValue,
  resolvePrefs,
  volatileField,
} from '../../src/config.ts';

const fields = (): Record<string, { meta?: Record<string, unknown> }> =>
  (Config as unknown as { dict: Record<string, { meta?: Record<string, unknown> }> }).dict;

describe('Config', () => {
  it('是对象 schema,字段名与顺序来自共享真源', () => {
    expect((Config as unknown as { type: string }).type).toBe('object');
    expect(Object.keys(fields())).toEqual([...PREF_FIELDS]);
  });

  it('每项都 volatile + loose,默认值来自 DEFAULT_PREFS', () => {
    for (const field of PREF_FIELDS) {
      expect(fields()[field]?.meta?.['volatile'], field).toBe(true);
      expect(fields()[field]?.meta?.['loose'], field).toBe(true);
      expect(fields()[field]?.meta?.['default'], field).toBe(DEFAULT_PREFS[field]);
    }
  });

  it('默认 refreshSec 是 5(不是 1/4/10 档位)', () => {
    expect(DEFAULT_PREFS.refreshSec).toBe(5);
  });

  it('过一遍 toJSON 再重建,元数据仍在(harness 表单就这么取)', () => {
    const rebuilt = new z(Config.toJSON() as never) as unknown as {
      dict: Record<string, { meta?: Record<string, unknown> }>;
    };
    for (const field of PREF_FIELDS) {
      expect(rebuilt.dict[field]?.meta?.['volatile'], field).toBe(true);
      expect(rebuilt.dict[field]?.meta?.['loose'], field).toBe(true);
    }
  });
});

describe('volatileField 特征探测', () => {
  it('有 .volatile() 就调用,没有就原样返回', () => {
    let calls = 0;
    const field = { volatile() { calls += 1; return this; } };
    expect(volatileField(field as never)).toBe(field);
    expect(calls).toBe(1);
    const plain = { type: 'string' };
    expect(volatileField(plain as never)).toBe(plain);
  });
});

describe('currentValue 与 resolvePrefs', () => {
  it('Volatile 引用读 get();普通值原样;get 抛错返回 undefined', () => {
    expect(currentValue({ get: () => 7 })).toBe(7);
    expect(currentValue('x')).toBe('x');
    expect(currentValue(null)).toBe(null);
    expect(currentValue({ get: () => { throw new Error('x'); } })).toBeUndefined();
  });

  it('认识的值就用,不认识/缺失退回默认', () => {
    expect(resolvePrefs(undefined)).toEqual(DEFAULT_PREFS);
    expect(resolvePrefs({
      refreshSec: { get: () => 30 },
      density: { get: () => 'compact' },
      colorScheme: { get: () => 'intl' },
      defaultGroup: { get: () => 'g1' },
    })).toEqual({ refreshSec: 30, density: 'compact', colorScheme: 'intl', defaultGroup: 'g1' });
    expect(resolvePrefs({ refreshSec: 0, density: 'roomy', colorScheme: 'x', defaultGroup: 1 }))
      .toEqual(DEFAULT_PREFS);
    // 越界退回默认(与 schema 的 min/max + loose 一致),不悄悄夹到边界。
    expect(resolvePrefs({ refreshSec: 1000 }).refreshSec).toBe(5);
    expect(resolvePrefs({ refreshSec: 0 }).refreshSec).toBe(5);
    expect(resolvePrefs({ refreshSec: 2.6 }).refreshSec).toBe(3);
    expect(resolvePrefs({ refreshSec: Number.NaN }).refreshSec).toBe(5);
  });
});
