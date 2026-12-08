// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 字典、插值、语言面持有者。
 */

import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LOCALE,
  NAMESPACE,
  boundTranslate,
  createLocaleSource,
  fallbackTranslate,
  interpolate,
  translateWith,
} from '../../src/client/i18n.ts';
import { DICT_EN } from '../../src/client/i18nEn.ts';
import { DICT_ZH } from '../../src/client/i18nZh.ts';
import type { LocaleFace } from '../../src/client/types.ts';

/** 中英文 key 集合与占位符必须一一对应。 */
function placeholders(text: string): string[] {
  return [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1] ?? '').sort();
}

describe('字典', () => {
  it('中英 key 完全一致', () => {
    expect(Object.keys(DICT_EN).sort()).toEqual(Object.keys(DICT_ZH).sort());
  });

  it('每条的占位符集合一致', () => {
    for (const key of Object.keys(DICT_ZH)) {
      expect(placeholders(DICT_EN[key as keyof typeof DICT_EN]), key)
        .toEqual(placeholders(DICT_ZH[key as keyof typeof DICT_ZH]));
    }
  });

  it('命名空间与默认语言', () => {
    expect(NAMESPACE).toBe('dsh-invest-watchlist');
    expect(DEFAULT_LOCALE).toBe('en');
  });
});

describe('插值', () => {
  it('{name} 语法;缺的参数原样保留', () => {
    expect(interpolate('a {x} b', { x: 1 })).toBe('a 1 b');
    expect(interpolate('a {x} b')).toBe('a {x} b');
    expect(interpolate('a {x} b', {})).toBe('a {x} b');
    expect(interpolate('{a}{b}', { a: 'x', b: 'y' })).toBe('xy');
  });

  it('fallbackTranslate 走默认语言;未命中原样返回 key', () => {
    expect(fallbackTranslate('surface.refresh')).toBe(DICT_EN['surface.refresh']);
    expect(fallbackTranslate('summary.rows', { n: 3 })).toContain('3');
    expect(fallbackTranslate('__missing__')).toBe('__missing__');
  });
});

describe('boundTranslate', () => {
  it('没有语言面时走本地字典', () => {
    expect(boundTranslate(undefined)('surface.retry')).toBe(DICT_EN['surface.retry']);
  });

  it('语言面命中就用它;未命中/抛错回落到本地字典', () => {
    const face = (impl: (key: string) => string): LocaleFace => ({
      register() { return () => undefined; },
      bind: () => impl,
      getSnapshot: () => ({ active: 'zh' }),
      subscribe: () => () => undefined,
    });
    expect(boundTranslate(face((key) => `zh:${key}`))('surface.retry')).toBe('zh:surface.retry');
    expect(boundTranslate(face((key) => key))('surface.retry')).toBe(DICT_EN['surface.retry']);
    expect(boundTranslate(face(() => { throw new Error('boom'); }))('surface.retry')).toBe(DICT_EN['surface.retry']);
  });
});

describe('语言面持有者', () => {
  it('set 变化才通知;订阅者抛错不影响其它订阅者', () => {
    const source = createLocaleSource();
    expect(source.getSnapshot()).toBeUndefined();
    let seen = 0;
    source.subscribe(() => { seen += 1; throw new Error('bad'); });
    source.subscribe(() => { seen += 1; });
    const face: LocaleFace = {
      register: () => () => undefined,
      bind: () => () => 'x',
      getSnapshot: () => ({ active: 'zh' }),
      subscribe: () => () => undefined,
    };
    source.set(face);
    expect(seen).toBe(2);
    source.set(face);
    expect(seen).toBe(2);
    expect(translateWith(source, 'surface.retry')).toBe('x');
    source.set(undefined);
    expect(translateWith(source, 'surface.retry')).toBe(DICT_EN['surface.retry']);
  });

  it('退订后不再通知', () => {
    const source = createLocaleSource();
    let seen = 0;
    const off = source.subscribe(() => { seen += 1; });
    off();
    source.set({
      register: () => () => undefined,
      bind: () => () => 'x',
      getSnapshot: () => ({ active: 'zh' }),
      subscribe: () => () => undefined,
    });
    expect(seen).toBe(0);
  });
});
