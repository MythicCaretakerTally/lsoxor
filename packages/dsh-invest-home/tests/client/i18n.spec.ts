// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 字典奇偶性:英文必须覆盖中文的每一个 key,占位符集合一致。
 */

import { describe, expect, it } from 'vitest';
import { DICT_EN } from '../../src/client/i18nEn.ts';
import { DICT_ZH } from '../../src/client/i18nZh.ts';

/** 取一个模板里的占位符集合。 */
function placeholders(template: string): string[] {
  return [...template.matchAll(/\{(\w+)\}/g)].map((match) => match[1] ?? '').sort();
}

describe('字典', () => {
  it('两份字典 key 完全一致', () => {
    expect(Object.keys(DICT_EN).sort()).toEqual(Object.keys(DICT_ZH).sort());
  });

  it('每个 key 的占位符一致', () => {
    for (const key of Object.keys(DICT_ZH)) {
      expect(placeholders(DICT_EN[key as keyof typeof DICT_EN]), key)
        .toEqual(placeholders(DICT_ZH[key as keyof typeof DICT_ZH]));
    }
  });

  it('没有空文案', () => {
    for (const [key, value] of Object.entries(DICT_ZH)) {
      expect(value.trim(), key).not.toBe('');
      expect((DICT_EN as Record<string, string>)[key]?.trim(), key).not.toBe('');
    }
  });
});
