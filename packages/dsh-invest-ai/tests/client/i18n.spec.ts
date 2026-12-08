// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { DICT_EN } from '../../src/client/i18nEn.ts';
import { DICT_ZH } from '../../src/client/i18nZh.ts';

/** 占位符集合。 */
function placeholders(value: string): string[] {
  return [...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1] ?? '').sort();
}

describe('双语字典', () => {
  it('中英 key 集合一致', () => {
    expect(Object.keys(DICT_EN).sort()).toEqual(Object.keys(DICT_ZH).sort());
  });

  it('每条文案的占位符一致', () => {
    for (const key of Object.keys(DICT_ZH) as Array<keyof typeof DICT_ZH>) {
      expect(placeholders(DICT_ZH[key]), key).toEqual(placeholders(DICT_EN[key]));
    }
  });
});
