// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 双语字典:key 集合、占位符奇偶与离线回退。
 */

import { describe, expect, it } from 'vitest';
import { DICT_EN } from '../../src/client/i18nEn.ts';
import { DICT_ZH } from '../../src/client/i18nZh.ts';
import { fallbackTranslate, interpolate } from '../../src/client/i18n.ts';

const PLACEHOLDER = /\{(\w+)\}/g;

function placeholders(text: string): string {
  return [...text.matchAll(PLACEHOLDER)].map((match) => match[1]).sort().join(',');
}

describe('字典', () => {
  it('中英文 key 集合一致', () => {
    expect(Object.keys(DICT_EN).sort()).toEqual(Object.keys(DICT_ZH).sort());
  });

  it('每条文案的占位符两边一致', () => {
    const mismatched: string[] = [];
    for (const [key, zh] of Object.entries(DICT_ZH)) {
      const en = (DICT_EN as Record<string, string>)[key] ?? '';
      if (placeholders(zh) !== placeholders(en)) mismatched.push(key);
    }
    expect(mismatched).toEqual([]);
  });

  it('没有语言服务时走默认字典,缺 key 原样返回', () => {
    expect(fallbackTranslate('nav.title')).toBe('Canvas');
    expect(fallbackTranslate('no.such.key')).toBe('no.such.key');
  });

  it('插值保留缺省的占位符', () => {
    expect(interpolate('删除「{name}」?', { name: 'A' })).toBe('删除「A」?');
    expect(interpolate('{a}/{b}', { a: 'x' })).toBe('x/{b}');
  });
});
