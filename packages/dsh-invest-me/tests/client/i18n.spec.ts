// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 字典奇偶性、占位符与两条翻译路径的一致性。
 */

import { describe, expect, it } from 'vitest';
import { DICT_EN } from '../../src/client/i18nEn.ts';
import { DICT_ZH } from '../../src/client/i18nZh.ts';
import { boundTranslate, fallbackTranslate, interpolate } from '../../src/client/i18n.ts';
import type { LocaleFace } from '../../src/client/types.ts';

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

  it('插值缺参时保留占位符', () => {
    expect(interpolate('{a} 与 {b}', { a: '1' })).toBe('1 与 {b}');
  });

  it('语言服务缺席走本地默认语言(英文)', () => {
    expect(fallbackTranslate('nav.title')).toBe('Me');
    expect(fallbackTranslate('me.notice.unavailable', { title: '更新与关于' })).toContain('更新与关于');
  });

  it('语言服务到位后绑定的翻译与离线回退对同一字典给出同一结果', () => {
    const face: LocaleFace = {
      register: () => () => undefined,
      bind: () => (key: string, params?: Record<string, string | number>) => {
        const template = DICT_EN[key as keyof typeof DICT_EN] ?? key;
        return interpolate(template, params);
      },
      getSnapshot: () => ({ active: 'en' }),
      subscribe: () => () => undefined,
    };
    const t = boundTranslate(face);
    expect(t('page.diagnostics.copy')).toBe(fallbackTranslate('page.diagnostics.copy'));
    expect(t('me.notice.unavailable', { title: '更新与关于' })).toBe('"{title}" has no page yet.'.replace('{title}', '更新与关于'));
  });

  it('绑定的语言服务抛错时退回离线回退', () => {
    const face: LocaleFace = {
      register: () => () => undefined,
      bind: () => () => { throw new Error('boom'); },
      getSnapshot: () => ({ active: 'en' }),
      subscribe: () => () => undefined,
    };
    expect(boundTranslate(face)('nav.title')).toBe('Me');
  });
});
